// All drawing: the coast, the track, the cars, the HUD, the menus and
// the race report. Reads race state, draws pixels, keeps no game rules.
// The camera follows the player; the menu shows the whole circuit as a
// poster. Speed lines, shake and particles are visual only.
import { VIEW, CARS, PALETTE, LAPS, KMH_PER_PX } from './config.js';
import { TRACK, pointAt, tangentAt, nearestOnTrack } from './track.js';
import { DRIFT_TIERS } from './car.js';
import { SCREEN_MENU, SCREEN_COUNTDOWN, SCREEN_RACE, SCREEN_PAUSED, SCREEN_RESULTS, fmtTime } from './game.js';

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

  function drawWorld(race) {
    const p = race.player;
    // Camera: follow the player with a little look-ahead, clamped to the
    // world, plus shake from scrapes.
    const lookX = p ? p.vx * 0.22 : 0;
    const lookY = p ? p.vy * 0.22 : 0;
    const cx = p ? p.x + lookX : TRACK.world.width / 2;
    const cy = p ? p.y + lookY : TRACK.world.height / 2;
    const sh = race.shake || 0;
    const shx = sh > 0 ? (Math.random() - 0.5) * sh : 0;
    const shy = sh > 0 ? (Math.random() - 0.5) * sh : 0;
    const ox = Math.max(0, Math.min(TRACK.world.width - VIEW.width, cx - VIEW.width / 2)) + shx;
    const oy = Math.max(0, Math.min(TRACK.world.height - VIEW.height, cy - VIEW.height / 2)) + shy;
    ctx.save();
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
    ctx.textAlign = 'right';
    ctx.font = 'bold 40px system-ui, sans-serif';
    ctx.fillStyle = kmh > 200 ? PALETTE.gold : PALETTE.hudText;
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
    if (p.boostTimer > 0 && p.boostTier >= 0) {
      ctx.fillStyle = DRIFT_TIERS[p.boostTier].color;
      ctx.font = 'bold 12px system-ui, sans-serif';
      ctx.fillText(`BOOST ${DRIFT_TIERS[p.boostTier].name}`, VIEW.width - 300, 58);
    }

    // Speed lines at high speed (visual only).
    if (Math.hypot(p.vx, p.vy) > 430) {
      ctx.strokeStyle = 'rgba(255,255,255,0.25)';
      ctx.lineWidth = 2;
      const rng = mulberry32(frame);
      for (let i = 0; i < 10; i += 1) {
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

    // Controls hint, bottom right.
    ctx.textAlign = 'right';
    ctx.font = '12px system-ui, sans-serif';
    ctx.fillStyle = 'rgba(245,241,230,0.75)';
    ctx.fillText('↑ accelerate · ↓ brake · SPACE drift · R restart · P pause · M mute', VIEW.width - 16, VIEW.height - 12);

    // Messages.
    let my = 84;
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
      // Stat bars: top speed / acceleration / grip.
      const bars = [
        ['TOP SPEED', spec.topSpeed / 575],
        ['ACCEL', spec.accel / 360],
        ['GRIP', spec.grip / 1.38],
      ];
      bars.forEach((b, bi) => {
        const by = r.y + 146 + bi * 18;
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
    const pw = 780;
    const ph = 600;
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

    // Lap times.
    ctx.textAlign = 'left';
    ctx.font = 'bold 14px system-ui, sans-serif';
    ctx.fillStyle = PALETTE.hudDim;
    ctx.fillText('LAP TIMES', px + 36, py + 156);
    ctx.font = '17px ui-monospace, monospace';
    ctx.fillStyle = PALETTE.hudText;
    res.lapTimes.forEach((t, i) => {
      ctx.fillText(`Lap ${i + 1}`, px + 36, py + 184 + i * 26);
      ctx.fillText(t, px + 130, py + 184 + i * 26);
    });

    // Standings.
    ctx.font = 'bold 14px system-ui, sans-serif';
    ctx.fillStyle = PALETTE.hudDim;
    ctx.fillText('FINISH', px + 300, py + 156);
    ctx.font = '15px system-ui, sans-serif';
    res.standings.forEach((s, i) => {
      const y = py + 184 + i * 26;
      ctx.fillStyle = s.isPlayer ? PALETTE.gold : s.color;
      ctx.fillText(`${s.pos}. ${s.name}`, px + 300, y);
      ctx.fillStyle = PALETTE.hudText;
      ctx.textAlign = 'right';
      ctx.fillText(s.time, px + 540, y);
      ctx.textAlign = 'left';
    });

    // Stats grid (below the lap times and standings).
    const stats = [
      ['TOP SPEED', `${res.topSpeedKmh} km/h`],
      ['DRIFTS', String(res.drifts)],
      ['OFF TRACK', String(res.offTrack)],
      ['SCRAPES', String(res.scrapes)],
      ['OVERTAKES', String(res.overtakes)],
      ['BEST LAP', res.bestLapText],
    ];
    ctx.font = 'bold 13px system-ui, sans-serif';
    stats.forEach((s, i) => {
      const col = i % 3;
      const row = Math.floor(i / 3);
      const x = px + 36 + col * 250;
      const y = py + 336 + row * 56;
      ctx.fillStyle = PALETTE.hudDim;
      ctx.fillText(s[0], x, y);
      ctx.font = 'bold 24px system-ui, sans-serif';
      ctx.fillStyle = PALETTE.hudText;
      ctx.fillText(s[1], x, y + 28);
      ctx.font = 'bold 13px system-ui, sans-serif';
    });

    // Verdict line: the report explains the race, not just the numbers.
    ctx.textAlign = 'center';
    ctx.font = 'italic 16px system-ui, sans-serif';
    ctx.fillStyle = PALETTE.hudText;
    const verdict = res.position === 1
      ? 'Clean laps, charged drifts, and the hairpin paid you back.'
      : res.drifts === 0
        ? 'You never drifted — the hairpin is where the boost lives. Hold SPACE through it.'
        : res.offTrack > 3
          ? 'Too much time on the grass. Brake before the kerbs, not on them.'
          : 'Close. One cleaner hairpin and the win is yours.';
    ctx.fillText(verdict, VIEW.width / 2, py + 478);
    ctx.font = 'bold 18px system-ui, sans-serif';
    ctx.fillStyle = PALETTE.gold;
    ctx.fillText('Press R to race again', VIEW.width / 2, py + 522);
    ctx.font = '13px system-ui, sans-serif';
    ctx.fillStyle = PALETTE.hudDim;
    ctx.fillText('M mute · your best lap is saved on this machine', VIEW.width / 2, py + 556);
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
