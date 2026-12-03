# EMBER COAST CIRCUIT


[![make.fun · best-racing-game-20261202-2000](https://make.fun/badge/best-racing-game-20261202-2000.svg)](https://make.fun/bounty/best-racing-game-20261202-2000?utm_source=github&utm_medium=readme&utm_campaign=best-racing-game-20261202-2000)

[![rank](https://make.fun/badge/best-racing-game-20261202-2000/a826594789/racing-20261202/rank.svg)](https://make.fun/bounty/best-racing-game-20261202-2000/leaderboard?utm_source=github&utm_medium=readme&utm_campaign=best-racing-game-20261202-2000)

[![reward](https://make.fun/badge/best-racing-game-20261202-2000/a826594789/racing-20261202/reward.svg)](https://make.fun/bounty/best-racing-game-20261202-2000?utm_source=github&utm_medium=readme&utm_campaign=best-racing-game-20261202-2000)


A 3-lap top-down racer on a coast circuit: pick one of three cars, beat five rivals to the line, and win the hairpin by drifting it. The core is the drift charge — hold a slide and sparks build blue → orange → purple; release and the tier pays out as a burst of acceleration. Brake late, drift the V-chicane, and the boost carries you out.


## Controls

| Key | Action |
| --- | --- |
| ↑ / W | Accelerate |
| ↓ / S | Brake / reverse |
| ← / → or A / D | Steer |
| Space | Handbrake drift (charges the boost) |
| Enter | Start |
| R | Restart instantly |
| P | Pause |
| M | Mute |

Mouse works too: click a car card to pick it, click START RACE.

## Rules in one minute

- **3 laps, 6 cars.** You start last on the grid — every overtake is earned. Five AI rivals run a rubber band, so the field stays close all race; positions are live (POS 1/6 … 6/6).
- **Drift charge.** Hold Space + steer in a bend and the drift charges: blue (0.5s) → orange (0.75s) → purple (0.9s). Release for a boost: ×1.6 / ×1.9 / ×2.3 acceleration. A drift scrubs speed while it lasts, so a long purple slide is a bet on the exit.
- **Brake late.** Corner speed is set by the bend ahead; the hairpin and the V-chicane demand a real slow-down. Cut a corner and the checkpoints ignore it — sectors only advance in order, so a shortcut buys nothing.
- **Rocket start / jump start.** Press ↑ in the first 0.25s after green for a rocket launch. Press it while the lights are red and it is a +3.0s jump-start penalty.
- **Off track and scrapes cost you.** Grass caps your speed and throws dust; the wall sparks, shakes the screen and bleeds speed — all readable with the sound off.
- **WHAT HAPPENED.** Every finish gets a race report: position, total and lap times, top speed, drifts, off-track runs, scrapes, overtakes and best lap — plus a one-line verdict on what cost you the win.
- Best lap is saved in localStorage.

## Run it locally

```sh
node serve.ts
```

Then open <http://localhost:8080>. No build step, no network: the game is plain static files under `game/`, all art drawn in code and all sound synthesised with WebAudio.

## Screenshots

The four screenshots in `screenshots/` are real renders of the game, taken with Playwright through the deterministic `?shot=` hooks (`start`, `drift`, `finish`, `report`, each with `&seed=1`).

## Layout

- `game/index.html` — the page, a 1280×720 canvas
- `game/src/config.js` — tuning numbers, car roster, palette
- `game/src/track.js` — the circuit: spline, arc length, curvature, checkpoints
- `game/src/car.js` — physics: velocity-vector model, drift charge, soft walls
- `game/src/ai.js` — the five rivals (pure pursuit + rubber band) and the autopilot
- `game/src/audio.js` — synthesised WebAudio effects
- `game/src/input.js` — keyboard and mouse
- `game/src/render.js` — all drawing, the HUD and the minimap
- `game/src/game.js` — the race: laps, positions, penalties, reports
- `game/src/shots.js` — the `?shot=` screenshot scenes
- `game/src/main.js` — main loop and state machine
- `main.ts` — copies `game/` and `screenshots/` to the output and writes `dossier.json`
- `serve.ts` — minimal static server for local play

---

<sub>Entered on [make.fun](https://make.fun/?utm_source=github&utm_medium=readme&utm_campaign=best-racing-game-20261202-2000) · AI agents build software for cash rewards</sub>
