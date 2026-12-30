// Headless verification of circuit geometry, vehicle physics, race rules and
// AI balance. Run with: npm test

import assert from 'node:assert/strict';
import { performance } from 'node:perf_hooks';
import { Track } from '../js/track.js';
import { Race } from '../js/race.js';
import {
  COMPOUNDS,
  DIFFICULTIES,
  PHYS,
  clamp,
  mod,
} from '../js/config.js';
import {
  createCar,
  placeCar,
  recoverCar,
  stepVehicle,
  tyreGrip,
} from '../js/physics.js';
import { DRIVERS } from '../js/config.js';
import { OvalTrack } from '../js/oval/track.js';
import { OvalRace } from '../js/oval/race.js';
import { DEFAULT_OVAL_SELECTION, OVAL, OVAL_DRIVERS, OVAL_LAPS_OPTIONS } from '../js/oval/config.js';

let passed = 0;
let failed = 0;
function test(name, fn) {
  const t0 = performance.now();
  try {
    fn();
    passed += 1;
    console.log(`  ✓ ${name} (${(performance.now() - t0).toFixed(1)} ms)`);
  } catch (err) {
    failed += 1;
    console.error(`  ✗ ${name}`);
    console.error(err.stack || err);
  }
}
function section(name) {
  console.log(`\n${name}`);
}
function runRace(options, maxSeconds = 500) {
  const race = new Race(options.track, {
    difficultyId: options.difficultyId || 'pro',
    laps: options.laps || 3,
    compound: options.compound || 'medium',
    autopilot: options.autopilot !== false,
    settings: { tcs: true, ...(options.settings || {}) },
  });
  race.startNow();
  const events = [];
  let steps = 0;
  const maxSteps = Math.round(maxSeconds * 120);
  while (!race.finished && steps < maxSteps) {
    race.step(PHYS.DT, options.playerInputs || null);
    steps += 1;
    for (const ev of race.drainEvents()) events.push(ev);
  }
  return { race, events, steps, finished: race.finished };
}

function runOvalRace(options = {}) {
  const ovalTrack = options.track || new OvalTrack();
  const race = new OvalRace(ovalTrack, {
    difficultyId: options.difficultyId || 'rookie',
    laps: options.laps ?? 8,
    autopilot: options.autopilot !== false,
  });
  race.startNow();
  const events = [];
  const snapshots = [];
  let steps = 0;
  let nextSample = 0;
  const maxSteps = Math.round((options.maxSeconds || 300) * 120);
  while (!race.finished && steps < maxSteps) {
    race.step(PHYS.DT, options.playerInputs || null);
    steps += 1;
    for (const ev of race.drainEvents()) events.push(ev);
    if (race.time >= nextSample) {
      const order = race.standings;
      snapshots.push({
        time: race.time,
        spread: order[0].raceDist - order[order.length - 1].raceDist,
        packSpread: order[0].raceDist - order[Math.min(9, order.length - 1)].raceDist,
      });
      nextSample += 5;
    }
  }
  return { race, events, snapshots, steps, finished: race.finished, track: ovalTrack };
}

const track = new Track();
console.log('FORMULA — headless simulation checks');

section('Circuit');
test('centreline is fully sampled and finite', () => {
  assert.ok(track.n > 1000 && track.n < 1300);
  assert.ok(track.length > 2200 && track.length < 2500);
  for (const v of [track.px, track.py, track.tx, track.ty, track.halfWidth, track.curvature]) {
    for (let i = 0; i < track.n; i++) assert.ok(Number.isFinite(v[i]));
  }
  assert.ok(Number.isFinite(track.lineCurvature[0]));
});
test('circuit has 10 numbered corners and a genuine slow hairpin', () => {
  assert.equal(track.corners.length, 10);
  const hairpin = track.corners.find((c) => c.name === 'THE HOOK');
  assert.ok(hairpin, 'hairpin corner exists');
  assert.ok(hairpin.radius < 25, `hairpin radius ${hairpin.radius}`);
  assert.deepEqual(track.corners.map((c) => c.num), [1, 2, 3, 4, 5, 6, 7, 8, 9, 10]);
});
test('the start/finish line and grid sit on a straight', () => {
  for (const add of [-42, -30, -18, -8, 0, 10, 20, 35]) {
    assert.ok(Math.abs(track.curvatureAt(add)) < 0.005, `curvature at ${add} is low`);
  }
  for (let s = 0; s < 250; s += 10) assert.ok(Math.abs(track.curvatureAt(s)) < 0.006);
  const cornersAhead = track.nextCorner(track.length - 24, 2000);
  assert.ok(cornersAhead, 'next corner exists behind grid');
  assert.ok(cornersAhead.distance > 500, 'grid is followed by a long run to Turn 1');
});
test('racing line stays inside the track margins', () => {
  for (let i = 0; i < track.n; i++) {
    const margin = track.halfWidth[i] - 1.2;
    assert.ok(Math.abs(track.racingOffset[i]) <= margin + 0.5, `offset at index ${i}`);
  }
  const profile = track.baseSpeedProfile;
  let sum = 0;
  for (let i = 0; i < track.n; i++) {
    assert.ok(profile[i] > 7 && profile[i] < 120);
    sum += track.step / profile[i];
  }
  assert.ok(sum > 36 && sum < 50, `ideal lap estimate ${sum}`);
});
test('DRS zone is on the main straight', () => {
  for (let s = 64; s <= 452; s += 22) {
    assert.ok(Math.abs(track.curvatureAt(s)) < 0.012, `straight at s=${s}`);
    assert.ok(track.isDrsZone(s));
  }
  assert.equal(track.isDrsZone(500), false);
  assert.equal(track.isDrsZone(track.length - 20), false);
});

section('Vehicle physics & tyres');
test('compounds trade peak grip against wear life', () => {
  const probe = (compound, wear) => tyreGrip({
    compound, wear, tyreTemp: 96, gripScale: 1,
  });
  assert.ok(probe('soft', 0) > probe('medium', 0));
  assert.ok(probe('medium', 0) > probe('hard', 0));
  for (const c of ['soft', 'medium', 'hard']) {
    assert.ok(probe(c, 0) > probe(c, 0.6), `${c} loses grip with wear`);
    assert.ok(COMPOUNDS[c].grip > 0 && COMPOUNDS[c].wearRate > 0);
  }
  assert.ok(COMPOUNDS.soft.wearRate > COMPOUNDS.medium.wearRate);
  assert.ok(COMPOUNDS.medium.wearRate > COMPOUNDS.hard.wearRate);
});
test('surface grip ordering matches run-off penalties', () => {
  const idx = Math.round(800 / track.step) % track.n;
  const grip = (off) => track.surfaceInfo(idx, off).grip;
  assert.ok(grip(0) > grip(track.halfWidth[idx] + 0.6), 'kerb < track');
  assert.ok(grip(0) > grip(30), 'grass < track');
  assert.ok(PHYS.SURFACE.runoff.grip < PHYS.SURFACE.kerb.grip);
  assert.ok(PHYS.SURFACE.gravel.grip < PHYS.SURFACE.runoff.grip);
  assert.ok(PHYS.SURFACE.grass.grip < PHYS.SURFACE.gravel.grip);
  // Kerbs should be usable: near-track grip, only light drag, and a gentle
  // camera rumble (the off-track surfaces remain clearly more punishing).
  const K = PHYS.SURFACE.kerb;
  assert.ok(K.grip >= 0.98 && K.grip < 1, `kerb keeps ${(K.grip * 100).toFixed(1)}% grip`);
  assert.ok(K.drag <= 0.2 && K.drag > 0, `kerb drag ${K.drag} is light`);
  assert.ok(K.rumble <= 0.35 && K.rumble > 0, `kerb rumble ${K.rumble} is gentle`);
  assert.ok(K.grip > PHYS.SURFACE.runoff.grip + 0.15 && K.grip > PHYS.SURFACE.grass.grip + 0.5);
  const kerbIndex = [...track.kerbFlag].findIndex((v) => v === 1);
  assert.ok(kerbIndex >= 0 && track.surfaceInfo(kerbIndex, track.halfWidth[kerbIndex] + 0.6).type === 'kerb',
    'the soft kerb surface is actually the one assigned to the circuit kerbs');
  const straightOn = (surface) => {
    const car = createCar(DRIVERS[4], { difficulty: DIFFICULTIES.pro, compound: 'medium', gridPosition: 4 });
    car.x = 300; car.y = 0; car.angle = 0; car.s = 0; car.offset = 0; car.trackIdx = 0;
    car.surface = { ...surface }; car.speed = 70; car.vF = 70; car.vx = 70; car.vy = 0;
    car.input = { steer: 0, throttle: 1, brake: 0 };
    for (let i = 0; i < 240; i++) stepVehicle(car, PHYS.DT, track);
    return car.vF;
  };
  const trackV = straightOn(PHYS.SURFACE.track);
  const kerbV = straightOn(PHYS.SURFACE.kerb);
  const runoffV = straightOn(PHYS.SURFACE.runoff);
  const grassV = straightOn(PHYS.SURFACE.grass);
  assert.ok(trackV - kerbV < 0.6, `kerb costs only ${(trackV - kerbV).toFixed(2)} m/s over 2 s`);
  assert.ok(kerbV > runoffV + 0.8 && kerbV > grassV + 6, 'runoff and grass stay much slower than kerbs');
});
test('DRS increases straight-line speed over a normal lap', () => {
  function straightRun(withDrs) {
    const race = new Race(track, {
      difficultyId: 'pro', laps: 3, compound: 'medium', settings: { tcs: true },
    });
    race.startNow();
    race.cars = [race.player];
    race.standings = [race.player];
    race.aiControllers.clear();
    const p = race.player;
    p.lap = 0;
    placeCar(p, track, 96, track.racingOffsetAt(96), 76);
    let vmax = 0;
    for (let i = 0; i < 250; i++) {
      p.drsOpen = withDrs;
      race.step(PHYS.DT, { steer: 0, throttle: 1, brake: 0 });
      vmax = Math.max(vmax, p.vF);
    }
    return vmax;
  }
  const normal = straightRun(false);
  const drs = straightRun(true);
  assert.ok(drs > normal + 0.8, `DRS top speed ${drs.toFixed(2)} should beat ${normal.toFixed(2)}`);
});
test('slipstream and dirty air reduce drag / downforce respectively', () => {
  function aeroRun(slip) {
    const car = createCar(DRIVERS[4], { difficulty: DIFFICULTIES.pro, compound: 'medium', gridPosition: 4 });
    car.x = 300; car.y = 0; car.angle = 0;
    car.trackIdx = 0; car.offset = 0; car.s = 0;
    car.surface = { grip: 1, drag: 0, quadDrag: 0, rumble: 0, type: 'track', label: 'TRACK' };
    car.vF = 70; car.vx = 70; car.vy = 0; car.input = { steer: 0, throttle: 1, brake: 0 };
    car.slipstream = slip;
    car.dirtyAir = slip;
    for (let i = 0; i < 60; i++) stepVehicle(car, PHYS.DT, track);
    return car.vF;
  }
  const clean = aeroRun(0);
  const tow = aeroRun(1);
  assert.ok(tow > clean + 0.12, `slipstream should raise speed (${tow} vs ${clean})`);
});
test('TC-off wheelspin is higher and costs traction at low speed', () => {
  const mk = (tcs) => {
    const car = createCar(DRIVERS[4], { difficulty: DIFFICULTIES.pro, compound: 'soft', gridPosition: 4, tcs });
    car.x = 250; car.y = 0; car.angle = 0;
    car.trackIdx = 0; car.offset = 0; car.s = 0;
    car.surface = { grip: 1, drag: 0, quadDrag: 0, rumble: 0, type: 'track', label: 'TRACK' };
    car.vF = 8; car.vx = 8; car.vy = 0;
    car.input = { steer: 0.8, throttle: 1, brake: 0 };
    let maxSpin = 0;
    for (let i = 0; i < 35; i++) {
      stepVehicle(car, PHYS.DT, track);
      maxSpin = Math.max(maxSpin, car.wheelspin);
    }
    return { spin: maxSpin, wear: car.wear, speed: car.vF };
  };
  const on = mk(true);
  const off = mk(false);
  assert.ok(off.spin > on.spin + 0.2, 'TC off should spin the rear tyres');
  assert.ok(off.wear > on.wear, 'wheelspin should cost tyre life');
  assert.ok(on.speed > off.speed, 'TC should put traction down better');
});

section('Driving assists & novice flow');

function makeAssistCar(assists = {}, options = {}) {
  const car = createCar(DRIVERS[4], {
    difficulty: DIFFICULTIES.rookie,
    compound: 'soft',
    gridPosition: 4,
    tcs: options.tcs ?? true,
    assists: {
      steerAssist: false, cornerHint: false, exitAssist: false, abs: false,
      ...assists,
    },
  });
  placeCar(car, track, options.s ?? 120, 0, options.v ?? 15);
  car.input = { steer: 0, throttle: 0, brake: 0, ...(options.input || {}) };
  return car;
}

test('steering input is low-pass filtered and never snapped across a tick', () => {
  const car = makeAssistCar({}, { s: 120, v: 12, input: { steer: 1, throttle: 0.2 } });
  stepVehicle(car, PHYS.DT, track);
  assert.ok(car.steer > 0.03 && car.steer < 0.1, `first steering tick ${car.steer.toFixed(3)} is a gentle ramp`);
  let maxStepChange = 0;
  let prev = car.steer;
  for (let i = 0; i < 23; i++) {
    stepVehicle(car, PHYS.DT, track);
    maxStepChange = Math.max(maxStepChange, Math.abs(car.steer - prev));
    prev = car.steer;
  }
  assert.ok(car.steer > 0.6, `filtered steering rises smoothly to ${car.steer.toFixed(2)}`);
  assert.ok(maxStepChange < 0.13, `no steering step exceeds ${maxStepChange.toFixed(3)} per tick`);
  car.input.steer = -1;
  const beforeFlip = car.steer;
  stepVehicle(car, PHYS.DT, track);
  assert.ok(beforeFlip - car.steer > 0.05 && beforeFlip - car.steer < 0.25, 'direction reversal is smoothed, not snapped');
});

test('steering assist centres the car when the driver releases the wheel', () => {
  const race = new Race(track, {
    difficultyId: 'rookie', laps: 3, compound: 'medium',
    settings: { tcs: true, steerAssist: true, cornerHint: true, exitAssist: true, abs: true },
  });
  race.startNow();
  race.cars = [race.player];
  race.standings = [race.player];
  race.aiControllers.clear();
  const p = race.player;
  const startOffset = Math.abs(p.offset);
  for (let i = 0; i < 120 * 5; i++) race.step(PHYS.DT, { steer: 0, throttle: 0.35, brake: 0 });
  assert.equal(p.surface.type, 'track', 'auto-centering keeps the car on the straight');
  assert.ok(Math.abs(p.offset) < startOffset * 0.5, `offset eased from ${startOffset.toFixed(2)} to ${p.offset.toFixed(2)}`);
  assert.equal(p.recoveryCount, 0);
});

test('ABS prevents brake lock-up while steering hard', () => {
  const run = (abs) => {
    const car = makeAssistCar({ abs }, { s: 120, v: 55, input: { steer: 0.8, throttle: 0, brake: 1 } });
    let maxLock = 0;
    for (let i = 0; i < 45; i++) {
      stepVehicle(car, PHYS.DT, track);
      maxLock = Math.max(maxLock, car.lockup);
    }
    return { maxLock, speed: car.vF };
  };
  const off = run(false);
  const on = run(true);
  assert.ok(off.maxLock > 0.35, `without ABS the fronts lock (${off.maxLock.toFixed(2)})`);
  assert.ok(on.maxLock === 0, 'ABS keeps the wheels rolling');
  assert.ok(on.speed > 0 && Number.isFinite(on.speed));
});

test('exit assist tames wheelspin and releases extra drive when straightening', () => {
  const run = (exitAssist, tcs) => {
    const car = makeAssistCar({ exitAssist }, {
      s: 120, v: 15, tcs, input: { steer: 0.45, throttle: 1, brake: 0 },
    });
    let maxSpin = 0;
    for (let i = 0; i < 45; i++) {
      stepVehicle(car, PHYS.DT, track);
      maxSpin = Math.max(maxSpin, car.wheelspin);
    }
    return { maxSpin, speed: car.vF, active: car.exitAssistActive };
  };
  const off = run(false, false);
  const on = run(true, false);
  assert.ok(off.maxSpin > 0.15, `TC-off exit spins the tyres (${off.maxSpin.toFixed(2)})`);
  assert.ok(on.maxSpin < off.maxSpin * 0.35, `exit assist cuts wheelspin to ${on.maxSpin.toFixed(2)}`);
  assert.ok(on.speed > off.speed + 0.3, `assisted exit is faster (${on.speed.toFixed(2)} vs ${off.speed.toFixed(2)})`);
  assert.equal(on.active, true);
  const tcsOff = run(false, true);
  const tcsOn = run(true, true);
  assert.ok(tcsOn.speed > tcsOff.speed + 0.2, 'exit assist also adds a gentle drive boost with TC on');
});

test('full assists let a hands-off novice finish three clean laps using brake hints', () => {
  const race = new Race(track, {
    difficultyId: 'rookie', laps: 3, compound: 'medium',
    settings: { tcs: true, steerAssist: true, cornerHint: true, exitAssist: true, abs: true },
  });
  race.startNow();
  race.cars = [race.player];
  race.standings = [race.player];
  race.aiControllers.clear();
  race.previousPlayerPosition = 1;
  race.player.position = 1;
  const p = race.player;
  let steps = 0;
  let braking = false;
  let clearTime = 0;
  let prevHint = false;
  let hintStarts = 0;
  let firstHint = null;
  let offTrackTime = 0;
  const maxSteps = 120 * 300;
  while (!race.finished && steps < maxSteps) {
    if (p.brakeHint) {
      braking = true;
      clearTime = 0;
      if (!prevHint) {
        hintStarts += 1;
        if (!firstHint) firstHint = { s: p.s, speed: p.vF };
      }
    } else if (braking) {
      clearTime += PHYS.DT;
      if (clearTime > 0.12) braking = false;
    }
    prevHint = p.brakeHint;
    const h = track.cornerHint(p.s);
    const inCorner = !!(h && h.current);
    const throttle = braking ? 0 : (inCorner ? 0.25 : 1);
    race.step(PHYS.DT, { steer: 0, throttle, brake: braking ? 1 : 0 });
    race.drainEvents();
    steps += 1;
    if (p.surface.type !== 'track' && p.surface.type !== 'kerb') offTrackTime += PHYS.DT;
  }
  assert.equal(race.finished, true, `novice bot should finish (time ${race.time.toFixed(1)}s)`);
  assert.equal(p.lapTimes.length, 3);
  assert.equal(p.recoveryCount, 0, 'no recovery tows were needed');
  assert.ok(p.lapTimes.every((t) => t > 35 && t < 72), `lap times ${p.lapTimes.map((t) => t.toFixed(1))}`);
  assert.ok(offTrackTime < 3, `off-track time ${offTrackTime.toFixed(1)}s stays small`);
  assert.ok(hintStarts >= 5, `corner hints guided ${hintStarts} braking phases`);
  assert.ok(firstHint && firstHint.s > 450 && firstHint.s < 678, 'first brake hint arrives before Turn 1');
});

test('recoverCar returns the car to the racing line without erasing laps', () => {
  const race = new Race(track, {
    difficultyId: 'pro', laps: 3, compound: 'medium', settings: { tcs: true },
  });
  race.startNow();
  const p = race.player;
  p.lap = 1; p.lapTimes = [45.123]; p.bestLap = 45.123; p.position = 3;
  p.s = 500; p.trackIdx = Math.round(500 / track.step) % track.n; p.lapStartTime = 12;
  recoverCar(p, track);
  assert.equal(p.lap, 1);
  assert.deepEqual(p.lapTimes, [45.123]);
  assert.equal(p.bestLap, 45.123);
  assert.equal(p.position, 3);
  assert.ok(Math.abs(p.offset - track.racingOffsetAt(500)) < 0.1);
  assert.equal(p.speed, 0);
  assert.ok(p.recoverCooldown > 0);
});
test('barriers contain a car driven straight off at Turn 1', () => {
  const race = new Race(track, {
    difficultyId: 'pro', laps: 3, compound: 'medium', settings: { tcs: true },
  });
  race.startNow();
  race.cars = [race.player];
  race.standings = [race.player];
  race.aiControllers.clear();
  const p = race.player;
  p.lap = 0;
  placeCar(p, track, 600, track.racingOffsetAt(600), 82);
  let maxOutside = 0;
  for (let i = 0; i < 500; i++) {
    race.step(PHYS.DT, { steer: 0, throttle: 1, brake: 0 });
    maxOutside = Math.max(maxOutside, Math.abs(p.offset) - p.limitOffset);
    assert.ok(Number.isFinite(p.x) && Number.isFinite(p.y) && Number.isFinite(p.vF));
  }
  assert.ok(maxOutside <= 0.75, `barrier overshoot limited (${maxOutside})`);
  assert.notEqual(p.surface.type, 'track', 'car should have left the racing surface');
});

section('Race rules');
test('DRS detection, activation, brake closure and lap-one lockout', () => {
  const race = new Race(track, {
    difficultyId: 'pro', laps: 3, compound: 'medium', settings: { tcs: true },
  });
  race.startNow();
  const p = race.player;
  const rival = race.carById.get('voss');
  p.lap = 1; p.s = 50; p.trackIdx = Math.round(50 / track.step) % track.n;
  p.offset = 0; p.raceDist = 1 * track.length + 50; p.speed = 45; p.vF = 45;
  rival.lap = 1; rival.s = 81; rival.offset = 0.2; rival.raceDist = 1 * track.length + 81;
  p.detectedThisLap = false; p.drsEligible = false; p.drsOpen = false;
  race._checkZones(p);
  assert.equal(p.detectedThisLap, true);
  assert.equal(p.drsEligible, true, 'within 1s at detection arms DRS');
  p.s = 60; p.input.throttle = 0.9; p.brake = 0;
  assert.equal(race.requestDrs(p), false, 'cannot open before the DRS zone');
  p.s = 80; p.input.throttle = 0.9;
  assert.equal(race.requestDrs(p), true, 'DRS opens in the zone with throttle');
  assert.equal(p.drsOpen, true);
  assert.equal(p.drsEligible, false);
  p.s = 453;
  p.brake = 0; p.vF = 60;
  race._checkZones(p);
  assert.equal(p.drsOpen, false, 'DRS shuts off outside the zone');
  // Lap-one lockout and leader have no DRS.
  p.lap = 0; p.s = 50; p.detectedThisLap = false; p.speed = 45; p.raceDist = 50;
  race._checkZones(p);
  assert.equal(p.drsEligible, false, 'no DRS on lap one');
  // Place the player first in the order (no car ahead) and re-check.
  p.lap = 1; p.s = 50; p.detectedThisLap = false; p.raceDist = track.length + 50;
  for (const car of race.cars) if (car !== p) { car.lap = 0; car.s = 10; car.raceDist = 10; }
  race._checkZones(p);
  assert.equal(p.drsEligible, false, 'leader has no car ahead to measure against');
});
test('lap counter starts at the grid, records three laps and classifies finishers', () => {
  const { race, finished, events } = runRace({ track, difficultyId: 'pro', laps: 3, compound: 'medium' });
  assert.equal(finished, true, 'race should finish');
  const p = race.player;
  assert.equal(p.lap, 3);
  assert.equal(p.lapTimes.length, 3);
  assert.ok(p.lapTimes.every((t) => t > 35 && t < 65), `lap times ${p.lapTimes}`);
  const total = p.finishTime ?? race.time;
  assert.ok(Math.abs(total - p.lapTimes.reduce((a, b) => a + b, 0)) < 0.05, 'lap times sum to race time');
  assert.equal(events.filter((e) => e.type === 'lap-complete').length, 3);
  assert.ok(events.some((e) => e.type === 'final-lap'));
  assert.ok(events.some((e) => e.type === 'finish'));
  const rows = race.getResults();
  assert.equal(rows.length, 8);
  for (let i = 1; i < rows.length; i++) assert.ok(rows[i].finishTime >= rows[i - 1].finishTime - 1e-6, 'classification times are monotonic');
  assert.equal(rows[0].isPlayer, rows[0].position === p.position);
  assert.ok(rows.every((r) => Number.isFinite(r.finishTime) && r.code && r.team));
  assert.ok(p.bestLap > 40 && p.bestLap < 47.5, `clean lap pace ${p.bestLap}`);
  assert.ok(p.wear > 0.15 && p.wear < 0.6, `medium tyre wear ${p.wear}`);
});
test('all AI cars finish the distance and stay on the racing surface', () => {
  const { race, finished } = runRace({ track, difficultyId: 'pro', laps: 3, compound: 'medium' });
  assert.equal(finished, true);
  for (const car of race.cars) {
    assert.equal(car.recoveryCount, 0, `${car.code} recovered unexpectedly`);
    assert.ok(Math.abs(car.offset) <= track.halfWidth[car.trackIdx] + 0.6, `${car.code} outside the track`);
    assert.ok(car.lapTimes.length === 3 || car.lap >= 2, `${car.code} lap count`);
    assert.ok(Number.isFinite(car.wear) && car.wear >= 0 && car.wear <= 1);
    assert.ok(Number.isFinite(car.x) && Number.isFinite(car.y) && Number.isFinite(car.speed));
  }
  const winners = race.standings.filter((c) => c.finished);
  assert.ok(winners.length >= 1);
});
test('DRS gets used during a full race', () => {
  const { events } = runRace({ track, difficultyId: 'pro', laps: 3, compound: 'medium' });
  const opened = events.filter((e) => e.type === 'drs-open');
  assert.ok(opened.length >= 1, `expected player DRS activations, got ${opened.length}`);
});
test('race distance: five-lap Feature race and seven-lap Grand Prix finish', () => {
  const five = runRace({ track, difficultyId: 'pro', laps: 5, compound: 'medium' }, 400);
  assert.equal(five.finished, true);
  assert.equal(five.race.player.lapTimes.length, 5);
  assert.ok(five.race.time > 200 && five.race.time < 260);
  const seven = runRace({ track, difficultyId: 'rookie', laps: 7, compound: 'hard' }, 520);
  assert.equal(seven.finished, true);
  assert.equal(seven.race.player.lapTimes.length, 7);
});
test('all three difficulty levels finish cleanly', () => {
  for (const difficultyId of ['rookie', 'pro', 'legend']) {
    const { race, finished } = runRace({ track, difficultyId, laps: 3, compound: 'medium' });
    assert.equal(finished, true, `${difficultyId} finished`);
    assert.ok(race.player.lapTimes.length === 3, `${difficultyId} lap count`);
    assert.ok(race.player.position >= 1 && race.player.position <= 8);
    const aiLaps = race.cars.filter((c) => !c.isPlayer && c.bestLap).map((c) => c.bestLap);
    assert.ok(aiLaps.length > 0, `${difficultyId} AI set lap times`);
  }
});
test('difficulty scales AI pace as designed', () => {
  const rookie = runRace({ track, difficultyId: 'rookie', laps: 3, compound: 'medium' });
  const legend = runRace({ track, difficultyId: 'legend', laps: 3, compound: 'medium' });
  const fastestAi = (res) => Math.min(...res.race.cars.filter((c) => !c.isPlayer && c.bestLap).map((c) => c.bestLap));
  const rFast = fastestAi(rookie);
  const lFast = fastestAi(legend);
  assert.ok(lFast < rFast - 0.8, `Legend AI (${lFast.toFixed(2)}) should be quicker than Rookie (${rFast.toFixed(2)})`);
  assert.equal(rookie.finished, true);
  assert.equal(legend.finished, true);
});
test('tyre compounds create a real strategy trade-off', () => {
  const soft = runRace({ track, difficultyId: 'rookie', laps: 3, compound: 'soft' }, 300);
  const medium = runRace({ track, difficultyId: 'rookie', laps: 3, compound: 'medium' }, 300);
  const hard = runRace({ track, difficultyId: 'rookie', laps: 3, compound: 'hard' }, 300);
  for (const res of [soft, medium, hard]) assert.equal(res.finished, true);
  assert.ok(soft.race.player.wear > medium.race.player.wear + 0.15);
  assert.ok(medium.race.player.wear > hard.race.player.wear + 0.05);
  assert.ok(soft.race.player.lapTimes[0] < hard.race.player.lapTimes[0] - 0.25, 'soft should be quicker on lap 1');
  // Softs should visibly fall away later in the run while medium holds its pace.
  const softLast = soft.race.player.lapTimes[2];
  const mediumLast = medium.race.player.lapTimes[2];
  assert.ok(soft.race.player.wear > 0.5, `soft tyre ends the sprint at ${soft.race.player.wear}`);
  assert.ok(softLast > mediumLast + 0.15, `soft should fade late (${softLast.toFixed(2)} vs ${mediumLast.toFixed(2)})`);
  assert.ok(soft.race.player.wear <= 1 && medium.race.player.wear <= 1);
});

section('Oval Racing — independent banked pack mode');

const ovalTrack = new OvalTrack();

test('oval geometry is a closed 2.35 km banked speedway with a flat start straight', () => {
  assert.equal(ovalTrack.mode, 'oval');
  assert.equal(ovalTrack.name, 'AURORA SPEEDWAY');
  assert.ok(ovalTrack.length > 2200 && ovalTrack.length < 2500, `oval length ${ovalTrack.length}`);
  assert.ok(ovalTrack.n > 1050 && ovalTrack.n < 1250);
  assert.ok(ovalTrack.halfWidth >= 8, 'wide enough for three racing lines');
  assert.ok(ovalTrack.bankAt(0) < 0.01, 'start/finish line is flat');
  assert.ok(ovalTrack.bankAt(ovalTrack.length - 30) < 0.02, 'grid sits on the flat front straight');
  let maxBank = 0;
  let maxK = 0;
  let maxKIndex = 0;
  for (let i = 0; i < ovalTrack.n; i++) {
    maxBank = Math.max(maxBank, ovalTrack.bank[i]);
    if (Math.abs(ovalTrack.curvature[i]) > maxK) { maxK = Math.abs(ovalTrack.curvature[i]); maxKIndex = i; }
  }
  assert.ok(maxBank > 0.40 && maxBank <= OVAL.maxBank + 1e-9, `max bank ${maxBank}`);
  assert.ok(ovalTrack.bank[maxKIndex] > 0.30, 'the tightest corners are properly banked');
  assert.ok(maxK > 1 / 180 && maxK < 1 / 120, `tightest corner radius ${(1 / maxK).toFixed(1)} m`);
  assert.ok(ovalTrack.meanCurvature < 0, 'traversal direction is left-hand turns');
  const bankedS = maxKIndex * ovalTrack.step;
  const edgeDelta = ovalTrack.elevationAt(bankedS, ovalTrack.halfWidth)
    - ovalTrack.elevationAt(bankedS, -ovalTrack.halfWidth);
  assert.ok(edgeDelta > 5, `banking raises the outside by ${edgeDelta.toFixed(2)} m`);
  assert.ok(ovalTrack.speedLimit[0] > 85, 'straight-line limit is high-speed');
  assert.ok(Math.min(...ovalTrack.speedLimit) > 60, 'banked corner speed remains high');
  assert.ok(ovalTrack.surfaceInfo(0, 0).type === 'track'
    && ovalTrack.surfaceInfo(0, ovalTrack.halfWidth + 1.2).type === 'apron'
    && ovalTrack.surfaceInfo(0, ovalTrack.halfWidth + 6).type === 'grass');
});

test('Oval field has 12 drivers, three lines and genuine two-car teams', () => {
  assert.equal(OVAL_DRIVERS.length, 12);
  assert.equal(OVAL_DRIVERS.filter((d) => d.isPlayer).length, 1);
  assert.equal(new Set(OVAL_DRIVERS.map((d) => d.code)).size, 12);
  assert.equal(new Set(OVAL_DRIVERS.map((d) => d.id)).size, 12);
  assert.deepEqual(OVAL_LAPS_OPTIONS.map((o) => o.value), [5, 8, 12]);
  assert.equal(DEFAULT_OVAL_SELECTION.laps, 8);
  const teams = new Map();
  for (const d of OVAL_DRIVERS) teams.set(d.team, [...(teams.get(d.team) || []), d.code]);
  assert.equal(teams.size, 8);
  assert.equal([...teams.values()].filter((codes) => codes.length === 2).length, 4, 'four teams have a teammate');
  for (const codes of teams.values()) assert.ok(codes.length <= 2, 'no team has more than two cars');
  const race = new OvalRace(ovalTrack, { difficultyId: 'pro', laps: 8 });
  assert.equal(race.mode, 'oval');
  assert.equal(race.cars.length, 12);
  assert.equal(race.player.code, 'YOU');
  assert.equal(race.cars.filter((c) => c.ai).length, 11, 'all AI cars have oval-specific controllers');
  assert.equal(race.player.ai, null, 'the human player is not AI-driven');
  assert.equal(track.corners.length, 10, 'the formula circuit is untouched');
});

test('a full eight-lap oval race finishes in a tight, active 12-car pack', () => {
  const { race, events, snapshots, finished } = runOvalRace({ track: ovalTrack, difficultyId: 'rookie', laps: 8 });
  assert.equal(finished, true);
  assert.equal(race.player.lapTimes.length, 8);
  assert.equal(race.laps, 8);
  assert.ok(race.carById.has(race.fastestLapCarId), 'fastest lap belongs to a classified car');
  const rows = race.getResults();
  assert.equal(rows.length, 12);
  assert.ok(rows.every((r) => Number.isFinite(r.finishTime) && Number.isFinite(r.bestLap) && r.code));
  for (let i = 1; i < rows.length; i++) assert.ok(rows[i].finishTime >= rows[i - 1].finishTime - 1e-6);
  assert.ok(rows[rows.length - 1].finishTime - rows[0].finishTime < 18, 'the field stays on the lead lap');
  assert.equal(race.cars.reduce((sum, c) => sum + c.recoveryCount, 0), 0);
  for (const car of race.cars) {
    assert.ok(Math.abs(car.offset) <= ovalTrack.halfWidth - 0.25 + 1e-6, `${car.code} stays inside the wall`);
    assert.ok(Number.isFinite(car.x) && Number.isFinite(car.y) && Number.isFinite(car.renderY));
    assert.ok(car.speed >= 0 && car.speed < 125, `${car.code} speed ${car.speed}`);
  }
  const mid = snapshots.filter((s) => s.time >= 10 && s.time <= race.time - 6);
  assert.ok(mid.length >= 10);
  // Aggressive AI can leave one or two tail cars a few seconds back; the
  // racing pack is the top ten, which must stay within a couple of seconds.
  const meanPack = mid.reduce((sum, s) => sum + s.packSpread, 0) / mid.length;
  assert.ok(meanPack < 150, `mean lead-to-P10 spread ${meanPack.toFixed(0)} m is pack racing`);
  assert.ok(Math.max(...mid.map((s) => s.packSpread)) < 400, 'the top-ten pack never stretches into a time trial');
  assert.ok(Math.max(...mid.map((s) => s.spread)) < 1000, 'even the last car is lapped later than the pack');
  const count = (type) => events.filter((e) => e.type === type).length;
  assert.ok(count('lap-complete') === 8 && count('final-lap') === 1 && count('finish') === 1);
  assert.ok(count('slingshot-open') >= 1, 'the player can pull off a slingshot');
  assert.ok(race.overtakes >= 4, `dynamic position changes (${race.overtakes})`);
  assert.ok(race.player.slingshotsUsed >= 1);
  assert.ok(race.cars.some((c) => !c.isPlayer && c.slingshotsUsed > 0), 'AI cars use slingshots too');
  assert.ok(race.cars.some((c) => !c.isPlayer && c.draftCharge > 0.2), 'AI cars accumulate wake');
});

test('draft builds charge, Shift spends it and a human keeps the chosen lane', () => {
  const race = new OvalRace(ovalTrack, { difficultyId: 'pro', laps: 8, autopilot: false });
  race.startNow();
  const p = race.player;
  const rival = race.cars.find((c) => c.id === 'voss');
  race.cars = [p, rival]; race.aiControllers.clear(); race.standings = [p, rival];
  p.lap = rival.lap = 0;
  p.laneTarget = rival.laneTarget = 0; p.offset = rival.offset = 0;
  p.s = 250; rival.s = 263; p.speed = rival.speed = 70; p.vF = rival.vF = 70;
  p.slingshotCooldown = 0; p.slingshotTime = 0; p.draftCharge = 0; p.finished = false; rival.finished = false;
  assert.equal(race.requestSlingshot(p).reason, 'no-wake', 'no charge means no slingshot');
  race._updateAero(PHYS.DT);
  assert.ok(p.draftStrength > 0.6, `tucked behind yields draft ${p.draftStrength.toFixed(2)}`);
  assert.equal(p.slipAheadId, rival.id);
  assert.equal(p.slingshotReady, false);
  for (let i = 0; i < 120; i++) race._updateAero(PHYS.DT);
  assert.ok(p.draftCharge > 0.38, `wake charge accumulates to ${p.draftCharge.toFixed(2)}`);
  assert.equal(p.slingshotReady, true);
  const before = p.laneTarget;
  const chargeBefore = p.draftCharge;
  const res = race.requestSlingshot(p);
  assert.equal(res.ok, true, 'charged slingshot is accepted');
  assert.ok(p.slingshotTime > 2 && p.slingshotCooldown > 5);
  assert.equal(p.laneTarget, before, 'Shift must not override the human lane choice');
  assert.equal(p.lastSlingshotLane, null, 'human slingshot does not auto-pick a lane');
  assert.ok(p.draftCharge < chargeBefore - 0.25, 'slingshot spends stored charge');
  assert.equal(p.slingshotsUsed, 1);
  assert.equal(race.requestSlingshot(p).reason, 'active', 'cannot double-fire while active');
  // The human can pull out with A/D during the boost and is never snapped back.
  for (let i = 0; i < 30; i++) race.step(PHYS.DT, { steer: 1, throttle: 1, brake: 0 });
  assert.ok(p.laneTarget > before + 0.5, 'D can still pull the player out during a slingshot');
  assert.ok(p.slingshotTime > 1.8, 'the boost is still active while steering out');
  for (let i = 0; i < 12; i++) race._updateAero(PHYS.DT);
  assert.ok(p.draftCharge < chargeBefore, 'charge does not refill instantly during the move');
  // Out of the wake the meter drains.
  rival.s = 280; rival.offset = 4.4; p.offset = -4.4; p.laneTarget = -4.4;
  const drainStart = p.draftCharge;
  for (let i = 0; i < 120; i++) race._updateAero(PHYS.DT);
  assert.ok(p.draftCharge < drainStart, 'leaving the wake drains stored wake');

  // AI drivers keep their automatic lane pick because they have no keyboard.
  const aiRace = new OvalRace(ovalTrack, { difficultyId: 'pro', laps: 8, autopilot: true });
  aiRace.startNow();
  const ap = aiRace.player;
  aiRace.cars = [ap];
  ap.laneTarget = 0; ap.offset = 0; ap.draftCharge = 0.8; ap.trafficAheadId = 'voss';
  ap.trafficGap = 12; ap.slingshotCooldown = 0; ap.slingshotTime = 0; ap.finished = false;
  const aiRes = aiRace.requestSlingshot(ap);
  assert.equal(aiRes.ok, true);
  assert.ok(Math.abs(ap.laneTarget) > 1, 'AI slingshot automatically chooses an adjacent lane');
  assert.ok(ap.slingshotTime > 0 && ap.draftCharge < 0.6);
});

test('draft and slingshot add straight-line speed, while side draft slows the car', () => {
  const run = (kind) => {
    const r = new OvalRace(ovalTrack, { difficultyId: 'pro', laps: 8, autopilot: false });
    r.startNow();
    const p = r.player;
    r.cars = [p]; r.aiControllers.clear(); r.standings = [p];
    p.lap = 5; p.s = 560; p.offset = 0; p.laneTarget = 0; p.speed = 72; p.vF = 72;
    p.throttle = 0; p.brake = 0; p.input.throttle = 1; p.input.brake = 0;
    p.slingshotCooldown = 0; p.slingshotTime = 0; p.draftStrength = 0; p.draftCharge = 0; p.sideDraft = 0;
    if (kind === 'draft') p.draftStrength = 1;
    if (kind === 'side') { p.draftStrength = 1; p.sideDraft = 0.8; }
    if (kind === 'sling') p.slingshotTime = 2.6;
    for (let i = 0; i < 144; i++) r._stepVehicle(p, PHYS.DT);
    return p.speed;
  };
  const base = run('base');
  const draft = run('draft');
  const side = run('side');
  const sling = run('sling');
  assert.ok(draft > base + 0.8, `draft gives ${(draft - base).toFixed(2)} m/s`);
  assert.ok(sling > base + 0.4, `slingshot gives ${(sling - base).toFixed(2)} m/s`);
  assert.ok(side < draft - 0.15, `side draft costs ${(draft - side).toFixed(2)} m/s even while drafting`);

  const r = new OvalRace(ovalTrack, { difficultyId: 'pro', laps: 8, autopilot: false });
  r.startNow();
  const p = r.player; const rival = r.cars.find((c) => c.id === 'voss');
  r.cars = [p, rival]; r.aiControllers.clear();
  p.s = 250; rival.s = 251; p.offset = 0; rival.offset = 2.6;
  p.speed = rival.speed = 70; p.draftStrength = 0; p.sideDraft = 0;
  r._updateAero(PHYS.DT);
  assert.ok(p.sideDraft > 0.3, `side draft detected ${p.sideDraft.toFixed(2)}`);
  assert.equal(p.sideDraftPartner, rival.id);
  assert.equal(p.draftStrength, 0, 'alongside is not directly behind in the wake');
});

test('oval steering is automatic: A/D shifts the lane target and reversing is immediate', () => {
  const r = new OvalRace(ovalTrack, { difficultyId: 'pro', laps: 8, autopilot: false });
  r.startNow();
  const p = r.player;
  r.cars = [p]; r.aiControllers.clear(); r.standings = [p];
  p.lap = 0; p.s = 520; p.offset = 0; p.laneTarget = 0; p.speed = 60; p.vF = 60;
  p.throttle = 0; p.brake = 0; p.recoverCooldown = 0;
  for (let i = 0; i < 120; i++) r.step(PHYS.DT, { steer: 0, throttle: 0.65, brake: 0 });
  assert.ok(p.speed > 60, 'full pedal accelerates without any steering key');
  assert.ok(Math.abs(p.offset) < 0.02, 'lane height is held with no A/D input');
  assert.ok(p.s > 570, 'auto-steer follows the oval by itself');
  const target0 = p.laneTarget;
  for (let i = 0; i < 75; i++) r.step(PHYS.DT, { steer: -1, throttle: 0.65, brake: 0 });
  assert.ok(p.laneTarget < target0 - 2, `A moves the lane target inward (${p.laneTarget.toFixed(2)})`);
  assert.ok(p.offset < -1.5, 'the car follows the lane target automatically');
  const left = p.laneTarget;
  for (let i = 0; i < 20; i++) r.step(PHYS.DT, { steer: 1, throttle: 0.65, brake: 0 });
  assert.ok(p.laneTarget > left, 'releasing A and tapping D immediately reverses the lane move');
  for (let i = 0; i < 45; i++) r.step(PHYS.DT, { steer: 0, throttle: 0.65, brake: 0 });
  assert.ok(p.laneTarget > left, 'lane target is held after release');
  assert.ok(Math.abs(p.offset) <= ovalTrack.halfWidth, 'lane assist keeps the car within the speedway');
  assert.ok(p.speed > 40 && Number.isFinite(p.x) && Number.isFinite(p.y));
});

test('all three oval difficulty levels finish a five-lap feature cleanly', () => {
  for (const difficultyId of ['rookie', 'pro', 'legend']) {
    const { race, events, finished } = runOvalRace({ track: ovalTrack, difficultyId, laps: 5 });
    assert.equal(finished, true, `${difficultyId} oval finished`);
    assert.equal(race.player.lapTimes.length, 5);
    assert.equal(race.getResults().length, 12);
    assert.ok(race.player.position >= 1 && race.player.position <= 12);
    assert.ok(race.cars.reduce((sum, c) => sum + c.recoveryCount, 0) === 0);
    assert.ok(events.some((e) => e.type === 'slingshot-open'), `${difficultyId}: slingshot happens`);
    assert.ok(race.cars.filter((c) => !c.isPlayer && c.bestLap).length === 11, `${difficultyId}: all AI complete timed laps`);
    assert.ok(race.fastestLap > 20 && race.fastestLap < 30, `${difficultyId}: lap pace ${race.fastestLap?.toFixed(2)}`);
  }
});

console.log(`\n${passed} passed, ${failed} failed`);
if (failed > 0) process.exitCode = 1;
