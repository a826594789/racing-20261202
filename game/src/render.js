// All drawing: the coast, the track, the cars, the HUD, the menus and
// the race report. Reads race state, draws pixels, keeps no game rules.
// The camera follows the player; the menu shows the whole circuit as a
// poster. Speed lines, shake and particles are visual only.
import { VIEW, CARS, PALETTE, LAPS, KMH_PER_PX } from './config.js';
import { TRACK, pointAt, tangentAt, nearestOnTrack, CORNERS, nextCorner, inOvertakeWindow, WIDEN_WINDOWS } from './track.js';
import { DRIFT_TIERS } from './car.js';
import { SCREEN_MENU, SCREEN_COUNTDOWN, SCREEN_RACE, SCREEN_PAUSED, SCREEN_RESULTS, fmtTime, targetTotalFor, ghostAt } from './game.js';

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

// --- Static scenery, built once ------------------------------------------
// Trees are placed by seed so every load looks the same; each one is
// checked to sit clear of the asphalt.
const TREES = [];
{
  const rng = mulberry32(20261202);
  let guard = 0;
  while (TREES.length < 130 && guard < 3000) {
    guard += 1;
    const x = 60 + rng() * (TRACK.world.width - 120);
    const y = 60 + rng() * (TRACK.world.height - 120);
    if (y > 1400) continue; // the beach stays clear
    const near = nearestOnTrack(x, y, null, 0);
    if (near.dist < TRACK.halfWidth + 46) continue;
    TREES.push({ x, y, r: 9 + rng() * 9, shade: rng() });
  }
}

// The centreline as one path, reused every frame.
const TRACK_PATH = new Path2D();
{
  const p0 = pointAt(0);
  TRACK_PATH.moveTo(p0.x, p0.y);
  for (let s = 8; s <= TRACK.length; s += 8) {
    const p = pointAt(s);
    TRACK_PATH.lineTo(p.x, p.y);
  }
  TRACK_PATH.closePath();
}

function roundRect(ctx, x, y, w, h, r) {
  ctx.beginPath();
  ctx.moveTo(x + r, y);
  ctx.arcTo(x + w, y, x + w, y + h, r);
  ctx.arcTo(x + w, y + h, x, y + h, r);
  ctx.arcTo(x, y + h, x, y, r);
  ctx.arcTo(x, y, x + w, y, r);
  ctx.closePath();
}

export function createRenderer(canvas) {
  const ctx = canvas.getContext('2d');
  let frame = 0;
  // Drift formula row: remember the last scored drift so the row lingers.
  let lastDriftSeen = null;
  let lastDriftFrame = -9999;

  // --- Corner landmarks, drawn procedurally on the grass ------------------
  function drawLandmarks() {
    // Lighthouse (east of the Lighthouse Bend): red/white striped tower.
    ctx.save();
    ctx.translate(2330, 980);
    ctx.fillStyle = '#e8e4d8';
    ctx.fillRect(-14, -70, 28, 70);
    ctx.fillStyle = '#d43d2a';
    ctx.fillRect(-14, -70, 28, 14);
    ctx.fillRect(-14, -42, 28, 14);
    ctx.fillRect(-14, -14, 28, 14);
    ctx.fillStyle = '#1a1206';
    ctx.fillRect(-18, -82, 36, 12);
    ctx.fillStyle = '#ffd23e';
    ctx.beginPath();
    ctx.arc(0, -88, 7, 0, Math.PI * 2);
    ctx.fill();
    ctx.restore();
    // Broken bridge (infield of the hairpin): snapped wooden planks.
    ctx.save();
    ctx.translate(1380, 690);
    ctx.rotate(0.5);
    ctx.fillStyle = '#8a6d3b';
    for (let i = 0; i < 5; i += 1) ctx.fillRect(-50 + i * 22, (i % 2 === 0 ? -4 : 4), 18, 8);
    ctx.fillStyle = '#5b4630';
    ctx.fillRect(-58, -14, 8, 28);
    ctx.fillRect(50, -14, 8, 28);
    ctx.restore();
    // Gas station (infield of the V-chicane): canopy + pumps.
    ctx.save();
    ctx.translate(950, 470);
    ctx.fillStyle = '#e8e4d8';
    ctx.fillRect(-40, -26, 80, 26);
    ctx.fillStyle = '#d43d2a';
    ctx.fillRect(-40, -26, 80, 8);
    ctx.fillStyle = '#20262e';
    ctx.fillRect(-30, 0, 14, 18);
    ctx.fillRect(16, 0, 14, 18);
    ctx.fillStyle = '#ffd23e';
    ctx.font = 'bold 11px system-ui, sans-serif';
    ctx.textAlign = 'center';
    ctx.fillText('GAS', 0, -30);
    ctx.restore();
    // Palm cluster (outside the Palm S-bends).
    for (const [px, py, s] of [[600, 600, 1], [640, 630, 0.8], [570, 640, 0.9]]) {
      ctx.save();
      ctx.translate(px, py);
      ctx.strokeStyle = '#6b4a2a';
      ctx.lineWidth = 5 * s;
      ctx.beginPath();
      ctx.moveTo(0, 0);
      ctx.lineTo(4 * s, -26 * s);
      ctx.stroke();
      ctx.strokeStyle = '#2f7a33';
      ctx.lineWidth = 4 * s;
      for (let a = 0; a < 5; a += 1) {
        const ang = -Math.PI / 2 + (a - 2) * 0.55;
        ctx.beginPath();
        ctx.moveTo(4 * s, -26 * s);
        ctx.lineTo(4 * s + Math.cos(ang) * 22 * s, -26 * s + Math.sin(ang) * 14 * s);
        ctx.stroke();
      }
      ctx.restore();
    }
  }

  function drawWorld(race) {
    const p = race.player;
    // Camera: follow the player with a little look-ahead, clamped to the
    // world, plus shake from scrapes. Speed feel (P0-5): above 80% speed
    // the lens slowly pulls back 10-15%, so more road ahead is visible.
    const lookX = p ? p.vx * 0.22 : 0;
    const lookY = p ? p.vy * 0.22 : 0;
    const cx = p ? p.x + lookX : TRACK.world.width / 2;
    const cy = p ? p.y + lookY : TRACK.world.height / 2;
    const sh = race.shake || 0;
    const shx = sh > 0 ? (Math.random() - 0.5) * sh : 0;
    const shy = sh > 0 ? (Math.random() - 0.5) * sh : 0;
    const ox = Math.max(0, Math.min(TRACK.world.width - VIEW.width, cx - VIEW.width / 2)) + shx;
    const oy = Math.max(0, Math.min(TRACK.world.height - VIEW.height, cy - VIEW.height / 2)) + shy;
    const spd01 = p ? Math.min(1, Math.hypot(p.vx, p.vy) / p.spec.topSpeed) : 0;
    const zoom = 1 - 0.13 * Math.max(0, Math.min(1, (spd01 - 0.8) / 0.2));
    ctx.save();
    ctx.translate(VIEW.width / 2, VIEW.height / 2);
    ctx.scale(zoom, zoom);
    ctx.translate(-VIEW.width / 2, -VIEW.height / 2);
    ctx.translate(-ox, -oy);

    // Grass.
    ctx.fillStyle = PALETTE.grass;
    ctx.fillRect(ox - 20, oy - 20, VIEW.width + 40, VIEW.height + 40);
    ctx.fillStyle = PALETTE.grassDark;
    for (const t of TREES) {
      if (t.x < ox - 40 || t.x > ox + VIEW.width + 40 || t.y < oy - 40 || t.y > oy + VIEW.height + 40) continue;
      ctx.beginPath();
      ctx.arc(t.x, t.y, t.r, 0, Math.PI * 2);
      ctx.fill();
    }

    // Beach and sea along the bottom edge (the coast the circuit is named for).
    ctx.fillStyle = PALETTE.sand;
    ctx.fillRect(ox - 20, 1408, VIEW.width + 40, 60);
    ctx.fillStyle = PALETTE.sea;
    ctx.fillRect(ox - 20, 1468, VIEW.width + 40, TRACK.world.height - 1468 + 20);
    ctx.strokeStyle = 'rgba(255,255,255,0.35)';
    ctx.lineWidth = 2;
    for (let i = 0; i < 3; i += 1) {
      const wy = 1490 + i * 36;
      ctx.beginPath();
      for (let x = Math.floor((ox - 20) / 60) * 60; x < ox + VIEW.width + 20; x += 60) {
        ctx.moveTo(x, wy + Math.sin(x * 0.02 + i) * 4);
        ctx.quadraticCurveTo(x + 30, wy + Math.sin(x * 0.02 + i) * 4 - 6, x + 60, wy + Math.sin((x + 60) * 0.02 + i) * 4);
      }
      ctx.stroke();
    }
    // Trees (canopy highlight).
    for (const t of TREES) {
      if (t.x < ox - 40 || t.x > ox + VIEW.width + 40 || t.y < oy - 40 || t.y > oy + VIEW.height + 40) continue;
      ctx.fillStyle = t.shade > 0.5 ? '#4c8a44' : '#2f6130';
      ctx.beginPath();
      ctx.arc(t.x - t.r * 0.25, t.y - t.r * 0.25, t.r * 0.62, 0, Math.PI * 2);
      ctx.fill();
    }

    // Grandstand by the start straight, clear of the road (infield side).
    ctx.fillStyle = '#5b6470';
    ctx.fillRect(620, 1105, 220, 34);
    ctx.fillStyle = '#7c8794';
    for (let i = 0; i < 6; i += 1) ctx.fillRect(628 + i * 36, 1111, 28, 8);
    ctx.fillStyle = '#f5f1e6';
    ctx.font = 'bold 13px system-ui, sans-serif';
    ctx.textAlign = 'center';
    ctx.fillText('EMBER COAST', 730, 1131);

    // Corner landmarks (P0-5): lighthouse, broken bridge, gas station,
    // palm cluster — each bend has something to remember it by.
    drawLandmarks();

    // Asphalt: dark edge, then the road, then a white edge line.
    ctx.lineJoin = 'round';
    ctx.lineCap = 'round';
    ctx.strokeStyle = PALETTE.asphaltEdge;
    ctx.lineWidth = TRACK.halfWidth * 2 + 8;
    ctx.stroke(TRACK_PATH);
    ctx.strokeStyle = PALETTE.kerbWhite;
    ctx.lineWidth = TRACK.halfWidth * 2 - 2;
    ctx.stroke(TRACK_PATH);
    ctx.strokeStyle = PALETTE.asphalt;
    ctx.lineWidth = TRACK.halfWidth * 2 - 10;
    ctx.stroke(TRACK_PATH);
    // Overtaking windows (P1-1): the road itself is 15% wider here — the
    // centreline never moves, the asphalt does.
    for (const w of WIDEN_WINDOWS) {
      const sub = new Path2D();
      const p0 = pointAt(w.from);
      sub.moveTo(p0.x, p0.y);
      for (let s = w.from + 8; s <= w.to; s += 8) {
        const pp = pointAt(s);
        sub.lineTo(pp.x, pp.y);
      }
      ctx.strokeStyle = PALETTE.asphaltEdge;
      ctx.lineWidth = TRACK.halfWidth * 2.3 + 8;
      ctx.stroke(sub);
      ctx.strokeStyle = PALETTE.asphalt;
      ctx.lineWidth = TRACK.halfWidth * 2.3 - 10;
      ctx.stroke(sub);
    }
    // Centre dashes.
    ctx.strokeStyle = PALETTE.line;
    ctx.lineWidth = 3;
    ctx.setLineDash([20, 26]);
    ctx.stroke(TRACK_PATH);
    ctx.setLineDash([]);

    // Kerbs around the hairpin: red/white blocks on the outer edge.
    const hs = TRACK.hairpinS;
    for (let d = -150; d <= 150; d += 24) {
      const s = hs + d;
      const p = pointAt(s);
      const t = tangentAt(s);
      const px = -t.y;
      const py = t.x;
      const side = d >= 0 ? 1 : 1;
      const kx = p.x + px * (TRACK.halfWidth - 2) * side;
      const ky = p.y + py * (TRACK.halfWidth - 2) * side;
      ctx.save();
      ctx.translate(kx, ky);
      ctx.rotate(Math.atan2(t.y, t.x));
      ctx.fillStyle = (Math.floor(d / 24) % 2 === 0) ? PALETTE.kerbRed : PALETTE.kerbWhite;
      ctx.fillRect(-12, -7, 24, 14);
      ctx.restore();
    }

    // Start/finish: a chequered band across the road at s = 0.
    drawFinishLine(ctx, 0);

    // Corner names painted on the asphalt, so the bend you are in has a name.
    ctx.save();
    ctx.font = 'bold 15px system-ui, sans-serif';
    ctx.textAlign = 'center';
    for (const c of CORNERS) {
      const cp = pointAt(c.s);
      const ct = tangentAt(c.s);
      ctx.save();
      ctx.translate(cp.x, cp.y);
      ctx.rotate(Math.atan2(ct.y, ct.x));
      ctx.fillStyle = 'rgba(245,241,230,0.5)';
      ctx.fillText(c.name, 0, -TRACK.halfWidth - 14);
      ctx.restore();
    }
    ctx.restore();

    // Particles (smoke, sparks, dust).
    for (const pt of race.particles) {
      const a = Math.max(0, pt.life / pt.max);
      ctx.globalAlpha = pt.kind === 'smoke' || pt.kind === 'dust' ? a * 0.55 : a;
      ctx.fillStyle = pt.color;
      ctx.beginPath();
      ctx.arc(pt.x, pt.y, pt.size * (pt.kind === 'smoke' ? (1.6 - a * 0.6) : 1), 0, Math.PI * 2);
      ctx.fill();
    }
    ctx.globalAlpha = 1;

    // Cars, backmarkers first so the player draws on top.
    const sorted = [...race.cars].sort((a, b) => (a.isPlayer ? 1 : 0) - (b.isPlayer ? 1 : 0));
    for (const car of sorted) drawCar(ctx, car, car.isPlayer);

    // Ghost car (P1-2): the best lap ever, replayed translucent, no collision.
    if (race.ghost && race.screen === SCREEN_RACE && p && p.crossedStart) {
      const gt = race.raceTime - p.lapStartTime;
      const g = ghostAt(race.ghost, gt);
      if (g) {
        ctx.save();
        ctx.globalAlpha = 0.45;
        const ghostSpec = { ...p.spec, color: '#ffffff', dark: '#9aa5b1', accent: '#ffd23e' };
        drawCar(ctx, { spec: ghostSpec, x: g.x, y: g.y, angle: g.angle }, false);
        ctx.restore();
      }
    }

    ctx.restore();
    ctx.restore();
  }

  function drawFinishLine(ctx, s) {
    const p = pointAt(s);
    const t = tangentAt(s);
    const px = -t.y;
    const py = t.x;
    ctx.save();
    ctx.translate(p.x, p.y);
    ctx.rotate(Math.atan2(t.y, t.x));
    const cols = 8;
    const rows = 2;
    const cw = (TRACK.halfWidth * 2) / cols;
    for (let r = 0; r < rows; r += 1) {
      for (let c = 0; c < cols; c += 1) {
        ctx.fillStyle = (r + c) % 2 === 0 ? '#111111' : '#f5f1e6';
        ctx.fillRect(-TRACK.halfWidth + c * cw, -9 + r * 9, cw, 9);
      }
    }
    ctx.restore();
  }

  function drawCar(ctx, car, isPlayer) {
    const spec = car.spec;
    ctx.save();
    ctx.translate(car.x, car.y);
    // Shadow.
    ctx.fillStyle = 'rgba(0,0,0,0.3)';
    ctx.beginPath();
    ctx.ellipse(2, 3, 20, 11, car.angle, 0, Math.PI * 2);
    ctx.fill();
    ctx.rotate(car.angle);
    // Wheels.
    ctx.fillStyle = '#15181c';
    ctx.fillRect(-16, -13, 9, 5);
    ctx.fillRect(-16, 8, 9, 5);
    ctx.fillRect(8, -13, 9, 5);
    ctx.fillRect(8, 8, 9, 5);
    // Body by shape: three silhouettes you can tell apart at a glance.
    ctx.fillStyle = spec.color;
    ctx.strokeStyle = spec.dark;
    ctx.lineWidth = 2;
    ctx.beginPath();
    if (spec.shape === 'wedge') {
      ctx.moveTo(22, 0);
      ctx.lineTo(10, -10);
      ctx.lineTo(-14, -11);
      ctx.lineTo(-19, -7);
      ctx.lineTo(-19, 7);
      ctx.lineTo(-14, 11);
      ctx.lineTo(10, 10);
      ctx.closePath();
    } else if (spec.shape === 'hatch') {
      roundRectPath(ctx, -19, -11, 38, 22, 7);
    } else {
      roundRectPath(ctx, -20, -10, 40, 20, 9);
      ctx.moveTo(20, 0);
      ctx.lineTo(12, -10);
      ctx.lineTo(-12, -10);
      ctx.lineTo(-20, 0);
      ctx.lineTo(-12, 10);
      ctx.lineTo(12, 10);
      ctx.closePath();
    }
    ctx.fill();
    ctx.stroke();
    // Cockpit and nose stripe.
    ctx.fillStyle = '#10151c';
    if (spec.shape === 'wedge') {
      ctx.beginPath();
      ctx.moveTo(2, 0);
      ctx.lineTo(-6, -6);
      ctx.lineTo(-12, -6);
      ctx.lineTo(-12, 6);
      ctx.lineTo(-6, 6);
      ctx.closePath();
      ctx.fill();
    } else {
      ctx.beginPath();
      ctx.ellipse(-2, 0, 8, 6.5, 0, 0, Math.PI * 2);
      ctx.fill();
    }
    ctx.fillStyle = spec.accent;
    ctx.fillRect(12, -2, 6, 4);
    // Number.
    ctx.fillStyle = '#ffffff';
    ctx.font = 'bold 10px system-ui, sans-serif';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText(String(spec.number), -2, 0.5);
    ctx.restore();
    // Player marker: a small gold chevron above the car.
    if (isPlayer) {
      ctx.save();
      ctx.translate(car.x, car.y - 30);
      ctx.fillStyle = PALETTE.gold;
      ctx.beginPath();
      ctx.moveTo(0, 8);
      ctx.lineTo(-7, -4);
      ctx.lineTo(7, -4);
      ctx.closePath();
      ctx.fill();
      ctx.restore();
    }
  }

  function roundRectPath(ctx, x, y, w, h, r) {
    ctx.moveTo(x + r, y);
    ctx.arcTo(x + w, y, x + w, y + h, r);
    ctx.arcTo(x + w, y + h, x, y + h, r);
    ctx.arcTo(x, y + h, x, y, r);
    ctx.arcTo(x, y, x + w, y, r);
    ctx.closePath();
  }

  function drawHud(race) {
    const p = race.player;
    ctx.fillStyle = PALETTE.hudBg;
    ctx.fillRect(0, 0, VIEW.width, 64);
    ctx.fillStyle = PALETTE.hudText;
    ctx.textBaseline = 'alphabetic';

    // LAP and POS, left.
    ctx.textAlign = 'left';
    ctx.font = 'bold 13px system-ui, sans-serif';
    ctx.fillStyle = PALETTE.hudDim;
    ctx.fillText('LAP', 20, 22);
    ctx.fillText('POS', 150, 22);
    ctx.font = 'bold 30px system-ui, sans-serif';
    ctx.fillStyle = PALETTE.hudText;
    const lapShow = Math.min(LAPS, p.lapsCompleted + 1);
    ctx.fillText(`${lapShow}/${LAPS}`, 20, 52);
    const rank = race.rank || 6;
    ctx.fillStyle = rank <= 3 ? PALETTE.gold : PALETTE.hudText;
    ctx.fillText(`${rank}/6`, 150, 52);

    // Race time and best lap, centre.
    ctx.textAlign = 'center';
    ctx.font = 'bold 13px system-ui, sans-serif';
    ctx.fillStyle = PALETTE.hudDim;
    ctx.fillText('TIME', VIEW.width / 2 - 90, 22);
    ctx.fillText('BEST LAP', VIEW.width / 2 + 90, 22);
    ctx.font = 'bold 26px ui-monospace, monospace';
    ctx.fillStyle = PALETTE.hudText;
    const total = race.raceTime + race.penalty;
    ctx.fillText(fmtTime(total), VIEW.width / 2 - 90, 52);
    ctx.fillText(race.bestLap ? fmtTime(race.bestLap) : '--:--.--', VIEW.width / 2 + 90, 52);
    if (race.penalty > 0) {
      ctx.font = 'bold 12px system-ui, sans-serif';
      ctx.fillStyle = '#ff6b5e';
      ctx.fillText(`PEN +${race.penalty.toFixed(1)}s`, VIEW.width / 2, 62);
    }

    // Speed and drift charge, right.
    const kmh = Math.round(Math.hypot(p.vx, p.vy) * KMH_PER_PX);
    const topKmh = p.spec.topSpeed * KMH_PER_PX;
    ctx.textAlign = 'right';
    ctx.font = 'bold 40px system-ui, sans-serif';
    // Speed feel (P0-5): the big number turns gold past 200, red past 92%
    // of the car's top speed — the edge of the envelope is visible.
    ctx.fillStyle = kmh > topKmh * 0.92 ? '#ff6b5e' : kmh > 200 ? PALETTE.gold : PALETTE.hudText;
    ctx.fillText(String(kmh), VIEW.width - 120, 50);
    ctx.font = 'bold 13px system-ui, sans-serif';
    ctx.fillStyle = PALETTE.hudDim;
    ctx.fillText('km/h', VIEW.width - 78, 50);
    // Drift meter: three pips, blue -> orange -> purple.
    ctx.textAlign = 'left';
    ctx.font = 'bold 11px system-ui, sans-serif';
    ctx.fillStyle = PALETTE.hudDim;
    ctx.fillText('DRIFT', VIEW.width - 300, 22);
    for (let i = 0; i < 3; i += 1) {
      const x = VIEW.width - 300 + i * 26;
      ctx.fillStyle = p.driftTier >= i ? DRIFT_TIERS[i].color : 'rgba(255,255,255,0.18)';
      roundRect(ctx, x, 30, 22, 12, 3);
      ctx.fill();
    }
    // Chain + risk lamp (P0-1/2/3): the chain this drift is building, the
    // live risk multiplier, and whether a Burnout refund is banked.
    ctx.font = 'bold 12px system-ui, sans-serif';
    ctx.fillStyle = p.chain > 0 || p.drifting ? PALETTE.gold : PALETTE.hudDim;
    ctx.fillText(`CHAIN x${p.drifting ? p.chain + 1 : p.chain}`, VIEW.width - 420, 22);
    ctx.fillStyle = p.riskFactor > 1 ? '#fb923c' : PALETTE.hudDim;
    ctx.fillText(`RISK x${p.riskFactor.toFixed(1)}`, VIEW.width - 420, 40);
    if (p.refundPending) {
      ctx.fillStyle = '#c084fc';
      ctx.fillText('连锁：下次漂移半充能', VIEW.width - 300, 58);
    }
    if (p.boostTimer > 0 && p.boostTier >= 0) {
      ctx.fillStyle = DRIFT_TIERS[p.boostTier].color;
      ctx.font = 'bold 12px system-ui, sans-serif';
      ctx.fillText(`BOOST ${DRIFT_TIERS[p.boostTier].name}`, VIEW.width - 300, 58);
    }

    // Speed lines at high speed (visual only): density scales with speed.
    const spd = Math.hypot(p.vx, p.vy);
    if (spd > 380) {
      const spd01 = Math.min(1, spd / p.spec.topSpeed);
      const lineCount = 8 + Math.floor(22 * spd01);
      ctx.strokeStyle = 'rgba(255,255,255,0.25)';
      ctx.lineWidth = 2;
      const rng = mulberry32(frame);
      for (let i = 0; i < lineCount; i += 1) {
        const edge = rng();
        const x = edge < 0.5 ? rng() * 60 : VIEW.width - rng() * 60;
        const y = rng() * VIEW.height;
        const len = 20 + rng() * 40;
        ctx.beginPath();
        ctx.moveTo(x, y);
        ctx.lineTo(x + (edge < 0.5 ? -len : len), y + (rng() - 0.5) * 10);
        ctx.stroke();
      }
    }

    drawMinimap(race);

    // --- Second HUD row: target time, next corner, ghost gap (P1-4/P0-5/P1-2)
    if (race.screen === SCREEN_RACE) {
      const target = targetTotalFor(race);
      if (target) {
        const frac = Math.min(1, Math.max(0, ((p.lapsCompleted * TRACK.length + ((p.s % TRACK.length) + TRACK.length) % TRACK.length) / (LAPS * TRACK.length))));
        const gap = race.raceTime + race.penalty - target * frac;
        ctx.fillStyle = 'rgba(10,14,20,0.6)';
        ctx.fillRect(0, 64, VIEW.width, 22);
        ctx.textAlign = 'center';
        ctx.font = 'bold 14px ui-monospace, monospace';
        ctx.fillStyle = PALETTE.hudDim;
        ctx.fillText(`TARGET ${fmtTime(target)}`, VIEW.width / 2 - 90, 80);
        ctx.fillStyle = gap <= 0 ? '#4ade80' : '#ff6b5e';
        ctx.fillText(gap <= 0 ? `-${fmtTime(-gap).slice(2)}` : `+${fmtTime(gap).slice(2)}`, VIEW.width / 2 + 90, 80);
      }
      // Next corner, ahead of time (P0-5).
      const nc = nextCorner(p.s);
      ctx.textAlign = 'left';
      ctx.font = 'bold 14px system-ui, sans-serif';
      ctx.fillStyle = PALETTE.hudText;
      ctx.fillText(`下一个：${nc.corner.name} · ${nc.corner.dir} · ${Math.round(nc.dist)}m`, 20, 106);
      // Ghost gap (P1-2): + means behind your best lap, - means ahead.
      if (race.ghost && p.crossedStart) {
        const g = ghostAt(race.ghost, race.raceTime - p.lapStartTime);
        if (g) {
          const gapS = (g.s - p.s) / 500;
          ctx.textAlign = 'right';
          ctx.font = 'bold 14px ui-monospace, monospace';
          ctx.fillStyle = gapS > 0 ? '#ff6b5e' : '#4ade80';
          ctx.fillText(`幽灵 ${gapS > 0 ? '+' : ''}${gapS.toFixed(1)}s`, VIEW.width - 16, 106);
        }
      }
      // Overtaking window hint (P1-1): brief, only while approaching one.
      if (inOvertakeWindow(p.s)) {
        ctx.textAlign = 'center';
        ctx.font = 'bold 15px system-ui, sans-serif';
        ctx.fillStyle = PALETTE.gold;
        ctx.fillText('超车点 — 内线是你的', VIEW.width / 2, 106);
      }
      // First-lap teaching (P1): brake/drift point before each corner,
      // then it is gone for good.
      if (p.lapsCompleted === 0 && nc.dist < 520) {
        ctx.textAlign = 'center';
        ctx.font = 'bold 20px system-ui, sans-serif';
        ctx.fillStyle = PALETTE.gold;
        ctx.fillText(nc.corner.tip, VIEW.width / 2, 190);
      }
      // Draft offer (P1-3): two cards, 3 s, press 1 or 2.
      if (race.draft) {
        const secs = Math.max(0, race.draft.expiresAt - race.raceTime);
        ctx.textAlign = 'center';
        ctx.font = 'bold 18px system-ui, sans-serif';
        ctx.fillStyle = PALETTE.gold;
        ctx.fillText(`选一张卡（${secs.toFixed(1)}s，按 1 / 2）`, VIEW.width / 2, 230);
        ctx.font = '15px system-ui, sans-serif';
        ctx.fillStyle = PALETTE.hudText;
        race.draft.options.forEach((card, i) => {
          ctx.fillText(`[${i + 1}] ${card.name} — ${card.desc}`, VIEW.width / 2, 254 + i * 22);
        });
      }
      // Picked draft cards, down the right edge (P1-3).
      if (race.draftPicks.length) {
        ctx.textAlign = 'right';
        ctx.font = '12px system-ui, sans-serif';
        race.draftPicks.forEach((card, i) => {
          ctx.fillStyle = 'rgba(255,210,62,0.85)';
          ctx.fillText(`已选 ${card.name}`, VIEW.width - 12, 130 + i * 18);
        });
      }
    }

    // Drift formula row (P0-1): the score being built, as an equation.
    // Live while drifting; the last scored drift lingers for 2 seconds.
    let formula = null;
    if (p.drifting) {
      const speedMult = 1 + 0.8 * Math.min(1, Math.hypot(p.vx, p.vy) / p.spec.topSpeed);
      const chain = p.chain + 1;
      const points = Math.round(p.driftTime * chain * speedMult * 100);
      formula = { time: p.driftTime, chain, speedMult, points, tier: p.driftTier, live: true };
    } else {
      if (p.lastDrift && p.lastDrift !== lastDriftSeen) {
        lastDriftSeen = p.lastDrift;
        lastDriftFrame = frame;
      }
      if (lastDriftSeen && frame - lastDriftFrame < 120) {
        formula = { ...lastDriftSeen, live: false };
      }
    }
    if (formula) {
      const col = formula.tier >= 0 ? DRIFT_TIERS[formula.tier].color : PALETTE.hudText;
      ctx.textAlign = 'center';
      ctx.font = 'bold 17px ui-monospace, monospace';
      ctx.globalAlpha = formula.live ? 1 : 0.75;
      ctx.fillStyle = col;
      ctx.fillText(
        `DRIFT ${formula.time.toFixed(1)}s x CHAIN ${formula.chain} x SPEED ${formula.speedMult.toFixed(1)} = +${formula.points}`,
        VIEW.width / 2,
        VIEW.height - 52,
      );
      ctx.globalAlpha = 1;
    }

    // Controls hint, bottom right.
    ctx.textAlign = 'right';
    ctx.font = '12px system-ui, sans-serif';
    ctx.fillStyle = 'rgba(245,241,230,0.75)';
    ctx.fillText('↑ accelerate · ↓ brake · SPACE drift · R restart · P pause · M mute', VIEW.width - 16, VIEW.height - 12);

    // Messages (below the target / next-corner rows).
    let my = 130;
    for (const m of race.messages) {
      const a = Math.min(1, (m.dur - m.t) / 0.4, m.t / 0.15 + 0.2);
      ctx.globalAlpha = Math.max(0, Math.min(1, a));
      ctx.textAlign = 'center';
      ctx.font = 'bold 30px system-ui, sans-serif';
      ctx.fillStyle = PALETTE.gold;
      ctx.fillText(m.text, VIEW.width / 2, my);
      if (m.sub) {
        ctx.font = '16px system-ui, sans-serif';
        ctx.fillStyle = PALETTE.hudText;
        ctx.fillText(m.sub, VIEW.width / 2, my + 24);
        my += 24;
      }
      my += 44;
      ctx.globalAlpha = 1;
    }
  }

  function drawMinimap(race) {
    const mw = 210;
    const mh = 132;
    const mx = 16;
    const my = VIEW.height - mh - 16;
    ctx.fillStyle = 'rgba(10,14,20,0.72)';
    roundRect(ctx, mx, my, mw, mh, 8);
    ctx.fill();
    const scale = Math.min((mw - 24) / TRACK.world.width, (mh - 24) / TRACK.world.height);
    const ox = mx + (mw - TRACK.world.width * scale) / 2;
    const oy = my + (mh - TRACK.world.height * scale) / 2;
    ctx.save();
    ctx.translate(ox, oy);
    ctx.scale(scale, scale);
    ctx.strokeStyle = 'rgba(255,255,255,0.85)';
    ctx.lineWidth = 10;
    ctx.lineJoin = 'round';
    ctx.stroke(TRACK_PATH);
    ctx.strokeStyle = '#ff5a3c';
    ctx.lineWidth = 10;
    ctx.beginPath();
    const fp = pointAt(0);
    ctx.moveTo(fp.x - 8, fp.y);
    ctx.lineTo(fp.x + 8, fp.y);
    ctx.stroke();
    for (const car of race.cars) {
      ctx.fillStyle = car.isPlayer ? PALETTE.gold : car.spec.color;
      ctx.beginPath();
      ctx.arc(car.x, car.y, car.isPlayer ? 13 : 9, 0, Math.PI * 2);
      ctx.fill();
      if (car.isPlayer) {
        ctx.strokeStyle = '#ffffff';
        ctx.lineWidth = 3;
        ctx.stroke();
      }
    }
    // Corner dots on the minimap (P0-5): gold for each named bend, white
    // for the one ahead. Drawn inside the map transform, in world units.
    const nc = nextCorner(race.player.s);
    for (const c of CORNERS) {
      const cp = pointAt(c.s);
      ctx.fillStyle = c === nc.corner ? '#ffffff' : PALETTE.gold;
      ctx.beginPath();
      ctx.arc(cp.x, cp.y, c === nc.corner ? 16 : 11, 0, Math.PI * 2);
      ctx.fill();
    }
    ctx.restore();
    ctx.textAlign = 'left';
    ctx.font = 'bold 11px system-ui, sans-serif';
    ctx.fillStyle = PALETTE.hudDim;
    ctx.fillText('EMBER COAST', mx + 8, my + 14);
  }

  function drawCountdown(race) {
    const t = race.countdownT;
    const lightsOn = t > 2 ? 1 : t > 1 ? 2 : t > 0 ? 3 : 0;
    const lit = t > 0 ? Math.ceil(t) : 0;
    ctx.save();
    ctx.fillStyle = 'rgba(8,10,14,0.45)';
    ctx.fillRect(0, 0, VIEW.width, VIEW.height);
    // Dark panel so the lights and text read over the road.
    ctx.fillStyle = 'rgba(8,10,14,0.62)';
    roundRect(ctx, VIEW.width / 2 - 320, 110, 640, 380, 16);
    ctx.fill();
    ctx.textAlign = 'center';
    ctx.font = 'bold 26px system-ui, sans-serif';
    ctx.fillStyle = PALETTE.hudText;
    ctx.fillText('EMBER COAST CIRCUIT', VIEW.width / 2, 150);
    ctx.font = '16px system-ui, sans-serif';
    ctx.fillStyle = PALETTE.hudDim;
    ctx.fillText('3 laps · 6 cars · brake late, drift the hairpin', VIEW.width / 2, 180);
    for (let i = 0; i < 3; i += 1) {
      const x = VIEW.width / 2 - 90 + i * 90;
      const y = 330;
      ctx.beginPath();
      ctx.arc(x, y, 34, 0, Math.PI * 2);
      ctx.fillStyle = '#20262e';
      ctx.fill();
      ctx.lineWidth = 4;
      ctx.strokeStyle = '#3a434e';
      ctx.stroke();
      if (i < lightsOn) {
        ctx.fillStyle = '#ff2d2d';
        ctx.beginPath();
        ctx.arc(x, y, 26, 0, Math.PI * 2);
        ctx.fill();
        ctx.fillStyle = 'rgba(255,255,255,0.5)';
        ctx.beginPath();
        ctx.arc(x - 7, y - 8, 8, 0, Math.PI * 2);
        ctx.fill();
      }
    }
    ctx.font = 'bold 20px system-ui, sans-serif';
    ctx.fillStyle = PALETTE.hudText;
    ctx.fillText(lit > 0 ? `${lit}` : 'GO!', VIEW.width / 2, 430);
    ctx.font = '14px system-ui, sans-serif';
    ctx.fillStyle = PALETTE.hudDim;
    ctx.fillText('Hold ↑ to launch — press it before green and it is a +3s jump start', VIEW.width / 2, 460);
    ctx.restore();
  }

  function drawMenu(race, mouse) {
    // Poster view of the whole circuit as a dimmed backdrop, with the
    // grid cars parked on the start straight.
    const scale = Math.min(VIEW.width / TRACK.world.width, VIEW.height / TRACK.world.height);
    const ox = (VIEW.width - TRACK.world.width * scale) / 2;
    const oy = (VIEW.height - TRACK.world.height * scale) / 2;
    ctx.fillStyle = PALETTE.grass;
    ctx.fillRect(0, 0, VIEW.width, VIEW.height);
    ctx.save();
    ctx.translate(ox, oy);
    ctx.scale(scale, scale);
    ctx.fillStyle = PALETTE.sea;
    ctx.fillRect(0, 1468, TRACK.world.width, TRACK.world.height - 1468);
    ctx.fillStyle = PALETTE.sand;
    ctx.fillRect(0, 1408, TRACK.world.width, 60);
    ctx.lineJoin = 'round';
    ctx.lineCap = 'round';
    ctx.strokeStyle = PALETTE.asphaltEdge;
    ctx.lineWidth = TRACK.halfWidth * 2 + 8;
    ctx.stroke(TRACK_PATH);
    ctx.strokeStyle = PALETTE.kerbWhite;
    ctx.lineWidth = TRACK.halfWidth * 2 - 2;
    ctx.stroke(TRACK_PATH);
    ctx.strokeStyle = PALETTE.asphalt;
    ctx.lineWidth = TRACK.halfWidth * 2 - 10;
    ctx.stroke(TRACK_PATH);
    ctx.strokeStyle = PALETTE.line;
    ctx.lineWidth = 3;
    ctx.setLineDash([20, 26]);
    ctx.stroke(TRACK_PATH);
    ctx.setLineDash([]);
    drawFinishLine(ctx, 0);
    // Grid cars parked on the start straight.
    for (const car of race.cars) drawCar(ctx, car, car.isPlayer);
    ctx.restore();
    // Dim the poster so the title and cards read.
    ctx.fillStyle = 'rgba(8,10,14,0.55)';
    ctx.fillRect(0, 0, VIEW.width, VIEW.height);

    // Title.
    ctx.textAlign = 'center';
    ctx.font = 'bold 54px system-ui, sans-serif';
    ctx.fillStyle = PALETTE.hudText;
    ctx.fillText('EMBER COAST CIRCUIT', VIEW.width / 2, 66);
    ctx.font = '17px system-ui, sans-serif';
    ctx.fillStyle = PALETTE.hudDim;
    ctx.fillText('A 3-lap top-down racer on the coast — brake late, drift the hairpin, charge the boost', VIEW.width / 2, 96);

    // Car cards.
    const cards = menuHitAreas().cards;
    cards.forEach((r, i) => {
      const spec = CARS[i];
      const hover = mouse && mouse.x >= r.x && mouse.x <= r.x + r.w && mouse.y >= r.y && mouse.y <= r.y + r.h;
      const selected = race.selectedCar === i;
      ctx.fillStyle = selected ? 'rgba(255,210,62,0.16)' : 'rgba(10,14,20,0.78)';
      roundRect(ctx, r.x, r.y, r.w, r.h, 12);
      ctx.fill();
      ctx.lineWidth = selected ? 3 : 1;
      ctx.strokeStyle = selected ? PALETTE.gold : (hover ? '#8a94a0' : '#39424d');
      ctx.stroke();
      // Car drawn top-down, facing right.
      ctx.save();
      ctx.translate(r.x + r.w / 2, r.y + 52);
      ctx.scale(1.35, 1.35);
      const fake = { spec, x: 0, y: 0, angle: 0 };
      drawCar(ctx, fake, false);
      ctx.restore();
      ctx.textAlign = 'center';
      ctx.font = 'bold 22px system-ui, sans-serif';
      ctx.fillStyle = spec.color;
      ctx.fillText(spec.name, r.x + r.w / 2, r.y + 108);
      ctx.font = '13px system-ui, sans-serif';
      ctx.fillStyle = PALETTE.hudDim;
      ctx.fillText(`${spec.tag} · #${spec.number}`, r.x + r.w / 2, r.y + 128);
      // One line of personality (P2-1): how the car feels, not just numbers.
      ctx.font = 'bold 13px system-ui, sans-serif';
      ctx.fillStyle = spec.color;
      ctx.fillText(spec.persona, r.x + r.w / 2, r.y + 148);
      // Stat bars: top speed / acceleration / grip.
      const bars = [
        ['TOP SPEED', spec.topSpeed / 575],
        ['ACCEL', spec.accel / 360],
        ['GRIP', spec.grip / 1.38],
      ];
      bars.forEach((b, bi) => {
        const by = r.y + 164 + bi * 16;
        ctx.textAlign = 'left';
        ctx.font = '10px system-ui, sans-serif';
        ctx.fillStyle = PALETTE.hudDim;
        ctx.fillText(b[0], r.x + 16, by);
        ctx.fillStyle = 'rgba(255,255,255,0.18)';
        ctx.fillRect(r.x + 86, by - 8, r.w - 102, 7);
        ctx.fillStyle = spec.color;
        ctx.fillRect(r.x + 86, by - 8, (r.w - 102) * b[1], 7);
      });
      ctx.textAlign = 'center';
      ctx.font = '12px system-ui, sans-serif';
      ctx.fillStyle = PALETTE.hudText;
      ctx.fillText(`[${i + 1}]`, r.x + r.w / 2, r.y + r.h - 10);
    });

    // Start button.
    const b = menuHitAreas().start;
    const bHover = mouse && mouse.x >= b.x && mouse.x <= b.x + b.w && mouse.y >= b.y && mouse.y <= b.y + b.h;
    ctx.fillStyle = bHover ? '#ffcf3d' : PALETTE.gold;
    roundRect(ctx, b.x, b.y, b.w, b.h, 10);
    ctx.fill();
    ctx.fillStyle = '#1a1206';
    ctx.font = 'bold 22px system-ui, sans-serif';
    ctx.textAlign = 'center';
    ctx.fillText('START RACE  —  ENTER', b.x + b.w / 2, b.y + 33);

    ctx.font = '13px system-ui, sans-serif';
    ctx.fillStyle = PALETTE.hudDim;
    ctx.fillText('↑ accelerate · ↓ brake / reverse · ← → steer · SPACE handbrake drift · P pause · M mute', VIEW.width / 2, VIEW.height - 14);
    if (race.bestLapEver) {
      ctx.fillStyle = PALETTE.gold;
      ctx.fillText(`Your best lap here: ${fmtTime(race.bestLapEver)}`, VIEW.width / 2, VIEW.height - 36);
    }
  }

  function drawResults(race) {
    ctx.fillStyle = 'rgba(8,10,14,0.72)';
    ctx.fillRect(0, 0, VIEW.width, VIEW.height);
    const res = race.results;
    const pw = 860;
    const ph = 700;
    const px = (VIEW.width - pw) / 2;
    const py = (VIEW.height - ph) / 2;
    ctx.fillStyle = '#12161d';
    roundRect(ctx, px, py, pw, ph, 14);
    ctx.fill();
    ctx.strokeStyle = PALETTE.gold;
    ctx.lineWidth = 2;
    ctx.stroke();
    ctx.textAlign = 'center';
    ctx.font = 'bold 15px system-ui, sans-serif';
    ctx.fillStyle = PALETTE.hudDim;
    ctx.fillText('WHAT HAPPENED', VIEW.width / 2, py + 34);
    ctx.font = 'bold 44px system-ui, sans-serif';
    ctx.fillStyle = res.position === 1 ? PALETTE.gold : PALETTE.hudText;
    const ordinal = ['1st', '2nd', '3rd', '4th', '5th', '6th'][res.position - 1];
    ctx.fillText(res.position === 1 ? 'YOU WIN — 1st of 6' : `${ordinal} of 6`, VIEW.width / 2, py + 84);
    ctx.font = '18px system-ui, sans-serif';
    ctx.fillStyle = PALETTE.hudText;
    ctx.fillText(`Total ${res.totalText}${res.penalty > 0 ? `  (includes +${res.penalty.toFixed(1)}s penalty)` : ''}   ·   Best lap ${res.bestLapText}`, VIEW.width / 2, py + 114);
    // Medal + the one reachable next goal (P1-2): a single line, never a list.
    ctx.font = 'bold 16px system-ui, sans-serif';
    if (res.medal) {
      ctx.fillStyle = res.medal === 'GOLD' ? PALETTE.gold : res.medal === 'SILVER' ? '#c0c8d0' : '#d08a4a';
      ctx.fillText(`MEDAL: ${res.medal} LAP`, VIEW.width / 2, py + 140);
    }
    if (res.hook) {
      ctx.fillStyle = PALETTE.gold;
      ctx.fillText(res.hook, VIEW.width / 2, py + 162);
    }
    if (res.targetBeaten) {
      ctx.fillStyle = '#4ade80';
      ctx.fillText('新纪录！跑进目标时间', VIEW.width / 2, py + 184);
    }

    // Lap times.
    const top = py + (res.targetBeaten ? 206 : 188);
    ctx.textAlign = 'left';
    ctx.font = 'bold 14px system-ui, sans-serif';
    ctx.fillStyle = PALETTE.hudDim;
    ctx.fillText('LAP TIMES', px + 36, top);
    ctx.font = '17px ui-monospace, monospace';
    ctx.fillStyle = PALETTE.hudText;
    res.lapTimes.forEach((t, i) => {
      ctx.fillText(`Lap ${i + 1}`, px + 36, top + 28 + i * 26);
      ctx.fillText(t, px + 130, top + 28 + i * 26);
    });

    // Standings.
    ctx.font = 'bold 14px system-ui, sans-serif';
    ctx.fillStyle = PALETTE.hudDim;
    ctx.fillText('FINISH', px + 300, top);
    ctx.font = '15px system-ui, sans-serif';
    res.standings.forEach((s, i) => {
      const y = top + 28 + i * 26;
      ctx.fillStyle = s.isPlayer ? PALETTE.gold : s.color;
      ctx.fillText(`${s.pos}. ${s.name}`, px + 300, y);
      ctx.fillStyle = PALETTE.hudText;
      ctx.textAlign = 'right';
      ctx.fillText(s.time, px + 540, y);
      ctx.textAlign = 'left';
    });

    // Stats grid (4 x 2): drift score joins the numbers (P0-1).
    const stats = [
      ['TOP SPEED', `${res.topSpeedKmh} km/h`],
      ['DRIFTS', String(res.drifts)],
      ['DRIFT SCORE', String(res.driftScore || 0)],
      ['BEST LAP', res.bestLapText],
      ['OFF TRACK', String(res.offTrack)],
      ['SCRAPES', String(res.scrapes)],
      ['OVERTAKES', String(res.overtakes)],
      ['LONGEST DRIFT', res.driftLongest ? `${res.driftLongest.toFixed(2)}s` : '--'],
    ];
    const sy = top + 178;
    ctx.font = 'bold 13px system-ui, sans-serif';
    stats.forEach((s, i) => {
      const col = i % 4;
      const row = Math.floor(i / 4);
      const x = px + 36 + col * 200;
      const y = sy + row * 56;
      ctx.fillStyle = PALETTE.hudDim;
      ctx.fillText(s[0], x, y);
      ctx.font = 'bold 22px system-ui, sans-serif';
      ctx.fillStyle = PALETTE.hudText;
      ctx.fillText(s[1], x, y + 28);
      ctx.font = 'bold 13px system-ui, sans-serif';
    });

    // Per-corner times (P0-6): the slowest bend is red.
    const cy = sy + 104;
    ctx.font = 'bold 14px system-ui, sans-serif';
    ctx.fillStyle = PALETTE.hudDim;
    ctx.fillText('CORNER TIMES — BEST LAP', px + 36, cy);
    ctx.font = '15px ui-monospace, monospace';
    res.cornerTimes.forEach((c, i) => {
      const x = px + 36 + i * 160;
      ctx.fillStyle = c.slowest ? '#ff6b5e' : PALETTE.hudText;
      ctx.fillText(`${c.name} ${c.time != null ? c.time.toFixed(2) : '--'}s`, x, cy + 26);
    });

    // What cost time + the one tip (P0-6). The TIP is the verdict now:
    // one actionable line, not a second paragraph.
    const ly = cy + 56;
    ctx.textAlign = 'center';
    ctx.font = '15px system-ui, sans-serif';
    ctx.fillStyle = PALETTE.hudText;
    const shownLosses = res.losses.slice(0, 3);
    shownLosses.forEach((line, i) => {
      ctx.fillText(line, VIEW.width / 2, ly + i * 20);
    });
    const tipY = ly + shownLosses.length * 20 + 8;
    ctx.font = 'italic 16px system-ui, sans-serif';
    ctx.fillStyle = PALETTE.gold;
    ctx.fillText(`TIP：${res.tip}`, VIEW.width / 2, tipY);
    if (res.draftPicks.length) {
      ctx.font = '14px system-ui, sans-serif';
      ctx.fillStyle = PALETTE.hudDim;
      ctx.fillText(`构筑：${res.draftPicks.map((c) => c.name).join(' · ')}`, VIEW.width / 2, tipY + 22);
    }
    // Big "race again" button (P2-2): R restarts in under 0.3 s.
    const bw = 280;
    const bh = 40;
    const bx = (VIEW.width - bw) / 2;
    const by = py + ph - 64;
    ctx.fillStyle = PALETTE.gold;
    roundRect(ctx, bx, by, bw, bh, 10);
    ctx.fill();
    ctx.fillStyle = '#1a1206';
    ctx.font = 'bold 20px system-ui, sans-serif';
    ctx.fillText('再来一圈 (R)', VIEW.width / 2, by + 27);
    ctx.font = '13px system-ui, sans-serif';
    ctx.fillStyle = PALETTE.hudDim;
    ctx.fillText('M mute · your best lap is saved on this machine', VIEW.width / 2, py + ph - 14);
  }

  function drawPaused() {
    ctx.fillStyle = 'rgba(8,10,14,0.6)';
    ctx.fillRect(0, 0, VIEW.width, VIEW.height);
    ctx.textAlign = 'center';
    ctx.font = 'bold 44px system-ui, sans-serif';
    ctx.fillStyle = PALETTE.hudText;
    ctx.fillText('PAUSED', VIEW.width / 2, VIEW.height / 2 - 10);
    ctx.font = '16px system-ui, sans-serif';
    ctx.fillStyle = PALETTE.hudDim;
    ctx.fillText('P to resume · R to restart', VIEW.width / 2, VIEW.height / 2 + 26);
  }

  return {
    draw(race, screen, mouse) {
      frame += 1;
      ctx.clearRect(0, 0, VIEW.width, VIEW.height);
      if (screen === SCREEN_MENU) {
        drawMenu(race, mouse);
        return;
      }
      drawWorld(race);
      if (screen === SCREEN_COUNTDOWN) {
        drawCountdown(race);
        drawHud(race);
      } else if (screen === SCREEN_RACE) {
        drawHud(race);
      } else if (screen === SCREEN_PAUSED) {
        drawHud(race);
        drawPaused();
      } else if (screen === SCREEN_RESULTS) {
        drawResults(race);
      }
    },
  };
}

// Menu hit areas, shared by the renderer and the click handling in main.
export function menuHitAreas() {
  const cw = 300;
  const ch = 218;
  const gap = 24;
  const total = cw * 3 + gap * 2;
  const x0 = (VIEW.width - total) / 2;
  const y0 = 380;
  return {
    cards: [0, 1, 2].map((i) => ({ x: x0 + i * (cw + gap), y: y0, w: cw, h: ch })),
    start: { x: (VIEW.width - 320) / 2, y: y0 + ch + 18, w: 320, h: 52 },
  };
}
