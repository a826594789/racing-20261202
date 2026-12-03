// AI rivals and the autopilot.
// Both drive the same way: pure pursuit of a lookahead point on the
// centreline, braking for the curvature ahead, drifting the hairpin when
// their pace allows. The only difference is intent — the autopilot is the
// player's stand-in for screenshots and balance tests, the AI adds
// rubber-banding so the field stays close all race.
//
// Rubber band (v3, three rules — the band is never visible):
//  - smooth: the band moves at most 1% per second, never jumps;
//  - time-gap, not position: only an AI more than 3 s behind the player
//    gets help, scaled to the gap, capped at +12%;
//  - it gives back: once the player is back inside the group the help
//    holds 0.5 s, then decays at the same 1%/s;
//  - a leading AI is never slowed down — a clean fastest lap can win.
// The results report never mentions the band.
import { createCar, stepCar } from './car.js';
import { pointAt, tangentAt, maxCurvatureAhead, inOvertakeWindow, curvatureAt } from './track.js';

// One second of race progress is ~500 px at racing speed; the band works
// in seconds of gap, not in positions.
const PX_PER_SECOND = 500;
const BAND_MAX = 0.12;
const BAND_RATE = 0.01; // max band change per second (1%/s)
const BAND_GAP_SECONDS = 3;
const BAND_HOLD_SECONDS = 0.5;

// Target band for an AI `gapSeconds` behind the player (positive = behind).
export function bandTarget(gapSeconds) {
  if (gapSeconds <= BAND_GAP_SECONDS) return 1;
  return Math.min(1 + BAND_MAX, 1 + (gapSeconds - BAND_GAP_SECONDS) * 0.02);
}

// Smooth a band value toward its target: at most BAND_RATE per second.
export function smoothBand(current, target, dt) {
  const step = BAND_RATE * dt;
  if (target > current) return Math.min(target, current + step);
  if (target < current) return Math.max(target, current - step);
  return current;
}

export function createAI(rival, gridIndex) {
  const spec = {
    id: rival.name.toLowerCase(),
    name: rival.name,
    color: rival.color,
    dark: rival.color,
    accent: '#ffffff',
    number: rival.number,
    topSpeed: 520 * rival.pace,
    accel: 360,
    brake: 620,
    grip: 1.0,
    steer: 1.0,
    shape: 'coupe',
  };
  const car = createCar(spec, 0, 0, 0);
  car.rival = rival;
  car.gridIndex = gridIndex;
  car.lineOffset = ((gridIndex * 37) % 61) - 30;
  car.baseLineOffset = car.lineOffset;
  car.skill = rival.pace;
  car.band = 1; // smoothed rubber-band multiplier, starts at no help
  car.bandHold = 0; // seconds left of the 0.5 s hold after rejoining the group
  return car;
}

// Corner speed from curvature: v = sqrt(a_lat / |k|), capped to the car's
// top speed. The budget (700) is measured from what the physics actually
// carries — a drift-assisted line through the tightest bend holds ~190
// px/s — not a textbook number. A tight bend still forces a real slow-down.
function cornerSpeed(curv, topSpeed) {
  if (curv < 0.0004) return topSpeed;
  return Math.min(topSpeed, Math.sqrt(700 / curv));
}

// The driving brain, given the car's current nearest-track reading.
// `target` is the race progress (lap * length + s) of the car to chase —
// for AI that is the player's progress, which makes the rubber band; for
// the autopilot it is null (no band). `dt` is the fixed step, needed so
// the band can move at most 1% per second. Returns
// { throttle, brake, steer, drift }.
export function drive(car, near, targetProgress, myProgress, dt) {
  const speed = Math.hypot(car.vx, car.vy);
  const lookAhead = 70 + speed * 0.42;
  const aim = pointAt(near.s + lookAhead);
  // Overtaking window (P1-1): when the player is right behind (within
  // ~0.5 s) in a widened window, the AI takes the outside line, leaving
  // the inside open for the player. It is a reactive yield, not a
  // permanent handicap: measured 2026-12-03, an unconditional outside
  // line cost the AI ~0.4 s a race and handed the player free passes.
  let lineTarget = car.baseLineOffset ?? car.lineOffset;
  if (targetProgress !== null && inOvertakeWindow(near.s)) {
    const gapPx = targetProgress - myProgress;
    if (gapPx > 0 && gapPx < 250) {
      const curv = curvatureAt(near.s);
      lineTarget = (curv >= 0 ? -1 : 1) * 28;
    }
  }
  car.lineOffset += (lineTarget - car.lineOffset) * 0.04;
  // Each car holds its own line through the corner.
  const tan = tangentAt(near.s + lookAhead);
  const px = -tan.y;
  const py = tan.x;
  const tx = aim.x + px * car.lineOffset;
  const ty = aim.y + py * car.lineOffset;

  const wantAngle = Math.atan2(ty - car.y, tx - car.x);
  let angleErr = wantAngle - car.angle;
  while (angleErr > Math.PI) angleErr -= Math.PI * 2;
  while (angleErr < -Math.PI) angleErr += Math.PI * 2;
  const steer = Math.max(-1, Math.min(1, angleErr * 2.2));

  // How fast may the car go here? The worst bend in the next 260 px.
  const ahead = maxCurvatureAhead(near.s, 260);
  let targetSpeed = cornerSpeed(ahead.max, car.spec.topSpeed);
  // Ease off earlier for a bend that is close.
  if (ahead.at < 120 && ahead.max > 0.0012) targetSpeed = Math.min(targetSpeed, cornerSpeed(ahead.max, car.spec.topSpeed) * 0.92);

  // Rubber band: chase the target's progress, in seconds of gap.
  // Only a trailing AI (more than 3 s back) gets help; a leading AI is
  // never slowed. The band slews at most 1% per second and, once the
  // player is back in the group, holds 0.5 s before decaying.
  if (targetProgress !== null) {
    const gapSeconds = (targetProgress - myProgress) / PX_PER_SECOND;
    const step = dt || 1 / 60;
    if (gapSeconds > BAND_GAP_SECONDS) {
      car.bandHold = BAND_HOLD_SECONDS;
      car.band = smoothBand(car.band ?? 1, bandTarget(gapSeconds), step);
    } else if ((car.bandHold ?? 0) > 0) {
      car.bandHold -= step;
    } else {
      car.band = smoothBand(car.band ?? 1, 1, step);
    }
    targetSpeed *= car.band ?? 1;
  }

  const throttle = speed < targetSpeed;
  // Brake late: only the bends inside the next 150 px count — 90 px for
  // a hard bend, so the car arrives fast enough to drift instead of
  // crawling in. The drift is the faster line through the hairpin: the
  // tail steps out, the car rotates harder than grip alone allows, and
  // the charge pays out as a boost on the exit.
  const hardBend = ahead.max > 0.006;
  const close = maxCurvatureAhead(near.s, hardBend ? 90 : 150);

  // Drift the hairpin: a hard bend close ahead while speed is still high.
  const drift = hardBend && speed > 160 && Math.abs(angleErr) > 0.15 && ahead.at < 220;
  // Never brake mid-drift: the slide itself scrubs the speed, and braking
  // would kill the charge before it pays out.
  const brake = !drift && speed > targetSpeed * 1.08 && close.max > 0.0006;

  return { throttle, brake, steer, drift };
}

// Step one AI car for one fixed step. `playerProgress` is the player's
// race progress; `myProgress` the AI's own. `near` is its nearest-track
// reading, already computed by the caller.
export function stepAI(car, near, playerProgress, myProgress, dt, riskCtx) {
  const input = drive(car, near, playerProgress, myProgress, dt);
  return stepCar(car, input, dt, near, riskCtx);
}

// The autopilot: drives the player's car with the same brain, no
// rubber band, a touch faster than the best AI so a clean race wins.
export function autopilotInput(car, near) {
  return drive(car, near, null, 0);
}

// Place cars on the grid: two abreast, 46 px apart, 70 px between rows,
// facing east along the start straight. The player starts last — every
// overtake in the race is earned.
export function gridSlot(index) {
  const row = Math.floor(index / 2);
  const col = index % 2;
  const start = pointAt(0);
  const tan = tangentAt(0);
  const px = -tan.y;
  const py = tan.x;
  const back = row * 70 + 10;
  const side = (col === 0 ? -1 : 1) * 26;
  return {
    x: start.x - tan.x * back + px * side,
    y: start.y - tan.y * back + py * side,
    angle: Math.atan2(tan.y, tan.x),
  };
}
