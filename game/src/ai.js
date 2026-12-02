// AI rivals and the autopilot.
// Both drive the same way: pure pursuit of a lookahead point on the
// centreline, braking for the curvature ahead, drifting the hairpin when
// their pace allows. The only difference is intent — the autopilot is the
// player's stand-in for screenshots and balance tests, the AI adds
// rubber-banding so the field stays close all race.
//
// Rubber band: an AI's target speed is scaled by how far it is behind or
// ahead of the player in race progress, clamped to +/-12%. The field
// never runs away and never falls a lap behind.
import { createCar, stepCar } from './car.js';
import { pointAt, tangentAt, maxCurvatureAhead } from './track.js';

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
  car.skill = rival.pace;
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
// the autopilot it is null (no band). Returns { throttle, brake, steer, drift }.
export function drive(car, near, targetProgress, myProgress) {
  const speed = Math.hypot(car.vx, car.vy);
  const lookAhead = 70 + speed * 0.42;
  const aim = pointAt(near.s + lookAhead);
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

  // Rubber band: chase the target's progress.
  if (targetProgress !== null) {
    const gap = targetProgress - myProgress;
    const band = Math.max(0.88, Math.min(1.12, 1 + gap * 0.000045));
    targetSpeed *= band;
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
export function stepAI(car, near, playerProgress, myProgress, dt) {
  const input = drive(car, near, playerProgress, myProgress);
  return stepCar(car, input, dt, near);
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
