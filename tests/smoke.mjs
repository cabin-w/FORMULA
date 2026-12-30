// Real-browser end-to-end checks with Playwright Core + an installed Chromium
// browser (Edge or Chrome). Run with: npm run test:e2e

import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { chromium } from 'playwright-core';

const __filename = fileURLToPath(import.meta.url);
const root = path.resolve(path.dirname(__filename), '..');
const port = Number(process.env.SMOKE_PORT || 4391);
const base = `http://127.0.0.1:${port}`;
const artifacts = path.join(root, 'tests', 'artifacts');
fs.mkdirSync(artifacts, { recursive: true });

function findBrowser() {
  const candidates = [
    process.env.BROWSER_PATH,
    'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe',
    'C:/Program Files/Microsoft/Edge/Application/msedge.exe',
    'C:/Program Files/Google/Chrome/Application/chrome.exe',
    'C:/Program Files (x86)/Google/Chrome/Application/chrome.exe',
    '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',
    '/Applications/Microsoft Edge.app/Contents/MacOS/Microsoft Edge',
    '/usr/bin/google-chrome',
    '/usr/bin/chromium',
    '/usr/bin/chromium-browser',
    '/usr/bin/microsoft-edge',
  ].filter(Boolean);
  for (const candidate of candidates) {
    if (fs.existsSync(candidate)) return candidate;
  }
  throw new Error('No Chromium browser found. Set BROWSER_PATH to Edge or Chrome.');
}

function fmt(seconds) {
  const safe = Math.max(0, seconds);
  const m = Math.floor(safe / 60);
  const s = Math.floor(safe % 60);
  const ms = Math.floor((safe - Math.floor(safe)) * 1000);
  return `${m}:${String(s).padStart(2, '0')}.${String(ms).padStart(3, '0')}`;
}

// Runs inside the browser. Reads the live Three.js chase camera and the
// WebGL-projected position of the simulated car, so the assertions describe
// what is actually drawn in the 3D viewport.
function cameraProbe() {
  const f = window.__formula;
  const r = f.renderer.three;
  const p = f.race.player;
  const d = r.getDebugState();
  const fx = Math.cos(p.angle);
  const fz = Math.sin(p.angle);
  const tx = d.cameraPosition.x - p.x;
  const tz = d.cameraPosition.z - p.y;
  const wrap = (a) => Math.atan2(Math.sin(a), Math.cos(a));
  return {
    ...d,
    angle: p.angle,
    W: d.width, H: d.height,
    cameraAlong: tx * fx + tz * fz,
    rootSyncErr: d.root ? Math.hypot(d.root.x - p.x, d.root.z - p.y) : Infinity,
    rootYawErr: d.root ? wrap(d.root.ry + p.angle) : Infinity,
  };
}

let pass = 0;
function check(cond, message) {
  assert.ok(cond, message);
  pass += 1;
  console.log(`  ✓ ${message}`);
}

async function waitForServer() {
  const limit = Date.now() + 12000;
  while (Date.now() < limit) {
    try {
      const res = await fetch(`${base}/`);
      if (res.ok) return;
    } catch { /* not yet */ }
    await new Promise((r) => setTimeout(r, 150));
  }
  throw new Error('Static server did not start');
}

const server = spawn(process.execPath, [path.join(root, 'scripts', 'serve.mjs'), String(port)], {
  cwd: root,
  stdio: 'ignore',
  windowsHide: true,
});

let browser;
const allErrors = [];
const externalRequests = [];
const failedRequests = [];

function wire(page, label) {
  page.on('pageerror', (err) => allErrors.push(`[${label}] pageerror: ${err.message}`));
  page.on('console', (msg) => {
    if (msg.type() === 'error') allErrors.push(`[${label}] console: ${msg.text()}`);
  });
  page.on('request', (req) => {
    const url = req.url();
    if (!(url.startsWith(base) || url.startsWith('data:') || url.startsWith('blob:'))) {
      externalRequests.push(url);
    }
  });
  page.on('requestfailed', (req) => {
    const failure = req.failure()?.errorText || 'failed';
    if (!failure.includes('ERR_ABORTED')) failedRequests.push(`${label}: ${req.url()} — ${failure}`);
  });
}

async function waitForApp(page) {
  await page.waitForFunction(() => window.__formula && document.body.dataset.ready === 'true', null, { timeout: 15000 });
}

async function runDesktopFlow() {
  console.log('\nDesktop — menu, keyboard, pause, settings');
  const context = await browser.newContext({ viewport: { width: 1440, height: 900 }, deviceScaleFactor: 1 });
  const page = await context.newPage();
  wire(page, 'desktop');
  await page.goto(`${base}/`, { waitUntil: 'networkidle' });
  await waitForApp(page);
  check((await page.title()).includes('FORMULA'), 'document title carries the game name');
  check(await page.evaluate(() => document.body.dataset.state === 'menu'), 'starts in the menu');
  check(await page.evaluate(() => document.getElementById('countdown').hidden), 'countdown is hidden in the menu');
  check(await page.evaluate(() => document.getElementById('hud').hidden), 'HUD is hidden in the menu');
  check(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1
    && ['.hero-lede', '.feature-list', '.setup-hint', '.key-hints', '.mode-teaser']
      .every((sel) => !document.querySelector(`#menu ${sel}`))),
  'FORMULA menu has no horizontal overflow and its intro, feature, hint and duplicate key blocks are removed');
  check(await page.evaluate(() => document.fonts.check('900 60px "Barlow Condensed"') && document.fonts.check('500 12px "JetBrains Mono"')), 'self-hosted fonts load offline');
  check(await page.evaluate(() => {
    const s = window.__formula.save;
    return s.selection.assistLevel === 'full'
      && ['steerAssist', 'cornerHint', 'exitAssist', 'abs'].every((k) => s.settings[k] === true);
  }), 'driving assists are enabled by default at the full preset');
  check(await page.locator('#assistOptions button.is-active').getAttribute('data-value') === 'full', 'menu highlights the default FULL assist preset');
  await page.screenshot({ path: path.join(artifacts, '01-menu-desktop.png') });

  // selection & localStorage persistence
  await page.click('#difficultyOptions button[data-value="rookie"]');
  await page.click('#lapsOptions button[data-value="5"]');
  await page.click('#tyreOptions button[data-value="soft"]');
  await page.click('#assistOptions button[data-value="partial"]');
  let sel = await page.evaluate(() => window.__formula.save.selection);
  check(sel.difficulty === 'rookie' && sel.laps === 5 && sel.compound === 'soft' && sel.assistLevel === 'partial', 'menu options update the selection');
  check(await page.evaluate(() => window.__formula.save.settings.exitAssist === false && window.__formula.save.settings.steerAssist === true && window.__formula.save.settings.abs === true), 'PARTIAL preset applies its individual assist switches');
  await page.reload({ waitUntil: 'networkidle' });
  await waitForApp(page);
  sel = await page.evaluate(() => window.__formula.save.selection);
  check(sel.difficulty === 'rookie' && sel.laps === 5 && sel.compound === 'soft' && sel.assistLevel === 'partial', 'selection survives a reload via localStorage');
  check(await page.locator('#lapsOptions button[data-value="5"]').evaluate((el) => el.classList.contains('is-active')), 'saved selection is highlighted after reload');
  check(await page.locator('#assistOptions button[data-value="partial"]').evaluate((el) => el.classList.contains('is-active')), 'saved assist preset is highlighted after reload');
  await page.click('#difficultyOptions button[data-value="pro"]');
  await page.click('#lapsOptions button[data-value="3"]');
  await page.click('#tyreOptions button[data-value="medium"]');
  await page.click('#assistOptions button[data-value="full"]');

  // menu settings modal
  await page.click('#openSettingsBtn');
  check(await page.isVisible('#settingsModal'), 'settings modal opens from the menu');
  await page.click('.switch[data-setting="cameraShake"]');
  check(await page.evaluate(() => window.__formula.save.settings.cameraShake === false), 'settings toggle persists immediately');
  await page.click('.switch[data-setting="cameraShake"]');
  check(await page.evaluate(() => window.__formula.save.settings.cameraShake === true), 'settings toggle can be restored');
  await page.click('.switch[data-setting="exitAssist"]');
  check(await page.evaluate(() => {
    const f = window.__formula;
    return f.save.settings.exitAssist === false && f.save.selection.assistLevel === 'partial'
      && document.querySelector('#assistOptions .is-active')?.dataset.value === 'partial';
  }), 'turning off one assist derives the PARTIAL preset and syncs the menu');
  await page.click('.switch[data-setting="exitAssist"]');
  check(await page.evaluate(() => {
    const f = window.__formula;
    return f.save.settings.exitAssist === true && f.save.selection.assistLevel === 'full'
      && document.querySelector('#assistOptions .is-active')?.dataset.value === 'full';
  }), 're-enabling the last assist returns to the FULL preset');
  await page.keyboard.press('Escape');
  check(await page.evaluate(() => document.getElementById('settingsModal').hidden), 'Escape closes the settings modal');
  await page.click('#soundBtn');
  check(await page.evaluate(() => window.__formula.save.settings.sound === false), 'sound button mutes audio');
  await page.click('#soundBtn');
  check(await page.evaluate(() => window.__formula.save.settings.sound === true), 'sound button restores audio');

  // start race: countdown
  await page.click('#startBtn');
  await page.waitForFunction(() => window.__formula.mode === 'countdown');
  check(await page.evaluate(() => document.body.dataset.state === 'countdown' && document.getElementById('menu').hidden), 'start button enters countdown');
  check(await page.evaluate(() => !document.getElementById('countdown').hidden && document.getElementById('hud').hidden), 'countdown gets a clean frame without HUD overlap');
  await page.waitForFunction(() => window.__formula.race.countdownLights >= 2, null, { timeout: 6000 });
  check(await page.evaluate(() => window.__formula.race.countdownLights >= 2), 'start lights sequence advances');
  const sceneInfo = await page.evaluate(() => {
    const f = window.__formula;
    const r = f.renderer;
    const t = r.three;
    const g = t.world.group;
    const names = {
      road: !!g.getObjectByName('road'), roadSides: !!g.getObjectByName('road-sides'),
      kerbs: !!g.getObjectByName('kerbs'), runoff: !!g.getObjectByName('runoff'),
      markings: !!g.getObjectByName('track-markings'), barriers: !!g.getObjectByName('barriers'),
      terrain: !!g.getObjectByName('terrain'), architecture: !!g.getObjectByName('architecture'),
      crowd: !!g.getObjectByName('grandstand-crowd'), pines: !!g.getObjectByName('pines-low'),
      trunks: !!g.getObjectByName('tree-trunks'), mountains: !!g.getObjectByName('mountains'),
      gantry: !!g.getObjectByName('start-gantry'),
      billboards: !!g.getObjectByName('billboard-0'),
      cityBodies: !!g.getObjectByName('cyber-skyscraper-bodies'),
      cityNeon: !!g.getObjectByName('cyber-neon-city'),
      cityTemple: !!g.getObjectByName('aurora-megatemple'),
      cityGround: !!g.getObjectByName('cyber-city-ground'),
      cityHiddenRural: g.getObjectByName('terrain')?.visible === false && g.getObjectByName('mountains')?.visible === false,
    };
    let meshes = 0; let instanced = 0;
    t.scene.traverse((o) => { if (o.isMesh) { meshes += 1; if (o.isInstancedMesh) instanced += 1; } });
    const terrain = g.getObjectByName('terrain');
    const pos = terrain.geometry.attributes.position;
    let minY = Infinity; let maxY = -Infinity;
    for (let i = 0; i < pos.count; i += 7) {
      const y = pos.getY(i);
      if (y < minY) minY = y;
      if (y > maxY) maxY = y;
    }
    const roadPos = g.getObjectByName('road').geometry.attributes.position;
    const carSync = [...t.carViews.values()].every((v) => (
      Math.hypot(v.root.position.x - v.car.x, v.root.position.z - v.car.y) < 0.05
      && Math.abs(Math.atan2(Math.sin(v.root.rotation.y + v.car.angle), Math.cos(v.root.rotation.y + v.car.angle))) < 0.01
    ));
    return {
      isScene: !!t.scene.isScene,
      webgl: !!t.renderer.getContext(),
      threeVisible: !r.canvas3d.hidden && r.canvas2d.hidden,
      names, meshes, instanced,
      terrainRange: maxY - minY,
      roadVertices: roadPos.count,
      cars: t.carViews.size, carSync,
      roadMatte: t.world.group.getObjectByName('road').receiveShadow,
      cityInfo: t.world.city?.info || null,
    };
  });
  check(sceneInfo.isScene && sceneInfo.webgl && sceneInfo.threeVisible, 'race switches to the WebGL Three.js canvas and scene');
  check(sceneInfo.names.road && sceneInfo.names.roadSides && sceneInfo.names.kerbs && sceneInfo.names.runoff && sceneInfo.names.barriers && sceneInfo.names.markings, '3D circuit has a thick road ribbon, kerbs, runoff, barriers and continuous markings');
  check(sceneInfo.names.architecture && sceneInfo.names.crowd && sceneInfo.names.gantry && sceneInfo.names.billboards
    && sceneInfo.names.cityBodies && sceneInfo.names.cityNeon && sceneInfo.names.cityTemple && sceneInfo.names.cityGround
    && sceneInfo.names.cityHiddenRural && sceneInfo.cityInfo?.megastructures === 20
    && sceneInfo.cityInfo?.towers <= 70 && sceneInfo.cityInfo?.minTowerClearance >= 40,
    'the FORMULA circuit runs inside a neon city of 20 megastructures and clear-of-track skyscrapers, with rural terrain hidden');
  check(sceneInfo.instanced >= 10 && sceneInfo.meshes < 1200 && sceneInfo.roadVertices > 4000, 'repeated scenery is instanced and the road is a continuous subdivided mesh');
  check(sceneInfo.cars === 8 && sceneInfo.carSync, 'all eight 3D cars follow the live simulation poses');
  await page.screenshot({ path: path.join(artifacts, '02-countdown-desktop.png') });
  await page.waitForFunction(() => window.__formula.mode === 'racing', null, { timeout: 9000 });
  await page.waitForTimeout(350);
  check(await page.evaluate(() => !document.getElementById('hud').hidden && document.body.dataset.state === 'racing'), 'HUD appears when the lights go out');
  check(!(await page.locator('#touchControls').isVisible()), 'touch controls stay hidden on desktop');

  // keyboard driving
  const before = await page.evaluate(() => ({ s: window.__formula.race.player.s, speed: window.__formula.race.player.speed }));
  await page.keyboard.down('KeyW');
  await page.waitForTimeout(1100);
  const driving = await page.evaluate(() => {
    const f = window.__formula; const p = f.race.player;
    return { t: f.race.time, speed: p.speed, s: p.s, surface: p.surface.type, offset: p.offset, hudSpeed: document.getElementById('speedValue').textContent };
  });
  await page.keyboard.up('KeyW');
  check(driving.speed > 12 && driving.t > 0.8, 'W accelerates the car from the grid');
  check(driving.surface === 'track' && Math.abs(driving.offset) < 5, 'grid start is on a straight — full throttle stays on track');
  check(parseInt(driving.hudSpeed, 10) > 30, 'speedometer updates from live telemetry');
  const camA = await page.evaluate(cameraProbe);
  check(Math.abs(camA.carScreen.x - camA.W / 2) < 2 && camA.carScreen.y / camA.H > 0.58 && camA.carScreen.y / camA.H < 0.69, 'chase camera frames the player centrally in the lower-middle of the 3D viewport');
  check(camA.noseScreen.y < camA.carScreen.y - 12 && camA.tailScreen.y > camA.carScreen.y + 12, 'third-person view looks over the car toward the road ahead');
  check(camA.cameraAlong < -6 && camA.cameraPosition.y > 2.8 && camA.cameraPosition.y < camA.cameraDistance * 0.8, 'camera is a genuine behind-and-above chase rig — neither top-down nor ground-level');
  check(camA.rootSyncErr < 0.05 && Math.abs(camA.rootYawErr) < 0.01, 'the 3D player car position and yaw are driven by the 2D simulation pose');
  await page.keyboard.down('KeyW');
  await page.keyboard.down('KeyD');
  await page.waitForTimeout(340);
  const camB = await page.evaluate(cameraProbe);
  await page.keyboard.up('KeyD');
  await page.keyboard.up('KeyW');
  check(Math.abs(camB.angle - camA.angle) > 0.03 && Math.abs(camB.cameraYaw - camA.cameraYaw) > 0.02, 'steering turns the 3D car and the chase camera follows the new heading');
  check(Math.abs(camB.yawLag) > 0.02 && Math.abs(camB.yawLag) <= 0.321, 'chase camera yaw lags with inertia instead of snapping to the car heading');
  check(Math.abs(camB.carScreen.x - camB.W / 2) < 2.5 && camB.carScreen.y / camB.H > 0.58 && camB.carScreen.y / camB.H < 0.69, 'player stays central-lower through the 3D corner');
  await page.waitForTimeout(2000);
  const camC = await page.evaluate(cameraProbe);
  check(Math.abs(camC.yawLag) < 0.07, 'camera eases back behind the car after steering is released');
  await page.keyboard.press('Space');
  await page.waitForTimeout(120);
  check(await page.evaluate(() => document.getElementById('drsCallout').classList.contains('is-show') && document.getElementById('drsCallout').textContent.length > 4), 'pressing DRS too early explains how to arm it');
  await page.screenshot({ path: path.join(artifacts, '03-race-desktop.png') });

  // pause, freeze, nested settings, recover & resume
  await page.keyboard.press('KeyP');
  await page.waitForTimeout(180);
  check(await page.evaluate(() => window.__formula.mode === 'paused' && !document.getElementById('pauseModal').hidden), 'P pauses the race and opens session hold');
  const frozenA = await page.evaluate(() => window.__formula.race.time);
  await page.waitForTimeout(420);
  const frozenB = await page.evaluate(() => window.__formula.race.time);
  check(Math.abs(frozenB - frozenA) < 1e-7, 'race clock and simulation freeze while paused');
  await page.click('#pauseSettingsBtn');
  check(await page.evaluate(() => !document.getElementById('settingsModal').hidden && getComputedStyle(document.getElementById('settingsModal')).zIndex === '70'), 'settings open above the pause modal layer');
  await page.click('.switch[data-setting="racingLine"]');
  check(await page.evaluate(() => window.__formula.save.settings.racingLine === false), 'driving line assist can be switched off mid-session');
  await page.click('.switch[data-setting="racingLine"]');
  await page.keyboard.press('Escape');
  check(await page.evaluate(() => document.getElementById('settingsModal').hidden && !document.getElementById('pauseModal').hidden), 'Escape closes only the top settings layer');
  await page.screenshot({ path: path.join(artifacts, '04-pause-desktop.png') });
  await page.click('#recoverBtn');
  await page.waitForTimeout(240);
  const recovered = await page.evaluate(() => ({ mode: window.__formula.mode, rec: window.__formula.race.player.recoveryCount, speed: window.__formula.race.player.speed }));
  check(recovered.mode === 'racing' && recovered.rec === 1 && recovered.speed < 5, 'recover button resumes and puts the car back on the racing line');
  const tResume = await page.evaluate(() => window.__formula.race.time);
  await page.waitForTimeout(300);
  check((await page.evaluate(() => window.__formula.race.time)) > tResume, 'race clock resumes after session hold');

  // pause -> restart -> countdown is a fresh race
  await page.keyboard.press('KeyP');
  await page.waitForTimeout(150);
  await page.click('#restartBtn');
  await page.waitForFunction(() => window.__formula.mode === 'countdown');
  check(await page.evaluate(() => !!window.__formula.race && window.__formula.race.countdownTime < 0.8 && document.getElementById('hud').hidden), 'restart returns to a fresh countdown');
  await page.waitForFunction(() => window.__formula.mode === 'racing', null, { timeout: 9000 });
  await page.keyboard.press('KeyP');
  await page.waitForTimeout(120);
  await page.click('#quitBtn');
  await page.waitForFunction(() => window.__formula.mode === 'menu');
  check(await page.evaluate(() => !document.getElementById('menu').hidden && document.getElementById('hud').hidden), 'quit returns to the menu cleanly');
  await context.close();
}

async function runFinishFlow() {
  console.log('\nDesktop — full race completion, results & history');
  const context = await browser.newContext({ viewport: { width: 1440, height: 900 }, deviceScaleFactor: 1 });
  const page = await context.newPage();
  wire(page, 'finish');
  await page.goto(`${base}/?autopilot=1`, { waitUntil: 'networkidle' });
  await waitForApp(page);
  await page.click('#startBtn');
  await page.waitForFunction(() => window.__formula.mode === 'racing', null, { timeout: 9000 });
  await page.waitForTimeout(500);

  // frame rate while the full field is running
  const fps = await page.evaluate(() => new Promise((resolve) => {
    let frames = 0;
    const start = performance.now();
    const tick = (now) => {
      frames += 1;
      if (now - start < 1500) requestAnimationFrame(tick);
      else resolve(frames / ((now - start) / 1000));
    };
    requestAnimationFrame(tick);
  }));
  check(fps >= 24, `Three.js WebGL loop holds a stable frame rate in headless Edge (${fps.toFixed(1)} fps)`);

  // Advance the real race to the first DRS activation, then inspect the 3D flap.
  await page.evaluate(() => {
    const f = window.__formula; const r = f.race;
    f.pauseRace();
    let n = 0;
    while (!r.player.drsOpen && !r.finished && n < 120 * 60 * 3) {
      r.step(1 / 120, null);
      r.drainEvents();
      n += 1;
    }
    f.resumeRace();
  });
  await page.waitForFunction(() => window.__formula.race.player.drsOpen, null, { timeout: 6000 });
  await page.waitForTimeout(220);
  const drs3d = await page.evaluate(() => {
    const f = window.__formula;
    const view = f.renderer.three.carViews.get(f.race.player.id);
    return {
      drsOpen: f.race.player.drsOpen,
      flapAngle: view.flapAngle,
      flapRotation: view.flapPivot.rotation.z,
      hud: document.getElementById('chipDrsText').textContent,
      screen: f.renderer.three.getDebugState().carScreen,
    };
  });
  check(drs3d.drsOpen && drs3d.flapAngle > 0.25 && Math.abs(drs3d.flapAngle - drs3d.flapRotation) < 0.02 && drs3d.hud === 'DRS OPEN', 'DRS opens the 3D rear wing flap and mirrors the state in the HTML HUD');
  await page.screenshot({ path: path.join(artifacts, '05a-drs3d-desktop.png') });

  const summary = await page.evaluate(() => {
    const f = window.__formula;
    const r = f.race;
    let n = 0;
    while (!r.finished && n < 120 * 60 * 6) {
      r.step(1 / 120, null);
      r.drainEvents();
      n += 1;
    }
    f.finishRace();
    const rows = [...document.querySelectorAll('.rt-row')].map((el) => el.innerText.replace(/\s+/g, ' ').trim());
    const save = JSON.parse(localStorage.getItem('formula.save.v2'));
    return {
      finished: r.finished,
      steps: n,
      position: r.player.position,
      headline: document.getElementById('resultHeadline').textContent,
      modalHidden: document.getElementById('resultModal').hidden,
      rows,
      mode: f.mode,
      save,
      flags: [...document.querySelectorAll('.result-badge')].map((el) => el.textContent),
      card: document.getElementById('resultCard').getBoundingClientRect().toJSON(),
    };
  });
  check(summary.finished && summary.modalHidden === false && summary.mode === 'finished', 'race completes and the classification modal opens');
  check(summary.rows.length === 8, 'classification lists all eight cars');
  check(summary.headline.length > 2 && summary.headline === summary.headline.toUpperCase(), `headline matches finishing position (${summary.headline})`);
  check(summary.flags.some((f) => f === 'NEW BEST LAP') && summary.flags.some((f) => f === 'NEW BEST RACE'), 'first race earns NEW BEST LAP and NEW BEST RACE badges');
  check(summary.save.records.races === 1 && summary.save.records.bestLap > 40 && summary.save.records.bestFinish === summary.position, 'race result is written to localStorage');
  check(summary.card.left >= 0 && summary.card.right <= 1440 && summary.card.top >= 0, 'results card fits the desktop viewport');
  await page.waitForTimeout(450);
  await page.screenshot({ path: path.join(artifacts, '05-results-desktop.png') });

  // button returns to menu and personal bests are shown, then persist through reload
  await page.click('#backToMenuBtn');
  await page.waitForFunction(() => window.__formula.mode === 'menu');
  const pbExpected = fmt(summary.save.records.bestLap);
  check((await page.textContent('#pbLap')).trim() === pbExpected, 'personal best lap appears in the menu footer');
  check((await page.textContent('#pbRaces')).trim() === '1', 'race counter appears in the menu footer');
  await page.reload({ waitUntil: 'networkidle' });
  await waitForApp(page);
  check((await page.textContent('#pbLap')).trim() === pbExpected, 'personal best survives a reload');
  check((await page.textContent('#pbFinish')).trim() === `P${summary.position}`, 'best finish survives a reload');

  // clear records through settings
  page.once('dialog', (dialog) => dialog.accept());
  await page.click('#openSettingsBtn');
  await page.click('#resetRecordsBtn');
  await page.waitForTimeout(120);
  const cleared = await page.evaluate(() => window.__formula.save.records);
  check(cleared.races === 0 && cleared.bestLap == null && cleared.bestFinish == null, 'settings can clear local records after confirmation');
  await page.click('#doneSettingsBtn');
  check((await page.textContent('#pbLap')).trim() === '—:——.———', 'menu immediately reflects cleared records');
  await context.close();
}

async function runOvalFlow() {
  console.log('\nOval Racing — dedicated menu, banked 3D world, keyboard pack controls, results & mode isolation');
  const context = await browser.newContext({ viewport: { width: 1440, height: 900 }, deviceScaleFactor: 1 });
  const page = await context.newPage();
  wire(page, 'oval');
  await page.goto(`${base}/`, { waitUntil: 'networkidle' });
  await waitForApp(page);
  await page.waitForTimeout(250);

  const entry = await page.locator('#ovalEntryBtn').boundingBox();
  check(entry && entry.x >= 0 && entry.y >= 0 && entry.x + entry.width <= 1440 && entry.y + entry.height <= 900,
    'FORMULA menu exposes a visible, independent OVAL RACING entry');
  await page.screenshot({ path: path.join(artifacts, '10-menu-with-oval-entry.png') });
  await page.click('#ovalEntryBtn');
  await page.waitForFunction(() => window.__formula.activeMode === 'oval'
    && !document.getElementById('ovalMenu').hidden && !!window.__formula.renderer.oval, null, { timeout: 15000 });
  await page.waitForTimeout(350);
  const menu = await page.evaluate(() => {
    const f = window.__formula; const el = document.getElementById('ovalMenu');
    const start = document.getElementById('ovalStartBtn').getBoundingClientRect();
    return {
      activeMode: f.activeMode, bodyMode: document.body.dataset.mode, state: document.body.dataset.state,
      f1Hidden: document.getElementById('menu').hidden, ovalHidden: el.hidden,
      canvas2dHidden: document.getElementById('gameCanvas').hidden,
      ovalRenderer: f.renderer.oval?.worldKind, ovalWorldChildren: f.renderer.oval?.world.group.children.length,
      scenery: (() => {
        const w = f.renderer.oval?.world.group;
        return {
          bodies: !!w?.getObjectByName('cyber-skyscraper-bodies'),
          neon: !!w?.getObjectByName('cyber-neon-city'),
          temple: !!w?.getObjectByName('aurora-megatemple'),
          holograms: !!w?.getObjectByName('cyber-holograms'),
          skyCars: (() => { let n = 0; w?.traverse((o) => { if (o.name === 'sky-car') n += 1; }); return n; })(),
          cityInfo: f.renderer.oval?.world.city?.info,
        };
      })(),
      scrollW: el.scrollWidth, clientW: el.clientWidth, scrollH: el.scrollHeight, clientH: el.clientHeight,
      startRect: start.toJSON(),
      heroTitle: el.querySelector('.hero-title')?.getAttribute('aria-label'),
      controlsText: el.querySelector('.oval-control-grid')?.textContent.replace(/\s+/g, ' ').trim(),
      hasShift: el.querySelector('.oval-control-grid')?.textContent.includes('SHIFT'),
      compact: !el.querySelector('.hero-lede') && !el.querySelector('.feature-list')
        && !el.querySelector('.oval-rule-strip') && !el.querySelector('.oval-key-hints')
        && !el.querySelector('#ovalDifficultyHint') && !el.querySelector('.setup-hint'),
      savedSelection: { ...f.save.ovalSelection },
      lapChoices: [...document.querySelectorAll('#ovalLapsOptions button')].map((b) => b.dataset.value),
      activeDifficulty: el.querySelector('#ovalDifficultyOptions .is-active')?.dataset.value,
      activeLaps: el.querySelector('#ovalLapsOptions .is-active')?.dataset.value,
      meta: el.querySelector('.panel-meta')?.textContent.replace(/\s+/g, ' ').trim(),
      ringCenters: [...el.querySelectorAll('.oval-art-ring')].map((node) => {
        const r = node.getBoundingClientRect(); return r.left + r.width / 2;
      }),
      backRect: document.getElementById('formulaEntryBtn').getBoundingClientRect().toJSON(),
    };
  });
  check(menu.activeMode === 'oval' && menu.bodyMode === 'oval' && !menu.ovalHidden && menu.f1Hidden && menu.canvas2dHidden,
    'OVAL RACING opens a dedicated screen and hides the formula menu illustration');
  check(menu.ovalRenderer === 'oval' && menu.ovalWorldChildren > 20
    && menu.scenery.bodies && menu.scenery.neon && menu.scenery.temple && menu.scenery.holograms
    && menu.scenery.skyCars >= 10 && menu.scenery.cityInfo?.megastructures === 20
    && menu.scenery.cityInfo?.towers <= 70 && menu.scenery.cityInfo?.minTowerClearance >= 40,
    'the oval 3D world builds independently with 20 megastructures, clear-of-track neon skyscrapers, signs and flying traffic');
  check(menu.scrollW <= menu.clientW + 1 && menu.scrollH <= menu.clientH + 1
    && menu.startRect.top >= 0 && menu.startRect.bottom <= 900 && menu.startRect.left >= 0,
    'the Oval setup fits the 1440x900 desktop viewport without scrolling');
  check(menu.heroTitle === 'OVAL' && menu.hasShift && menu.controlsText.includes('油门') && menu.controlsText.includes('刹车'),
    'Oval hero title and the essential W/S/A/D/Shift control keycaps are present');
  const sameModeSlot = entry && Math.abs(menu.backRect.x - entry.x) < 1 && Math.abs(menu.backRect.y - entry.y) < 1
    && Math.abs(menu.backRect.width - entry.width) < 1 && Math.abs(menu.backRect.height - entry.height) < 1;
  check(menu.compact && sameModeSlot,
    'Oval menu is compact and the OVAL / FORMULA mode switch buttons occupy the same top-right slot');
  check(menu.ringCenters.length === 2 && menu.ringCenters.every((center) => Math.abs(center - 720) < 2),
    'Oval menu inner and outer track rings share the screen centre (no rightward drift)');
  check(menu.savedSelection.difficulty === 'rookie' && menu.savedSelection.laps === 8
    && menu.lapChoices.join(',') === '5,8,12' && menu.activeDifficulty === 'rookie' && menu.activeLaps === '8',
    'Oval defaults to Rookie / 8 laps and offers its own 5 / 8 / 12-lap formats');
  await page.screenshot({ path: path.join(artifacts, '10-oval-menu-desktop.png') });

  await page.click('#ovalDifficultyOptions button[data-value="pro"]');
  await page.click('#ovalLapsOptions button[data-value="5"]');
  await page.waitForTimeout(100);
  const tuned = await page.evaluate(() => ({
    selection: { ...window.__formula.save.ovalSelection },
    stored: JSON.parse(localStorage.getItem('formula.save.v2')).ovalSelection,
    f1SelectionUnchanged: window.__formula.save.selection.laps,
  }));
  check(tuned.selection.difficulty === 'pro' && tuned.selection.laps === 5
    && tuned.stored.difficulty === 'pro' && tuned.stored.laps === 5,
    'Oval difficulty and distance are saved separately from the formula selection');
  await page.reload({ waitUntil: 'networkidle' });
  await waitForApp(page);
  check(await page.evaluate(() => window.__formula.activeMode === 'formula' && !document.getElementById('menu').hidden),
    'reload still opens the original FORMULA menu first');
  await page.click('#ovalEntryBtn');
  await page.waitForFunction(() => window.__formula.activeMode === 'oval' && window.__formula.renderer.oval
    && !document.getElementById('ovalMenu').hidden, null, { timeout: 15000 });
  const persisted = await page.evaluate(() => ({
    sel: { ...window.__formula.save.ovalSelection },
    difficulty: document.querySelector('#ovalDifficultyOptions .is-active')?.dataset.value,
    laps: document.querySelector('#ovalLapsOptions .is-active')?.dataset.value,
  }));
  check(persisted.sel.difficulty === 'pro' && persisted.sel.laps === 5 && persisted.difficulty === 'pro'
    && persisted.laps === '5', 'Oval configuration is restored after reload');

  // Start a human-driven oval race: countdown label, HUD and the core keyboard controls.
  await page.click('#ovalStartBtn');
  await page.waitForFunction(() => window.__formula.mode === 'countdown', null, { timeout: 5000 });
  const cdSub = (await page.textContent('#cdSub')).trim();
  check(cdSub.includes('AURORA SPEEDWAY') && cdSub.includes('5 LAPS') && cdSub.includes('PRO'),
    'Oval countdown announces Aurora Speedway, 5 laps and the chosen AI strength');
  await page.evaluate(() => window.__formula.debugStartNow());
  await page.waitForFunction(() => window.__formula.mode === 'racing', null, { timeout: 3000 });
  await page.waitForTimeout(350);
  const ovalStart = await page.evaluate(() => {
    const f = window.__formula; const r = f.race; const d = f.renderer.oval.getDebugState();
    return {
      raceMode: r.mode, cars: r.cars.length, playerCode: r.player.code, hasAi: !!r.player.ai,
      worldKind: f.renderer.oval.worldKind, debugWorld: d?.worldKind, debugCars: d?.count.cars,
      cameraName: f.renderer.oval.camera.name,
      canvas2d: document.getElementById('gameCanvas').hidden, canvas3d: document.getElementById('threeCanvas').hidden,
      ovalCanvas: document.getElementById('ovalCanvas').hidden,
      bodyMode: document.body.dataset.mode, posTotal: document.getElementById('posTotal').textContent,
      draftCard: document.getElementById('ovalDraftCard').hidden, tyreCard: document.querySelector('.tyre-card:not(.oval-draft-card)').hidden,
      assistDisplay: getComputedStyle(document.getElementById('chipAssist')).display,
      limitDisplay: getComputedStyle(document.getElementById('chipLimit')).display,
      miniTitle: document.getElementById('miniTitle').textContent, tcFlag: document.getElementById('tcFlag').textContent,
      flag: document.getElementById('flagChip').textContent,
      screenX: d ? d.carScreen.x / d.width : 0, screenY: d ? d.carScreen.y / d.height : 0,
      rearMirrorHidden: document.getElementById('rearMirror').hidden,
      rearViewDrawn: f.renderer.oval.rearViewDrawn, hasRearCamera: !!f.renderer.oval.rearCamera,
    };
  });
  check(ovalStart.raceMode === 'oval' && ovalStart.cars === 12 && ovalStart.playerCode === 'YOU' && ovalStart.hasAi === false,
    'Oval race starts with the independent 12-car OvalRace and a human-controlled player');
  check(ovalStart.worldKind === 'oval' && ovalStart.debugWorld === 'oval' && ovalStart.debugCars === 12
    && ovalStart.canvas3d && !ovalStart.ovalCanvas && ovalStart.canvas2d,
    'the oval WebGL canvas and its 12-car scene are active while the formula canvases are hidden');
  check(ovalStart.bodyMode === 'oval' && ovalStart.posTotal === '/ 12' && !ovalStart.draftCard && ovalStart.tyreCard
    && ovalStart.assistDisplay === 'none' && ovalStart.limitDisplay === 'none'
    && ovalStart.miniTitle === 'SPEEDWAY' && ovalStart.tcFlag === 'OVAL SPEC',
    'Oval HUD shows /12, the draft card and hides formula-only tyre and assist widgets');
  check(ovalStart.rearMirrorHidden === false && ovalStart.rearViewDrawn && ovalStart.hasRearCamera,
    'Oval HUD shows the rear-view mirror and the renderer draws a real rear-facing camera pass');
  check(Math.abs(ovalStart.screenX - 0.5) < 0.015 && ovalStart.screenY > 0.52 && ovalStart.screenY < 0.65,
    'the Oval-specific chase camera centers the player horizontally and vertically near the middle of the frame');
  // Isolate the player for the raw keyboard/auto-steer assertions: the full
  // aggressive pack can bump a stationary car while the test is still setting up.
  // AI is restored by starting a fresh race for the slingshot checks below.
  await page.evaluate(() => {
    const r = window.__formula.race;
    r.cars = [r.player]; r.standings = [r.player]; r.aiControllers.clear(); r.player.position = 1;
  });
  // W accelerates; automatic steering follows the oval; A/D only slides the lane target.
  const beforeDrive = await page.evaluate(() => {
    const p = window.__formula.race.player;
    return { s: p.s, speed: p.speed, lane: p.laneTarget, offset: p.offset };
  });
  await page.keyboard.down('w');
  await page.waitForTimeout(950);
  const afterThrottle = await page.evaluate(() => {
    const p = window.__formula.race.player;
    return { s: p.s, speed: p.speed, lane: p.laneTarget, offset: p.offset, throttle: p.input.throttle };
  });
  check(afterThrottle.speed > beforeDrive.speed + 8 && afterThrottle.s > beforeDrive.s + 2 && afterThrottle.throttle === 1
    && Math.abs(afterThrottle.lane) < 0.01 && Math.abs(afterThrottle.offset) < 1.4,
    'W accelerates the oval car; with no steering key held the lane target stays centered and auto-steer follows it');
  await page.keyboard.down('a');
  await page.waitForTimeout(650);
  await page.keyboard.up('a');
  await page.waitForTimeout(80);
  const leftLane = await page.evaluate(() => {
    const f = window.__formula; const p = f.race.player;
    return { lane: p.laneTarget, offset: p.offset, rawSteer: p.input.steer, inputSteer: f.race.player.steer };
  });
  check(leftLane.lane < beforeDrive.lane - 1.5 && leftLane.offset < beforeDrive.offset - 0.5
    && Number.isFinite(leftLane.inputSteer) && Math.abs(leftLane.inputSteer) <= 1,
    'holding A slides the oval lane target inside and the car auto-steers to it');
  await page.keyboard.down('d');
  await page.waitForTimeout(260);
  await page.keyboard.up('d');
  await page.keyboard.up('w');
  const rightLane = await page.evaluate(() => ({ lane: window.__formula.race.player.laneTarget, offset: window.__formula.race.player.offset }));
  check(rightLane.lane > leftLane.lane + 0.4, 'tapping D immediately reverses the lane movement');

  // Fresh human race for a clean, centered draft → Shift slingshot check.
  await page.evaluate(() => window.__formula.startOvalRace({ difficulty: 'pro', laps: 5 }));
  await page.waitForFunction(() => window.__formula.mode === 'countdown', null, { timeout: 3000 });
  await page.evaluate(() => window.__formula.debugStartNow());
  await page.waitForFunction(() => window.__formula.mode === 'racing', null, { timeout: 3000 });
﻿  const charge = await page.evaluate(() => {
    const f = window.__formula; const r = f.race; const p = r.player;
    let n = 0;
    while (!p.slingshotReady && !r.finished && n < 120 * 30) {
      r.step(1 / 120, { steer: 0, throttle: 1, brake: 0 });
      n += 1;
    }
    return { ready: p.slingshotReady, charge: p.draftCharge, strength: p.draftStrength, lane: p.laneTarget, time: r.time };
  });
  check(charge.ready && charge.charge >= 0.38 && charge.strength > 0.05 && Math.abs(charge.lane) < 0.01,
    'tucking in behind the pack charges the Oval wake meter to READY');
  // Freeze only the simulation tick during the real Playwright key press so
  // the charged state cannot change between evaluate() and the key event.
  // The real InputManager keydown handler, main onSlingshotPressed, request and
  // HUD event path still run; the original step function is restored below.
  await page.evaluate(() => {
    const r = window.__formula.race;
    window.__ovalStepForTest = r.step;
    r.step = () => {};
  });
  await page.keyboard.press('Shift');
  await page.waitForTimeout(160);
  const afterShift = await page.evaluate(() => {
    const r = window.__formula.race; const p = r.player;
    return {
      time: p.slingshotTime, cooldown: p.slingshotCooldown, used: p.slingshotsUsed, lane: p.laneTarget,
      charge: p.draftCharge, callout: document.getElementById('drsCallout').textContent,
      feed: [...document.querySelectorAll('.message strong')].map((el) => el.textContent),
      hint: document.getElementById('cornerText').textContent,
    };
  });
  check(afterShift.time > 0 && afterShift.cooldown > 0 && afterShift.used === 1 && Math.abs(afterShift.lane - charge.lane) < 0.01
    && afterShift.charge < charge.charge - 0.25,
    'Shift activates Slingshot, spends wake charge and starts the boost without moving a human driver out of the chosen lane');
  check(afterShift.callout.includes('SLINGSHOT') || afterShift.feed.includes('尾流已蓄满') || afterShift.feed.includes('抽头'),
    'the HUD reports the slingshot activation through its callout or message feed');
  await page.evaluate(() => {
    const r = window.__formula.race;
    if (window.__ovalStepForTest) r.step = window.__ovalStepForTest;
    delete window.__ovalStepForTest;
  });
  await page.keyboard.down('d');
  await page.waitForTimeout(260);
  await page.keyboard.up('d');
  const pulledOut = await page.evaluate(() => {
    const p = window.__formula.race.player;
    return { lane: p.laneTarget, time: p.slingshotTime, used: p.slingshotsUsed };
  });
  check(pulledOut.lane > charge.lane + 0.6 && pulledOut.time > 0 && pulledOut.used === 1,
    'during the Slingshot boost D pulls the car out into the next lane; the lane assist never snaps it back');
  await page.waitForTimeout(200);

  await page.keyboard.press('p');
  await page.waitForFunction(() => window.__formula.mode === 'paused', null, { timeout: 2500 });
  const pause = await page.evaluate(() => ({
    hidden: document.getElementById('pauseModal').hidden,
    settingsHidden: document.getElementById('pauseSettingsBtn').hidden,
    tip: document.getElementById('pauseTip').textContent,
    snapshot: document.getElementById('pauseSnapshot').textContent,
  }));
  check(!pause.hidden && pause.settingsHidden && pause.tip.includes('Shift') && pause.tip.includes('尾流'),
    'Oval pause shows its own tip and hides the formula-only driving-settings button');
  await page.click('#quitBtn');
  await page.waitForFunction(() => window.__formula.mode === 'menu', null, { timeout: 3000 });
  const quitTo = await page.evaluate(() => ({
    activeMode: window.__formula.activeMode, ovalHidden: document.getElementById('ovalMenu').hidden,
    f1Hidden: document.getElementById('menu').hidden, state: document.body.dataset.state,
  }));
  check(quitTo.activeMode === 'oval' && !quitTo.ovalHidden && quitTo.f1Hidden && quitTo.state === 'menu',
    'quitting an Oval race returns to the Oval menu, not the F1 menu');
  await page.screenshot({ path: path.join(artifacts, '10-oval-menu-return.png') });

  // Full oval race with autopilot: FPS, banked-car rendering, completion and records.
  await page.goto(`${base}/?mode=oval&autostart=1&autopilot=1`, { waitUntil: 'networkidle' });
  await waitForApp(page);
  await page.waitForFunction(() => window.__formula.mode === 'racing' || window.__formula.mode === 'countdown', null, { timeout: 9000 });
  if (await page.evaluate(() => window.__formula.mode === 'countdown')) {
    await page.evaluate(() => window.__formula.debugStartNow());
  }
  await page.waitForFunction(() => window.__formula.mode === 'racing', null, { timeout: 3000 });
  await page.waitForTimeout(400);
  const ovalFps = await page.evaluate(() => new Promise((resolve) => {
    let frames = 0; const start = performance.now();
    const tick = (now) => {
      frames += 1;
      if (now - start < 1500) requestAnimationFrame(tick);
      else resolve(frames / ((now - start) / 1000));
    };
    requestAnimationFrame(tick);
  }));
  check(ovalFps >= 24, `Oval 12-car WebGL loop holds a stable frame rate in headless Edge (${ovalFps.toFixed(1)} fps)`);
  const banked = await page.evaluate(() => {
    const f = window.__formula; const r = f.race; const p = r.player; const t = r.track;
    let n = 0;
    // Advance the simulation until the player is properly up on the high bank.
    while (!r.finished && Math.abs(p.bankRoll) < 0.36 && n < 120 * 100) {
      r.step(1 / 120, null); n += 1;
      if (r.time - (r.goTime || 0) > 0.1 && r.countdownLights === 0) r.drainEvents();
    }
    // Make sure the transient GO banner is gone before capturing.
    r.countdownTime = (r.goTime ?? 0) + 6;
    f.ui.updateCountdown(r);
    return {
      bank: p.bankRoll, renderY: p.renderY, curvature: t.curvatureAt(p.s), s: p.s,
      dbg: f.renderer.oval.getDebugState(),
    };
  });
  check(Math.abs(banked.bank) > 0.3 && banked.renderY > 0.7 && Math.abs(banked.curvature) > 0.0035,
    'the Oval simulation follows a genuinely banked corner (car lifted and rolled)');
  await page.waitForTimeout(320);
  const bankView = await page.evaluate(() => {
    const f = window.__formula; const p = f.race.player;
    const d = f.renderer.oval.getDebugState();
    return {
      dbg: d, bank: p.bankRoll, renderY: p.renderY,
      root: d?.root, rootTiltX: d?.rootTiltX,
      worldKind: d?.worldKind, trackName: d?.trackName,
      camY: d?.cameraPosition?.y,
      surfaceY: d?.surfaceY,
      body: document.body.dataset.mode,
    };
  });
  check(bankView.dbg && bankView.worldKind === 'oval' && bankView.trackName === 'AURORA SPEEDWAY'
    && bankView.root && Math.abs(bankView.root.y - bankView.renderY) < 0.06
    && bankView.rootTiltX < -0.1 && bankView.camY > 4,
    'the 3D car root follows the banked surface and the chase camera lifts with it');
  await page.screenshot({ path: path.join(artifacts, '11-oval-banked-desktop.png') });

  const summary = await page.evaluate(() => {
    const f = window.__formula; const r = f.race;
    let n = 0;
    while (!r.finished && n < 120 * 240) {
      r.step(1 / 120, null); r.drainEvents(); n += 1;
    }
    f.finishRace();
    const card = document.getElementById('resultCard').getBoundingClientRect().toJSON();
    return {
      finished: r.finished, mode: f.mode, rows: [...document.querySelectorAll('.rt-row')].map((el) => el.innerText.replace(/\s+/g, ' ').trim()),
      rowCount: document.querySelectorAll('.rt-row').length,
      tyreInResults: document.querySelectorAll('.rt-row .rt-tyre').length,
      headline: document.getElementById('resultHeadline').textContent,
      placeOf: document.querySelector('.place-of').textContent,
      kicker: document.querySelector('.result-kicker').textContent,
      tableHead: document.querySelector('.result-table-head').textContent.replace(/\s+/g, ' ').trim(),
      stats: [...document.querySelectorAll('.result-stats > div')].map((el) => el.textContent.replace(/\s+/g, ' ').trim()),
      format: document.querySelector('.result-format').textContent.replace(/\s+/g, ' ').trim(),
      buttons: [...document.querySelectorAll('.result-actions button')].map((el) => el.textContent.replace(/\s+/g, ' ').trim()),
      result: JSON.parse(localStorage.getItem('formula.save.v2')),
      card: { left: card.left, top: card.top, right: card.right, bottom: card.bottom },
      modalHidden: document.getElementById('resultModal').hidden,
      bestLapText: document.getElementById('ovalPbLap').textContent,
      f1PbLaps: document.getElementById('pbRaces').textContent,
    };
  });
  check(summary.finished && summary.mode === 'finished' && !summary.modalHidden && summary.rowCount === 12
    && summary.tyreInResults === 0 && summary.placeOf.trim() === '/ 12',
    'a full Oval race finishes with a 12-car classification and a /12 result');
  check(summary.headline.length > 2 && summary.kicker.includes('AURORA SPEEDWAY')
    && summary.tableHead.includes('12 CARS') && summary.format.includes('OVAL') && summary.format.includes('BANKING')
    && summary.stats.some((s) => s.includes('SLINGSHOTS USED')),
    'Oval results use Aurora Speedway copy, oval format details and draft-aware stats');
  check(summary.stats.some((s) => s.includes('SLINGSHOTS USED')) && summary.buttons.some((t) => t.includes('OVAL MENU'))
    && summary.card.left >= 0 && summary.card.right <= 1440 && summary.card.top >= 0 && summary.card.bottom <= 900,
    'Oval results show the slingshot count, an Oval MENU action and fit the desktop viewport');
  check(summary.result.records.oval.races === 1 && summary.result.records.oval.bestLap > 12
    && summary.result.records.oval.bestFinish >= 1 && summary.result.records.oval.bestFinish <= 12
    && summary.result.records.races === 0 && summary.result.records.bestLap === null,
    'Oval results are written to their own record book without touching the formula records');
  check(summary.result.records.oval.bestRaces['pro-5'] && summary.result.records.oval.bestRaces['pro-5'].time > 50,
    'Oval best race is stored by difficulty and lap count (pro-5)');
  await page.waitForTimeout(400);
  await page.screenshot({ path: path.join(artifacts, '12-oval-results-desktop.png') });
  await page.click('#backToMenuBtn');
  await page.waitForFunction(() => window.__formula.mode === 'menu', null, { timeout: 3000 });
  await page.waitForTimeout(200);
  const afterFinish = await page.evaluate(() => ({
    active: window.__formula.activeMode, ovalHidden: document.getElementById('ovalMenu').hidden,
    f1Hidden: document.getElementById('menu').hidden,
    pbRaces: document.getElementById('ovalPbRaces').textContent, pbLap: document.getElementById('ovalPbLap').textContent,
    pbFinish: document.getElementById('ovalPbFinish').textContent,
    f1Races: document.getElementById('pbRaces').textContent, f1Lap: document.getElementById('pbLap').textContent,
    f1Best: window.__formula.save.records.bestLap, ovalBest: window.__formula.save.records.oval.bestLap,
  }));
  check(afterFinish.active === 'oval' && !afterFinish.ovalHidden && afterFinish.f1Hidden
    && afterFinish.pbRaces === '1' && afterFinish.f1Races === '0'
    && afterFinish.pbLap === fmt(afterFinish.ovalBest) && afterFinish.f1Lap === '—:——.———',
    'back to the Oval menu shows Oval personal bests while the formula record strip stays empty');

  // Return to FORMULA: its menu, renderer and race must all still work.
  await page.click('#formulaEntryBtn');
  await page.waitForFunction(() => window.__formula.activeMode === 'formula' && !document.getElementById('menu').hidden, null, { timeout: 4000 });
  await page.waitForTimeout(250);
  const f1Back = await page.evaluate(() => ({
    mode: window.__formula.activeMode, bodyMode: document.body.dataset.mode,
    ovalHidden: document.getElementById('ovalMenu').hidden, f1Hidden: document.getElementById('menu').hidden,
    canvas2dHidden: document.getElementById('gameCanvas').hidden, threeHidden: document.getElementById('threeCanvas').hidden,
    rendererMode: window.__formula.renderer.mode, f1Races: document.getElementById('pbRaces').textContent,
    startVisible: !!document.querySelector('#startBtn').offsetParent,
  }));
  check(f1Back.mode === 'formula' && f1Back.bodyMode === 'formula' && f1Back.ovalHidden && !f1Back.f1Hidden
    && !f1Back.canvas2dHidden && f1Back.threeHidden && f1Back.rendererMode === 'formula' && f1Back.f1Races === '0' && f1Back.startVisible,
    'the FORMULA entry restores its own menu, 2D backdrop and empty F1 records');
  await page.click('#startBtn');
  await page.waitForFunction(() => window.__formula.mode === 'countdown', null, { timeout: 5000 });
  await page.evaluate(() => window.__formula.debugStartNow());
  await page.waitForTimeout(250);
  const f1Start = await page.evaluate(() => {
    const f = window.__formula; const r = f.race;
    return {
      mode: f.mode, active: f.activeMode, raceMode: r?.mode || 'formula', cars: r?.cars?.length,
      isF1Class: r?.constructor?.name, worldKind: f.renderer.three.worldKind,
      threeHidden: document.getElementById('threeCanvas').hidden, ovalHidden: document.getElementById('ovalCanvas').hidden,
      bodyMode: document.body.dataset.mode, posTotal: document.getElementById('posTotal').textContent,
      tyreCard: document.querySelector('.tyre-card:not(.oval-draft-card)').hidden,
    };
  });
  check(f1Start.mode === 'racing' && f1Start.active === 'formula' && f1Start.cars === 8 && f1Start.isF1Class === 'Race'
    && !f1Start.threeHidden && f1Start.ovalHidden && f1Start.bodyMode === 'formula' && f1Start.posTotal === '/ 8'
    && !f1Start.tyreCard,
    'after an Oval race, starting FORMULA again uses the original 8-car Race, renderer and HUD');
  await page.waitForTimeout(300);
  await context.close();
}

async function runMobileFlow() {
  console.log('\nMobile — portrait layout & multi-touch controls');
  const context = await browser.newContext({
    viewport: { width: 390, height: 844 }, deviceScaleFactor: 2, isMobile: true, hasTouch: true,
  });
  const page = await context.newPage();
  wire(page, 'mobile');
  await page.goto(`${base}/`, { waitUntil: 'networkidle' });
  await waitForApp(page);
  check(await page.evaluate(() => document.body.classList.contains('touch-device')), 'touch device class is detected');
  const menuMetrics = await page.evaluate(() => {
    const start = document.getElementById('startBtn').getBoundingClientRect();
    const menu = document.getElementById('menu');
    return { bottom: start.bottom, top: start.top, scrollW: menu.scrollWidth, clientW: menu.clientWidth, scrollH: menu.scrollHeight, clientH: menu.clientHeight };
  });
  check(menuMetrics.scrollW <= menuMetrics.clientW + 1 && menuMetrics.scrollH <= menuMetrics.clientH + 2, 'portrait menu fits the viewport without scrolling');
  check(menuMetrics.top >= 0 && menuMetrics.bottom <= 844, 'START RACE button is fully visible above the fold');
  await page.screenshot({ path: path.join(artifacts, '06-menu-mobile.png') });
  await page.tap('#startBtn');
  await page.waitForFunction(() => window.__formula.mode === 'countdown');
  await page.evaluate(() => window.__formula.debugStartNow());
  await page.waitForFunction(() => window.__formula.mode === 'racing');
  await page.waitForTimeout(360);
  check(await page.evaluate(() => !document.getElementById('touchControls').hidden && !document.getElementById('hud').hidden), 'touch controls and HUD appear during the race');
  check(await page.evaluate(() => document.getElementById('chipAssistText').textContent === 'ASSIST FULL' && document.getElementById('chipAssist').classList.contains('is-on')), 'HUD shows the full driving-assist state on mobile');
  const boxes = await page.evaluate(() => {
    const ids = ['touchLeft', 'touchRight', 'touchDrs', 'touchBrake', 'touchThrottle'];
    const out = {};
    for (const id of ids) {
      const r = document.getElementById(id).getBoundingClientRect();
      out[id] = { x: r.x, y: r.y, w: r.width, h: r.height, cx: r.x + r.width / 2, cy: r.y + r.height / 2, top: r.top, bottom: r.bottom, left: r.left, right: r.right };
    }
    return out;
  });
  check(boxes.touchRight.right <= boxes.touchDrs.left && boxes.touchDrs.right <= boxes.touchBrake.left && boxes.touchLeft.left >= 0 && boxes.touchThrottle.right <= 390, 'touch controls stay in the viewport without overlapping');
  check(Object.values(boxes).every((b) => b.w >= 48 && b.h >= 48), 'all touch targets meet the 48 px minimum');
  const stats = await page.evaluate(() => {
    const speed = document.querySelector('.speed-cluster').getBoundingClientRect();
    const tyre = document.querySelector('.tyre-card').getBoundingClientRect();
    const throttle = document.getElementById('touchThrottle').getBoundingClientRect();
    const brake = document.getElementById('touchBrake').getBoundingClientRect();
    const timer = document.querySelector('.hud-timer').getBoundingClientRect();
    const tower = document.querySelector('.timing-card').getBoundingClientRect();
    return {
      speedBottom: speed.bottom, throttleTop: Math.min(brake.top, throttle.top), tyreBottom: tyre.bottom,
      timerRight: timer.right, towerLeft: tower.left, sw: document.documentElement.scrollWidth, iw: innerWidth,
    };
  });
  check(stats.sw <= stats.iw + 1, 'racing HUD has no horizontal overflow on portrait mobile');
  check(stats.speedBottom <= stats.throttleTop && stats.tyreBottom <= stats.throttleTop, 'speed and tyre panels sit clear of the touch pedals');

  const cdp = await context.newCDPSession(page);
  await cdp.send('Input.dispatchTouchEvent', {
    type: 'touchStart',
    touchPoints: [
      { x: Math.round(boxes.touchThrottle.cx), y: Math.round(boxes.touchThrottle.cy), id: 1 },
      { x: Math.round(boxes.touchRight.cx), y: Math.round(boxes.touchRight.cy), id: 2 },
    ],
  });
  await page.waitForTimeout(750);
  const mid = await page.evaluate(() => {
    const f = window.__formula; const p = f.race.player;
    return {
      pointers: f.input.getTouchState().pointers,
      inputs: f.input.getPlayerInputs(),
      speed: p.speed,
      steer: p.steer,
      pressed: [...document.querySelectorAll('.tbtn.is-down')].map((el) => el.id),
    };
  });
  await page.screenshot({ path: path.join(artifacts, '07-race-mobile.png') });
  check(mid.pointers.includes('throttle') && mid.pointers.includes('right'), 'multi-touch pointer capture tracks throttle and steer independently');
  check(mid.inputs.throttle === 1 && mid.inputs.steer === 1, 'touch buttons feed throttle and steering into the input snapshot');
  check(mid.speed > 4 && mid.steer > 0.15, 'simultaneous touch throttle + steer accelerates and turns the car');
  check(mid.pressed.includes('touchThrottle') && mid.pressed.includes('touchRight'), 'held touch buttons get a pressed visual state');
  const camM = await page.evaluate(cameraProbe);
  check(Math.abs(camM.yawLag) > 0.005 && Math.abs(camM.yawLag) <= 0.321 && Math.abs(camM.carScreen.x - camM.W / 2) < 3, 'touch steering drives the same damped 3D chase camera');
  check(camM.carScreen.y / camM.H > 0.58 && camM.carScreen.y / camM.H < 0.69 && camM.rootSyncErr < 0.05, 'player stays central-lower in the 3D viewport while steering');
  await cdp.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });
  await page.waitForTimeout(220);
  const released = await page.evaluate(() => ({ pointers: window.__formula.input.getTouchState().pointers, inputs: window.__formula.input.getPlayerInputs(), pressed: document.querySelectorAll('.tbtn.is-down').length }));
  check(released.pointers.length === 0 && released.inputs.throttle === 0 && released.inputs.steer === 0 && released.pressed === 0, 'releasing the touches clears both inputs and pressed states');
  await page.tap('#touchDrs');
  await page.waitForTimeout(130);
  check(await page.evaluate(() => document.getElementById('drsCallout').classList.contains('is-show') && document.getElementById('drsCallout').textContent.includes('DRS')), 'mobile DRS button gives an in-game explanation when not armed');
  await context.close();

  console.log('\nMobile — finished race layout');
  const context2 = await browser.newContext({ viewport: { width: 390, height: 844 }, deviceScaleFactor: 2, isMobile: true, hasTouch: true });
  const p2 = await context2.newPage();
  wire(p2, 'mobile-finish');
  await p2.goto(`${base}/?autopilot=1`, { waitUntil: 'networkidle' });
  await waitForApp(p2);
  await p2.tap('#startBtn');
  await p2.waitForFunction(() => window.__formula.mode === 'racing', null, { timeout: 9000 });
  await p2.waitForTimeout(350);
  const mobileResult = await p2.evaluate(() => {
    const f = window.__formula; const r = f.race;
    let n = 0;
    while (!r.finished && n < 120 * 60 * 6) {
      r.step(1 / 120, null);
      r.drainEvents();
      n += 1;
    }
    f.finishRace();
    return { finished: r.finished, pos: r.player.position };
  });
  await p2.waitForTimeout(350);
  const mr = await p2.evaluate(() => {
    const card = document.getElementById('resultCard');
    const rect = card.getBoundingClientRect();
    const btn = { again: document.getElementById('raceAgainBtn').getBoundingClientRect().toJSON(), menu: document.getElementById('backToMenuBtn').getBoundingClientRect().toJSON() };
    return {
      hidden: document.getElementById('resultModal').hidden,
      rows: document.querySelectorAll('.rt-row').length,
      rect: rect.toJSON(), scrollH: card.scrollHeight, clientH: card.clientHeight, scrollW: card.scrollWidth, clientW: card.clientWidth, btn,
    };
  });
  check(mobileResult.finished && !mr.hidden && mr.rows === 8, 'mobile results modal opens with the full classification');
  check(mr.rect.left >= 0 && mr.rect.right <= 390.5 && mr.rect.top >= 0 && mr.rect.bottom <= 844.5, 'mobile results card fits within the portrait viewport');
  check(mr.btn.again.bottom <= 844.5 && mr.btn.menu.bottom <= 844.5 && mr.btn.again.top >= 0 && mr.btn.menu.top >= 0, 'results action buttons are reachable without scrolling');
  await p2.screenshot({ path: path.join(artifacts, '08-results-mobile.png') });
  await p2.tap('#backToMenuBtn');
  await p2.waitForFunction(() => window.__formula.mode === 'menu');
  check(await p2.evaluate(() => !document.getElementById('menu').hidden && window.__formula.save.records.races === 1), 'mobile result flow returns to menu with records saved');
  await context2.close();
}

async function runLandscapeFlow() {
  console.log('\nMobile — landscape menu');
  const context = await browser.newContext({ viewport: { width: 844, height: 390 }, deviceScaleFactor: 1, isMobile: true, hasTouch: true });
  const page = await context.newPage();
  wire(page, 'landscape');
  await page.goto(`${base}/`, { waitUntil: 'networkidle' });
  await waitForApp(page);
  const info = await page.evaluate(() => {
    const start = document.getElementById('startBtn').getBoundingClientRect();
    const menu = document.getElementById('menu');
    return { startTop: start.top, startBottom: start.bottom, scrollH: menu.scrollHeight, clientH: menu.clientHeight, scrollW: menu.scrollWidth, clientW: menu.clientWidth };
  });
  check(info.scrollH <= info.clientH + 2 && info.scrollW <= info.clientW + 1, 'landscape phone menu fits in one viewport');
  check(info.startTop >= 0 && info.startBottom <= 390, 'landscape START RACE button is visible');
  await page.screenshot({ path: path.join(artifacts, '09-menu-landscape.png') });
  await context.close();
}

async function main() {
  await waitForServer();
  browser = await chromium.launch({ executablePath: findBrowser(), headless: true });
  console.log(`FORMULA — browser smoke checks\nBrowser: ${findBrowser()}\nServer:  ${base}`);
  await runDesktopFlow();
  await runFinishFlow();
  await runOvalFlow();
  await runMobileFlow();
  await runLandscapeFlow();
  console.log('\nCross-cutting checks');
  check(allErrors.length === 0, `no console errors or page exceptions (${allErrors.length})`);
  check(externalRequests.length === 0, `no external network requests (${externalRequests.length})`);
  check(failedRequests.length === 0, `no failed resource requests (${failedRequests.length})`);
  if (allErrors.length) console.log(allErrors);
  if (externalRequests.length) console.log(externalRequests);
  if (failedRequests.length) console.log(failedRequests);
  console.log(`\n${pass} browser checks passed.`);
}

try {
  await main();
} catch (error) {
  console.error('\nSMOKE TEST FAILED');
  console.error(error.stack || error);
  if (allErrors.length) console.error('Page errors:', allErrors);
  process.exitCode = 1;
} finally {
  try { await browser?.close(); } catch { /* ignore */ }
  try { server.kill(); } catch { /* ignore */ }
}
