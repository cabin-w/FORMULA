// DOM interface: menus, HUD, timing tower, modals and result screens.
// Physics and rendering know nothing about the DOM; this module owns all of it.

import {
  CIRCUIT,
  COMPOUNDS,
  DIFFICULTIES,
  DIFFICULTY_ORDER,
  DRIVERS,
  formatTime,
} from './config.js?rev=20261230b';
import { raceKey } from './storage.js?rev=20261230b';
import { OVAL, OVAL_LAPS_OPTIONS, OVAL_DRIVERS } from './oval/config.js?rev=20261230b';

const $ = (id) => document.getElementById(id);

const POSITION_COPY = {
  1: ['VICTORY.', '今晚，Aurora 的每一条直道都属于你。'],
  2: ['SO CLOSE.', '只差一点。把最后一个弯的出口再踩深一点。'],
  3: ['ON THE PODIUM.', '香槟的味道不错——下一步是最高处。'],
};
const POINTS_COPY = ['POINTS FINISHED.', '积分到手。再把刹车点推迟三米，前面的名字就会换人。'];
const FINISH_COPY = ['CHEQUERED FLAG.', '完成比赛。下一次，把每一次跟车都变成一次真正的进攻。'];

export class UI {
  constructor(app) {
    this.app = app;
    this.save = null;
    this.selection = null;
    this.ovalSelection = null;
    this.settings = null;
    this.menuMode = 'formula';
    this.cache = new Map();
    this.towerClock = 0;
    this.lastTowerHTML = '';
    this.messageCount = 0;
    this.calloutTimer = 30;

    // menu
    this.menu = $('menu');
    this.ovalMenu = $('ovalMenu');
    this.ovalCard = $('ovalDraftCard');
    this.rearMirror = $('rearMirror');
    this.hud = $('hud');
    this.touchControls = $('touchControls');
    this.countdown = $('countdown');
    this.settingsModal = $('settingsModal');
    this.pauseModal = $('pauseModal');
    this.resultModal = $('resultModal');
    this.resultCard = $('resultCard');
    this.messageFeed = $('messageFeed');
    this.drsCallout = $('drsCallout');
    this.wrongWay = $('wrongWay');

    this.dom = {
      posNow: $('posNow'),
      posTotal: $('posTotal'),
      posRound: $('posRound'),
      lapNow: $('lapNow'),
      flagChip: $('flagChip'),
      lapTimeNow: $('lapTimeNow'),
      raceClockSmall: $('raceClockSmall'),
      lastLap: $('lastLap'),
      bestLapNow: $('bestLapNow'),
      cornerHint: $('cornerHint'),
      cornerArrow: $('cornerArrow'),
      cornerText: $('cornerText'),
      towerLap: $('towerLap'),
      timingBody: $('timingBody'),
      tyreCard: document.querySelector('.tyre-card'),
      tyreRing: $('tyreRing'),
      tyreLetter: $('tyreLetter'),
      tyreCode: $('tyreCode'),
      tyreName: $('tyreName'),
      tyreCn: $('tyreCn'),
      tyreBar: $('tyreBar'),
      tyreLife: $('tyreLife'),
      tyreTemp: $('tyreTemp'),
      speedValue: $('speedValue'),
      gearValue: $('gearValue'),
      rpmBar: $('rpmBar'),
      tcFlag: $('tcFlag'),
      surfaceLabel: $('surfaceLabel'),
      chipDrs: $('chipDrs'),
      chipDrsText: $('chipDrsText'),
      chipAssist: $('chipAssist'),
      chipAssistText: $('chipAssistText'),
      chipSlip: $('chipSlip'),
      chipSlipText: $('chipSlipText'),
      chipDirty: $('chipDirty'),
      chipDirtyText: $('chipDirtyText'),
      chipLimit: $('chipLimit'),
      chipLimitText: $('chipLimitText'),
      ovalDraftBar: $('ovalDraftBar'),
      ovalDraftLife: $('ovalDraftLife'),
      ovalDraftState: $('ovalDraftState'),
      ovalDraftLetter: $('ovalDraftLetter'),
      ovalDraftCode: $('ovalDraftCode'),
      ovalDraftName: $('ovalDraftName'),
      ovalDraftCn: $('ovalDraftCn'),
      miniTitle: $('miniTitle'),
      miniLength: $('miniLength'),
      pauseTip: $('pauseTip'),
      track: null,
      touchDrs: $('touchDrs'),
    };
    this.cdLights = [...document.querySelectorAll('#cdLights .light-col')];
    this.cdLabel = $('cdLabel');
    this.cdGo = $('cdGo');
    this.cdKicker = $('cdKicker');
    this.cdSub = $('cdSub');
    this._bindMenu();
    this._bindModals();
  }

  // ---------------------------------------------------------------------------
  // Wiring
  // ---------------------------------------------------------------------------

  _bindMenu() {
    const bindGroup = (groupId, prop, cast = (v) => v) => {
      const group = $(groupId);
      if (!group) return;
      group.addEventListener('click', (e) => {
        const btn = e.target.closest('button[data-value]');
        if (!btn) return;
        this.selection = { ...this.selection, [prop]: cast(btn.dataset.value) };
        this.syncSelection();
        this.app.selectionChanged?.(this.selection);
        this.app.playUiSound?.('ui');
      });
    };
    bindGroup('difficultyOptions', 'difficulty');
    bindGroup('lapsOptions', 'laps', (v) => Number(v));
    bindGroup('tyreOptions', 'compound');
    $('assistOptions')?.addEventListener('click', (e) => {
      const btn = e.target.closest('button[data-value]');
      if (!btn) return;
      this.selection = { ...this.selection, assistLevel: btn.dataset.value };
      this.app.assistLevelChanged?.(btn.dataset.value);
      this.syncSelection();
      this.app.selectionChanged?.(this.selection);
      this.app.playUiSound?.('ui');
    });

    $('startBtn')?.addEventListener('click', () => {
      this.app.playUiSound?.('ui');
      this.app.startRace?.(this.selection);
    });
    const bindOvalGroup = (groupId, prop, cast = (v) => v) => {
      const group = $(groupId);
      if (!group) return;
      group.addEventListener('click', (e) => {
        const btn = e.target.closest('button[data-value]');
        if (!btn) return;
        this.ovalSelection = { ...this.ovalSelection, [prop]: cast(btn.dataset.value) };
        this.syncOvalSelection();
        this.app.ovalSelectionChanged?.(this.ovalSelection);
        this.app.playUiSound?.('ui');
      });
    };
    bindOvalGroup('ovalDifficultyOptions', 'difficulty');
    bindOvalGroup('ovalLapsOptions', 'laps', (v) => Number(v));
    $('ovalStartBtn')?.addEventListener('click', () => {
      this.app.playUiSound?.('ui');
      this.app.startOvalRace?.(this.ovalSelection);
    });
    $('ovalSoundBtn')?.addEventListener('click', () => this.app.toggleSound?.());
    $('ovalEntryBtn')?.addEventListener('click', () => {
      this.app.playUiSound?.('ui');
      this.app.enterOvalMenu?.();
    });
    $('formulaEntryBtn')?.addEventListener('click', () => {
      this.app.playUiSound?.('ui');
      this.app.enterFormulaMenu?.();
    });
    $('soundBtn')?.addEventListener('click', () => {
      this.app.toggleSound?.();
    });
    $('openSettingsBtn')?.addEventListener('click', () => {
      this.app.playUiSound?.('ui');
      this.app.openSettings?.();
    });
    for (const btn of document.querySelectorAll('.switch[data-setting]')) {
      btn.addEventListener('click', () => {
        const key = btn.dataset.setting;
        const next = btn.getAttribute('aria-pressed') !== 'true';
        this.app.changeSetting?.(key, next);
        this.app.playUiSound?.('ui');
      });
    }
    $('pauseBtn')?.addEventListener('click', () => this.app.pauseRace?.());
    $('resumeBtn')?.addEventListener('click', () => this.app.resumeRace?.());
    $('recoverBtn')?.addEventListener('click', () => this.app.recoverFromUi?.());
    $('restartBtn')?.addEventListener('click', () => this.app.restartRace?.());
    $('pauseSettingsBtn')?.addEventListener('click', () => this.app.openSettings?.());
    $('quitBtn')?.addEventListener('click', () => this.app.quitToMenu?.());
    $('resetRecordsBtn')?.addEventListener('click', () => this.app.resetRecords?.());
  }

  _bindModals() {
    $('closeSettingsBtn')?.addEventListener('click', () => this.app.closeSettings?.());
    $('doneSettingsBtn')?.addEventListener('click', () => this.app.closeSettings?.());
    this.settingsModal.addEventListener('click', (e) => {
      if (e.target.matches('[data-close="settings"]')) this.app.closeSettings?.();
    });
    this.pauseModal.addEventListener('click', (e) => {
      if (e.target.matches('[data-close="pause"]')) this.app.resumeRace?.();
    });
  }

  bindTrack(track) {
    this.dom.track = track;
  }

  // ---------------------------------------------------------------------------
  // Menu state
  // ---------------------------------------------------------------------------

  syncMenu(save, selection = save.selection) {
    this.save = save;
    this.selection = { ...selection };
    // Keep every assist switch and sound state accurate after a mode switch;
    // the earlier whitelist left the settings modal showing stale values.
    this.settings = { ...save.settings };
    const rec = save.records;
    const pbLap = $('pbLap');
    const pbFinish = $('pbFinish');
    const pbRaces = $('pbRaces');
    const pbWins = $('pbWins');
    if (pbLap) pbLap.textContent = rec.bestLap ? formatTime(rec.bestLap) : '—:——.———';
    if (pbFinish) {
      const meta = rec.bestFinishMeta;
      pbFinish.textContent = rec.bestFinish ? `P${rec.bestFinish}` : '—';
      pbFinish.title = meta && rec.bestFinish
        ? `${DIFFICULTIES[meta.difficultyId]?.label || meta.difficultyId} · ${meta.laps} LAPS · ${COMPOUNDS[meta.compound]?.label || ''}`
        : '';
    }
    if (pbRaces) pbRaces.textContent = String(rec.races || 0);
    if (pbWins) pbWins.textContent = String(rec.wins || 0);
    this.syncSelection();
    this.syncSettings(this.settings);
  }

  syncSelection() {
    if (!this.selection) return;
    for (const [groupId, prop] of [
      ['difficultyOptions', 'difficulty'],
      ['assistOptions', 'assistLevel'],
      ['lapsOptions', 'laps'],
      ['tyreOptions', 'compound'],
    ]) {
      const group = $(groupId);
      if (!group) continue;
      for (const btn of group.querySelectorAll('button[data-value]')) {
        const active = String(this.selection[prop]) === btn.dataset.value;
        btn.classList.toggle('is-active', active);
        btn.setAttribute('aria-pressed', active ? 'true' : 'false');
      }
    }
  }

  syncOvalMenu(save, selection = save.ovalSelection) {
    this.save = save;
    this.ovalSelection = { ...selection };
    this.settings = { ...save.settings };
    const rec = save.records.oval || {};
    const pbLap = $('ovalPbLap');
    const pbFinish = $('ovalPbFinish');
    const pbRaces = $('ovalPbRaces');
    const pbWins = $('ovalPbWins');
    if (pbLap) pbLap.textContent = rec.bestLap ? formatTime(rec.bestLap) : '—:——.———';
    if (pbFinish) pbFinish.textContent = rec.bestFinish ? `P${rec.bestFinish}` : '—';
    if (pbRaces) pbRaces.textContent = String(rec.races || 0);
    if (pbWins) pbWins.textContent = String(rec.wins || 0);
    this.syncOvalSelection();
    this.syncSettings(this.settings);
  }

  syncOvalSelection() {
    if (!this.ovalSelection) return;
    for (const [groupId, prop] of [
      ['ovalDifficultyOptions', 'difficulty'],
      ['ovalLapsOptions', 'laps'],
    ]) {
      const group = $(groupId);
      if (!group) continue;
      for (const btn of group.querySelectorAll('button[data-value]')) {
        const active = String(this.ovalSelection[prop]) === btn.dataset.value;
        btn.classList.toggle('is-active', active);
        btn.setAttribute('aria-pressed', active ? 'true' : 'false');
      }
    }
  }

  syncSettings(settings) {
    this.settings = { ...settings };
    for (const btn of document.querySelectorAll('.switch[data-setting]')) {
      const on = settings[btn.dataset.setting] !== false;
      btn.setAttribute('aria-pressed', on ? 'true' : 'false');
      const em = btn.querySelector('em');
      if (em) em.textContent = on ? 'ON' : 'OFF';
    }
    for (const id of ['soundBtn', 'ovalSoundBtn']) {
      const soundBtn = $(id);
      if (!soundBtn) continue;
      soundBtn.classList.toggle('is-muted', settings.sound === false);
      soundBtn.setAttribute('aria-label', settings.sound === false ? '开启音效' : '关闭音效');
      soundBtn.title = settings.sound === false ? '开启音效' : '关闭音效';
    }
  }

  setMode(mode) {
    this.menuMode = mode === 'oval' ? 'oval' : 'formula';
    const isOval = this.menuMode === 'oval';
    document.body.dataset.mode = this.menuMode;
    if (this.ovalCard) this.ovalCard.hidden = !isOval;
    if (this.rearMirror) this.rearMirror.hidden = !isOval;
    if (this.dom.tyreCard) this.dom.tyreCard.hidden = isOval;
    if (this.dom.miniTitle) this.dom.miniTitle.textContent = isOval ? 'SPEEDWAY' : CIRCUIT.shortName;
    if (this.dom.miniLength) this.dom.miniLength.textContent = isOval ? OVAL.lengthLabel : CIRCUIT.lengthLabel;
    const tdr = this.dom.touchDrs;
    if (tdr) {
      const b = tdr.querySelector('b'); const sm = tdr.querySelector('small');
      if (b) b.textContent = isOval ? 'SLING' : 'DRS';
      if (sm) sm.textContent = isOval ? 'SHIFT' : 'OPEN';
      tdr.setAttribute('aria-label', isOval ? '激活 Slingshot' : '开启 DRS');
    }
    const pauseSettings = $('pauseSettingsBtn');
    if (pauseSettings) pauseSettings.hidden = isOval;
    if (this.menu && this.ovalMenu && document.body.dataset.state === 'menu') {
      this.menu.hidden = isOval;
      this.ovalMenu.hidden = !isOval;
    }
  }

  // ---------------------------------------------------------------------------
  // Views & modals
  // ---------------------------------------------------------------------------

  setView(view) {
    document.body.dataset.state = view;
    const inMenu = view === 'menu';
    const oval = this.menuMode === 'oval';
    this.menu.hidden = !inMenu || oval;
    if (this.ovalMenu) this.ovalMenu.hidden = !inMenu || !oval;
    // The start-light sequence gets a clean frame; HUD appears at lights out.
    this.hud.hidden = inMenu || view === 'countdown';
    const onTrack = view === 'racing' || view === 'countdown';
    this.touchControls.hidden = !onTrack;
    if (inMenu) {
      this.countdown.hidden = true;
      this.pauseModal.hidden = true;
      this.settingsModal.hidden = true;
      this.resultModal.hidden = true;
      this.clearMessages();
    }
  }

  showMenu(save, selection) {
    this.setView('menu');
    if (this.menuMode === 'oval') this.syncOvalMenu(save, save.ovalSelection);
    else this.syncMenu(save, selection);
  }

  showRace(race) {
    this.setMode(race.mode === 'oval' ? 'oval' : 'formula');
    this.menu.hidden = true;
    if (this.ovalMenu) this.ovalMenu.hidden = true;
    this.hud.hidden = document.body.dataset.state === 'countdown';
    this.pauseModal.hidden = true;
    this.settingsModal.hidden = true;
    this.resultModal.hidden = true;
    this.clearMessages();
    this.cache.clear();
    this.lastTowerHTML = '';
    this.towerClock = 0;
    this.updateTiming(race, true);
  }

  startCountdown(race) {
    this.countdown.hidden = false;
    this.countdown.classList.remove('is-go');
    for (const col of this.cdLights) col.classList.remove('on');
    this.cdLabel.textContent = '等待发车';
    const diff = DIFFICULTIES[race.difficultyId] || DIFFICULTIES.pro;
    this.cdKicker.textContent = 'START SEQUENCE';
    this.cdSub.textContent = `${race.mode === 'oval' ? OVAL.name : CIRCUIT.name} · ${race.laps} LAPS · ${diff.label}`;
  }

  updateCountdown(race) {
    if (!race) return;
    if (!race.started) {
      this.countdown.hidden = false;
      this.countdown.classList.remove('is-go');
      for (let i = 0; i < this.cdLights.length; i++) {
        this.cdLights[i].classList.toggle('on', i < race.countdownLights);
      }
      this.cdLabel.textContent = race.countdownLights > 0 ? 'LIGHTS ON' : '等待发车';
    } else {
      const sinceGo = race.countdownTime - (race.goTime ?? 0);
      if (sinceGo <= (race.goBannerFor ?? CIRCUIT.goBannerFor)) {
        this.countdown.hidden = false;
        this.countdown.classList.add('is-go');
        for (const col of this.cdLights) col.classList.remove('on');
      } else {
        this.countdown.hidden = true;
      }
    }
  }

  hideCountdown() {
    this.countdown.hidden = true;
  }

  openSettings() {
    this.settingsModal.hidden = false;
  }

  closeSettings() {
    this.settingsModal.hidden = true;
  }

  isSettingsOpen() {
    return !this.settingsModal.hidden;
  }

  isPauseOpen() {
    return !this.pauseModal.hidden;
  }

  isResultOpen() {
    return !this.resultModal.hidden;
  }

  showPause(race) {
    const p = race.player;
    const snap = $('pauseSnapshot');
    if (snap) snap.textContent = `P${p.position} · LAP ${Math.min(race.laps, Math.max(1, p.lap + 1))} / ${race.laps} · ${formatTime(race.time)}`;
    if (this.dom.pauseTip) {
      this.dom.pauseTip.textContent = race.mode === 'oval'
        ? '提示：贴住前车蓄满尾流，按住 A/D 拉开线路并按下 Shift 借势加速。并排时侧向气流会拖慢双方。'
        : '提示：重刹时不要同时打满方向。先把车带直，再把刹车踩到底，入弯前逐步松开。';
    }
    this.pauseModal.hidden = false;
    this.countdown.hidden = true;
  }

  hidePause() {
    this.pauseModal.hidden = true;
  }

  // ---------------------------------------------------------------------------
  // HUD
  // ---------------------------------------------------------------------------

  _set(el, value) {
    if (!el) return;
    if (this.cache.get(el) === value) return;
    this.cache.set(el, value);
    el.textContent = value;
  }

  _class(el, name, on) {
    if (!el) return;
    const key = `${el.id || el.className}|${name}`;
    if (this.cache.get(key) === on) return;
    this.cache.set(key, on);
    el.classList.toggle(name, on);
  }

  _updateOvalHud(race, state) {
    const d = this.dom;
    const player = race.player;
    const mode = state.mode;
    const isFinished = race.finished || player.finished;
    // Position + laps
    this._set(d.posNow, `P${player.position}`);
    this._set(d.posTotal, `/ ${race.cars.length}`);
    this._set(d.posRound, `01 / ${String(race.laps).padStart(2, '0')}`);
    this._set(d.lapNow, isFinished ? 'FINISHED' : `LAP ${race.displayLap} / ${race.laps}`);
    let flag = 'GREEN FLAG';
    if (mode === 'countdown') flag = 'GRID';
    else if (isFinished) flag = 'CHEQUERED';
    else if (race.laps > 1 && player.lap === race.laps - 1) flag = 'FINAL LAP';
    this._set(d.flagChip, flag);
    this._class(d.flagChip, 'is-final', flag === 'FINAL LAP');
    this._class(d.flagChip, 'is-finished', flag === 'CHEQUERED');
    // Timing
    const lapElapsed = isFinished ? (player.lastLap ?? 0) : Math.max(0, race.time - player.lapStartTime);
    this._set(d.lapTimeNow, formatTime(lapElapsed));
    this._set(d.raceClockSmall, `RACE ${formatTime(race.time)}`);
    this._set(d.lastLap, formatTime(player.lastLap));
    this._set(d.bestLapNow, formatTime(player.bestLap));
    // Slingshot / draft cue in the shared corner-hint bar.
    let hintClass = '';
    let arrow = '↻';
    let hintText = `${OVAL.name} · ${OVAL.bankingLabel}`;
    if (mode === 'racing' || mode === 'paused') {
      if (player.slingshotTime > 0) {
        arrow = '↯';
        hintText = `SLINGSHOT ACTIVE · ${player.slingshotTime.toFixed(1)} S`;
        hintClass = 'is-drs';
      } else if (player.slingshotReady) {
        arrow = '↯';
        hintText = `SLINGSHOT READY · ${this.app.isTouch ? 'TAP SLING' : 'A/D + SHIFT'}`;
        hintClass = 'is-drs';
      } else if (player.slingshotCooldown > 0.05 && player.draftCharge >= OVAL.draftReadyAt) {
        arrow = '…';
        hintText = `SLINGSHOT COOLDOWN · ${player.slingshotCooldown.toFixed(1)} S`;
        hintClass = 'is-drs';
      } else if (player.draftStrength > 0.13) {
        arrow = '≫';
        hintText = `DRAFTING · ${Math.round(player.draftCharge * 100)}%`;
        hintClass = 'is-drs';
      } else if (player.sideDraft > 0.2) {
        arrow = '⇄';
        hintText = `SIDE DRAFT · ${Math.round(player.sideDraft * 100)}%`;
        hintClass = 'is-brake';
      } else if (!isFinished) {
        arrow = '↻';
        hintText = `${race.track?.laneName?.(player.offset) || 'LINE'} · A/D`;
      }
    }
    this._set(d.cornerText, hintText);
    this._set(d.cornerArrow, arrow);
    this._class(d.cornerHint, 'is-urgent', false);
    this._class(d.cornerHint, 'is-drs', hintClass === 'is-drs');
    this._class(d.cornerHint, 'is-brake', hintClass === 'is-brake');
    // Speed cluster
    const kmh = Math.max(0, Math.round(player.speed * 3.6));
    this._set(d.speedValue, String(Math.min(999, kmh)).padStart(3, '0'));
    this._set(d.gearValue, String(player.gear));
    const rpmPct = Math.round(Math.max(0.05, Math.min(1, player.rpm || 0)) * 100);
    if (this.cache.get('ovalRpmPct') !== rpmPct) {
      this.cache.set('ovalRpmPct', rpmPct);
      d.rpmBar.style.width = `${rpmPct}%`;
    }
    this._class(d.rpmBar, 'is-red', (player.rpm || 0) > 0.9);
    this._set(d.tcFlag, 'OVAL SPEC');
    this._set(d.surfaceLabel, (player.bankRoll || 0) < -0.035 ? 'BANKED' : 'OVAL');
    // Status chips
    this._set(d.chipSlipText, 'DRAFT');
    this._set(d.chipDirtyText, 'SIDE DRAFT');
    const racing = mode === 'racing' || mode === 'paused';
    let slingState = 'idle';
    if (racing && player.slingshotTime > 0) slingState = 'open';
    else if (racing && player.slingshotReady) slingState = 'ready';
    this._set(d.chipDrsText, slingState === 'open' ? 'SLINGSHOT ACTIVE' : slingState === 'ready' ? 'SLINGSHOT READY' : 'SLINGSHOT');
    this._class(d.chipDrs, 'is-open', slingState === 'open');
    this._class(d.chipDrs, 'is-ready', slingState === 'ready');
    this._class(d.chipDrs, 'is-armed', slingState !== 'idle');
    this._class(d.chipSlip, 'is-on', racing && player.draftStrength > 0.12);
    this._class(d.chipDirty, 'is-on', racing && player.sideDraft > 0.16);
    if (d.touchDrs) d.touchDrs.dataset.drsState = slingState === 'idle' ? 'idle' : slingState === 'ready' ? 'ready' : 'open';
    // Draft energy card (replaces the road-course tyre card in oval mode).
    let charge = 0; let chargeState = 'EMPTY';
    if (player.finished) chargeState = 'FINISHED';
    else if (player.slingshotTime > 0) chargeState = 'ACTIVE';
    else if (player.slingshotCooldown > 0) chargeState = 'COOLDOWN';
    else if (player.slingshotReady) chargeState = 'READY';
    else if (player.draftCharge > 0.02) chargeState = player.draftStrength > 0.06 ? 'CHARGING' : 'HOLDING';
    charge = Math.round(Math.max(0, Math.min(1, player.draftCharge || 0)) * 100);
    this._set(d.ovalDraftLetter, chargeState === 'READY' || chargeState === 'ACTIVE' ? 'S' : 'D');
    this._set(d.ovalDraftCode, 'TOW');
    this._set(d.ovalDraftName, 'DRAFT');
    this._set(d.ovalDraftCn, '尾流');
    this._set(d.ovalDraftLife, `${charge}%`);
    this._set(d.ovalDraftState, chargeState);
    const chargeColor = chargeState === 'ACTIVE' ? '#FF6B2E' : chargeState === 'READY' ? '#D9FF57' : '#B9C985';
    if (this.cache.get('ovalChargeColor') !== chargeColor) {
      this.cache.set('ovalChargeColor', chargeColor);
      this.ovalCard?.style.setProperty('--tyre-color', chargeColor);
    }
    if (this.cache.get('ovalChargePct') !== charge) {
      this.cache.set('ovalChargePct', charge);
      if (d.ovalDraftBar) d.ovalDraftBar.style.width = `${charge}%`;
    }
    if (this.wrongWay && !this.wrongWay.hidden) this.wrongWay.hidden = true;
    this.updateTiming(race, false);
  }

  updateHud(race, state) {
    if (!race || this.hud.hidden) return;
    if (race.mode === 'oval') {
      this._updateOvalHud(race, state);
      return;
    }
    const d = this.dom;
    const player = race.player;
    const track = d.track || this.app.track;
    const mode = state.mode;
    const isFinished = race.finished || player.finished;
    const onTrack = mode === 'racing' || mode === 'countdown' || mode === 'paused';

    // Position + laps
    this._set(d.posNow, `P${player.position}`);
    this._set(d.posTotal, `/ ${race.cars.length}`);
    this._set(d.posRound, `01 / ${String(race.laps).padStart(2, '0')}`);
    this._set(d.lapNow, isFinished ? 'FINISHED' : `LAP ${race.displayLap} / ${race.laps}`);
    let flag = 'GREEN FLAG';
    let flagClass = '';
    if (mode === 'countdown') { flag = 'GRID'; flagClass = ''; }
    else if (isFinished) { flag = 'CHEQUERED'; flagClass = 'is-finished'; }
    else if (race.laps > 1 && player.lap === race.laps - 1) { flag = 'FINAL LAP'; flagClass = 'is-final'; }
    this._set(d.flagChip, flag);
    this._class(d.flagChip, 'is-final', flagClass === 'is-final');
    this._class(d.flagChip, 'is-finished', flagClass === 'is-finished');

    // Timing
    const lapElapsed = isFinished ? (player.lastLap ?? 0) : Math.max(0, race.time - player.lapStartTime);
    this._set(d.lapTimeNow, formatTime(lapElapsed));
    this._set(d.raceClockSmall, `RACE ${formatTime(race.time)}`);
    this._set(d.lastLap, formatTime(player.lastLap));
    this._set(d.bestLapNow, formatTime(player.bestLap));

    // Corner / DRS hint
    let hintClass = '';
    let arrow = '↱';
    let hintText = `${CIRCUIT.name} · ${CIRCUIT.lengthLabel}`;
    const inDrsZone = track.isDrsZone(player.s);
    if (mode === 'racing' || mode === 'paused') {
      const h = track.cornerHint(player.s);
      const brakeMode = !isFinished && player.assists?.cornerHint && player.brakeHint && h;
      if (brakeMode) {
        arrow = '!';
        const cnum = String(h.corner.num).padStart(2, '0');
        if (h.current) hintText = `BRAKE · T${cnum} ${h.corner.name}`;
        else hintText = `BRAKE · T${cnum} · ${Math.max(0, Math.round(h.distance / 5) * 5)} M`;
        hintClass = 'is-brake';
      } else if (player.drsOpen) {
        arrow = '≫';
        hintText = `DRS OPEN · ${Math.max(0, Math.round(CIRCUIT.drsEndS - player.s))} M`;
        hintClass = 'is-drs';
      } else if (player.drsEligible) {
        arrow = '≫';
        const remaining = Math.max(0, Math.ceil(CIRCUIT.drsStartS - player.s));
        hintText = inDrsZone ? `DRS READY · ${this.app.isTouch ? 'TAP DRS' : 'PRESS SPACE'}` : `DRS ARMED · ZONE IN ${remaining} M`;
        hintClass = 'is-drs';
      } else if (!isFinished) {
        if (h) {
          arrow = h.corner.dir > 0 ? '↱' : '↰';
          if (h.current) hintText = `T${String(h.corner.num).padStart(2, '0')} ${h.corner.name} · APEX`;
          else {
            const dist = Math.max(0, Math.round(h.distance / 5) * 5);
            hintText = `T${String(h.corner.num).padStart(2, '0')} ${h.corner.name} · ${dist} M`;
            if (dist <= 55) hintClass = 'is-urgent';
          }
        }
      }
    }
    this._set(d.cornerText, hintText);
    this._set(d.cornerArrow, arrow);
    this._class(d.cornerHint, 'is-urgent', hintClass === 'is-urgent');
    this._class(d.cornerHint, 'is-drs', hintClass === 'is-drs');
    this._class(d.cornerHint, 'is-brake', hintClass === 'is-brake');

    // Speed cluster
    const kmh = Math.max(0, Math.round(player.speed * 3.6));
    this._set(d.speedValue, String(Math.min(999, kmh)).padStart(3, '0'));
    this._set(d.gearValue, String(player.gear));
    const rpmPct = Math.round(Math.max(0.05, Math.min(1, player.rpm || 0)) * 100);
    if (this.cache.get('rpmPct') !== rpmPct) {
      this.cache.set('rpmPct', rpmPct);
      d.rpmBar.style.width = `${rpmPct}%`;
    }
    this._class(d.rpmBar, 'is-red', (player.rpm || 0) > 0.9);
    const pa = player.assists || {};
    this._set(d.tcFlag, `${player.tcs ? 'TC ON' : 'TC OFF'} · ${pa.abs ? 'ABS ON' : 'ABS OFF'}`);
    this._set(d.surfaceLabel, (player.surface?.label || 'TRACK').replace('RUN-OFF', 'RUNOFF'));

    // Status chips
    const assistCount = [pa.steerAssist, pa.cornerHint, pa.exitAssist, pa.abs].filter(Boolean).length;
    this._set(d.chipAssistText, assistCount === 4 ? 'ASSIST FULL' : assistCount === 0 ? 'ASSIST OFF' : 'ASSIST PARTIAL');
    this._class(d.chipAssist, 'is-on', assistCount > 0);
    let drsState = 'idle';
    if (onTrack && mode !== 'countdown') {
      if (player.drsOpen) drsState = 'open';
      else if (player.drsEligible) drsState = inDrsZone ? 'ready' : 'armed';
    }
    this._set(d.chipDrsText, drsState === 'open' ? 'DRS OPEN' : drsState === 'ready' ? 'DRS READY' : drsState === 'armed' ? 'DRS ARMED' : 'DRS');
    this._class(d.chipDrs, 'is-open', drsState === 'open');
    this._class(d.chipDrs, 'is-ready', drsState === 'ready');
    this._class(d.chipDrs, 'is-armed', drsState === 'armed' || drsState === 'open');
    if (d.touchDrs) {
      if (d.touchDrs.dataset.drsState !== drsState) d.touchDrs.dataset.drsState = drsState;
      const label = drsState === 'open' ? 'DRS 已开启' : drsState === 'ready' ? '开启 DRS' : drsState === 'armed' ? 'DRS 待命' : 'DRS 未就绪';
      if (d.touchDrs.getAttribute('aria-label') !== label) d.touchDrs.setAttribute('aria-label', label);
    }
    const slipOn = mode !== 'countdown' && (player.slipStrength > 0.22 || player.slipstream > 0.14);
    const dirtyOn = mode !== 'countdown' && (player.dirtyAir || 0) > 0.2;
    this._set(d.chipSlipText, 'SLIPSTREAM');
    this._set(d.chipDirtyText, 'DIRTY AIR');
    this._class(d.chipSlip, 'is-on', slipOn);
    this._class(d.chipDirty, 'is-on', dirtyOn);
    const surfaceType = player.surface?.type || 'track';
    let limText = 'TRACK LIMITS';
    let limClass = '';
    if (surfaceType === 'runoff') { limText = 'RUN-OFF'; limClass = 'is-on'; }
    else if (surfaceType === 'gravel') { limText = 'GRAVEL'; limClass = 'is-danger'; }
    else if (surfaceType === 'grass') { limText = 'OFF TRACK'; limClass = 'is-danger'; }
    else if (surfaceType === 'kerb') { limText = 'KERB'; limClass = 'is-on'; }
    this._set(d.chipLimitText, limText);
    this._class(d.chipLimit, 'is-on', limClass === 'is-on');
    this._class(d.chipLimit, 'is-danger', limClass === 'is-danger');

    // Tyres
    const comp = COMPOUNDS[player.compound] || COMPOUNDS.medium;
    const life = Math.max(0, Math.round((1 - player.wear) * 100));
    const tColor = life < 22 ? '#FF5A1F' : comp.color;
    if (this.cache.get('tyreColor') !== tColor) {
      this.cache.set('tyreColor', tColor);
      d.tyreCard?.style.setProperty('--tyre-color', tColor);
    }
    this._set(d.tyreLetter, comp.letter);
    this._set(d.tyreCode, comp.code);
    this._set(d.tyreName, comp.label);
    this._set(d.tyreCn, comp.cn);
    this._set(d.tyreLife, `${life}%`);
    this._set(d.tyreTemp, `${Math.round(player.tyreTemp ?? 82)}°C`);
    if (this.cache.get('tyrePct') !== life) {
      this.cache.set('tyrePct', life);
      d.tyreBar.style.width = `${life}%`;
      d.tyreBar.style.background = tColor;
    }

    // Wrong way
    const wrong = mode === 'racing' && (player.wrongWayTime || 0) > 0.6;
    if (this.wrongWay.hidden === wrong) this.wrongWay.hidden = !wrong;
    this.updateTiming(race, false);
  }

  updateTiming(race, force = false) {
    if (!race) return;
    this.towerClock -= 1;
    if (!force && this.towerClock > 0) return;
    this.towerClock = 7;
    const order = race.standings;
    if (!order || !order.length) return;
    const isOval = race.mode === 'oval';
    let html = '';
    for (let i = 0; i < order.length; i++) {
      const car = order[i];
      let gap = '—';
      if (race.started) {
        if (i === 0) gap = car.finished ? 'FIN' : 'LEADER';
        else {
          const ahead = order[i - 1];
          if (car.finished && ahead.finished) gap = `+${Math.max(0, car.finishTime - ahead.finishTime).toFixed(1)}`;
          else if (!car.finished && !ahead.finished) {
            const sec = (ahead.raceDist - car.raceDist) / Math.max((ahead.speed + car.speed) * 0.5, 25);
            gap = `+${Math.max(0, sec).toFixed(1)}`;
          } else gap = car.finished ? 'FIN' : '+ LAP';
        }
      }
      const comp = COMPOUNDS[car.compound] || COMPOUNDS.medium;
      const cls = `timing-row${car.isPlayer ? ' is-player' : ''}${car.finished ? ' is-finished' : ''}`;
      html += `<div class="${cls}" data-car="${car.id}">` +
        `<span class="t-pos">${i + 1}</span>` +
        `<span class="t-bar" style="background:${car.color}"></span>` +
        `<span class="t-code">${car.code}</span>` +
        `<span class="t-gap">${gap}</span>` +
        (isOval ? '' : `<span class="t-tyre" style="--c:${comp.color}">${comp.letter}</span>`) +
        `</div>`;
    }
    if (html !== this.lastTowerHTML) {
      this.lastTowerHTML = html;
      this.dom.timingBody.innerHTML = html;
    }
    const lapText = race.finished ? 'FINISH' : `LAP ${race.displayLap}/${race.laps}`;
    this._set(this.dom.towerLap, lapText);
  }

  // ---------------------------------------------------------------------------
  // Race feed & toasts
  // ---------------------------------------------------------------------------

  clearMessages() {
    if (this.messageFeed) this.messageFeed.replaceChildren();
    this.messageCount = 0;
  }

  addMessage(tag, title, sub = '', tone = 'neutral', duration = 3200) {
    const node = document.createElement('div');
    node.className = 'message';
    node.dataset.tone = tone;
    const small = document.createElement('small');
    small.textContent = tag;
    const strong = document.createElement('strong');
    strong.textContent = title;
    node.append(small, strong);
    if (sub) {
      const span = document.createElement('span');
      span.textContent = sub;
      node.append(span);
    }
    this.messageFeed.append(node);
    while (this.messageFeed.children.length > 3) this.messageFeed.firstElementChild?.remove();
    window.setTimeout(() => {
      node.classList.add('is-out');
      window.setTimeout(() => node.remove(), 260);
    }, duration);
  }

  flashCallout(text, tone = 'neutral', duration = 1400) {
    const el = this.drsCallout;
    if (!el) return;
    el.textContent = text;
    el.classList.remove('is-good', 'is-bad');
    if (tone === 'good') el.classList.add('is-good');
    else if (tone === 'bad') el.classList.add('is-bad');
    el.classList.add('is-show');
    window.clearTimeout(this._calloutTimer);
    this._calloutTimer = window.setTimeout(() => el.classList.remove('is-show'), duration);
  }

  handleRaceEvent(ev, race) {
    const oval = race?.mode === 'oval';
    switch (ev.type) {
      case 'lap-complete': {
        const tag = ev.fastest ? 'FASTEST LAP' : ev.personalBest ? 'PERSONAL BEST' : 'LAP COMPLETE';
        let sub = ev.lap >= race.laps - 1 ? '最后一圈完成，冲线就在眼前。' : '保持节奏，把轮胎带入下一个刹车区。';
        if (ev.fastest) sub = '刷新全场最快圈。继续把赛道用到每一寸。';
        if (oval) {
          sub = ev.lap >= race.laps - 1 ? '最后一圈完成，冲线就在眼前。' : '贴住尾流，下一圈继续寻找抽头机会。';
          if (ev.fastest) sub = '刷新全场最快圈。尾流、线路和时机都在你这边。';
        }
        this.addMessage(tag, `LAP ${ev.lap} · ${formatTime(ev.time)}`, sub, ev.fastest ? 'gold' : 'neutral', 3600);
        break;
      }
      case 'final-lap':
        this.addMessage('FINAL LAP', '最后一圈', oval ? '尾流蓄满就按 Shift，别把机会留在身后。' : '轮胎与刹车都到了临界点，别把终点让出去。', 'flag', 3600);
        break;
      case 'overtake':
        if (ev.gained) {
          this.addMessage('POSITION GAINED', `P${ev.from} → P${ev.to}`, oval ? '守住内线，别把尾流让给对手。' : '守住这条线，把差距带进下一个刹车区。', 'good');
        } else {
          this.addMessage('POSITION LOST', `P${ev.from} → P${ev.to}`, oval ? '贴住前车。下一次抽头，把位置拿回来。' : '贴上去。尾流会把机会还给你。', 'bad');
        }
        break;
      case 'drs-check':
        if (ev.eligible) {
          this.addMessage('DRS ARMED', 'DRS AVAILABLE', `检测通过 · 在直道${this.app.isTouch ? '点击 DRS' : '按 SPACE'}打开尾翼。`, 'good', 3600);
          if (this.app.isTouch) this.flashCallout('DRS 已就绪 · 点击 DRS 打开尾翼', 'good', 1900);
          else this.flashCallout('DRS READY — PRESS SPACE', 'good', 1900);
        } else if (!ev.lapOne) {
          const gapStr = Number.isFinite(ev.gapTime) ? `差 ${ev.gapTime.toFixed(2)} 秒` : '前方没有可追击的赛车';
          this.addMessage('DRS CHECK', '未达到 1.0 秒门槛', `${gapStr} · 贴近前车，下一圈再来。`, 'neutral', 3000);
        }
        break;
      case 'drs-open':
        window.clearTimeout(this._calloutTimer);
        this.drsCallout.classList.remove('is-show');
        this.addMessage('DRS OPEN', '减阻系统已激活', '保持全油门；重刹或离开 DRS 区会自动收起尾翼。', 'good', 2600);
        break;
      case 'collision':
        if (ev.involvesPlayer && (ev.strength || 0) > 0.18) {
          if (!oval || performance.now() - (this._lastContactMessageAt || -1e9) > 1200) {
            if (oval) this._lastContactMessageAt = performance.now();
            this.addMessage('CONTACT', ev.otherCode ? `与 ${ev.otherCode} 发生接触` : '车身发生接触',
              oval ? '并排时留出一点横向空间；侧向气流会拖慢双方。' : '四轮出界或碰撞会损失节奏，守住自己的线路。', 'bad', oval ? 1700 : 2400);
          }
        }
        break;
      case 'wall-hit':
        this.addMessage('TRACK LIMITS', '擦到护墙', oval ? '回到车道中央，别让侧向气流继续拖慢你。' : '车身被划了一下——回到赛车线，继续推进。', 'bad', 2300);
        break;
      case 'recover':
        this.addMessage('CAR RECOVERED', '已复位到赛道', '赛车回到赛车线。重新找回节奏。', 'neutral', 2200);
        break;
      case 'slingshot-ready':
        this.addMessage('SLINGSHOT READY', '尾流已蓄满', '按住 A/D 抽出风墙，再按 SHIFT 借势超车。', 'good', 2600);
        this.flashCallout('SLINGSHOT READY — A/D + SHIFT', 'good', 1500);
        break;
      case 'slingshot-open':
        this.addMessage('SLINGSHOT', ev.laneName ? `抽头 · ${ev.laneName}` : '抽头启动', '尾流正在释放——借势完成超车。', 'good', 2400);
        this.flashCallout('SLINGSHOT — GO!', 'good', 1300);
        break;
      default:
        break;
    }
  }

  // ---------------------------------------------------------------------------
  // Results
  // ---------------------------------------------------------------------------

﻿  showResults(data) {
    const { race, rows, flags, save } = data;
    const player = race.player;
    const pos = player.position || 1;
    const isOval = race.mode === 'oval';
    const ovalCopy = {
      1: ['VICTORY LANE.', 'Aurora Speedway 的格子旗今晚属于你。尾流、抽头与时机，缺一不可。'],
      2: ['SO CLOSE.', '只差一点。下一次，把抽头留在最后一条直道。'],
      3: ['ON THE PODIUM.', '上了领奖台。下一次，把最好的尾流留给最后一圈。'],
    };
    const copy = isOval
      ? (ovalCopy[pos] || (pos <= 6
        ? ['PACK FINISH.', '在 12 车的密集尾流里完成了一场硬仗。']
        : ['CHEQUERED FLAG.', '完赛。下一次，把每一次跟车都变成一次真正的进攻。']))
      : (POSITION_COPY[pos] || (pos <= 6 ? POINTS_COPY : FINISH_COPY));
    const diff = DIFFICULTIES[race.difficultyId] || DIFFICULTIES.pro;
    const comp = COMPOUNDS[player.compound] || COMPOUNDS.medium;
    const badges = [];
    if (flags.newBestLap) badges.push(['NEW BEST LAP', 'is-gold']);
    if (flags.newBestRace) badges.push(['NEW BEST RACE', 'is-paper']);
    if (flags.firstWin) badges.push(['FIRST WIN', 'is-paper']);
    else if (flags.firstPodium && pos <= 3) badges.push(['FIRST PODIUM', 'is-paper']);
    if (race.fastestLapCarId === player.id) badges.push(['RACE FASTEST LAP', '']);
    if (!badges.length) badges.push(['CLASSIFIED · CHEQUERED FLAG', 'is-empty']);

    const tableRows = rows.map((r) => {
      const c = COMPOUNDS[r.compound] || COMPOUNDS.medium;
      const gapText = r.position === 1
        ? formatTime(r.finishTime)
        : `+${Math.max(0, r.gap).toFixed(3)}${r.estimated ? '<em>EST</em>' : ''}`;
      return `<div class="rt-row${r.isPlayer ? ' is-player' : ''}${r.position === 1 ? ' is-winner' : ''}">` +
        `<span class="rt-pos">${String(r.position).padStart(2, '0')}</span>` +
        `<i class="rt-bar" style="background:${r.color}"></i>` +
        `<span class="rt-driver"><b>${r.code}</b><small>${r.name} · ${r.team}</small></span>` +
        (isOval ? '' : `<span class="rt-tyre" style="--c:${c.color}">${c.letter}</span>`) +
        `<span class="rt-lap">${r.bestLap ? formatTime(r.bestLap) : '—'}</span>` +
        `<span class="rt-gap">${gapText}</span>` +
        `</div>`;
    }).join('');

    const rec = isOval ? save.records.oval : save.records;
    const key = raceKey(race.difficultyId, race.laps);
    const personalBest = rec.bestLap ? formatTime(rec.bestLap) : '—';
    const bestThis = rec.bestRaces[key] ? formatTime(rec.bestRaces[key].time) : '—';
    const fastest = race.fastestLap ? formatTime(race.fastestLap) : formatTime(player.bestLap);
    const fastestCode = (isOval ? OVAL_DRIVERS : DRIVERS).find((d) => d.id === race.fastestLapCarId)?.code || player.code;
    const tyreLeft = Math.max(0, Math.round((1 - player.wear) * 100));
    const topKmh = Math.round((player.topSpeed || 0) * 3.6);
    const totalCars = race.cars.length || rows.length || (isOval ? 12 : 8);
    const thirdStat = isOval
      ? `<div><small>SLINGSHOTS USED</small><b>${player.slingshotsUsed || 0}</b></div>`
      : `<div><small>TYRE LEFT</small><b>${tyreLeft}%</b></div>`;
    const formatLine = isOval
      ? `${diff.label} · ${diff.cn} &nbsp;/&nbsp; ${race.laps} LAPS &nbsp;/&nbsp; OVAL · ${OVAL.bankingLabel}`
      : `${diff.label} · ${diff.cn} &nbsp;/&nbsp; ${race.laps} LAPS &nbsp;/&nbsp; ${comp.label} · ${comp.cn}`;
    const backLabel = isOval
      ? '返回椭圆围场 <span>OVAL MENU</span>'
      : '返回维修区 <span>MAIN MENU</span>';

    this.resultCard.innerHTML = `
      <div class="result-top">
        <div class="result-summary">
          <div class="result-kicker">CHEQUERED FLAG <i>/</i> ${isOval ? OVAL.name : CIRCUIT.name}</div>
          <div class="result-place"><span class="place-p">P</span><span class="place-n">${pos}</span><span class="place-of">/ ${totalCars}</span></div>
          <h2 id="resultHeadline">${copy[0]}</h2>
          <p class="result-sub">${copy[1]}</p>
          <div class="result-badges">${badges.map(([t, c]) => `<span class="result-badge ${c || ''}">${t}</span>`).join('')}</div>
          <div class="result-stats">
            <div><small>TOTAL TIME</small><b>${formatTime(player.finishTime ?? race.time)}</b></div>
            <div><small>YOUR FASTEST LAP</small><b>${formatTime(player.bestLap)}</b></div>
            ${thirdStat}
            <div><small>TOP SPEED</small><b>${topKmh} <i>KM/H</i></b></div>
          </div>
          <div class="result-format">${formatLine}</div>
        </div>
        <div class="result-classification">
          <div class="result-table-head"><span>FINAL CLASSIFICATION</span><span>${race.laps} LAPS · ${totalCars} CARS</span></div>
          <div class="result-table">${tableRows}</div>
          <div class="result-recordline">
            <span>RACE FASTEST <b>${fastest} · ${fastestCode}</b></span>
            <span>BEST LAP <b>${personalBest}</b></span>
            <span>${diff.label} ${race.laps}L BEST <b>${bestThis}</b></span>
            <span>RACES <b>${rec.races}</b> · WINS <b>${rec.wins}</b></span>
          </div>
        </div>
      </div>
      <div class="result-actions">
        <button id="backToMenuBtn" class="ghost-button" type="button">${backLabel}</button>
        <button id="raceAgainBtn" class="primary-button" type="button">再战一场 <span>RACE AGAIN</span></button>
      </div>
    `;
    this.resultModal.hidden = false;
    this.resultCard.scrollTop = 0;
    $('raceAgainBtn')?.addEventListener('click', () => this.app.restartRace?.());
    $('backToMenuBtn')?.addEventListener('click', () => this.app.backToMenu?.());
  }

  hideResults() {
    this.resultModal.hidden = true;
  }
}
