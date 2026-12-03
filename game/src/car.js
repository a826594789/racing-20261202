// Car physics: a velocity-vector model with real drift.
// The car has a heading and a velocity; grip pulls the velocity toward
// the heading. Handbrake cuts the grip, so the tail steps out and the car
// slides — and sliding is how you charge the boost.
//
// Drift charge (the core mechanic, borrowed from the drift games that win
// on itch.io): hold a drift and sparks build through three tiers — blue,
// orange, purple. Release the handbrake and the tier pays out as a burst
// of acceleration. A long purple drift is the fastest way through the
// hairpin; a drift held too long scrubs speed off the exit.
import { TRACK_HALF_WIDTH } from './config.js';
import { curvatureAt } from './track.js';

// Seconds of continuous drift needed for each charge tier.
// Measured 2026-12-03 (30 seeds x 3 cars, real rules + autopilot): natural
// drifts last 0.6-1.17 s, so the old 0.6/1.2/2.0 thresholds meant orange
// and purple could never pay out in normal play (0/1140 drifts reached
// orange). These thresholds put all three tiers inside what a real drift
// does: blue most drifts, orange the better half, purple the longest
// hairpin slides. Boosts unchanged.
// v3: the thresholds still measure CHARGE, not wall-clock drift time —
// charge accumulates at dt x risk x car charge rate (see stepCar), so a
// risky drift reaches a tier sooner. The thresholds themselves never move.
export const DRIFT_TIERS = [
  { time: 0.5, name: 'BLUE', color: '#38bdf8', boost: 1.55, boostTime: 0.7 },
  { time: 0.75, name: 'ORANGE', color: '#fb923c', boost: 1.9, boostTime: 1.0 },
  { time: 0.9, name: 'PURPLE', color: '#c084fc', boost: 2.3, boostTime: 1.4 },
];

// Risk multipliers on drift charge (Burnout rule: danger is the fuel).
// Stackable, capped at 2x. Computed in stepCar from the car's position.
export const RISK = {
  WALL: 1.5, // drifting within 12 px of the wall
  NEAR_MISS: 1.3, // passing another car within 60 px while drifting
  SHOULDER: 1.2, // on the kerb/shoulder band of the road
  APEX: 1.2, // hugging the apex (|lateral| < 15 px in a real bend)
  CAP: 2.0,
};

// Base charge rate (charge per second of drift before risk and car rate).
// 0.78 keeps the v2 timing honest: a clean, risk-free drift needs 1.15 s
// to reach purple (v2 natural drifts top out at ~1.17 s), so purple is
// earned by risk, by a refund chain, or by the longest slides — not by
// merely holding the handbrake. Measured 2026-12-03: at 0.85 the
// autopilot reached purple 9 times a race and won outright (P1); at 0.70
// Badger never reached purple at all in 30 races. Thresholds
// (0.5/0.75/0.9) never move.
export const BASE_CHARGE_RATE = 0.78;

export function createCar(spec, x, y, angle) {
  return {
    spec,
    x,
    y,
    angle,
    vx: 0,
    vy: 0,
    // Track state (kept by the race, read by physics for off-track rules).
    s: 0,
    trackIndex: 0,
    trackCalls: 0,
    dist: 0,
    lateral: 0,
    onTrack: true,
    // Drift state.
    drifting: false,
    driftTime: 0,
    driftCharge: 0, // effective charge: time x risk x car rate; tiers read this
    driftTier: -1,
    driftCount: 0,
    boostTimer: 0,
    boostTier: -1,
    // Drift scoring (P0-1): points = time x chain x speedMult x 100.
    driftScoreTotal: 0,
    driftScoredCount: 0,
    driftLongest: 0,
    driftLongestPoints: 0,
    chain: 0, // consecutive drifts that paid a tier; a scoreless drift resets it
    lastDrift: null, // { time, chain, speedMult, points, tier } — the HUD formula row
    driftSpeedSum: 0,
    driftSpeedN: 0,
    // Risk + Burnout chain (P0-2 / P0-3).
    riskFactor: 1,
    riskFlags: [],
    refundPending: false, // purple payout banked half a charge for the next drift
    burnoutChains: 0, // purple payouts that chained off a refund
    // Counters for the race report.
    offTrackTime: 0,
    offTrackCount: 0,
    scrapeCount: 0,
    topSpeed: 0,
    wasOffTrack: false,
  };
}

export function forwardSpeed(car) {
  const fx = Math.cos(car.angle);
  const fy = Math.sin(car.angle);
  return car.vx * fx + car.vy * fy;
}

export function speedKmh(car) {
  return Math.hypot(car.vx, car.vy);
}

// One fixed step. `input` is { throttle, brake, steer, drift } with
// steer in [-1, 1]. Returns an event bitmask the race turns into
// particles, sound and shake.
export const EV_DRIFT_START = 1;
export const EV_DRIFT_END = 2;
export const EV_SCRAPE = 4;
export const EV_OFFTRACK = 8;

// One fixed step. `riskCtx` (optional, from the race) is
// { nearMiss: boolean } — the track-side risk is computed here.
export function stepCar(car, input, dt, near, riskCtx) {
  let events = 0;
  const spec = car.spec;
  const fx = Math.cos(car.angle);
  const fy = Math.sin(car.angle);
  const fwd = car.vx * fx + car.vy * fy;

  // --- Engine, brake, reverse -------------------------------------------
  const boost = car.boostTimer > 0 ? DRIFT_TIERS[Math.max(0, car.boostTier)].boost : 1;
  if (input.throttle) {
    const top = spec.topSpeed * (car.onTrack ? 1 : 0.62);
    if (fwd < top) {
      const a = spec.accel * boost * (1 - Math.max(0, fwd) / (top * 1.15));
      car.vx += fx * a * dt;
      car.vy += fy * a * dt;
    }
  }
  if (input.brake) {
    if (fwd > 8) {
      const dec = spec.brake;
      const ns = Math.max(0, fwd - dec * dt);
      const lat = -car.vx * fy + car.vy * fx;
      car.vx = fx * ns - fy * lat;
      car.vy = fy * ns + fx * lat;
    } else {
      // Reverse, capped low.
      if (fwd > -140) {
        car.vx -= fx * spec.accel * 0.55 * dt;
        car.vy -= fy * spec.accel * 0.55 * dt;
      }
    }
  }

  // --- Steering ------------------------------------------------------------
  // Steering authority fades as speed rises and vanishes in reverse.
  // Car personality (P2-1): steerBias is the understeer <-> oversteer axis
  // — Badger -15% (pushes wide, stays planted), Comet +15% (tail alive).
  const spd = Math.hypot(car.vx, car.vy);
  const steerAuthority = Math.min(1, spd / 120) * (fwd < -5 ? -0.6 : 1);
  const steerRate = 2.9 * spec.steer * (1 + (spec.steerBias || 0)) * (1 / (1 + spd / 620));
  car.angle += input.steer * steerRate * steerAuthority * dt;
  // A drifting car rotates faster — the tail is already out.
  if (car.drifting) car.angle += input.steer * 1.1 * dt;

  // --- Drift ---------------------------------------------------------------
  // Risk factor for this step: wall / shoulder / apex from the track
  // reading, near-miss from the caller (game.js knows the other cars).
  // It is recomputed live so the HUD risk lamp is always honest.
  const halfW = (near && near.halfWidth) || TRACK_HALF_WIDTH;
  const curv = near ? Math.abs(curvatureAt(near.s)) : 0;
  let risk = 1;
  const flags = [];
  if (near && near.dist > halfW - 12) { risk *= RISK.WALL; flags.push('WALL'); }
  if (near && near.dist > halfW * 0.8 && near.dist <= halfW - 12) { risk *= RISK.SHOULDER; flags.push('KERB'); }
  if (near && Math.abs(near.lateral) < 15 && curv > 0.002) { risk *= RISK.APEX; flags.push('APEX'); }
  if (riskCtx && riskCtx.nearMiss) { risk *= RISK.NEAR_MISS; flags.push('PASS'); }
  car.riskFactor = Math.min(RISK.CAP, risk);
  car.riskFlags = flags;

  const wantDrift = input.drift && Math.abs(fwd) > 140 && Math.abs(input.steer) > 0.15;
  if (wantDrift && !car.drifting) {
    car.drifting = true;
    car.driftTime = 0;
    // Burnout chain (P0-3): a purple payout banked half a charge, so the
    // next drift starts at 0.45 s of charge — the chain is visible, not magic.
    car.driftCharge = car.refundPending ? DRIFT_TIERS[2].time / 2 : 0;
    if (car.refundPending) car.burnoutChains += 1;
    car.refundPending = false;
    car.driftTier = -1;
    car.driftCount += 1;
    car.driftSpeedSum = 0;
    car.driftSpeedN = 0;
    events |= EV_DRIFT_START;
  }
  if (car.drifting) {
    if (!wantDrift || Math.abs(fwd) < 90) {
      // Release: pay out the charge, and score the drift.
      if (car.driftTier >= 0) {
        car.boostTier = car.driftTier;
        car.boostTimer = DRIFT_TIERS[car.driftTier].boostTime;
        // Purple pays back half a charge for the next drift (Burnout).
        if (car.driftTier === 2) car.refundPending = true;
        // Score: time x chain x speed multiplier x 100.
        car.chain += 1;
        const avgSpd = car.driftSpeedN > 0 ? car.driftSpeedSum / car.driftSpeedN : 0;
        const speedMult = 1 + 0.8 * Math.min(1, avgSpd / spec.topSpeed);
        const points = Math.round(car.driftTime * car.chain * speedMult * 100);
        car.driftScoreTotal += points;
        car.driftScoredCount += 1;
        if (car.driftTime > car.driftLongest) {
          car.driftLongest = car.driftTime;
          car.driftLongestPoints = points;
        }
        car.lastDrift = {
          time: car.driftTime,
          chain: car.chain,
          speedMult,
          points,
          tier: car.driftTier,
        };
      } else {
        // A drift that never reached a tier costs one chain link — it
        // dents the streak without wiping it, so one short slide does
        // not nuke a whole lap of good drifts.
        car.chain = Math.max(0, car.chain - 1);
        car.lastDrift = { time: car.driftTime, chain: 0, speedMult: 1, points: 0, tier: -1 };
      }
      car.drifting = false;
      car.driftTime = 0;
      car.driftCharge = 0;
      car.driftTier = -1;
      events |= EV_DRIFT_END;
    } else {
      car.driftTime += dt;
      // Charge is time x base rate x risk x car rate — risky driving fills
      // the meter faster, so the tier is earned by how you drift, not
      // just how long. The base rate keeps clean drifts on v2 timing.
      car.driftCharge += dt * BASE_CHARGE_RATE * car.riskFactor * (spec.chargeRate || 1);
      car.driftSpeedSum += Math.hypot(car.vx, car.vy);
      car.driftSpeedN += 1;
      let tier = -1;
      for (let i = DRIFT_TIERS.length - 1; i >= 0; i -= 1) {
        if (car.driftCharge >= DRIFT_TIERS[i].time) {
          tier = i;
          break;
        }
      }
      car.driftTier = tier;
    }
  }
  if (car.boostTimer > 0) car.boostTimer -= dt;

  // --- Grip: pull velocity toward the heading ------------------------------
  const nfx = Math.cos(car.angle);
  const nfy = Math.sin(car.angle);
  const f2 = car.vx * nfx + car.vy * nfy;
  const l2 = -car.vx * nfy + car.vy * nfx;
  // Drifting grip is the car's tail: Badger holds (1.3x), Comet steps out
  // (0.8x) — the same slide feels different in each car.
  const gripRate = car.drifting ? 1.4 * (spec.driftStability || 1) : 7.5 * spec.grip;
  const keep = Math.exp(-gripRate * dt);
  const nf = f2;
  const nl = l2 * keep;
  car.vx = nfx * nf - nfy * nl;
  car.vy = nfy * nf + nfx * nl;

  // --- Drag and off-track --------------------------------------------------
  // A drift scrubs speed — the tyres are sliding, not rolling. That is the
  // trade: a long drift is slower through the bend, and the charge pays
  // it back as a boost on the exit. v3 measured 2026-12-03: at the v2
  // scrub (0.85) the autopilot's drifts were short and choppy (15/race,
  // scores lopsided 1839/4898/5579); at 0.65 the slides run longer
  // (longest 1.12 s), totals stay within 0.17 s of the v2 baseline and
  // positions match v2's P4/P5/P5. Honest note: even so, the autopilot
  // is ~0.4 s quicker not drifting at all — the boost repays the scrub
  // only when the slide is long and risky, which is exactly the skill
  // the score rewards. Drift stays optional depth, never a requirement.
  const drag = car.drifting ? 0.65 : (car.onTrack ? 0.12 : 0.55);
  const dragKeep = Math.exp(-drag * dt);
  car.vx *= dragKeep;
  car.vy *= dragKeep;
  if (!car.onTrack) {
    car.offTrackTime += dt;
    if (!car.wasOffTrack) {
      car.offTrackCount += 1;
      events |= EV_OFFTRACK;
    }
  }
  car.wasOffTrack = !car.onTrack;

  // --- Integrate -----------------------------------------------------------
  car.x += car.vx * dt;
  car.y += car.vy * dt;

  // --- Soft wall: beyond the run-off the car scrapes back ------------------
  // v3: a scrape is a trade-off, not a hard stop — light speed bleed
  // (0.97 instead of 0.92) and the wall side is where the risk charge
  // pays 1.5x, so brushing the wall to charge faster is a real choice.
  const wallAt = (near && near.halfWidth) || TRACK_HALF_WIDTH;
  if (near && near.dist > wallAt + 26) {
    const excess = near.dist - (wallAt + 26);
    // Push back toward the centreline and bleed speed.
    const dx = near.x - car.x;
    const dy = near.y - car.y;
    const len = Math.hypot(dx, dy) || 1;
    car.x += (dx / len) * excess;
    car.y += (dy / len) * excess;
    const dot = car.vx * (dx / len) + car.vy * (dy / len);
    if (dot < 0) {
      car.vx -= (dx / len) * dot * 0.7;
      car.vy -= (dy / len) * dot * 0.7;
    }
    car.vx *= 0.97;
    car.vy *= 0.97;
    car.scrapeCount += 1;
    events |= EV_SCRAPE;
  }

  const spdNow = Math.hypot(car.vx, car.vy);
  if (spdNow > car.topSpeed) car.topSpeed = spdNow;
  return events;
}

// Where the rear wheels are, for smoke and spark particles.
export function rearWheelPositions(car) {
  const fx = Math.cos(car.angle);
  const fy = Math.sin(car.angle);
  const px = -fy;
  const py = fx;
  return [
    { x: car.x - fx * 14 - px * 9, y: car.y - fy * 14 - py * 9 },
    { x: car.x - fx * 14 + px * 9, y: car.y - fy * 14 + py * 9 },
  ];
}
