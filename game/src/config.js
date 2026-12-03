// Ember Coast Circuit — tuning numbers, car roster and palette.
// A single place for every number a designer would tune.
export const VIEW = { width: 1280, height: 720 };
export const WORLD = { width: 2400, height: 1600 };
export const STEP = 1 / 60;
export const LAPS = 3;
export const TRACK_HALF_WIDTH = 60;
export const BEST_KEY = 'ember-coast-best-lap';

// Speeds are px/s in world units; the HUD shows km/h = px/s * KMH_PER_PX.
export const KMH_PER_PX = 0.45;

// The three playable cars. Each one is a different silhouette, colour and
// set of numbers — the choice changes how the hairpin has to be driven.
export const CARS = [
  {
    id: 'kestrel',
    name: 'KESTREL',
    tag: 'Balanced',
    color: '#ff7a1a',
    dark: '#c24e00',
    accent: '#ffd23e',
    number: 7,
    topSpeed: 520,
    accel: 360,
    brake: 620,
    grip: 1.0,
    steer: 1.0,
    shape: 'coupe',
    // 性格：均衡，可预测。漂移充能与车尾稳定度都是基准 1.0。
    steerBias: 0,
    chargeRate: 1.0,
    driftStability: 1.0,
    blurb: 'Balanced — predictable everywhere. The honest car.',
    persona: '均衡 · 稳中带活',
  },
  {
    id: 'badger',
    name: 'BADGER',
    tag: 'High grip',
    color: '#14b8a6',
    dark: '#0a6e63',
    accent: '#e8fff9',
    number: 12,
    topSpeed: 478,
    accel: 330,
    brake: 660,
    grip: 1.38,
    steer: 1.12,
    shape: 'hatch',
    // 性格：转向不足 +15%（推头、稳），漂移充能慢 10%，但漂移中车尾更稳。
    steerBias: -0.15,
    chargeRate: 0.9,
    driftStability: 1.3,
    blurb: 'Understeer — pushes wide, never snaps. Slow to charge, steady in the slide.',
    persona: '稳 · 推头不甩尾',
  },
  {
    id: 'comet',
    name: 'COMET',
    tag: 'Top speed',
    color: '#8b5cf6',
    dark: '#5b21b6',
    accent: '#f5d0fe',
    number: 27,
    topSpeed: 575,
    accel: 305,
    brake: 580,
    grip: 0.84,
    steer: 0.92,
    shape: 'wedge',
    // 性格：转向过度 +15%（车尾活、转得快），漂移充能快 15%，但车尾更活、难收。
    steerBias: 0.15,
    chargeRate: 1.15,
    driftStability: 0.8,
    blurb: 'Oversteer — the tail is alive. Charges fast, snaps if you overcook it.',
    persona: '活 · 车尾灵、难收',
  },
];

// The five AI rivals: names, colours and base pace (fraction of the
// player's top speed before rubber-banding).
export const RIVALS = [
  { name: 'MARLOWE', color: '#e11d48', number: 3, pace: 0.985 },
  { name: 'OKAFOR', color: '#facc15', number: 21, pace: 0.975 },
  { name: 'SATO', color: '#38bdf8', number: 44, pace: 0.965 },
  { name: 'LINDQVIST', color: '#a3e635', number: 9, pace: 0.955 },
  { name: 'DUARTE', color: '#f472b6', number: 55, pace: 0.945 },
];

export const PALETTE = {
  grass: '#3d7a3a',
  grassDark: '#356b33',
  sand: '#d9c08a',
  sea: '#1d6f8e',
  seaDeep: '#155a75',
  asphalt: '#3a3f46',
  asphaltEdge: '#2c3036',
  kerbRed: '#d43d2a',
  kerbWhite: '#f2ede4',
  line: '#e8e4d8',
  hudBg: 'rgba(10, 14, 20, 0.78)',
  hudText: '#f5f1e6',
  hudDim: '#9aa5b1',
  gold: '#ffd23e',
};
