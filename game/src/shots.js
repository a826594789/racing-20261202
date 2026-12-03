// Deterministic screenshot scenes behind ?shot=start|drift|finish|report.
// Each one plays the real rules forward from a fresh race, steered by the
// same autopilot that drives the balance tests, so the frame is what a
// real game looks like and the same seed always gives the same frame.
import { STEP } from './config.js';
import { TRACK, nearestOnTrack } from './track.js';
import { autopilotInput } from './ai.js';
import { selectCar, startCountdown, stepRace, SCREEN_COUNTDOWN, SCREEN_RACE, SCREEN_RESULTS } from './game.js';

// Step the whole race one fixed step with the autopilot driving the player.
function stepAutopilot(race) {
  const player = race.player;
  const near = nearestOnTrack(player.x, player.y, player.trackIndex, player.trackCalls);
  player.trackIndex = near.index;
  player.trackCalls += 1;
  const input = autopilotInput(player, near);
  // The autopilot never jump-starts: throttle presses only after green.
  stepRace(race, input, false);
}

// Run the countdown out (3 s) with no throttle.
function runCountdown(race) {
  for (let i = 0; i < 3 / STEP + 2 && race.screen === SCREEN_COUNTDOWN; i += 1) {
    stepRace(race, { throttle: false, brake: false, steer: 0, drift: false }, false);
  }
}

export function stageShot(name, race) {
  // Fresh race, Kestrel (the balanced car) on the grid.
  selectCar(race, 0);
  startCountdown(race);

  if (name === 'start') {
    // Freeze just before green: all three lights on, grid set.
    for (let i = 0; i < 2.6 / STEP; i += 1) {
      stepRace(race, { throttle: false, brake: false, steer: 0, drift: false }, false);
      if (race.screen !== SCREEN_COUNTDOWN) break;
    }
    return { screen: SCREEN_COUNTDOWN };
  }

  runCountdown(race);

  if (name === 'drift') {
    // Drive until the player is mid-drift in the hairpin with a PURPLE
    // charge — the frame has to show the purple sparks. Thresholds are
    // measured so a real hairpin slide reaches purple (30/30 seeds); the
    // fallback is an orange drift from lap 2 on, so the shot never runs
    // to the end of the race. (v1 stopped at the first lap-2 drift, which
    // caught the slide at 0.02 s — tier -1, no sparks yet.)
    const hs = TRACK.hairpinS;
    for (let i = 0; i < 240 * 60; i += 1) {
      stepAutopilot(race);
      const p = race.player;
      const dHairpin = Math.min(
        Math.abs(p.s - hs),
        Math.abs(p.s - hs + TRACK.length),
        Math.abs(p.s - hs - TRACK.length),
      );
      if (p.drifting && dHairpin < 160 && (p.driftTier >= 2 || (p.lapsCompleted >= 1 && p.driftTier >= 1))) break;
      if (race.screen === SCREEN_RESULTS) break;
    }
    return { screen: SCREEN_RACE };
  }

  if (name === 'finish') {
    // Drive until the player crosses the line on lap 3 — the frame is the
    // crossing itself, HUD showing LAP 3/3.
    for (let i = 0; i < 400 * 60; i += 1) {
      const before = race.player.lapsCompleted;
      stepAutopilot(race);
      if (race.player.lapsCompleted > before && race.player.lapsCompleted === 3) break;
      if (race.screen === SCREEN_RESULTS) break;
    }
    return { screen: SCREEN_RACE };
  }

  // report: drive the full 3 laps and show the WHAT HAPPENED panel.
  for (let i = 0; i < 400 * 60; i += 1) {
    stepAutopilot(race);
    if (race.screen === SCREEN_RESULTS) break;
  }
  return { screen: SCREEN_RESULTS };
}
