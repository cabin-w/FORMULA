// FORMULA — application bootstrap and game loop.
// Wires the independent physics/race, AI, renderer, input, audio and UI modules.

import {
  ASSIST_KEYS,
  ASSIST_PRESETS,
  CIRCUIT,
  COMPOUNDS,
  DIFFICULTIES,
  LAPS_OPTIONS,
  PHYS,
  assistLevelFromSettings,
  formatTime,
} from './config.js?rev=20261230b';
import { Track } from './track.js?rev=20261230b';
import { Race } from './race.js?rev=20261230b';
import { OvalTrack } from './oval/track.js?rev=20261230b';
import { OvalRace } from './oval/race.js?rev=20261230b';
import { DEFAULT_OVAL_SELECTION, OVAL, OVAL_LAPS_OPTIONS } from './oval/config.js?rev=20261230b';
import { Renderer } from './renderer3d.js?rev=20261230b';
import { SoundManager } from './audio.js?rev=20261230b';
import { InputManager } from './input.js?rev=20261230b';
import { UI } from './ui.js?rev=20261230b';
import {
  clearRecords,
  loadSave,
  recordOvalRace,
  recordRace,
  writeSave,
} from './storage.js?rev=20261230b';

let track;
let ovalTrack;
let renderer;
let sound;
let input;
let ui;
let save;
let race = null;
let activeMode = 'formula';
let mode = 'menu';
let accumulator = 0;
let lastFrame = 0;
let lastRaceConfig = null;
let finishedHandled = false;
let started = false;

function sanitizeSelection(sel) {
  const base = save.selection;
  const s = { ...base, ...(sel || {}) };
  return {
    difficulty: DIFFICULTIES[s.difficulty] ? s.difficulty : 'rookie',
    laps: [3, 5, 7].includes(Number(s.laps)) ? Number(s.laps) : 3,
    compound: COMPOUNDS[s.compound] ? s.compound : 'medium',
    assistLevel: assistLevelFromSettings(save.settings),
  };
}

function sanitizeOvalSelection(sel) {
  const base = save.ovalSelection || DEFAULT_OVAL_SELECTION;
  const s = { ...base, ...(sel || {}) };
  return {
    difficulty: DIFFICULTIES[s.difficulty] ? s.difficulty : 'rookie',
    laps: OVAL_LAPS_OPTIONS.some((o) => o.value === Number(s.laps)) ? Number(s.laps) : 8,
  };
}

function playUiSound(name = 'ui') {
  sound.play(name);
}

function selectionChanged(sel) {
  save.selection = sanitizeSelection(sel);
  writeSave(save);
}

function ovalSelectionChanged(sel) {
  save.ovalSelection = sanitizeOvalSelection(sel);
  writeSave(save);
}

function updatePlayerAssists() {
  if (!race || !race.player || !race.player.assists) return;
  for (const key of ASSIST_KEYS) race.player.assists[key] = save.settings[key] !== false;
}

function applyAssistPreset(level) {
  const preset = ASSIST_PRESETS[level];
  if (!preset) return;
  for (const key of ASSIST_KEYS) save.settings[key] = preset[key];
  save.selection.assistLevel = level;
  if (race?.player?.assists) Object.assign(race.player.assists, preset);
  if (ui.selection) ui.selection.assistLevel = level;
  writeSave(save);
  renderer.settings = save.settings;
  ui.syncSettings(save.settings);
  ui.syncSelection();
}

function startRace(selection) {
  if (!started) return;
  const chosen = sanitizeSelection(selection || save.selection);
  save.selection = chosen;
  writeSave(save);
  activeMode = 'formula';
  renderer.setMode('formula');
  ui.setMode('formula');
  lastRaceConfig = { ...chosen, mode: 'formula' };
  // startRace is called from a click/keyboard gesture, so audio can start.
  race = new Race(track, {
    difficultyId: chosen.difficulty,
    laps: chosen.laps,
    compound: chosen.compound,
    settings: save.settings,
    // Hidden test hook: ?autopilot=1 hands the player's car to the AI driver
    // so the full race can be exercised in browser automation.
    autopilot: new URLSearchParams(window.location.search).get('autopilot') === '1',
  });
  finishedHandled = false;
  accumulator = 0;
  mode = 'countdown';
  renderer.onRaceStart(race);
  renderer.settings = save.settings;
  ui.setView('countdown');
  ui.showRace(race);
  ui.startCountdown(race);
  ui.updateCountdown(race);
  input.clear();
  input.setActive(true);
  sound.setPaused(false);
  if (save.settings.sound !== false) {
    sound.startEngine();
  }
  ui.updateHud(race, { mode, countdownLights: 0 });
  document.activeElement?.blur?.();
  lastFrame = performance.now();
}

function startOvalRace(selection) {
  if (!started) return;
  const chosen = sanitizeOvalSelection(selection || save.ovalSelection);
  save.ovalSelection = chosen;
  writeSave(save);
  activeMode = 'oval';
  lastRaceConfig = { ...chosen, mode: 'oval' };
  race = new OvalRace(ovalTrack, {
    difficultyId: chosen.difficulty,
    laps: chosen.laps,
    settings: save.settings,
    autopilot: new URLSearchParams(window.location.search).get('autopilot') === '1',
  });
  finishedHandled = false;
  accumulator = 0;
  mode = 'countdown';
  renderer.setMode('oval', ovalTrack);
  renderer.onRaceStart(race);
  renderer.settings = save.settings;
  ui.setMode('oval');
  ui.setView('countdown');
  ui.showRace(race);
  ui.startCountdown(race);
  ui.updateCountdown(race);
  input.clear();
  input.setActive(true);
  sound.setPaused(false);
  if (save.settings.sound !== false) sound.startEngine();
  ui.updateHud(race, { mode, countdownLights: 0 });
  document.activeElement?.blur?.();
  lastFrame = performance.now();
}

function finishRace() {
  if (!race || finishedHandled) return;
  finishedHandled = true;
  mode = 'finished';
  input.setActive(false);
  accumulator = 0;
  ui.hideCountdown();
  ui.setView('finished');
  const player = race.player;
  const totalTime = player.finishTime ?? race.time;
  const result = {
    position: player.position,
    time: totalTime,
    bestLap: player.bestLap,
    laps: race.laps,
    difficultyId: race.difficultyId,
    compound: race.compound,
  };
  const flags = race.mode === 'oval' ? recordOvalRace(save, result) : recordRace(save, result);
  const rows = race.getResults();
  ui.updateHud(race, { mode });
  ui.showResults({ race, rows, flags, save });
  if (save.settings.sound !== false) {
    sound.stopEngine();
    sound.play('finish', { position: player.position });
  }
  window.setTimeout(() => document.getElementById('raceAgainBtn')?.focus({ preventScroll: true }), 80);
}

function pauseRace() {
  if (!race || mode !== 'racing') return;
  mode = 'paused';
  input.setActive(false);
  ui.setView('paused');
  ui.showPause(race);
  sound.setPaused(true);
  playUiSound('ui');
}

function resumeRace() {
  if (mode !== 'paused') return;
  ui.hidePause();
  ui.closeSettings();
  mode = 'racing';
  ui.setView('racing');
  input.setActive(true);
  input.clear();
  sound.setPaused(false);
  accumulator = 0;
  lastFrame = performance.now();
  playUiSound('ui');
}

function recoverFromUi() {
  if (!race) return;
  if (mode === 'paused') resumeRace();
  if (mode !== 'racing') return;
  race.recoverCar(race.player);
  input.clear();
}

function restartRace() {
  if (!race) return;
  const cfg = lastRaceConfig || {
    difficulty: race.difficultyId,
    laps: race.laps,
    compound: race.compound,
    mode: race.mode === 'oval' ? 'oval' : 'formula',
  };
  ui.hidePause();
  ui.hideResults();
  ui.closeSettings();
  if (cfg.mode === 'oval' || race.mode === 'oval') startOvalRace(cfg);
  else startRace(cfg);
}

function backToMenu() {
  race = null;
  mode = 'menu';
  input.setActive(false);
  input.clear();
  ui.hidePause();
  ui.hideResults();
  ui.closeSettings();
  renderer.setMode(activeMode, ovalTrack);
  ui.setMode(activeMode);
  ui.setView('menu');
  if (activeMode === 'oval') ui.syncOvalMenu(save, save.ovalSelection);
  else ui.syncMenu(save, save.selection);
  sound.stopEngine();
  sound.setPaused(false);
  renderer.settings = save.settings;
  document.activeElement?.blur?.();
}

function enterOvalMenu() {
  if (mode !== 'menu' || !started) return;
  activeMode = 'oval';
  renderer.setMode('oval', ovalTrack);
  ui.setMode('oval');
  ui.setView('menu');
  ui.syncOvalMenu(save, save.ovalSelection);
  ui.closeSettings();
  document.activeElement?.blur?.();
}

function enterFormulaMenu() {
  if (mode !== 'menu' || !started) return;
  activeMode = 'formula';
  renderer.setMode('formula');
  ui.setMode('formula');
  ui.setView('menu');
  ui.syncMenu(save, save.selection);
  ui.closeSettings();
  document.activeElement?.blur?.();
}

function quitToMenu() {
  backToMenu();
}

function openSettings() {
  ui.openSettings();
}

function closeSettings() {
  ui.closeSettings();
  writeSave(save);
}

function toggleSound() {
  changeSetting('sound', save.settings.sound === false);
}

function changeSetting(key, value) {
  if (!(key in save.settings)) return;
  save.settings[key] = !!value;
  if (key === 'tcs' && race && race.player) race.player.tcs = !!value;
  if (ASSIST_KEYS.includes(key)) {
    updatePlayerAssists();
    const level = assistLevelFromSettings(save.settings);
    save.selection.assistLevel = level;
    if (ui.selection) ui.selection.assistLevel = level;
    ui.syncSelection();
  }
  writeSave(save);
  ui.syncSettings(save.settings);
  renderer.settings = save.settings;
  if (key === 'sound') {
    sound.setEnabled(!!value);
    if (value) {
      if (race && (mode === 'racing' || mode === 'countdown')) sound.startEngine();
      playUiSound('drs-ready');
    }
  }
}

function resetRecords() {
  const ok = window.confirm('确定清除所有本地最佳圈速、名次与完赛记录吗？\n此操作不可撤销。');
  if (!ok) return;
  clearRecords(save);
  writeSave(save);
  ui.syncMenu(save, save.selection);
  ui.syncOvalMenu(save, save.ovalSelection);
}

function onDrsPressed() {
  if (race?.mode === 'oval') { onSlingshotPressed(); return; }
  if (!race || mode !== 'racing') return;
  const player = race.player;
  if (player.drsOpen) return;
  if (!player.drsEligible) {
    if (player.lap < 1) {
      flashCallout('DRS 从第 2 圈起可用 · 先在检测点贴近前车', 'neutral', 1700);
    } else if (!track.isDrsZone(player.s)) {
      flashCallout('尚未进入 DRS 区 · 主直道等待激活', 'bad', 1600);
    } else {
      flashCallout('未满足 1.0 秒窗口 · 检测点需贴近前车', 'bad', 1700);
    }
    sound.play('error');
    return;
  }
  const ok = race.requestDrs(player);
  if (!ok) {
    flashCallout('保持油门后再打开 DRS', 'bad', 1400);
    sound.play('error');
  }
}

function onSlingshotPressed() {
  if (!race || race.mode !== 'oval' || mode !== 'racing') return;
  const result = race.requestSlingshot(race.player);
  if (result.ok) return;
  if (result.reason === 'active') return;
  const text = result.reason === 'cooldown'
    ? 'SLINGSHOT 冷却中 · 稍等片刻'
    : result.reason === 'no-lane'
      ? '相邻线路被占用 · 等空档再抽头'
      : '尾流不足 · 贴住前车蓄满能量后再按 Shift';
  flashCallout(text, result.reason === 'no-wake' ? 'neutral' : 'bad', 1700);
  sound.play('error');
}

function flashCallout(text, tone = 'neutral', duration = 1500) {
  ui.flashCallout(text, tone, duration);
}

function processEvents(events) {
  if (!events || !events.length) return;
  for (const ev of events) {
    renderer.handleEvent(ev);
    if (race) ui.handleRaceEvent(ev, race);
    switch (ev.type) {
      case 'go':
        sound.play('go');
        break;
      case 'lap-complete':
        sound.play(ev.fastest ? 'fastest' : 'lap');
        break;
      case 'final-lap':
        sound.play('final-lap');
        break;
      case 'overtake':
        sound.play(ev.gained ? 'overtake' : 'lost');
        break;
      case 'drs-check':
        if (ev.eligible) sound.play('drs-ready');
        break;
      case 'drs-open':
        sound.play('drs-open');
        break;
      case 'slingshot-ready':
        sound.play('drs-ready');
        break;
      case 'slingshot-open':
        sound.play('drs-open');
        break;
      case 'collision':
        if (ev.involvesPlayer) sound.play('collision', { strength: ev.strength });
        break;
      case 'wall-hit':
        sound.play('wall');
        break;
      case 'recover':
        sound.play('recover');
        break;
      default:
        break;
    }
  }
}

function advanceCountdown(dt) {
  if (!race) return;
  const beforeLights = race.countdownLights;
  const res = race.updateCountdown(dt);
  if (res.justGo) {
    mode = 'racing';
    accumulator = 0;
    lastFrame = performance.now();
    ui.setView('racing');
    processEvents(race.drainEvents());
  } else if (res.lights > beforeLights) {
    sound.play('light');
  }
  ui.updateCountdown(race);
  ui.updateHud(race, { mode, countdownLights: race.countdownLights });
}

function stepRacing(dt) {
  if (!race || mode !== 'racing') return;
  accumulator += dt;
  let steps = 0;
  const playerInputs = input.active
    ? input.getPlayerInputs()
    : { steer: 0, throttle: 0, brake: 0 };
  while (accumulator >= PHYS.DT && steps < 10 && mode === 'racing') {
    // Poll player input every physics tick so steering/key resolution is as
    // fresh as the frame allows while keeping deterministic fixed steps.
    race.step(PHYS.DT, input.active ? input.getPlayerInputs() : playerInputs);
    accumulator -= PHYS.DT;
    steps++;
    const events = race.drainEvents();
    processEvents(events);
    if (race.finished) {
      finishRace();
      break;
    }
  }
  if (steps >= 10) accumulator = 0;
  if (mode === 'racing' && !ui.countdown.hidden) {
    race.countdownTime += dt;
    ui.updateCountdown(race);
  }
}

function frame(now) {
  window.requestAnimationFrame(frame);
  const rawDt = Math.min(0.08, Math.max(0, (now - lastFrame) / 1000));
  lastFrame = now;
  if (mode === 'countdown') {
    advanceCountdown(Math.min(rawDt, 0.06));
  } else if (mode === 'racing') {
    // If the countdown just turned into racing this frame, give it a small
    // fixed step budget on the following frames.
    stepRacing(rawDt);
  }
  if (race) {
    ui.updateHud(race, { mode, countdownLights: race.countdownLights });
    if (mode === 'racing' || mode === 'countdown') {
      sound.update(race.player, true);
    }
  }
  renderer.render({
    mode,
    race,
    countdownLights: race ? race.countdownLights : 0,
  }, mode === 'paused' ? 0 : rawDt);
}

function onGlobalKeyDown(e) {
  if (e.code === 'KeyR' && mode === 'paused' && !ui.isSettingsOpen()) {
    e.preventDefault();
    recoverFromUi();
    return;
  }
  if (e.code !== 'KeyP' && e.code !== 'Escape') return;
  if (ui.isSettingsOpen()) {
    e.preventDefault();
    closeSettings();
    return;
  }
  if (mode === 'racing') {
    e.preventDefault();
    pauseRace();
  } else if (mode === 'paused') {
    e.preventDefault();
    resumeRace();
  } else if (mode === 'finished' && e.code === 'Escape') {
    // Esc does not dismiss the classification by accident; buttons remain.
    e.preventDefault();
  }
}

function showFatal(error) {
  const el = document.getElementById('fatal');
  if (el) {
    el.hidden = false;
    el.innerHTML = '<div><strong>FORMULA 无法启动</strong><br>请刷新页面重试。如果问题持续存在，请使用最新版 Chrome、Edge 或 Safari，并通过本地静态服务器访问。</div>';
  }
  console.error(error);
}

async function boot() {
  track = new Track();
  ovalTrack = new OvalTrack();
  save = loadSave();
  // Preload the display fonts before building the renderer: the 3D gantry,
  // corner and billboard boards bake their labels into canvas textures once.
  try {
    await Promise.all([
      document.fonts.load('italic 900 60px "Barlow Condensed"'),
      document.fonts.load('800 20px "Barlow Condensed"'),
      document.fonts.load('500 12px "JetBrains Mono"'),
    ]);
  } catch { /* fonts remain usable through CSS fallbacks */ }
  const canvas = document.getElementById('gameCanvas');
  const threeCanvas = document.getElementById('threeCanvas');
  const ovalCanvas = document.getElementById('ovalCanvas');
  const minimap = document.getElementById('minimap');
  if (!canvas || !threeCanvas) throw new Error('Missing game canvas');
  renderer = new Renderer(canvas, threeCanvas, track, save.settings, minimap, ovalCanvas);
  sound = new SoundManager(save.settings);
  ui = new UI(app);
  ui.bindTrack(track);
  input = new InputManager({
    onDrs: onDrsPressed,
    onRecover: recoverFromUi,
    onSlingshot: onSlingshotPressed,
  });
  renderer.setMode('formula');
  ui.setMode('formula');
  ui.syncMenu(save, save.selection);
  ui.setView('menu');
  renderer.settings = save.settings;
  started = true;
  document.body.dataset.ready = 'true';

  window.addEventListener('keydown', onGlobalKeyDown);
  window.addEventListener('resize', () => renderer.resize());
  window.addEventListener('orientationchange', () => window.setTimeout(() => renderer.resize(), 120));
  document.addEventListener('visibilitychange', () => {
    if (document.hidden && mode === 'racing') pauseRace();
  });
  // A lost focus shouldn't leave a throttle or steering input stuck down.
  window.addEventListener('blur', () => input.clear());
  try {
    const params = new URLSearchParams(window.location.search);
    if (params.get('mode') === 'oval' || params.get('oval') === '1') enterOvalMenu();
    if (params.get('autostart') === '1') {
      // Debug/testing convenience only; normal visits always start at the menu.
      if (activeMode === 'oval') startOvalRace(save.ovalSelection);
      else startRace(save.selection);
    }
  } catch { /* ignore */ }

  lastFrame = performance.now();
  window.requestAnimationFrame(frame);

  // A deliberately small read-only debug surface for automated smoke tests.
  window.__formula = {
    get mode() { return mode; },
    get race() { return race; },
    get save() { return save; },
    renderer, ui, input, sound, track,
    ovalTrack,
    get activeMode() { return activeMode; },
    startRace, startOvalRace, enterOvalMenu, enterFormulaMenu,
    pauseRace, resumeRace, restartRace, finishRace, stepRacing,
    debugStartNow() {
      if (!race) return;
      race.startNow();
      if (mode === 'countdown') {
        mode = 'racing';
        accumulator = 0;
        ui.setView('racing');
        ui.startCountdown(race);
        processEvents(race.drainEvents());
        ui.updateCountdown(race);
      }
    },
  };
}

const app = {
  get isTouch() {
    return document.body.classList.contains('touch-device');
  },
  get track() {
    return track;
  },
  selectionChanged,
  ovalSelectionChanged,
  assistLevelChanged: applyAssistPreset,
  playUiSound,
  startRace,
  startOvalRace,
  enterOvalMenu,
  enterFormulaMenu,
  toggleSound,
  openSettings,
  changeSetting,
  pauseRace,
  resumeRace,
  recoverFromUi,
  restartRace,
  quitToMenu,
  backToMenu,
  closeSettings,
  resetRecords,
};

boot().catch(showFatal);
// Keep module references reachable for debugging tools without exposing globals
// before boot has completed.
void CIRCUIT;
void LAPS_OPTIONS;
void formatTime;
