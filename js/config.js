// FORMULA — shared configuration. No DOM access in this module.

export const CIRCUIT = Object.freeze({
  name: 'AURORA CIRCUIT',
  shortName: 'AURORA',
  round: 'ROUND 07',
  country: 'NORTHERN COAST',
  lengthLabel: '2.35 KM',
  turnsLabel: '10 TURNS',
  drsDetectS: 44,
  drsStartS: 64,
  drsEndS: 452,
  sectorS: [0, 0.33, 0.66],
  startLightsAt: [0.55, 1.2, 1.85, 2.5, 3.15],
  lightsOutAt: 3.95,
  goBannerFor: 1.15,
});

// The circuit is described clockwise, starting on the main straight.
// Coordinates are already expressed in world metres.
export const TRACK_CONTROL_POINTS = Object.freeze([
  [247.0, 142.3],
  [367.5, 140.0],
  [629.9, 140.0],
  [752.9, 152.3],
  [834.9, 197.4],
  [888.2, 275.3],
  [884.1, 357.3],
  [826.7, 398.3],
  [752.9, 390.1],
  [695.5, 435.2],
  [670.9, 509.0],
  [711.9, 570.5],
  [638.1, 607.4],
  [539.7, 591.0],
  [486.4, 537.7],
  [433.1, 525.4],
  [371.6, 570.5],
  [293.7, 603.3],
  [207.6, 582.8],
  [158.4, 521.3],
  [117.4, 455.7],
  [68.2, 390.1],
  [60.0, 312.2],
  [68.2, 238.4],
  [88.7, 181.0],
  [117.4, 152.3],
]);

export const TRACK_STEP = 2; // metres between centreline samples

export const WORLD = Object.freeze({
  width: 1000,
  height: 760,
  centerX: 500,
  centerY: 380,
});

export const PHYS = Object.freeze({
  DT: 1 / 120,
  WHEELBASE: 3.65,
  ENGINE_POWER: 620, // drive acceleration = ENGINE_POWER / max(v, POWER_FLOOR)
  POWER_FLOOR: 27,
  LAUNCH_TRACTION: 18.9,
  DRAG: 0.00084,
  DRS_DRAG_FACTOR: 0.82,
  SLIP_DRAG_FACTOR: 0.1, // 10% drag removed at full slipstream
  ROLLING: 0.2,
  ENGINE_BRAKE_BASE: 1.25,
  ENGINE_BRAKE_SPEED: 0.022,
  BRAKE_BASE: 23.6,
  BRAKE_AERO: 0.0026,
  // A little more mechanical and aero grip headroom keeps the car catchable
  // near the limit without removing the penalty for overdriving a corner.
  GRIP_BASE: 17.4,
  GRIP_AERO: 0.0044,
  MAX_STEER: 0.47,
  MIN_STEER: 0.078,
  MAX_SPEED_REF: 84,
  // Steering input is low-pass filtered (time constants in seconds), not
  // snapped to the raw key state. Larger = calmer / slower response.
  STEER_LP_RISE: 0.12,
  STEER_LP_RETURN: 0.075,
  THROTTLE_RISE: 4.4,
  THROTTLE_FALL: 8.0,
  BRAKE_RISE: 9.0,
  BRAKE_FALL: 12.0,
  // Tyre grip = compound.grip * (1 - WEAR_PENALTY * wear^WEAR_EXPONENT)
  WEAR_PENALTY: 0.24,
  WEAR_EXPONENT: 1.35,
  // Baseline wear per second at medium compound, before rate multiplier.
  WEAR_BASE: 0.00105,
  WEAR_STEER: 0.003875,
  WEAR_BRAKE: 0.00475,
  WEAR_WHEELSPIN: 0.02625,
  WEAR_LOCKUP: 0.03875,
  // Car capsule, used for collisions.
  CAR_HALF_WIDTH: 1.02,
  CAR_CAPSULE_OFFSET: 1.45,
  CAR_CAPSULE_RADIUS: 1.18,
  // Surface grip / extra drag.
  SURFACE: Object.freeze({
    track: { grip: 1.0, drag: 0.0, extraQuadDrag: 0.0, rumble: 0.0, label: 'TRACK' },
    // Kerbs are part of the usable track, not a punishment strip: keep almost
    // all grip, add only a light drag penalty and a gentle camera rumble.
    kerb: { grip: 0.985, drag: 0.14, extraQuadDrag: 0.0, rumble: 0.30, label: 'KERB' },
    runoff: { grip: 0.77, drag: 1.15, extraQuadDrag: 0.004, rumble: 0.25, label: 'RUN-OFF' },
    gravel: { grip: 0.58, drag: 2.7, extraQuadDrag: 0.012, rumble: 0.65, label: 'GRAVEL' },
    grass: { grip: 0.39, drag: 4.8, extraQuadDrag: 0.018, rumble: 1.0, label: 'GRASS' },
  }),
});

// Player-only driving aids. They are deliberately kept out of the AI path
// model: AI strength is controlled by the AI difficulty scale instead.
export const ASSIST = Object.freeze({
  FREE_STEER_AUTHORITY: 0.95,  // auto-centering when no steering key is held
  RAW_STEER_BLEND: 0.2,       // how much track guidance mixes into manual steer
  GUIDE_LOOKAHEAD_BASE: 12,
  GUIDE_LOOKAHEAD_GAIN: 0.8,
  GUIDE_LOOKAHEAD_MIN: 12,
  GUIDE_LOOKAHEAD_MAX: 36,
  GUIDE_PREVIEW_SPEED: 0.2,
  GUIDE_HEADING_GAIN: 1.2,
  GUIDE_YAW_DAMP: 0.1,
  EXIT_BOOST: 0.1,             // up to +10% drive on corner exit
  EXIT_MAX_SPEED: 52,
  BRAKE_HINT_DECEL_FRACTION: 0.29,
  BRAKE_HINT_RELEASE: 0.7,     // hysteresis: stay lit until demand drops to 70%
  BRAKE_HINT_MIN_HOLD: 0.32,   // seconds
});

export const DIFFICULTY_ORDER = ['rookie', 'pro', 'legend'];

export const DIFFICULTIES = Object.freeze({
  rookie: {
    id: 'rookie',
    label: 'ROOKIE',
    cn: '新秀',
    blurb: 'AI 单圈节奏更宽容、攻防更克制。配合辅助全开，适合稳稳完成第一场比赛。',
    short: '从容起步',
    powerScale: 0.925,
    gripScale: 0.93,
    paceScale: 0.942,
    aggressionScale: 0.55,
    defenseScale: 0.4,
    gap: 22,
    mistake: 0.32,
  },
  pro: {
    id: 'pro',
    label: 'PRO',
    cn: '职业',
    blurb: 'AI 会跟车、会守内线。需要真正用尾流和 DRS 创造机会。',
    short: '标准赛事',
    powerScale: 0.973,
    gripScale: 0.968,
    paceScale: 0.978,
    aggressionScale: 0.86,
    defenseScale: 0.78,
    gap: 12,
    mistake: 0.14,
  },
  legend: {
    id: 'legend',
    label: 'LEGEND',
    cn: '传奇',
    blurb: 'AI 拥有排位级单圈节奏与强硬防守。每一次超车都要算到米。',
    short: '极限对决',
    powerScale: 0.996,
    gripScale: 0.994,
    paceScale: 0.997,
    aggressionScale: 1.0,
    defenseScale: 0.98,
    gap: 7,
    mistake: 0.045,
  },
});

export const LAPS_OPTIONS = Object.freeze([
  { value: 3, label: '3', name: 'SPRINT', cn: '冲刺赛' },
  { value: 5, label: '5', name: 'FEATURE', cn: '正赛' },
  { value: 7, label: '7', name: 'GRAND PRIX', cn: '大奖赛' },
]);

export const COMPOUND_ORDER = ['soft', 'medium', 'hard'];

export const COMPOUNDS = Object.freeze({
  soft: {
    id: 'soft',
    letter: 'S',
    code: 'C5',
    label: 'SOFT',
    cn: '软胎',
    color: '#FF5145',
    grip: 1.095,
    wearRate: 2.0,
    blurb: '峰值抓地最强，衰退最快。短途冲刺的排位武器。',
    paceBars: 5,
    lifeBars: 2,
  },
  medium: {
    id: 'medium',
    letter: 'M',
    code: 'C3',
    label: 'MEDIUM',
    cn: '中性胎',
    color: '#FFD34E',
    grip: 1.03,
    wearRate: 1.0,
    blurb: '抓地与寿命的平衡点，适合大多数比赛节奏。',
    paceBars: 4,
    lifeBars: 4,
  },
  hard: {
    id: 'hard',
    letter: 'H',
    code: 'C1',
    label: 'HARD',
    cn: '硬胎',
    color: '#F2EDE2',
    grip: 0.978,
    wearRate: 0.6,
    blurb: '单圈稍慢，但能长时间保持圈速。长距离的稳定选择。',
    paceBars: 3,
    lifeBars: 5,
  },
});

// Grid order is the qualifying classification. The player lines up P5.
export const DRIVERS = Object.freeze([
  {
    id: 'voss',
    name: 'KAI VOSS',
    code: 'VOS',
    number: 7,
    team: 'ARCLIGHT',
    color: '#E63B2E',
    color2: '#F4EAD8',
    dark: '#2A100E',
    pace: 1.0,
    aggression: 0.9,
    defence: 0.88,
    consistency: 0.92,
    isPlayer: false,
  },
  {
    id: 'sato',
    name: 'MINA SATO',
    code: 'SAT',
    number: 14,
    team: 'KINETIC',
    color: '#12B8A6',
    color2: '#F1D24B',
    dark: '#052725',
    pace: 0.994,
    aggression: 0.82,
    defence: 0.68,
    consistency: 0.89,
    isPlayer: false,
  },
  {
    id: 'moreno',
    name: 'LUCAS MORENO',
    code: 'MOR',
    number: 22,
    team: 'SOLARIS',
    color: '#F6C944',
    color2: '#1B1D1E',
    dark: '#29240F',
    pace: 0.989,
    aggression: 0.72,
    defence: 0.64,
    consistency: 0.86,
    isPlayer: false,
  },
  {
    id: 'rivera',
    name: 'ANA RIVERA',
    code: 'RIV',
    number: 31,
    team: 'NOCTIS',
    color: '#7D5CFF',
    color2: '#5CE1E6',
    dark: '#19143A',
    pace: 0.983,
    aggression: 0.8,
    defence: 0.75,
    consistency: 0.84,
    isPlayer: false,
  },
  {
    id: 'player',
    name: 'YOU',
    code: 'YOU',
    number: 27,
    team: 'APEX GP',
    color: '#FF5A1F',
    color2: '#FFF1DC',
    dark: '#2B1408',
    pace: 1.0,
    aggression: 0.8,
    defence: 0.8,
    consistency: 1.0,
    isPlayer: true,
  },
  {
    id: 'lindqvist',
    name: 'ERIK LINDQVIST',
    code: 'LIN',
    number: 9,
    team: 'POLAR',
    color: '#4E9DF5',
    color2: '#EAF3FF',
    dark: '#0B2037',
    pace: 0.974,
    aggression: 0.64,
    defence: 0.57,
    consistency: 0.87,
    isPlayer: false,
  },
  {
    id: 'benali',
    name: 'NOOR BENALI',
    code: 'BEN',
    number: 63,
    team: 'EMBER',
    color: '#F068A5',
    color2: '#F8EADA',
    dark: '#361225',
    pace: 0.967,
    aggression: 0.84,
    defence: 0.49,
    consistency: 0.77,
    isPlayer: false,
  },
  {
    id: 'hart',
    name: 'OWEN HART',
    code: 'HAR',
    number: 18,
    team: 'VERTEX',
    color: '#A8DF38',
    color2: '#172018',
    dark: '#19270B',
    pace: 0.959,
    aggression: 0.6,
    defence: 0.53,
    consistency: 0.81,
    isPlayer: false,
  },
]);

export const PLAYER_INDEX = DRIVERS.findIndex((d) => d.isPlayer);

export const SETTINGS_DEFAULTS = Object.freeze({
  sound: true,
  racingLine: true,
  tcs: true,
  cameraShake: true,
  steerAssist: true,
  cornerHint: true,
  exitAssist: true,
  abs: true,
});

export const DEFAULT_SELECTION = Object.freeze({
  difficulty: 'rookie',
  laps: 3,
  compound: 'medium',
  assistLevel: 'full',
});

export const ASSIST_KEYS = Object.freeze(['steerAssist', 'cornerHint', 'exitAssist', 'abs']);
export const ASSIST_LEVEL_ORDER = ['full', 'partial', 'off'];

export const ASSIST_PRESETS = Object.freeze({
  full: Object.freeze({ steerAssist: true, cornerHint: true, exitAssist: true, abs: true }),
  partial: Object.freeze({ steerAssist: true, cornerHint: true, exitAssist: false, abs: true }),
  off: Object.freeze({ steerAssist: false, cornerHint: false, exitAssist: false, abs: false }),
});

export const ASSIST_LEVELS = Object.freeze({
  full: {
    id: 'full',
    label: 'FULL',
    cn: '全开',
    blurb: '转向自动修正、弯道减速提示、出弯加速辅助与 ABS 全部开启。新手推荐。',
  },
  partial: {
    id: 'partial',
    label: 'PARTIAL',
    cn: '部分',
    blurb: '保留转向修正、弯道提示与 ABS，关闭出弯加速辅助；更考验油门控制。',
  },
  off: {
    id: 'off',
    label: 'OFF',
    cn: '关闭',
    blurb: '四种驾驶辅助全部关闭，只留下更可控的物理本身。适合追求纯粹操控。',
  },
});

export function assistLevelFromSettings(settings = {}) {
  const on = ASSIST_KEYS.filter((key) => settings[key] !== false).length;
  if (on === ASSIST_KEYS.length) return 'full';
  if (on === 0) return 'off';
  return 'partial';
}

export const STORAGE_KEY = 'formula.save.v2';

export const COLORS = Object.freeze({
  paper: '#F3EDDF',
  ink: '#0C0E0D',
  accent: '#FF5A1F',
  acid: '#D9FF57',
  teal: '#5EDDD1',
  track: '#242A29',
  runoff: '#3A4742',
  gravel: '#B49B74',
  grass: '#1B2C24',
  grassLight: '#263C31',
  lake: '#19434B',
  cream: '#EFE8DA',
});

export function formatTime(seconds) {
  if (seconds == null || !Number.isFinite(seconds)) return '—:——.———';
  const safe = Math.max(0, seconds);
  const mins = Math.floor(safe / 60);
  const secs = Math.floor(safe % 60);
  const ms = Math.floor((safe - Math.floor(safe)) * 1000);
  return `${mins}:${String(secs).padStart(2, '0')}.${String(ms).padStart(3, '0')}`;
}

export function formatGap(seconds, digits = 1) {
  if (!Number.isFinite(seconds)) return '—';
  if (Math.abs(seconds) < 0.005) return '±0.0';
  const sign = seconds > 0 ? '+' : '−';
  const a = Math.abs(seconds);
  if (a >= 60) {
    const m = Math.floor(a / 60);
    const s = (a % 60).toFixed(digits).padStart(digits + 3, '0');
    return `${sign}${m}:${s}`;
  }
  return `${sign}${a.toFixed(digits)}`;
}

export function clamp(v, lo, hi) {
  return v < lo ? lo : v > hi ? hi : v;
}

export function lerp(a, b, t) {
  return a + (b - a) * t;
}

export function smoothstep(edge0, edge1, x) {
  if (edge0 === edge1) return x < edge0 ? 0 : 1;
  const t = clamp((x - edge0) / (edge1 - edge0), 0, 1);
  return t * t * (3 - 2 * t);
}

export function wrapAngle(a) {
  while (a > Math.PI) a -= Math.PI * 2;
  while (a < -Math.PI) a += Math.PI * 2;
  return a;
}

export function mod(n, m) {
  return ((n % m) + m) % m;
}
