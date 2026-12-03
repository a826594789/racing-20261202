# EMBER COAST CIRCUIT


[![make.fun · best-racing-game-20261202-2000](https://make.fun/badge/best-racing-game-20261202-2000.svg)](https://make.fun/bounty/best-racing-game-20261202-2000?utm_source=github&utm_medium=readme&utm_campaign=best-racing-game-20261202-2000)

[![rank](https://make.fun/badge/best-racing-game-20261202-2000/a826594789/racing-20261202/rank.svg)](https://make.fun/bounty/best-racing-game-20261202-2000/leaderboard?utm_source=github&utm_medium=readme&utm_campaign=best-racing-game-20261202-2000)

[![reward](https://make.fun/badge/best-racing-game-20261202-2000/a826594789/racing-20261202/reward.svg)](https://make.fun/bounty/best-racing-game-20261202-2000?utm_source=github&utm_medium=readme&utm_campaign=best-racing-game-20261202-2000)


A 3-lap top-down racer on a coast circuit: pick one of three cars, beat five rivals to the line, and win the hairpin by drifting it. The core is the drift charge — hold a slide and sparks build blue → orange → purple; release and the tier pays out as a burst of acceleration. Brake late, drift the V-chicane, and the boost carries you out.

## What's new in v3 (2026-12-03, measured 30 seeds × 3 cars)

- **Drift is a scoring formula, shown live.** Each drift scores `time × chain × speed × 100` (e.g. `DRIFT 1.2s × CHAIN 3 × SPEED 1.4 = +504`); the HUD shows the equation as it builds, coloured by tier. A race scores ~5,000 drift points from ~10 scored drifts, longest slide ~1.1 s.
- **Risk charges the drift.** Charge rate = 0.78/s × risk × car rate. Risk stacks to 2×: hugging the wall 1.5×, a side-by-side pass 1.3×, the kerb 1.2×, the apex 1.2×. Scraping the wall is now a trade-off (light speed bleed, faster charge), not a hard stop.
- **Purple chains (Burnout).** A purple payout banks half a charge for the next drift, so purples chain — about 5 chained purples a race. Drift thresholds are unchanged (0.5 / 0.75 / 0.9 s) and all three tiers are reached by every car.
- **Five named bends, five landmarks.** Lighthouse Bend (lighthouse), Broken Bridge Hairpin (snapped bridge), V-Chicane (gas station), Palm S-Bends (palms), Home Sweep (red-white kerbs) — named on the track, the minimap and the HUD, with the next bend announced ahead (`下一个：灯塔弯 · 右快弯`).
- **Rubber band you can't feel.** AI help is capped at +12%, slews at most 1% per second, only kicks in when an AI is more than 3 s behind, and never slows a leading AI. The report never mentions it.
- **Speed feel.** The lens pulls back up to 13% past 80% speed, speed lines thicken with speed, tyre smoke doubles, purple drifts trail purple sparks, boosts kick the screen for 0.15 s, the engine pitch climbs continuously, and the km/h number turns red past 92% of top speed.
- **Ghost + medals.** Your best lap is replayed as a translucent ghost (no collision) with a live gap (`幽灵 +0.3s`); laps earn copper / silver / gold at 105% / 100% / 95% of your best lap ever.
- **Target time.** The HUD carries a target total (98% of your best total ever) with a live green/red gap; beating it celebrates on the results screen.
- **Overtaking windows.** The road itself is 15% wider at the Lighthouse entry, the V-chicane exit and the S-bends exit (the centreline never moves); an AI only yields the outside line when you are right behind it. First lap only: each bend shows its brake/drift point.
- **Draft picks.** After laps 1 and 2 you get a two-card choice (gain + cost, both quantified, e.g. `+5% 极速，但漂移充能慢 10%`); 3 s to press 1 or 2, otherwise no pick. Picks are listed in the report.
- **Cars have personalities.** Badger understeers 15% (steady, charges 10% slower); Comet oversteers 15% (lively tail, charges 15% faster); Kestrel is balanced. The car cards say so in one line.
- **Instant retry.** R puts you back on the grid in under 0.3 s — no menu, no countdown, no black screen. The results screen has a big `再来一圈 (R)` button.
- **The report explains the race.** Per-corner times from your best lap (slowest bend in red), what cost time (off-track seconds, scrapes, times passed), one TIP for the slowest bend, and one reachable next goal (`你离银牌只差 0.4 秒`).
- **Balance, measured.** 30 seeds × 3 cars, real rules + autopilot: every race finishes, 3 lap times each, positions vary, no NaN, no off-track loops. Totals 43.47 / 44.17 / 43.60 s vs the v2 baseline 43.30 / 44.27 / 44.07 s; the autopilot finishes P4/P5/P5, as in v2. A no-drift autopilot also finishes every race (42.82 / 43.40 / 43.07 s, P3/P4/P3) — drifting is depth, not a requirement.


## Controls

| Key | Action |
| --- | --- |
| ↑ / W | Accelerate |
| ↓ / S | Brake / reverse |
| ← / → or A / D | Steer |
| Space | Handbrake drift (charges the boost) |
| Enter | Start |
| R | Restart instantly (under 0.3 s, no countdown) |
| 1 / 2 | Pick a draft card when one is offered |
| P | Pause |
| M | Mute |

Mouse works too: click a car card to pick it, click START RACE.

## Rules in one minute

- **3 laps, 6 cars.** You start last on the grid — every overtake is earned. Five AI rivals run a rubber band you can't feel (at most +12%, slewing 1% per second, only for an AI more than 3 s behind, never slowing a leader); positions are live (POS 1/6 … 6/6).
- **Drift charge.** Hold Space + steer in a bend and the drift charges: blue (0.5s) → orange (0.75s) → purple (0.9s) of *charge* — charge builds at 0.78/s × risk × car rate, so a risky slide (wall 1.5×, pass 1.3×, kerb 1.2×, apex 1.2×, stacked to 2×) reaches a tier sooner. Release for a boost: ×1.55 / ×1.9 / ×2.3 acceleration. A purple payout banks half a charge for the next drift, so purples chain. A drift scrubs speed while it lasts, so a long purple slide is a bet on the exit. Every scored drift adds `time × chain × speed × 100` points; the HUD shows the equation live.
- **Brake late.** Corner speed is set by the bend ahead; the hairpin and the V-chicane demand a real slow-down. Cut a corner and the checkpoints ignore it — sectors only advance in order, so a shortcut buys nothing.
- **Rocket start / jump start.** Press ↑ in the first 0.25s after green for a rocket launch. Press it while the lights are red and it is a +3.0s jump-start penalty.
- **Off track and scrapes cost you.** Grass caps your speed and throws dust; brushing the wall sparks and bleeds a little speed — but the wall side charges 1.5× faster, so it is a trade-off, not just a punishment. All readable with the sound off.
- **Five named bends.** Lighthouse, Broken Bridge Hairpin, V-Chicane, Palm S-Bends, Home Sweep — each with a landmark, a HUD call-out for the next bend, and its own time in the report.
- **Ghost, medals, target.** Race your best lap as a ghost; earn copper/silver/gold laps at 105%/100%/95% of your best lap ever; chase a target total at 98% of your best total ever.
- **WHAT HAPPENED.** Every finish gets a race report: position, total and lap times, top speed, drifts, drift score, off-track runs, scrapes, overtakes and best lap — plus per-corner times (slowest in red), what cost time, one TIP for the slowest bend, one reachable next goal, and the draft cards you picked.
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
