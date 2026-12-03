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
import { TRACK, nearestOnTrack, sectorOf, raceProgress, SECTOR_COUNT, CORNERS, CORNER_SECTORS } from './track.js';
import { createCar, stepCar, forwardSpeed, rearWheelPositions, DRIFT_TIERS, EV_DRIFT_START, EV_DRIFT_END, EV_SCRAPE, EV_OFFTRACK } from './car.js';
import { createAI, stepAI, autopilotInput, gridSlot } from './ai.js';

// --- Draft picks (P1-3): one binary build choice per lap, gain + cost,
// both quantified. Offered when the player completes lap 1 or 2; the
// player has 3 s of race time to press 1 or 2, then it lapses (no pick).
// Picked cards are listed in the results report.
export const DRAFT_POOL = [
  { id: 'top', name: '极速 +5%', desc: '+5% 极速，但漂移充能慢 10%', apply: (s) => { s.topSpeed *= 1.05; s.chargeRate *= 0.9; } },
  { id: 'charge', name: '充能 +15%', desc: '漂移充能快 15%，但刹车弱 10%', apply: (s) => { s.chargeRate *= 1.15; s.brake *= 0.9; } },
  { id: 'grip', name: '抓地 +10%', desc: '抓地 +10%，但极速 -3%', apply: (s) => { s.grip *= 1.1; s.topSpeed *= 0.97; } },
  { id: 'brake', name: '刹车 +12%', desc: '刹车强 12%，但加速慢 5%', apply: (s) => { s.brake *= 1.12; s.accel *= 0.95; } },
  { id: 'accel', name: '起步 +8%', desc: '加速 +8%，但漂移中更滑', apply: (s) => { s.accel *= 1.08; s.driftStability *= 0.9; } },
  { id: 'steady', name: '稳如磐石', desc: '漂移中更稳 15%，但极速 -2%', apply: (s) => { s.driftStability *= 1.15; s.topSpeed *= 0.98; } },
  { id: 'flow', name: '走线 +10%', desc: '漂移充能快 10%，但抓地弱 5%', apply: (s) => { s.chargeRate *= 1.1; s.grip *= 0.95; } },
  { id: 'light', name: '轻量化', desc: '加速 +5%，但刹车弱 5%', apply: (s) => { s.accel *= 1.05; s.brake *= 0.95; } },
];

// Target total for the race (P1-4): 98% of the best total ever, i.e. three
// laps at 98% of the best lap ever. Null until a best lap exists.
export function targetTotalFor(race) {
  if (!race.bestLapEver) return null;
  return race.bestLapEver * LAPS * 0.98;
}

// Medal thresholds for a lap (P1-2), from the best lap ever before this race.
export function medalThresholds(bestLapEver) {
  if (!bestLapEver) return null;
  return { gold: bestLapEver * 0.95, silver: bestLapEver, bronze: bestLapEver * 1.05 };
}

// Ghost position at lap-elapsed time t (seconds): linear interpolation
// over the recorded best-lap samples. Returns { x, y, angle, s } or null.
export function ghostAt(ghost, t) {
  if (!ghost || !ghost.samples || ghost.samples.length < 2) return null;
  const ss = ghost.samples;
  if (t <= ss[0].t) return ss[0];
  if (t >= ss[ss.length - 1].t) return ss[ss.length - 1];
  let lo = 0;
  let hi = ss.length - 1;
  while (hi - lo > 1) {
    const mid = (lo + hi) >> 1;
    if (ss[mid].t <= t) lo = mid;
    else hi = mid;
  }
  const a = ss[lo];
  const b = ss[hi];
  const f = (t - a.t) / (b.t - a.t || 1);
  return {
    x: a.x + (b.x - a.x) * f,
    y: a.y + (b.y - a.y) * f,
    angle: a.angle + (b.angle - a.angle) * f,
    s: a.s + (b.s - a.s) * f,
  };
}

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
    overtaken: 0,
    lastRank: 6,
    bestLap: null,
    bestLapIndex: -1,
    bestLapEver: null,
    prevBestLapEver: null, // best lap ever BEFORE this race (medals/targets)
    results: null,
    finishedCount: 0,
    pausedFrom: null,
    demoT: 0,
    // Per-sector timing (player, this race): currentLapSectors[sector] is
    // the seconds spent in that sector on the lap in progress;
    // sectorTimesByLap[lap][sector] keeps finished laps.
    currentLapSectors: new Array(SECTOR_COUNT).fill(null),
    sectorTimesByLap: [],
    sectorStartTime: 0,
    // Ghost (P1-2): samples of the player's current lap, every 0.1 s.
    ghostSamples: [],
    ghostTick: 0,
    bestLapGhost: null, // { lapTime, samples } — saved when a lap is a best
    ghostToSave: null, // set when this race produced a new best-lap ghost
    ghost: null, // loaded best-lap ghost to race against (set by main.js)
    // Draft picks (P1-3).
    draft: null, // { options: [card, card], expiresAt: raceTime }
    draftPicks: [],
  };
  resetGrid(race);
  return race;
}

export function resetGrid(race) {
  // Per-race spec copy: draft picks mutate the player's spec, never the
  // shared CARS table.
  const spec = { ...CARS[race.selectedCar] };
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
  race.overtaken = 0;
  race.lastRank = 6;
  race.bestLap = null;
  race.bestLapIndex = -1;
  race.results = null;
  race.finishedCount = 0;
  race.currentLapSectors = new Array(SECTOR_COUNT).fill(null);
  race.sectorTimesByLap = [];
  race.sectorStartTime = 0;
  race.ghostSamples = [];
  race.ghostTick = 0;
  race.bestLapGhost = null;
  race.ghostToSave = null;
  race.draft = null;
  race.draftPicks = [];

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
  race.prevBestLapEver = race.bestLapEver || null;
  race.screen = SCREEN_COUNTDOWN;
  race.countdownT = 3.0;
  race.countdownBeep = 3;
  race.audio?.ensure?.();
  race.audio?.count?.(false);
}

// Instant restart (P2-2): back on the grid and racing in under 0.3 s —
// no menu, no black screen, no countdown. The 3-2-1 lights stay for a
// fresh start from the menu / Enter; R is the cheap retry.
export function quickRestart(race) {
  resetGrid(race);
  race.prevBestLapEver = race.bestLapEver || null;
  race.screen = SCREEN_RACE;
  race.raceTime = 0;
  race.audio?.ensure?.();
}

// Pick a draft card (1 or 2) while an offer is live.
export function pickDraft(race, index) {
  if (!race.draft || race.screen !== SCREEN_RACE) return false;
  const card = race.draft.options[index];
  if (!card) return false;
  card.apply(race.player.spec);
  race.draftPicks.push(card);
  race.draft = null;
  addMessage(race, `已选：${card.name}`, card.desc, 2.0);
  return true;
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
    // Tyre smoke, always — doubled in v3 (P0-5 speed feel); sparks once
    // the charge has a tier; purple tier leaves a purple spark trail.
    for (const w of wheels) {
      const puffs = car.driftTier >= 0 ? 2 : 1;
      for (let k = 0; k < puffs; k += 1) {
        if (rng() < 0.75) {
          push(w.x, w.y, (rng() - 0.5) * 40 - car.vx * 0.12, (rng() - 0.5) * 40 - car.vy * 0.12, 0.5 + rng() * 0.4, 5 + rng() * 7, '#cfd4d8', 'smoke');
        }
      }
      if (car.driftTier >= 0 && rng() < 0.6) {
        const col = DRIFT_TIERS[car.driftTier].color;
        push(w.x, w.y, (rng() - 0.5) * 220, (rng() - 0.5) * 220, 0.25 + rng() * 0.25, 2 + rng() * 2.5, col, 'spark');
      }
      if (car.driftTier === 2 && rng() < 0.5) {
        push(w.x - car.vx * 0.03, w.y - car.vy * 0.03, -car.vx * 0.05, -car.vy * 0.05, 0.4 + rng() * 0.3, 2 + rng() * 2, '#c084fc', 'spark');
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
      if (car.isPlayer) {
        race.sectorStartTime = race.raceTime;
        race.currentLapSectors = new Array(SECTOR_COUNT).fill(null);
        race.ghostSamples = [];
      }
    } else if (car.sector === SECTOR_COUNT - 1) {
      car.lapsCompleted += 1;
      const lapTime = race.raceTime - car.lapStartTime;
      car.lapTimes.push(lapTime);
      car.lapStartTime = race.raceTime;
      car.sector = 0;
      if (car.isPlayer) {
        // Close the last sector of the lap, then file the lap's sectors.
        if (race.currentLapSectors) {
          race.currentLapSectors[SECTOR_COUNT - 1] = race.raceTime - race.sectorStartTime;
          race.sectorTimesByLap.push(race.currentLapSectors.slice());
        }
        race.currentLapSectors = new Array(SECTOR_COUNT).fill(null);
        race.sectorStartTime = race.raceTime;
        const isBest = !race.bestLap || lapTime < race.bestLap;
        if (isBest) {
          race.bestLap = lapTime;
          race.bestLapIndex = car.lapTimes.length - 1;
          // This lap's ghost is the new best: keep it to race against.
          race.bestLapGhost = { lapTime, samples: race.ghostSamples.slice() };
          race.ghostToSave = race.bestLapGhost;
        }
        race.ghostSamples = [];
        race.audio?.lap?.();
        if (car.lapsCompleted === LAPS) {
          finishPlayer(race);
        } else {
          // Draft offer (P1-3): two cards, 3 s to choose, then it lapses.
          const pool = [...DRAFT_POOL];
          const pick = [];
          for (let k = 0; k < 2; k += 1) {
            const idx = Math.floor(race.rng() * pool.length);
            pick.push(pool.splice(idx, 1)[0]);
          }
          race.draft = { options: pick, expiresAt: race.raceTime + 3 };
          if (car.lapsCompleted === LAPS - 1) {
            addMessage(race, 'FINAL LAP', `Best ${fmtTime(race.bestLap)}`, 2.4);
          } else {
            addMessage(race, `LAP ${car.lapsCompleted + 1}`, fmtTime(lapTime), 2.0);
          }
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
  if (ns === (car.sector + 1) % SECTOR_COUNT) {
    if (car.isPlayer && car.crossedStart) {
      // File the sector just finished, start the clock on the next one.
      race.currentLapSectors[car.sector] = race.raceTime - race.sectorStartTime;
      race.sectorStartTime = race.raceTime;
    }
    car.sector = ns;
  }
  return near;
}

// Soft contact (P1-1 / Micro Machines): cars can lean on each other in a
// fight for the inside line. A light push apart plus a small exchange of
// speed along the contact normal — enough to feel, never a hard stop.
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
        // Exchange a little speed along the normal: the faster car loses
        // a touch, the slower gains it — a nudge, not a penalty.
        const relVx = b.vx - a.vx;
        const relVy = b.vy - a.vy;
        const relN = relVx * nx + relVy * ny;
        if (relN < 0) {
          const swap = -relN * 0.18;
          a.vx -= nx * swap;
          a.vy -= ny * swap;
          b.vx += nx * swap;
          b.vy += ny * swap;
        }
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
  // Per-corner times from the best lap's sectors (P0-6): the slowest
  // corner is flagged, and its tip is the report's one actionable line.
  const bestSectors = race.bestLapIndex >= 0
    ? race.sectorTimesByLap[race.bestLapIndex]
    : race.sectorTimesByLap[race.sectorTimesByLap.length - 1];
  const cornerTimes = CORNERS.map((c) => {
    const secs = CORNER_SECTORS[c.id] || [];
    let t = null;
    if (bestSectors) {
      let sum = 0;
      let ok = true;
      for (const sIdx of secs) {
        if (bestSectors[sIdx] == null) { ok = false; break; }
        sum += bestSectors[sIdx];
      }
      if (ok) t = sum;
    }
    return { id: c.id, name: c.name, time: t, tip: c.tip };
  });
  const timed = cornerTimes.filter((c) => c.time != null);
  const slowest = timed.length ? timed.reduce((a, b) => (b.time > a.time ? b : a)) : null;
  const fastest = timed.length ? timed.reduce((a, b) => (b.time < a.time ? b : a)) : null;
  if (slowest) slowest.slowest = true;
  // What cost time, in plain numbers (P0-6). Off-track time is measured
  // (seconds actually spent on grass); scrapes and being passed are counts.
  const losses = [];
  if (player.offTrackCount > 0) {
    losses.push(`出界 ${player.offTrackCount} 次，草地耗时 ${player.offTrackTime.toFixed(1)} 秒`);
  }
  if (player.scrapeCount > 0) losses.push(`刮擦护栏 ${player.scrapeCount} 次`);
  if (race.overtaken > 0) losses.push(`被超 ${race.overtaken} 次`);
  if (slowest && fastest && slowest !== fastest) {
    losses.push(`最慢弯 ${slowest.name} ${slowest.time.toFixed(2)} 秒，比最快弯多 ${(slowest.time - fastest.time).toFixed(2)} 秒`);
  }
  if (losses.length === 0) losses.push('没有明显失误 — 干净的三圈');
  const tip = slowest ? slowest.tip : '下一圈：发夹弯提前 0.3 秒松油门';
  // Medals + the one reachable next goal (P1-2 / growth hook): thresholds
  // come from the best lap ever BEFORE this race, so the goal is earned,
  // never handed out.
  const medals = medalThresholds(race.prevBestLapEver);
  let medal = null;
  let hook = null;
  if (medals && race.bestLap) {
    if (race.bestLap <= medals.gold) medal = 'GOLD';
    else if (race.bestLap <= medals.silver) medal = 'SILVER';
    else if (race.bestLap <= medals.bronze) medal = 'BRONZE';
    if (!medal) {
      hook = `你离铜牌只差 ${Math.max(0.1, race.bestLap - medals.bronze).toFixed(1)} 秒`;
    } else if (medal === 'BRONZE') {
      hook = `你离银牌只差 ${Math.max(0.1, race.bestLap - medals.silver).toFixed(1)} 秒`;
    } else if (medal === 'SILVER') {
      hook = `你离金牌只差 ${Math.max(0.1, race.bestLap - medals.gold).toFixed(1)} 秒`;
    } else {
      hook = '金牌已拿下 — 下一目标：守住它，再快 0.5 秒';
    }
  } else if (race.bestLap) {
    hook = race.bestLap > 14
      ? '下一目标：把最佳单圈跑进 14.00 秒'
      : '下一目标：拿下第 1 名';
  }
  const target = targetTotalFor(race);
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
    overtaken: race.overtaken,
    offTrackTime: player.offTrackTime,
    driftScore: player.driftScoreTotal,
    driftScored: player.driftScoredCount,
    driftLongest: player.driftLongest,
    driftLongestPoints: player.driftLongestPoints,
    burnoutChains: player.burnoutChains,
    cornerTimes: cornerTimes.map((c) => ({
      id: c.id, name: c.name, time: c.time, slowest: !!c.slowest,
    })),
    losses,
    tip,
    hook,
    medal,
    medals,
    draftPicks: race.draftPicks.map((c) => ({ name: c.name, desc: c.desc })),
    target,
    targetBeaten: target != null ? player.finishTime <= target : false,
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
  // A draft offer lapses 3 s after it appears (default: no pick).
  if (race.draft && race.raceTime > race.draft.expiresAt) race.draft = null;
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

  // Near-miss risk (P0-2): a genuine side-by-side pass — another car
  // within 80 px of progress while closing on it — pays the 1.3x pass
  // bonus. Merely sitting in a bunched field does not count: the flag
  // has to mean a pass is happening, or every drift would charge 1.3x
  // for free (measured 2026-12-03: proximity alone fired on 100% of
  // autopilot drift steps).
  function nearMissFor(car) {
    const myProg = raceProgress(car.lapsCompleted, car.s);
    const mySpd = Math.hypot(car.vx, car.vy);
    for (const other of race.cars) {
      if (other === car) continue;
      const oProg = raceProgress(other.lapsCompleted, other.s);
      const oSpd = Math.hypot(other.vx, other.vy);
      if (Math.abs(oProg - myProg) < 80 && Math.abs(mySpd - oSpd) > 25) return true;
    }
    return false;
  }

  // Player.
  const pNear = nearestOnTrack(player.x, player.y, player.trackIndex, player.trackCalls);
  player.trackIndex = pNear.index;
  player.trackCalls += 1;
  const pEvents = stepCar(player, input, STEP, pNear, { nearMiss: nearMissFor(player) });
  if (pEvents & EV_DRIFT_START) race.audio?.driftStart?.();
  if (pEvents & EV_DRIFT_END && player.boostTimer > 0) {
    race.audio?.boost?.();
    const tier = DRIFT_TIERS[player.boostTier];
    addMessage(race, `DRIFT BOOST ${tier.name}`, `+${tier.boost.toFixed(1)}x acceleration`, 1.4);
    // Boost kick: a short 0.15 s shake so the payout is felt, not just seen.
    race.shake = Math.max(race.shake, 5);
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
    const events = stepAI(car, near, playerProg, myProg, STEP, { nearMiss: nearMissFor(car) });
    if (events & EV_SCRAPE) race.shake = Math.max(race.shake, 3);
    spawnParticles(race, car, events, STEP);
  }

  separateCars(race);

  // Ghost sampling (P1-2): the player's line, every 0.1 s of the lap in
  // progress. Filed as the best-lap ghost when the lap turns out fastest.
  race.ghostTick += 1;
  if (race.ghostTick % 6 === 0 && player.crossedStart) {
    race.ghostSamples.push({
      t: race.raceTime - player.lapStartTime,
      s: player.s,
      x: player.x,
      y: player.y,
      angle: player.angle,
    });
  }

  // Progress, laps, sectors.
  for (const car of race.cars) updateCarProgress(race, car);

  // Positions and overtakes.
  const standings = rankCars(race);
  const rank = standings.findIndex((s) => s.car.isPlayer) + 1;
  if (rank < race.lastRank) race.overtakes += race.lastRank - rank;
  if (rank > race.lastRank) race.overtaken += rank - race.lastRank;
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
