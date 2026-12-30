// Local-only persistence for settings, selections and personal bests.

import {
  assistLevelFromSettings,
  DEFAULT_SELECTION,
  DIFFICULTIES,
  SETTINGS_DEFAULTS,
  STORAGE_KEY,
  clamp,
} from './config.js?rev=20261230b';
import { DEFAULT_OVAL_SELECTION, OVAL_LAPS_OPTIONS } from './oval/config.js?rev=20261230b';

function freshSave() {
  return {
    version: 2,
    settings: { ...SETTINGS_DEFAULTS },
    selection: { ...DEFAULT_SELECTION },
    ovalSelection: { ...DEFAULT_OVAL_SELECTION },
    records: {
      bestLap: null,
      bestLapMeta: null,
      bestFinish: null,
      bestFinishMeta: null,
      races: 0,
      wins: 0,
      podiums: 0,
      bestRaces: {},
      lastResult: null,
      oval: {
        bestLap: null,
        bestLapMeta: null,
        bestFinish: null,
        bestFinishMeta: null,
        races: 0,
        wins: 0,
        podiums: 0,
        bestRaces: {},
        lastResult: null,
      },
    },
  };
}

function sanitize(raw) {
  const base = freshSave();
  if (!raw || typeof raw !== 'object') return base;
  const src = raw.settings || {};
  for (const key of Object.keys(base.settings)) {
    if (typeof src[key] === 'boolean') base.settings[key] = src[key];
  }
  const sel = raw.selection || {};
  if (sel.difficulty in DIFFICULTIES) base.selection.difficulty = sel.difficulty;
  if ([3, 5, 7].includes(Number(sel.laps))) base.selection.laps = Number(sel.laps);
  if (['soft', 'medium', 'hard'].includes(sel.compound)) base.selection.compound = sel.compound;
  const osel = raw.ovalSelection || {};
  if (osel.difficulty in DIFFICULTIES) base.ovalSelection.difficulty = osel.difficulty;
  if (OVAL_LAPS_OPTIONS.some((o) => o.value === Number(osel.laps))) base.ovalSelection.laps = Number(osel.laps);
  // The assist preset is derived from the individual assist switches so the
  // menu and the settings modal can never disagree after a reload.
  base.selection.assistLevel = assistLevelFromSettings(base.settings);
  const rec = raw.records || {};
  base.records.races = Math.max(0, Number(rec.races) || 0);
  base.records.wins = Math.max(0, Number(rec.wins) || 0);
  base.records.podiums = Math.max(0, Number(rec.podiums) || 0);
  base.records.bestLap = Number.isFinite(rec.bestLap) && rec.bestLap > 5 ? rec.bestLap : null;
  base.records.bestLapMeta = rec.bestLapMeta && typeof rec.bestLapMeta === 'object' ? rec.bestLapMeta : null;
  base.records.bestFinish = Number.isFinite(rec.bestFinish) && rec.bestFinish >= 1 && rec.bestFinish <= 8
    ? rec.bestFinish
    : null;
  base.records.bestFinishMeta = rec.bestFinishMeta && typeof rec.bestFinishMeta === 'object'
    ? rec.bestFinishMeta
    : null;
  if (rec.bestRaces && typeof rec.bestRaces === 'object') {
    const clean = {};
    for (const [key, val] of Object.entries(rec.bestRaces)) {
      if (val && Number.isFinite(val.time) && Number.isFinite(val.position)) {
        clean[key] = { time: val.time, position: val.position, date: val.date || null };
      }
    }
    base.records.bestRaces = clean;
  }
  base.records.lastResult = rec.lastResult && typeof rec.lastResult === 'object' ? rec.lastResult : null;
  // Oval Racing keeps its own records namespace: an oval lap is never mixed
  // with a road-circuit best lap, and a 12-car oval classification is not
  // truncated to the formula field's eight seats.
  const orec = rec.oval && typeof rec.oval === 'object' ? rec.oval : {};
  const oval = base.records.oval;
  oval.races = Math.max(0, Number(orec.races) || 0);
  oval.wins = Math.max(0, Number(orec.wins) || 0);
  oval.podiums = Math.max(0, Number(orec.podiums) || 0);
  oval.bestLap = Number.isFinite(orec.bestLap) && orec.bestLap > 5 ? orec.bestLap : null;
  oval.bestLapMeta = orec.bestLapMeta && typeof orec.bestLapMeta === 'object' ? orec.bestLapMeta : null;
  oval.bestFinish = Number.isFinite(orec.bestFinish) && orec.bestFinish >= 1 && orec.bestFinish <= 12
    ? orec.bestFinish : null;
  oval.bestFinishMeta = orec.bestFinishMeta && typeof orec.bestFinishMeta === 'object' ? orec.bestFinishMeta : null;
  if (orec.bestRaces && typeof orec.bestRaces === 'object') {
    const clean = {};
    for (const [key, val] of Object.entries(orec.bestRaces)) {
      if (val && Number.isFinite(val.time) && Number.isFinite(val.position)) {
        clean[key] = { time: val.time, position: val.position, date: val.date || null };
      }
    }
    oval.bestRaces = clean;
  }
  oval.lastResult = orec.lastResult && typeof orec.lastResult === 'object' ? orec.lastResult : null;
  return base;
}

let memoryFallback = null;

export function loadSave() {
  try {
    const raw = window.localStorage.getItem(STORAGE_KEY);
    if (!raw) return freshSave();
    return sanitize(JSON.parse(raw));
  } catch {
    if (memoryFallback) return sanitize(memoryFallback);
    return freshSave();
  }
}

export function writeSave(save) {
  const clean = sanitize(save);
  memoryFallback = clean;
  try {
    window.localStorage.setItem(STORAGE_KEY, JSON.stringify(clean));
    return true;
  } catch {
    return false;
  }
}

export function clearRecords(save) {
  const base = freshSave();
  base.settings = { ...save.settings };
  base.selection = { ...save.selection };
  base.ovalSelection = { ...save.ovalSelection };
  save.records = base.records;
  writeSave(save);
  return save;
}

export function raceKey(difficultyId, laps) {
  return `${difficultyId}-${laps}`;
}

/**
 * Apply a completed race to the save file. Returns what made the history books.
 */
export function recordRace(save, result) {
  const rec = save.records;
  const position = clamp(Math.round(result.position), 1, 8);
  const time = result.time;
  const bestLap = result.bestLap;
  const key = raceKey(result.difficultyId, result.laps);
  const prevBestLap = rec.bestLap;
  const prevBestRace = rec.bestRaces[key]?.time ?? null;
  const newBestLap = Number.isFinite(bestLap) && (prevBestLap == null || bestLap < prevBestLap - 1e-6);
  const newBestRace = Number.isFinite(time) && (prevBestRace == null || time < prevBestRace - 1e-6);
  rec.races += 1;
  if (position === 1) rec.wins += 1;
  if (position <= 3) rec.podiums += 1;
  if (newBestLap) {
    rec.bestLap = bestLap;
    rec.bestLapMeta = {
      compound: result.compound || 'medium',
      difficultyId: result.difficultyId,
      laps: result.laps,
    };
  }
  if (rec.bestFinish == null || position < rec.bestFinish
    || (position === rec.bestFinish && result.difficultyId === 'legend' && rec.bestFinishMeta?.difficultyId !== 'legend')) {
    rec.bestFinish = position;
    rec.bestFinishMeta = {
      difficultyId: result.difficultyId,
      laps: result.laps,
      time,
      compound: result.compound || 'medium',
    };
  }
  if (newBestRace) {
    rec.bestRaces[key] = { time, position, date: Date.now() };
  }
  rec.lastResult = {
    position,
    time,
    bestLap,
    laps: result.laps,
    difficultyId: result.difficultyId,
    compound: result.compound,
  };
  writeSave(save);
  return {
    newBestLap,
    newBestRace,
    previousBestLap: prevBestLap,
    previousBestRace: prevBestRace,
    firstWin: position === 1 && rec.wins === 1,
    firstPodium: position <= 3 && rec.podiums === 1,
  };
}

/** Apply a completed Oval Racing event to the independent oval record book. */
export function recordOvalRace(save, result) {
  const rec = save.records.oval;
  const position = clamp(Math.round(result.position), 1, 12);
  const time = result.time;
  const bestLap = result.bestLap;
  const key = raceKey(result.difficultyId, result.laps);
  const prevBestLap = rec.bestLap;
  const prevBestRace = rec.bestRaces[key]?.time ?? null;
  const newBestLap = Number.isFinite(bestLap) && (prevBestLap == null || bestLap < prevBestLap - 1e-6);
  const newBestRace = Number.isFinite(time) && (prevBestRace == null || time < prevBestRace - 1e-6);
  rec.races += 1;
  if (position === 1) rec.wins += 1;
  if (position <= 3) rec.podiums += 1;
  if (newBestLap) {
    rec.bestLap = bestLap;
    rec.bestLapMeta = { difficultyId: result.difficultyId, laps: result.laps, mode: 'oval' };
  }
  if (rec.bestFinish == null || position < rec.bestFinish
    || (position === rec.bestFinish && result.difficultyId === 'legend' && rec.bestFinishMeta?.difficultyId !== 'legend')) {
    rec.bestFinish = position;
    rec.bestFinishMeta = { difficultyId: result.difficultyId, laps: result.laps, time, mode: 'oval' };
  }
  if (newBestRace) rec.bestRaces[key] = { time, position, date: Date.now() };
  rec.lastResult = { position, time, bestLap, laps: result.laps, difficultyId: result.difficultyId, mode: 'oval' };
  writeSave(save);
  return {
    newBestLap,
    newBestRace,
    previousBestLap: prevBestLap,
    previousBestRace: prevBestRace,
    firstWin: position === 1 && rec.wins === 1,
    firstPodium: position <= 3 && rec.podiums === 1,
  };
}
