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

// Seconds of continuous drift needed for each charge tier.
// Measured 2026-12-03 (30 seeds x 3 cars, real rules + autopilot): natural
// drifts last 0.6-1.17 s, so the old 0.6/1.2/2.0 thresholds meant orange
// and purple could never pay out in normal play (0/1140 drifts reached
// orange). These thresholds put all three tiers inside what a real drift
// does: blue most drifts, orange the better half, purple the longest
// hairpin slides. Boosts unchanged.
export const DRIFT_TIERS = [
  { time: 0.5, name: 'BLUE', color: '#38bdf8', boost: 1.55, boostTime: 0.7 },
  { time: 0.75, name: 'ORANGE', color: '#fb923c', boost: 1.9, boostTime: 1.0 },
  { time: 0.9, name: 'PURPLE', color: '#c084fc', boost: 2.3, boostTime: 1.4 },
];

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
    driftTier: -1,
    driftCount: 0,
    boostTimer: 0,
    boostTier: -1,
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

export function stepCar(car, input, dt, near) {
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
  const spd = Math.hypot(car.vx, car.vy);
  const steerAuthority = Math.min(1, spd / 120) * (fwd < -5 ? -0.6 : 1);
  const steerRate = 2.9 * spec.steer * (1 / (1 + spd / 620));
  car.angle += input.steer * steerRate * steerAuthority * dt;
  // A drifting car rotates faster — the tail is already out.
  if (car.drifting) car.angle += input.steer * 1.1 * dt;

  // --- Drift ---------------------------------------------------------------
  const wantDrift = input.drift && Math.abs(fwd) > 140 && Math.abs(input.steer) > 0.15;
  if (wantDrift && !car.drifting) {
    car.drifting = true;
    car.driftTime = 0;
    car.driftTier = -1;
    car.driftCount += 1;
    events |= EV_DRIFT_START;
  }
  if (car.drifting) {
    if (!wantDrift || Math.abs(fwd) < 90) {
      // Release: pay out the charge.
      if (car.driftTier >= 0) {
        car.boostTier = car.driftTier;
        car.boostTimer = DRIFT_TIERS[car.driftTier].boostTime;
      }
      car.drifting = false;
      car.driftTime = 0;
      car.driftTier = -1;
      events |= EV_DRIFT_END;
    } else {
      car.driftTime += dt;
      let tier = -1;
      for (let i = DRIFT_TIERS.length - 1; i >= 0; i -= 1) {
        if (car.driftTime >= DRIFT_TIERS[i].time) {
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
  const gripRate = car.drifting ? 1.4 : 7.5 * spec.grip;
  const keep = Math.exp(-gripRate * dt);
  const nf = f2;
  const nl = l2 * keep;
  car.vx = nfx * nf - nfy * nl;
  car.vy = nfy * nf + nfx * nl;

  // --- Drag and off-track --------------------------------------------------
  // A drift scrubs speed — the tyres are sliding, not rolling. That is the
  // trade: a long drift is slower through the bend, and the charge pays
  // it back as a boost on the exit.
  const drag = car.drifting ? 0.85 : (car.onTrack ? 0.12 : 0.55);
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
  if (near && near.dist > TRACK_HALF_WIDTH + 26) {
    const excess = near.dist - (TRACK_HALF_WIDTH + 26);
    // Push back toward the centreline and bleed speed.
    const dx = near.x - car.x;
    const dy = near.y - car.y;
    const len = Math.hypot(dx, dy) || 1;
    car.x += (dx / len) * excess;
    car.y += (dy / len) * excess;
    const dot = car.vx * (dx / len) + car.vy * (dy / len);
    if (dot < 0) {
      car.vx -= (dx / len) * dot * 1.4;
      car.vy -= (dy / len) * dot * 1.4;
    }
    car.vx *= 0.92;
    car.vy *= 0.92;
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
