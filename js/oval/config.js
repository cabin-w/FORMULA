// Oval Racing mode configuration. This module is independent from the F1
// circuit configuration; only the shared palette of the original DRIVERS is
// reused for the first eight entrants.

import { DRIVERS } from '../config.js?rev=20261230b';

export const OVAL = Object.freeze({
  id: 'oval',
  name: 'AURORA SPEEDWAY',
  shortName: 'AURORA SPEEDWAY',
  round: 'ROUND 08',
  country: 'NORTHERN COAST',
  lengthLabel: '2.35 KM',
  turnsLabel: '4 TURNS',
  bankingLabel: '24° BANKING',
  halfWidth: 8.2,
  maxBank: 0.42,
  latLimitFlat: 28,
  latLimitBanked: 52,
  enginePowerScale: 1.10,
  lanes: Object.freeze([-4.4, 0, 4.4]),
  laneLimit: 5.65,
  startLightsAt: Object.freeze([0.55, 1.2, 1.85, 2.5, 3.15]),
  lightsOutAt: 3.95,
  goBannerFor: 1.15,
  draftMinGap: 2.2,
  draftMaxGap: 96,
  draftReadyAt: 0.38,
  slingshotDuration: 2.6,
  slingshotCooldown: 6.2,
});

// Lap lengths on the high-speed oval are short, so the three formats are
// numbers of laps rather than F1's longer sprint distances.
export const OVAL_LAPS_OPTIONS = Object.freeze([
  { value: 5, label: '5', name: 'DASH', cn: '疾速冲刺' },
  { value: 8, label: '8', name: 'FEATURE', cn: '正赛' },
  { value: 12, label: '12', name: 'MAIN EVENT', cn: '主赛事' },
]);

export const OVAL_DIFFICULTY_NOTES = Object.freeze({
  rookie: '新秀集团节奏更宽容，较少主动抽头。适合先熟悉尾流与并排。',
  pro: '职业车手会主动贴尾流、寻找抽头线路，也会侧向施压。',
  legend: '传奇集团节奏极强，抽头更果断，包夹与防守更凶狠。',
});

const extraDrivers = [
  {
    id: 'caldwell', name: 'JETT CALDWELL', code: 'CAL', number: 33, team: 'APEX GP',
    color: '#FF8A3D', color2: '#1C1D1B', dark: '#3A1D0D',
    pace: 0.981, aggression: 0.76, defence: 0.61, consistency: 0.84, isPlayer: false,
    teammate: true,
  },
  {
    id: 'okoro', name: 'ROMAN OKORO', code: 'OKO', number: 22, team: 'ARCLIGHT',
    color: '#F47D6E', color2: '#291311', dark: '#2A100E',
    pace: 0.976, aggression: 0.82, defence: 0.58, consistency: 0.8, isPlayer: false,
    teammate: true,
  },
  {
    id: 'alvarez', name: 'TESS ALVAREZ', code: 'ALV', number: 77, team: 'POLAR',
    color: '#78BEFF', color2: '#11263B', dark: '#0B2037',
    pace: 0.985, aggression: 0.7, defence: 0.67, consistency: 0.85, isPlayer: false,
    teammate: true,
  },
  {
    id: 'mercer', name: 'BEAU MERCER', code: 'MER', number: 96, team: 'EMBER',
    color: '#FF95C2', color2: '#28141D', dark: '#361225',
    pace: 0.97, aggression: 0.67, defence: 0.55, consistency: 0.79, isPlayer: false,
    teammate: true,
  },
];

export const OVAL_DRIVERS = Object.freeze([
  ...DRIVERS.map((d) => ({ ...d })),
  ...extraDrivers.map((d) => ({ ...d })),
]);

export const DEFAULT_OVAL_SELECTION = Object.freeze({
  difficulty: 'rookie',
  laps: 8,
});

export const OVAL_DRIVER_BY_ID = new Map(OVAL_DRIVERS.map((d) => [d.id, d]));
