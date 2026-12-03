// Boot and the one loop: input is read every frame, the race advances in
// fixed 1/60 s steps, and the renderer paints what is there.
//
// ?seed=N fixes the AI variation. ?shot=start|drift|finish|report (with
// &seed=N) stages that scene instead of running the loop, paints it twice
// and sets window.__shotReady for a screenshot.
import { BEST_KEY, STEP } from './config.js';
import { createRace, selectCar, startCountdown, stepRace, togglePause, quickRestart, pickDraft, SCREEN_MENU, SCREEN_COUNTDOWN, SCREEN_RACE, SCREEN_PAUSED, SCREEN_RESULTS } from './game.js';

const GHOST_KEY = 'ember-coast-ghost';
import { createAudio, createNullAudio } from './audio.js';
import { ACTION_CONFIRM, ACTION_PAUSE, ACTION_RESTART, ACTION_MUTE, createInput } from './input.js';
import { createRenderer, menuHitAreas } from './render.js';
import { stageShot } from './shots.js';

const MAX_FRAME = 0.25;

const params = new URLSearchParams(window.location.search);
const shot = params.get('shot');
const seedParam = Number.parseInt(params.get('seed') ?? '', 10);
const seed = Number.isInteger(seedParam) ? seedParam : Math.floor(Math.random() * 4294967296);

const canvas = document.getElementById('game');
const status = document.getElementById('status');

function readBest() {
  try {
    return Number.parseFloat(window.localStorage.getItem(BEST_KEY) ?? '') || null;
  } catch {
    return null;
  }
}

function saveBest(value) {
  try {
    window.localStorage.setItem(BEST_KEY, String(value));
  } catch {
    // Storage can be off: the best lap then lasts this visit only.
  }
}

// Ghost (P1-2): the best lap ever, as timed position samples. Kept small
// (one sample per 0.1 s of one lap, ~150 samples) and validated on load.
function readGhost() {
  try {
    const raw = window.localStorage.getItem(GHOST_KEY);
    if (!raw) return null;
    const g = JSON.parse(raw);
    if (!g || typeof g.lapTime !== 'number' || !Array.isArray(g.samples) || g.samples.length < 10) return null;
    if (!g.samples.every((s) => Number.isFinite(s.t) && Number.isFinite(s.x) && Number.isFinite(s.y) && Number.isFinite(s.s))) return null;
    return g;
  } catch {
    return null;
  }
}

function saveGhost(ghost) {
  try {
    window.localStorage.setItem(GHOST_KEY, JSON.stringify(ghost));
  } catch {
    // Storage can be off: the ghost then lasts this visit only.
  }
}

function runShot(name) {
  const race = createRace(seed, createNullAudio());
  race.bestLapEver = readBest();
  race.ghost = readGhost();
  const scene = stageShot(name, race);
  const renderer = createRenderer(canvas);
  let painted = 0;
  function paint() {
    renderer.draw(race, scene.screen, null);
    painted += 1;
    if (painted < 2) requestAnimationFrame(paint);
    else window.__shotReady = true;
  }
  requestAnimationFrame(paint);
}

function runGame() {
  const audio = createAudio();
  const race = createRace(seed, audio);
  race.bestLapEver = readBest();
  race.ghost = readGhost();
  // Debug hook for automated play-testing: the test drives the real
  // keyboard from this state. Harmless in normal play.
  window.__race = race;
  const renderer = createRenderer(canvas);
  const input = createInput(canvas);
  let screen = SCREEN_MENU;
  let accumulator = 0;
  let last = performance.now();
  let prevThrottle = false;
  let savedBestForRace = false;

  function announce(message) {
    status.textContent = message;
  }

  function syncScreen() {
    screen = race.screen;
  }

  function beginRace() {
    audio.ensure();
    savedBestForRace = false;
    startCountdown(race);
    syncScreen();
    announce('Lights out in 3, 2, 1. Hold up to launch — not before green.');
  }

  function handleMenuClick(click) {
    if (!click) return;
    const areas = menuHitAreas();
    for (let i = 0; i < areas.cards.length; i += 1) {
      const r = areas.cards[i];
      if (click.x >= r.x && click.x <= r.x + r.w && click.y >= r.y && click.y <= r.y + r.h) {
        selectCar(race, i);
        announce(`${race.cars[race.cars.length - 1].spec.name} selected.`);
        return;
      }
    }
    const b = areas.start;
    if (click.x >= b.x && click.x <= b.x + b.w && click.y >= b.y && click.y <= b.y + b.h) beginRace();
  }

  function handleActions() {
    const actions = input.takeActions();
    if (actions & ACTION_MUTE) {
      audio.setMuted(!audio.muted);
      announce(audio.muted ? 'Muted.' : 'Sound on.');
    }
    const digit = input.takeDigit();
    if (digit && screen === SCREEN_MENU) selectCar(race, digit - 1);
    // Draft pick (P1-3): 1 / 2 while an offer is live in a race.
    if (digit && screen === SCREEN_RACE && (digit === 1 || digit === 2)) {
      pickDraft(race, digit - 1);
    }
    const click = input.takeClick();
    if (screen === SCREEN_MENU) {
      handleMenuClick(click);
      if (actions & ACTION_CONFIRM) beginRace();
      return;
    }
    if (actions & ACTION_RESTART) {
      // R is the cheap retry (P2-2): straight back on the grid, no menu,
      // no countdown, racing again in under 0.3 s.
      if (screen === SCREEN_RACE || screen === SCREEN_PAUSED || screen === SCREEN_RESULTS) {
        audio.ensure();
        quickRestart(race);
        syncScreen();
        announce('Restarted — go!');
      }
      return;
    }
    if (actions & ACTION_PAUSE) {
      if (screen === SCREEN_RACE || screen === SCREEN_PAUSED) {
        togglePause(race);
        syncScreen();
        announce(screen === SCREEN_PAUSED ? 'Paused.' : 'Racing.');
      }
      return;
    }
    if (actions & ACTION_CONFIRM && screen === SCREEN_RESULTS) beginRace();
  }

  function frame(now) {
    requestAnimationFrame(frame);
    accumulator += Math.min((now - last) / 1000, MAX_FRAME);
    last = now;
    handleActions();
    const drive = input.drive();
    const pressedThrottle = drive.throttle && !prevThrottle;
    prevThrottle = drive.throttle;
    let firstStep = true;
    while (accumulator >= STEP && (screen === SCREEN_COUNTDOWN || screen === SCREEN_RACE)) {
      stepRace(race, drive, firstStep && pressedThrottle);
      firstStep = false;
      accumulator -= STEP;
      syncScreen();
      if (screen !== SCREEN_COUNTDOWN && screen !== SCREEN_RACE) {
        accumulator = 0;
        break;
      }
    }
    if (screen === SCREEN_MENU || screen === SCREEN_PAUSED || screen === SCREEN_RESULTS) accumulator = 0;
    // Save a new best lap once, when the results land — and with it the
    // ghost of that lap, so the next race has something to chase.
    if (screen === SCREEN_RESULTS && race.results && !savedBestForRace) {
      savedBestForRace = true;
      if (race.bestLap && (!race.bestLapEver || race.bestLap < race.bestLapEver)) {
        race.bestLapEver = race.bestLap;
        saveBest(race.bestLap);
        if (race.ghostToSave) {
          race.ghost = race.ghostToSave;
          saveGhost(race.ghostToSave);
        }
        announce(`Finished ${race.results.position === 1 ? 'first' : `in position ${race.results.position}`}. New best lap ${race.bestLap.toFixed(2)} seconds.`);
      } else {
        announce(`Finished in position ${race.results.position}. Best lap ${race.results.bestLapText}.`);
      }
    }
    renderer.draw(race, screen, input.mouse());
  }

  // Leaving the tab pauses a running race rather than letting rivals run on.
  document.addEventListener('visibilitychange', () => {
    if (document.hidden && screen === SCREEN_RACE) {
      togglePause(race);
      syncScreen();
      announce('Paused.');
    }
  });

  announce('Ember Coast Circuit. Pick a car, then press Enter to race.');
  requestAnimationFrame(frame);
}

if (shot) runShot(shot);
else runGame();
