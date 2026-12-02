// Ember Coast Circuit — the race itself.
// Pure simulation: no DOM, no canvas, no AudioContext here (audio is an
// injected object with no-op methods in headless tests). The renderer
// reads this state; main.js feeds it input.
//
// Screens: MENU -> COUNTDOWN -> RACE -> RESULTS, with PAUSED over RACE.
// The race is 3 laps against 5 AI rivals, with checkpoints that stop
// corner-cutting, a jump-start penalty, a rocket start, drift-charge
// boosts, and a WHAT HAPPENED report at the finish.
import { CARS, RIVALS, LAPS, STEP, KMH_PER_PX, TRACK_HALF_WIDTH } from './config.js';
import { TRACK, nearestOnTrack, sectorOf, raceProgress, SECTOR_COUNT } from './track.js';
import { createCar, stepCar, forwardSpeed, rearWheelPositions, DRIFT_TIERS, EV_DRIFT_START, EV_DRIFT_END, EV_SCRAPE, EV_OFFTRACK } from './car.js';
import { createAI, stepAI, autopilotInput, gridSlot } from './ai.js';

export const SCREEN_MENU = 'menu';
export const SCREEN_COUNTDOWN = 'countdown';
export const SCREEN_RACE = 'race';
export const SCREEN_PAUSED = 'paused';
export const SCREEN_RESULTS = 'results';

function mulberry32(seed) {
  let a = seed >>> 0;
  return () => {
    a |= 0;
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function fmtTime(sec) {
  if (!Number.isFinite(sec)) return '--:--.--';
  const m = Math.floor(sec / 60);
  const s = sec - m * 60;
  return `${m}:${s.toFixed(2).padStart(5, '0')}`;
}

export function createRace(seed, audio) {
  const rng = mulberry32(seed || 1);
  const race = {
    seed: seed || 1,
    rng,
    audio: audio || null,
    screen: SCREEN_MENU,
    selectedCar: 0,
    cars: [],
    player: null,
    particles: [],
    time: 0,
    countdownT: 0,
    countdownBeep: 3,
    raceTime: 0,
    penalty: 0,
    jumpStart: false,
    rocketArmed: false,
    rocketWindow: 0,
    rank: 6,
    messages: [],
    shake: 0,
    overtakes: 0,
    lastRank: 6,
    bestLap: null,
    bestLapEver: null,
    results: null,
    finishedCount: 0,
    pausedFrom: null,
    demoT: 0,
  };
  resetGrid(race);
  return race;
}

export function resetGrid(race) {
  const spec = CARS[race.selectedCar];
  race.cars = [];
  race.particles = [];
  race.time = 0;
  race.raceTime = 0;
  race.penalty = 0;
  race.jumpStart = false;
  race.rocketArmed = false;
  race.messages = [];
  race.shake = 0;
  race.overtakes = 0;
  race.lastRank = 6;
  race.bestLap = null;
  race.results = null;
  race.finishedCount = 0;

  // Grid order: rivals first, player last (6th). Every overtake is earned.
  const order = [...RIVALS];
  for (let i = 0; i < order.length; i += 1) {
    const slot = gridSlot(i);
    const ai = createAI(order[i], i);
    placeCar(race, ai, slot);
    race.cars.push(ai);
  }
  const slot = gridSlot(5);
  const player = createCar(spec, 0, 0, 0);
  player.isPlayer = true;
  placeCar(race, player, slot);
  race.player = player;
  race.cars.push(player);
  race.lastRank = 6;
}

function placeCar(race, car, slot) {
  car.x = slot.x;
  car.y = slot.y;
  car.angle = slot.angle;
  car.vx = 0;
  car.vy = 0;
  const near = nearestOnTrack(car.x, car.y, null, 0);
  car.trackIndex = near.index;
  car.trackCalls = 0;
  car.s = near.s;
  car.prevS = near.s;
  car.dist = near.dist;
  car.lateral = near.lateral;
  car.onTrack = near.onTrack;
  car.sector = sectorOf(near.s);
  car.lapsCompleted = 0;
  car.crossedStart = false;
  car.lapStartTime = 0;
  car.lapTimes = [];
  car.finishTime = null;
  car.finished = false;
  car.lineOffset = car.lineOffset ?? 0;
}

export function selectCar(race, index) {
  race.selectedCar = ((index % CARS.length) + CARS.length) % CARS.length;
  resetGrid(race);
}

export function startCountdown(race) {
  resetGrid(race);
  race.screen = SCREEN_COUNTDOWN;
  race.countdownT = 3.0;
  race.countdownBeep = 3;
  race.audio?.ensure?.();
  race.audio?.count?.(false);
}

function addMessage(race, text, sub, dur) {
  race.messages.push({ text, sub: sub || '', t: 0, dur: dur || 2.2 });
  if (race.messages.length > 3) race.messages.shift();
}

function spawnParticles(race, car, events, dt) {
  const speed = Math.hypot(car.vx, car.vy);
  const wheels = rearWheelPositions(car);
  const rng = race.rng;
  const push = (x, y, vx, vy, life, size, color, kind) => {
    if (race.particles.length > 500) return;
    race.particles.push({ x, y, vx, vy, life, max: life, size, color, kind });
  };
  if (car.drifting) {
    // Tyre smoke, always; sparks once the charge has a tier.
    for (const w of wheels) {
      if (rng() < 0.75) {
        push(w.x, w.y, (rng() - 0.5) * 40 - car.vx * 0.12, (rng() - 0.5) * 40 - car.vy * 0.12, 0.5 + rng() * 0.4, 5 + rng() * 7, '#cfd4d8', 'smoke');
      }
      if (car.driftTier >= 0 && rng() < 0.6) {
        const col = DRIFT_TIERS[car.driftTier].color;
        push(w.x, w.y, (rng() - 0.5) * 220, (rng() - 0.5) * 220, 0.25 + rng() * 0.25, 2 + rng() * 2.5, col, 'spark');
      }
    }
  }
  if (!car.onTrack && speed > 120) {
    for (const w of wheels) {
      if (rng() < 0.5) push(w.x, w.y, (rng() - 0.5) * 60, (rng() - 0.5) * 60, 0.4 + rng() * 0.3, 4 + rng() * 5, '#d9c08a', 'dust');
    }
  }
  if (events & EV_SCRAPE) {
    for (let i = 0; i < 10; i += 1) {
      push(car.x, car.y, (rng() - 0.5) * 320, (rng() - 0.5) * 320, 0.2 + rng() * 0.3, 1.5 + rng() * 2, '#ffb347', 'spark');
    }
  }
}

function updateCarProgress(race, car) {
  const near = nearestOnTrack(car.x, car.y, car.trackIndex, car.trackCalls);
  car.trackIndex = near.index;
  car.trackCalls += 1;
  const prevS = car.prevS;
  const newS = near.s;
  car.s = newS;
  car.dist = near.dist;
  car.lateral = near.lateral;
  car.onTrack = near.onTrack;
  car.prevS = newS;

  // Start-line crossing: s wraps from near the end to near the start.
  const wrapped = prevS > TRACK.length - 120 && newS < 120;
  if (wrapped) {
    if (!car.crossedStart) {
      car.crossedStart = true;
      car.lapStartTime = race.raceTime;
      car.sector = 0;
    } else if (car.sector === SECTOR_COUNT - 1) {
      car.lapsCompleted += 1;
      const lapTime = race.raceTime - car.lapStartTime;
      car.lapTimes.push(lapTime);
      car.lapStartTime = race.raceTime;
      car.sector = 0;
      if (car.isPlayer) {
        if (!race.bestLap || lapTime < race.bestLap) race.bestLap = lapTime;
        race.audio?.lap?.();
        if (car.lapsCompleted === LAPS) {
          finishPlayer(race);
        } else if (car.lapsCompleted === LAPS - 1) {
          addMessage(race, 'FINAL LAP', `Best ${fmtTime(race.bestLap)}`, 2.4);
        } else {
          addMessage(race, `LAP ${car.lapsCompleted + 1}`, fmtTime(lapTime), 2.0);
        }
      }
      if (car.lapsCompleted === LAPS && !car.finished) {
        car.finished = true;
        car.finishTime = race.raceTime;
        race.finishedCount += 1;
      }
    }
  }
  // Sectors advance only in order — cutting a corner buys nothing.
  const ns = sectorOf(newS);
  if (ns === (car.sector + 1) % SECTOR_COUNT) car.sector = ns;
  return near;
}

// Simple circle repulsion so cars cannot stack inside each other.
function separateCars(race) {
  const cars = race.cars;
  for (let i = 0; i < cars.length; i += 1) {
    for (let j = i + 1; j < cars.length; j += 1) {
      const a = cars[i];
      const b = cars[j];
      const dx = b.x - a.x;
      const dy = b.y - a.y;
      const d = Math.hypot(dx, dy);
      if (d > 0.01 && d < 36) {
        const push = (36 - d) / 2;
        const nx = dx / d;
        const ny = dy / d;
        a.x -= nx * push;
        a.y -= ny * push;
        b.x += nx * push;
        b.y += ny * push;
      }
    }
  }
}

function rankCars(race) {
  const scored = race.cars.map((c) => ({ car: c, prog: raceProgress(c.lapsCompleted, c.s) }));
  scored.sort((a, b) => b.prog - a.prog);
  return scored;
}

function finishPlayer(race) {
  if (race.results) return; // already settled (called from lap crossing)
  const player = race.player;
  player.finished = true;
  player.finishTime = race.raceTime + race.penalty;
  race.finishedCount += 1;
  const standings = rankCars(race);
  const position = standings.findIndex((s) => s.car.isPlayer) + 1;
  const topKmh = Math.round(player.topSpeed * KMH_PER_PX);
  race.results = {
    position,
    total: player.finishTime,
    totalText: fmtTime(player.finishTime),
    penalty: race.penalty,
    lapTimes: player.lapTimes.map(fmtTime),
    bestLap: race.bestLap,
    bestLapText: fmtTime(race.bestLap),
    topSpeedKmh: topKmh,
    drifts: player.driftCount,
    offTrack: player.offTrackCount,
    scrapes: player.scrapeCount,
    overtakes: race.overtakes,
    standings: standings.map((s, i) => ({
      pos: i + 1,
      name: s.car.isPlayer ? 'YOU' : s.car.rival.name,
      color: s.car.spec.color,
      time: s.car.finished ? fmtTime(s.car.finishTime) : `+${Math.max(0, (raceProgress(race.player.lapsCompleted, race.player.s) - s.prog) / 500).toFixed(1)}s`,
      isPlayer: !!s.car.isPlayer,
    })),
  };
  race.screen = SCREEN_RESULTS;
  race.audio?.finish?.();
  race.audio?.engine?.(0, false);
}

// One fixed step of the race. `input` is the player's drive input;
// `pressedThrottle` is true on the frame the throttle key went down
// (used for the jump-start / rocket-start judgements).
export function stepRace(race, input, pressedThrottle) {
  race.time += STEP;
  if (race.screen === SCREEN_MENU) {
    race.demoT += STEP;
    return;
  }
  if (race.screen === SCREEN_PAUSED || race.screen === SCREEN_RESULTS) return;

  if (race.screen === SCREEN_COUNTDOWN) {
    const prev = race.countdownT;
    race.countdownT -= STEP;
    const light = Math.ceil(Math.max(0, race.countdownT));
    if (light < race.countdownBeep && light > 0) {
      race.countdownBeep = light;
      race.audio?.count?.(false);
    }
    // Jump start: throttle pressed while the lights are still red.
    if (pressedThrottle && race.countdownT > 0) {
      race.jumpStart = true;
      race.penalty += 3;
      addMessage(race, 'JUMP START!', 'Penalty +3.0s — wait for green', 2.6);
    }
    if (prev > 0 && race.countdownT <= 0) {
      race.screen = SCREEN_RACE;
      race.audio?.count?.(true);
      // Rocket start: throttle pressed in the first 0.25 s after green.
      race.rocketArmed = true;
      race.rocketWindow = 0.25;
      if (race.jumpStart) addMessage(race, 'GO!', 'Penalty +3.0s stands', 1.6);
    }
    return;
  }

  // RACE
  race.raceTime += STEP;
  if (race.rocketWindow > 0) {
    race.rocketWindow -= STEP;
    if (pressedThrottle && !race.jumpStart) {
      race.player.boostTier = 0;
      race.player.boostTimer = 1.2;
      race.audio?.boost?.();
      addMessage(race, 'ROCKET START!', 'Perfect launch', 1.8);
      race.rocketWindow = 0;
    }
  }

  const player = race.player;
  const playerProg = raceProgress(player.lapsCompleted, player.s);

  // Player.
  const pNear = nearestOnTrack(player.x, player.y, player.trackIndex, player.trackCalls);
  player.trackIndex = pNear.index;
  player.trackCalls += 1;
  const pEvents = stepCar(player, input, STEP, pNear);
  if (pEvents & EV_DRIFT_START) race.audio?.driftStart?.();
  if (pEvents & EV_DRIFT_END && player.boostTimer > 0) {
    race.audio?.boost?.();
    const tier = DRIFT_TIERS[player.boostTier];
    addMessage(race, `DRIFT BOOST ${tier.name}`, `+${tier.boost.toFixed(1)}x acceleration`, 1.4);
  }
  if (pEvents & EV_SCRAPE) {
    race.audio?.scrape?.();
    race.shake = Math.max(race.shake, 7);
  }
  spawnParticles(race, player, pEvents, STEP);

  // AI.
  for (const car of race.cars) {
    if (car.isPlayer) continue;
    const myProg = raceProgress(car.lapsCompleted, car.s);
    const near = nearestOnTrack(car.x, car.y, car.trackIndex, car.trackCalls);
    car.trackIndex = near.index;
    car.trackCalls += 1;
    const events = stepAI(car, near, playerProg, myProg, STEP);
    if (events & EV_SCRAPE) race.shake = Math.max(race.shake, 3);
    spawnParticles(race, car, events, STEP);
  }

  separateCars(race);

  // Progress, laps, sectors.
  for (const car of race.cars) updateCarProgress(race, car);

  // Positions and overtakes.
  const standings = rankCars(race);
  const rank = standings.findIndex((s) => s.car.isPlayer) + 1;
  if (rank < race.lastRank) race.overtakes += race.lastRank - rank;
  race.lastRank = rank;
  race.rank = rank;

  // Particles.
  for (let i = race.particles.length - 1; i >= 0; i -= 1) {
    const p = race.particles[i];
    p.life -= STEP;
    if (p.life <= 0) {
      race.particles.splice(i, 1);
      continue;
    }
    p.x += p.vx * STEP;
    p.y += p.vy * STEP;
    p.vx *= 0.98;
    p.vy *= 0.98;
  }
  if (race.shake > 0) race.shake = Math.max(0, race.shake - STEP * 22);

  // Messages.
  for (let i = race.messages.length - 1; i >= 0; i -= 1) {
    const m = race.messages[i];
    m.t += STEP;
    if (m.t > m.dur) race.messages.splice(i, 1);
  }

  // Engine sound follows the player's speed.
  const spd01 = Math.min(1, Math.hypot(player.vx, player.vy) / player.spec.topSpeed);
  race.audio?.engine?.(spd01, true);

  // If every AI finished before the player (should not happen with the
  // rubber band), the race still ends on the player's line.
  if (race.screen === SCREEN_RACE && player.finished) finishPlayer(race);
}

export function togglePause(race) {
  if (race.screen === SCREEN_RACE) {
    race.screen = SCREEN_PAUSED;
    race.audio?.engine?.(0, false);
  } else if (race.screen === SCREEN_PAUSED) {
    race.screen = SCREEN_RACE;
  }
}

export { fmtTime, TRACK };
