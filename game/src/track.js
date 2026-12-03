// Ember Coast Circuit — the track itself: a closed Catmull-Rom spline
// through hand-placed control points, resampled to uniform arc length.
// Everything about position on track (distance along, nearest point,
// curvature ahead) lives here; nothing here touches the DOM.
//
// Shape, read clockwise from the start/finish straight on the coast:
// a long straight, a fast right-hander up the east side, a tight hairpin
// at the north-east, S-bends through the middle, and a long left sweep
// home. The hairpin is the corner the whole game is about.
import { TRACK_HALF_WIDTH, WORLD } from './config.js';

// Control points (world units, y down). The start/finish line sits on the
// first segment, heading east along the coast. The west end sweeps down
// and joins the straight gently, so the start line itself is straight.
const POINTS = [
  [500, 1290],
  [1000, 1290],
  [1600, 1290],
  [1950, 1250],
  [2150, 1080],
  [2220, 840],
  [2160, 600],
  [2000, 400],
  [1760, 360],
  [1540, 420],
  [1400, 620],
  [1240, 760],
  [1040, 640],
  [820, 560],
  [580, 700],
  [400, 950],
  [330, 1180],
];

// --- Corners: five named bends, each with a landmark ---------------------
// Centres are measured from the curvature peaks (see longplay notes):
// Lighthouse ~s1750, hairpin apex s3424, V-chicane ~s3800, S-bends
// ~s4200, home sweep ~s4750. Names are shown on the HUD, the minimap
// and the results report; the landmark is drawn procedurally in render.js.
export const CORNERS = [
  { id: 'lighthouse', name: '灯塔弯', nameEn: 'LIGHTHOUSE', s: 1750, from: 1300, to: 2150, dir: '右快弯', turn: 'right', landmark: 'lighthouse', tip: '灯塔弯：别全松油门，贴着外线带速过去' },
  { id: 'hairpin', name: '断桥发夹', nameEn: 'HAIRPIN', s: 3424, from: 2900, to: 3600, dir: '左发夹', turn: 'left', landmark: 'broken-bridge', tip: '断桥发夹：提前 0.3 秒松油门，按住 SPACE 漂进去' },
  { id: 'chicane', name: 'V 形弯', nameEn: 'V-CHICANE', s: 3800, from: 3600, to: 4050, dir: '左右切弯', turn: 'chicane', landmark: 'gas-station', tip: 'V 形弯：第一个弯别贪，留着速度出第二个弯' },
  { id: 's-bends', name: '棕榈 S 弯', nameEn: 'PALM S', s: 4200, from: 4050, to: 4500, dir: '连续 S 弯', turn: 's', landmark: 'palms', tip: '棕榈 S 弯：重心一次转到位，别在中间刹车' },
  { id: 'home', name: '回家大弯', nameEn: 'HOME SWEEP', s: 4750, from: 4500, to: 4948, dir: '左大弯', turn: 'left', landmark: 'kerbs', tip: '回家大弯：全油门贴内线，终点就在弯后' },
];
// Sector (0-7) -> corner id, for the per-corner timing in the report.
// Sectors 0-1 are the two straights; the rest belong to a corner.
export const SECTOR_CORNER = ['straight', 'straight', 'lighthouse', 'lighthouse', 'hairpin', 'hairpin', 'chicane', 's-bends'];
// The home sweep wraps the start line: sector 7's tail and sector 0's
// head are both home-sweep driving; the report groups sector 7 with it.
export const CORNER_SECTORS = {
  lighthouse: [2, 3],
  hairpin: [4, 5],
  chicane: [6],
  's-bends': [7],
  home: [0, 1],
};

export function cornerAt(s) {
  const wrapped = ((s % S.length) + S.length) % S.length;
  for (const c of CORNERS) {
    if (wrapped >= c.from && wrapped <= c.to) return c;
  }
  return null;
}

// Next named corner ahead of s (within one lap), with distance to its entry.
export function nextCorner(s) {
  const wrapped = ((s % S.length) + S.length) % S.length;
  let best = null;
  let bestD = Infinity;
  for (const c of CORNERS) {
    let d = c.from - wrapped;
    if (d < 0) d += S.length;
    if (d < bestD) {
      bestD = d;
      best = c;
    }
  }
  return { corner: best, dist: bestD };
}

// --- Overtaking windows: the road itself widens, the centreline never moves.
// East fast-bend entry (Lighthouse, s 1250-1550), V-chicane exit
// (s 3900-4200) and the S-bends exit straight (s 4300-4600) are 15%
// wider: 69 px half-width instead of 60. AI takes the outside line there,
// leaving the inside open for the player.
export const WIDEN_WINDOWS = [
  { from: 1250, to: 1550 },
  { from: 3900, to: 4200 },
  { from: 4300, to: 4600 },
];

export function halfWidthAt(s) {
  const wrapped = ((s % S.length) + S.length) % S.length;
  for (const w of WIDEN_WINDOWS) {
    if (wrapped >= w.from && wrapped <= w.to) return TRACK_HALF_WIDTH * 1.15;
  }
  return TRACK_HALF_WIDTH;
}

export function inOvertakeWindow(s) {
  const wrapped = ((s % S.length) + S.length) % S.length;
  for (const w of WIDEN_WINDOWS) {
    if (wrapped >= w.from - 300 && wrapped <= w.to) return true;
  }
  return false;
}

export const SECTOR_COUNT = 8;

function catmull(p0, p1, p2, p3, t) {
  const t2 = t * t;
  const t3 = t2 * t;
  return [
    0.5 * (2 * p1[0] + (-p0[0] + p2[0]) * t + (2 * p0[0] - 5 * p1[0] + 4 * p2[0] - p3[0]) * t2 + (-p0[0] + 3 * p1[0] - 3 * p2[0] + p3[0]) * t3),
    0.5 * (2 * p1[1] + (-p0[1] + p2[1]) * t + (2 * p0[1] - 5 * p1[1] + 4 * p2[1] - p3[1]) * t2 + (-p0[1] + 3 * p1[1] - 3 * p2[1] + p3[1]) * t3),
  ];
}

function wrap(i, n) {
  return ((i % n) + n) % n;
}

function buildSamples() {
  const raw = [];
  const n = POINTS.length;
  const SUB = 32;
  for (let i = 0; i < n; i += 1) {
    const p0 = POINTS[wrap(i - 1, n)];
    const p1 = POINTS[i];
    const p2 = POINTS[wrap(i + 1, n)];
    const p3 = POINTS[wrap(i + 2, n)];
    for (let k = 0; k < SUB; k += 1) raw.push(catmull(p0, p1, p2, p3, k / SUB));
  }
  // Cumulative length, then resample at a uniform 4 px step so index and
  // arc length stay proportional (index * 4 ~= distance along track).
  const cum = [0];
  for (let i = 1; i <= raw.length; i += 1) {
    const a = raw[i - 1];
    const b = raw[i % raw.length];
    cum.push(cum[i - 1] + Math.hypot(b[0] - a[0], b[1] - a[1]));
  }
  const total = cum[cum.length - 1];
  const step = 4;
  const count = Math.floor(total / step);
  const xs = new Float64Array(count);
  const ys = new Float64Array(count);
  let j = 0;
  for (let i = 0; i < count; i += 1) {
    const d = i * step;
    while (j < cum.length - 2 && cum[j + 1] < d) j += 1;
    const segLen = cum[j + 1] - cum[j] || 1;
    const t = (d - cum[j]) / segLen;
    const a = raw[j % raw.length];
    const b = raw[(j + 1) % raw.length];
    xs[i] = a[0] + (b[0] - a[0]) * t;
    ys[i] = a[1] + (b[1] - a[1]) * t;
  }
  return { xs, ys, count, step, length: count * step };
}

// Signed curvature at each sample, smoothed over a window: the corner
// speeds and the AI braking both read this.
function buildCurvature(xs, ys, count) {
  const curv = new Float64Array(count);
  for (let i = 0; i < count; i += 1) {
    const a = [xs[wrap(i - 6, count)], ys[wrap(i - 6, count)]];
    const b = [xs[i], ys[i]];
    const c = [xs[wrap(i + 6, count)], ys[wrap(i + 6, count)]];
    const v1 = [b[0] - a[0], b[1] - a[1]];
    const v2 = [c[0] - b[0], c[1] - b[1]];
    const cross = v1[0] * v2[1] - v1[1] * v2[0];
    const l1 = Math.hypot(v1[0], v1[1]) || 1;
    const l2 = Math.hypot(v2[0], v2[1]) || 1;
    // sin(angle between the two chords) / mean chord length ~= 1/radius.
    curv[i] = (cross / (l1 * l2)) / ((l1 + l2) / 2);
  }
  // Smooth: three passes of a 5-wide box filter.
  for (let pass = 0; pass < 3; pass += 1) {
    const out = new Float64Array(count);
    for (let i = 0; i < count; i += 1) {
      let s = 0;
      for (let k = -2; k <= 2; k += 1) s += curv[wrap(i + k, count)];
      out[i] = s / 5;
    }
    curv.set(out);
  }
  return curv;
}

const S = buildSamples();
const CURV = buildCurvature(S.xs, S.ys, S.count);

// The hairpin is the tightest left/right bend: the sharpest sustained
// curvature on the loop. Shots and the "BRAKE!" hint read this.
let hairpinS = 0;
let hairpinCurv = 0;
for (let i = 0; i < S.count; i += 1) {
  const a = Math.abs(CURV[i]);
  if (a > hairpinCurv) {
    hairpinCurv = a;
    hairpinS = i * S.step;
  }
}

export const TRACK = {
  length: S.length,
  count: S.count,
  step: S.step,
  halfWidth: TRACK_HALF_WIDTH,
  hairpinS,
  hairpinCurv,
  world: WORLD,
  points: POINTS,
};

function idxAt(s) {
  const wrapped = ((s % S.length) + S.length) % S.length;
  return Math.floor(wrapped / S.step) % S.count;
}

export function pointAt(s) {
  const i = idxAt(s);
  return { x: S.xs[i], y: S.ys[i] };
}

export function tangentAt(s) {
  const i = idxAt(s);
  const j = (i + 1) % S.count;
  const dx = S.xs[j] - S.xs[i];
  const dy = S.ys[j] - S.ys[i];
  const len = Math.hypot(dx, dy) || 1;
  return { x: dx / len, y: dy / len };
}

export function curvatureAt(s) {
  return CURV[idxAt(s)];
}

// Max absolute curvature in the next `ahead` px: what the driver (and the
// AI) uses to pick a corner speed. Returns { max, at }.
export function maxCurvatureAhead(s, ahead) {
  const start = idxAt(s);
  const steps = Math.ceil(ahead / S.step);
  let max = 0;
  let at = 0;
  for (let k = 0; k <= steps; k += 1) {
    const c = Math.abs(CURV[(start + k) % S.count]);
    if (c > max) {
      max = c;
      at = k * S.step;
    }
  }
  return { max, at };
}

// Nearest point on the centreline. `hint` is the sample index from the
// last call for the same car: a local window around it is searched first
// (cheap, and correct while the car moves continuously); every 30th call
// a full scan re-anchors it so a spin or a teleport cannot strand it.
export function nearestOnTrack(x, y, hint, callCount) {
  const n = S.count;
  let best = -1;
  let bestD2 = Infinity;
  const scan = (from, to) => {
    for (let i = from; i < to; i += 1) {
      const k = ((i % n) + n) % n;
      const dx = S.xs[k] - x;
      const dy = S.ys[k] - y;
      const d2 = dx * dx + dy * dy;
      if (d2 < bestD2) {
        bestD2 = d2;
        best = k;
      }
    }
  };
  if (hint === null || hint === undefined || (callCount % 30 === 0)) {
    scan(0, n);
  } else {
    scan(hint - 80, hint + 80);
    // The window missed (a big slide or a respawn): fall back to a full scan.
    if (bestD2 > 220 * 220) {
      bestD2 = Infinity;
      scan(0, n);
    }
  }
  const px = S.xs[best];
  const py = S.ys[best];
  const dist = Math.sqrt(bestD2);
  // Signed lateral offset: positive = left of the direction of travel.
  const j = (best + 1) % n;
  const tx = S.xs[j] - px;
  const ty = S.ys[j] - py;
  const len = Math.hypot(tx, ty) || 1;
  const lateral = ((x - px) * (-ty / len)) + ((y - py) * (tx / len));
  // On-track uses the local half-width: the three widened overtaking
  // windows are genuinely wider road, not just paint.
  const halfWidth = halfWidthAt(best * S.step);
  return {
    index: best,
    s: best * S.step,
    x: px,
    y: py,
    dist,
    lateral,
    halfWidth,
    onTrack: dist <= halfWidth,
  };
}

// Which of the 8 sectors a distance-along belongs to.
export function sectorOf(s) {
  const wrapped = ((s % S.length) + S.length) % S.length;
  return Math.floor((wrapped / S.length) * SECTOR_COUNT) % SECTOR_COUNT;
}

// Distance along the track the car has covered since the start line,
// given its lap count and current s.
export function raceProgress(lap, s) {
  return lap * S.length + ((s % S.length) + S.length) % S.length;
}
