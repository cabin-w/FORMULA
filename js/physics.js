// Vehicle dynamics, tyre model, surface effects and car-to-car contact.
// This module has no DOM dependencies; the headless test suite drives it directly.

import {
  ASSIST,
  COMPOUNDS,
  PHYS,
  clamp,
  lerp,
  mod,
  smoothstep,
  wrapAngle,
} from './config.js?rev=20261230b';

const GEAR_MAX_SPEED = [17, 26, 36, 46, 56, 67, 79, 200];

export function moveToward(current, target, maxDelta) {
  const d = target - current;
  if (Math.abs(d) <= maxDelta) return target;
  return current + Math.sign(d) * maxDelta;
}

export function gearInfo(speed) {
  let gear = 1;
  for (let i = 0; i < GEAR_MAX_SPEED.length; i++) {
    if (speed < GEAR_MAX_SPEED[i]) {
      gear = i + 1;
      break;
    }
  }
  const hi = GEAR_MAX_SPEED[gear - 1];
  const lo = gear === 1 ? 0 : GEAR_MAX_SPEED[gear - 2];
  const span = Math.max(1, hi - lo);
  const rpm = clamp(0.22 + 0.72 * ((speed - lo) / span), 0.18, 0.98) * (gear === 1 ? 0.86 : 1);
  return { gear, rpm };
}

/** Effective tyre grip including compound, wear, temperature and car scale. */
export function tyreGrip(car) {
  const comp = COMPOUNDS[car.compound] || COMPOUNDS.medium;
  const wear = clamp(car.wear || 0, 0, 1);
  const wearFactor = 1 - PHYS.WEAR_PENALTY * Math.pow(wear, PHYS.WEAR_EXPONENT);
  const temp = car.tyreTemp ?? 82;
  let tempFactor = clamp(0.972 + 0.0013 * (temp - 70), 0.94, 1.015);
  if (temp > 112) tempFactor *= 1 - 0.0018 * (temp - 112);
  return comp.grip * Math.max(0.55, wearFactor) * tempFactor * (car.gripScale ?? 1);
}

export function nominalTyreGrip(car) {
  const comp = COMPOUNDS[car.compound] || COMPOUNDS.medium;
  return comp.grip * (car.gripScale ?? 1);
}

export function createCar(driver, options = {}) {
  const diff = options.difficulty || {};
  const isPlayer = !!driver.isPlayer;
  const compound = options.compound || 'medium';
  const car = {
    id: driver.id,
    driver,
    index: options.gridPosition ?? 0,
    gridIndex: options.gridPosition ?? 0,
    name: driver.name,
    code: driver.code,
    number: driver.number,
    team: driver.team,
    color: driver.color,
    color2: driver.color2,
    dark: driver.dark,
    isPlayer,
    compound,
    powerScale: isPlayer ? 1 : (diff.powerScale ?? 0.973),
    gripScale: isPlayer ? 1 : (diff.gripScale ?? 0.968),
    pace: isPlayer ? 1 : driver.pace * (diff.paceScale ?? 0.978),
    tcs: isPlayer ? (options.tcs ?? true) : true,
    // Optional driving aids are player-only and default to off when physics is
    // constructed directly; Race passes the user's saved choices explicitly.
    assists: isPlayer ? {
      steerAssist: !!options.assists?.steerAssist,
      cornerHint: !!options.assists?.cornerHint,
      exitAssist: !!options.assists?.exitAssist,
      abs: !!options.assists?.abs,
    } : { steerAssist: false, cornerHint: false, exitAssist: false, abs: false },
    assistSteer: 0,
    brakeHint: false,
    brakeHintTime: 0,
    exitAssistActive: false,
    // pose & velocity
    x: 0,
    y: 0,
    angle: 0,
    vx: 0,
    vy: 0,
    vF: 0,
    vL: 0,
    speed: 0,
    trackIdx: 0,
    s: 0,
    prevS: 0,
    offset: 0,
    absOffset: 0,
    limitOffset: 15,
    roadHalfWidth: 7,
    surface: { ...PHYS.SURFACE.track },
    // controls
    input: { steer: 0, throttle: 0, brake: 0 },
    steer: 0,
    throttle: 0,
    brake: 0,
    steerVis: 0,
    // tyres
    wear: 0,
    tyreTemp: 82,
    wheelspin: 0,
    lockup: 0,
    wheelspinVisual: 0,
    lockupVisual: 0,
    // aero / race state
    drsEligible: false,
    drsOpen: false,
    detectedThisLap: false,
    slipstream: 0,
    slipStrength: 0,
    dirtyAir: 0,
    slipAheadId: null,
    slipGap: 0,
    // timing
    lap: -1,
    raceDist: 0,
    position: (options.gridPosition ?? 0) + 1,
    lapTimes: [],
    lastLap: null,
    bestLap: null,
    lapStartTime: 0,
    finished: false,
    finishTime: null,
    finishPosition: null,
    recoveryCount: 0,
    wrongWayTime: 0,
    recoverCooldown: 0,
    wallHit: 0,
    contactFlash: 0,
    offTrackTime: 0,
    gear: 1,
    rpm: 0.2,
    topSpeed: 0,
    ai: null,
    // telemetry / visual helpers
    latAccel: 0,
    longAccel: 0,
    lastContactWith: null,
    finishLapRecorded: false,
  };
  return car;
}

/** Place a car at an arc distance / lateral offset, zero velocity. */
export function placeCar(car, track, s, offset = 0, speed = 0) {
  const p = track.pointAt(s, offset);
  car.x = p.x;
  car.y = p.y;
  car.angle = p.heading;
  car.vx = p.tx * speed;
  car.vy = p.ty * speed;
  car.vF = speed;
  car.vL = 0;
  car.speed = speed;
  car.steer = 0;
  car.throttle = 0;
  car.brake = 0;
  car.input.steer = 0;
  car.input.throttle = 0;
  car.input.brake = 0;
  car.trackIdx = Math.floor(mod(s, track.length) / track.step) % track.n;
  car.s = mod(s, track.length);
  car.prevS = car.s;
  car.offset = offset;
  car.absOffset = Math.abs(offset);
  car.surface = track.surfaceInfo(car.trackIdx, offset);
  car.limitOffset = offset >= 0 ? track.limitR[car.trackIdx] : track.limitL[car.trackIdx];
  car.roadHalfWidth = track.halfWidth[car.trackIdx];
  car.raceDist = car.lap * track.length + car.s;
  car.slipstream = 0;
  car.slipStrength = 0;
  car.dirtyAir = 0;
  car.wheelspin = 0;
  car.lockup = 0;
  car.brakeHint = false;
  car.brakeHintTime = 0;
  car.assistSteer = 0;
  car.exitAssistActive = false;
  return car;
}

/**
 * Recover a car to the racing line at its current progress, stationary (or
 * with a small launch speed if requested). The caller handles lap invariants.
 */
export function recoverCar(car, track) {
  const s = car.s;
  const offset = track.racingOffsetAt(s);
  // Preserve timing and lap counters across the relocation.
  const lap = car.lap;
  const lapStartTime = car.lapStartTime;
  const lapTimes = car.lapTimes;
  const bestLap = car.bestLap;
  const lastLap = car.lastLap;
  const finished = car.finished;
  const finishTime = car.finishTime;
  const position = car.position;
  placeCar(car, track, s, offset, 0);
  car.lap = lap;
  car.lapStartTime = lapStartTime;
  car.lapTimes = lapTimes;
  car.bestLap = bestLap;
  car.lastLap = lastLap;
  car.finished = finished;
  car.finishTime = finishTime;
  car.position = position;
  car.raceDist = lap * track.length + mod(s, track.length);
  car.recoverCooldown = 1.2;
  car.recoveryCount++;
  car.steer = 0;
  car.throttle = 0;
  car.brake = 0;
  car.input.steer = 0;
  car.input.throttle = 0;
  car.input.brake = 0;
  car.drsOpen = false;
  car.drsEligible = false;
  car.detectedThisLap = true;
  return car;
}

/**
 * One fixed-step tick of the car physics. Race timing, DRS bookkeeping and
 * localisation around the circuit are handled by Race.
 */
export function stepVehicle(car, dt, track) {
  const P = PHYS;
  const inp = car.input;

  // --- Steering low-pass filter + optional lane-keeping correction ---
  // Raw key/pad/touch steering is never applied as a step: it passes through a
  // first-order low-pass filter, so keyboard taps become smooth analogue-ish
  // ramps and vibration / rapid taps cannot jerk the front wheels.
  const rawSteer = clamp(inp.steer || 0, -1, 1);
  const assists = car.assists || {};
  let steerTarget = rawSteer;
  let assistSteer = 0;
  if (car.isPlayer && assists.steerAssist && track) {
    const speedRef = Math.max(car.vF || 0, 0);
    // Analytic centreline-following guidance: feed-forward curvature at a
    // short preview point, then a heading correction that blends the car back
    // to the centreline over a speed-dependent distance. This stays calm at
    // low speed (no pure-pursuit overshoot) and still feeds the hairpin.
    const lookDistance = clamp(
      ASSIST.GUIDE_LOOKAHEAD_BASE + speedRef * ASSIST.GUIDE_LOOKAHEAD_GAIN,
      ASSIST.GUIDE_LOOKAHEAD_MIN, ASSIST.GUIDE_LOOKAHEAD_MAX,
    );
    const laneBias = clamp(Math.atan2(-car.offset, lookDistance), -0.4, 0.4);
    const trackHeading = track.heading[car.trackIdx] || car.angle;
    const desiredHeading = wrapAngle(trackHeading + laneBias);
    const headErr = wrapAngle(desiredHeading - car.angle);
    const curvature = track.curvatureAt(car.s + speedRef * ASSIST.GUIDE_PREVIEW_SPEED + 2);
    const yawFF = speedRef * curvature;
    const yawCmd = yawFF + ASSIST.GUIDE_HEADING_GAIN * headErr
      + ASSIST.GUIDE_YAW_DAMP * (yawFF - (car.yawRate || 0));
    const maxSteerAngle = lerp(P.MAX_STEER, P.MIN_STEER, clamp(speedRef / P.MAX_SPEED_REF, 0, 1));
    const steerAngle = Math.atan(yawCmd * P.WHEELBASE / Math.max(speedRef, 4));
    const authority = clamp(speedRef / 2.5, 0, 1);
    const guidance = clamp(steerAngle / maxSteerAngle, -1, 1) * authority;
    assistSteer = guidance;
    if (Math.abs(rawSteer) < 0.06) {
      // Hands-off auto-centering: follow the centreline ahead; releasing the
      // steering key after a corner also lets the filter unwind the wheel.
      steerTarget = guidance * ASSIST.FREE_STEER_AUTHORITY;
    } else {
      // Manual steering always wins, but it is blended with a little track
      // guidance so small over-corrections do not snap the car around.
      steerTarget = clamp(
        rawSteer * (1 - ASSIST.RAW_STEER_BLEND) + guidance * ASSIST.RAW_STEER_BLEND,
        -1, 1,
      );
    }
  }
  car.assistSteer = assistSteer;
  const steerRaising = Math.abs(steerTarget) > Math.abs(car.steer) && steerTarget * car.steer >= 0;
  const steerAlpha = 1 - Math.exp(-dt / (steerRaising ? P.STEER_LP_RISE : P.STEER_LP_RETURN));
  car.steer += (steerTarget - car.steer) * steerAlpha;
  if (Math.abs(steerTarget - car.steer) < 0.0015) car.steer = steerTarget;
  const throttleTarget = clamp(inp.throttle || 0, 0, 1);
  car.throttle = moveToward(car.throttle, throttleTarget, (throttleTarget > car.throttle ? P.THROTTLE_RISE : P.THROTTLE_FALL) * dt);
  const brakeTarget = clamp(inp.brake || 0, 0, 1);
  car.brake = moveToward(car.brake, brakeTarget, (brakeTarget > car.brake ? P.BRAKE_RISE : P.BRAKE_FALL) * dt);
  car.steerVis = car.steer;

  if (car.recoverCooldown > 0) car.recoverCooldown = Math.max(0, car.recoverCooldown - dt);
  if (car.contactFlash > 0) car.contactFlash = Math.max(0, car.contactFlash - dt);

  const cosA = Math.cos(car.angle);
  const sinA = Math.sin(car.angle);
  let fx = cosA, fy = sinA;
  let rx = -fy, ry = fx;
  let vx = car.vx;
  let vy = car.vy;
  let vF = Math.max(0, vx * fx + vy * fy);
  let vL = vx * rx + vy * ry;
  let speed = Math.hypot(vx, vy);
  const surface = car.surface || P.SURFACE.track;
  const comp = COMPOUNDS[car.compound] || COMPOUNDS.medium;
  const surfGrip = surface.grip;
  const tg = tyreGrip(car);
  const effGrip = tg;

  // --- Tyre load, lock-up and wheelspin ---
  const lowSpeed = clamp(1 - speed / 46, 0, 1);
  const inCorner = vF > 2.5 ? 1 : 0;
  const rawSteerAbs = Math.abs(car.steer);
  const steerAtSpeed = rawSteerAbs * lowSpeed * inCorner;
  const brakeDemand = car.brake * (1 - car.throttle * 0.75);
  const absOn = car.isPlayer && !!assists.abs;
  const lockLoad = absOn ? 0 : smoothstep(0.58, 0.95, car.brake)
    * smoothstep(0.42, 0.9, rawSteerAbs)
    * clamp((speed - 9) / 28, 0, 1)
    * (car.isPlayer ? (car.tcs ? 0.72 : 1) : 0.3);
  const lockup = absOn ? 0 : clamp(lockLoad, 0, 1);
  const brakeEff = brakeDemand * (1 - 0.28 * lockup);

  const powerAccel = (P.ENGINE_POWER * (car.powerScale ?? 1)) / Math.max(vF, P.POWER_FLOOR);
  const rawDrive = powerAccel * car.throttle * (1 - 0.86 * car.brake);
  const tractionBase = P.LAUNCH_TRACTION * effGrip * surfGrip;
  let wheelspin = 0;
  let drive = rawDrive;
  const exitAssistOn = car.isPlayer && !!assists.exitAssist;
  const tractionAssist = car.tcs || exitAssistOn;
  if (car.throttle > 0.015) {
    const excess = Math.max(0, rawDrive / Math.max(1, tractionBase) - 1);
    if (tractionAssist) {
      drive = Math.min(rawDrive, tractionBase * (1 - 0.035 * steerAtSpeed));
      wheelspin = clamp(excess * 0.14 + steerAtSpeed * 0.05, 0, 0.18);
    } else {
      drive = Math.min(rawDrive, tractionBase * (1 - 0.21 * steerAtSpeed));
      wheelspin = clamp(excess * 0.8 + steerAtSpeed * 0.5, 0, 1);
      drive *= 1 - 0.22 * wheelspin;
    }
  }
  // Exit-assist: once the wheel starts to straighten under throttle, release a
  // little extra drive. It tapers out with steering angle and speed so it
  // helps the corner exit without becoming an artificial top-speed booster.
  let exitBoost = 0;
  if (exitAssistOn && car.throttle > 0.3 && vF < ASSIST.EXIT_MAX_SPEED) {
    const straightness = 1 - smoothstep(0.28, 0.86, rawSteerAbs);
    const exitRange = 1 - smoothstep(ASSIST.EXIT_MAX_SPEED * 0.62, ASSIST.EXIT_MAX_SPEED, vF);
    exitBoost = drive * ASSIST.EXIT_BOOST * straightness * exitRange;
    drive += exitBoost;
  }
  car.exitAssistActive = exitBoost > 0.05;
  car.wheelspin = wheelspin;
  car.lockup = lockup;
  car.wheelspinVisual += (wheelspin - car.wheelspinVisual) * Math.min(1, dt * 14);
  car.lockupVisual += (lockup - car.lockupVisual) * Math.min(1, dt * 14);

  // --- Tyre temperature ---
  const cornerTemp = clamp(rawSteerAbs * speed / 38, 0, 1.35) * 0.55 * inCorner;
  const tempLoad = clamp(car.brake * 0.65 + cornerTemp + wheelspin * 0.45, 0, 1.6);
  const targetTemp = speed < 2.5 ? 80 : 84 + 18 * tempLoad;
  car.tyreTemp += (targetTemp - car.tyreTemp) * Math.min(1, dt * 0.15);

  // --- Downforce / lateral grip budget ---
  const aeroLoss = 1 - 0.11 * (car.dirtyAir || 0);
  const latBase = effGrip * surfGrip * (P.GRIP_BASE + P.GRIP_AERO * speed * speed * aeroLoss);
  const latCap = latBase
    * (1 - 0.27 * lockup)
    * (1 - 0.21 * wheelspin)
    * (1 - 0.16 * brakeDemand);
  const brakeCap = effGrip * surfGrip * (P.BRAKE_BASE + P.BRAKE_AERO * speed * speed * aeroLoss);

  // --- Steering / yaw, limited by the available lateral grip ---
  const speedForSteer = clamp(speed / P.MAX_SPEED_REF, 0, 1);
  const maxSteerAngle = lerp(P.MAX_STEER, P.MIN_STEER, speedForSteer);
  const steerEff = car.steer * (1 - 0.36 * lockup);
  let yawRate = (vF / P.WHEELBASE) * Math.tan(steerEff * maxSteerAngle);
  if (vF > 0.01) {
    const yawMax = latCap / Math.max(vF, 2.6);
    yawRate = clamp(yawRate, -yawMax, yawMax);
  } else {
    yawRate = 0;
  }
  car.angle += yawRate * dt;
  fx = Math.cos(car.angle);
  fy = Math.sin(car.angle);
  rx = -fy;
  ry = fx;

  // Rotate velocity into the new body frame, then apply lateral friction.
  let vFnew = Math.max(0, vx * fx + vy * fy);
  let vLnew = vx * rx + vy * ry;
  const latStep = latCap * dt;
  vLnew -= clamp(vLnew, -latStep, latStep);
  const latAccelActual = (vx * rx + vy * ry - vLnew) / Math.max(dt, 1e-5);

  // --- Longitudinal forces ---
  const dragFactor = (car.drsOpen ? P.DRS_DRAG_FACTOR : 1)
    * (1 - P.SLIP_DRAG_FACTOR * clamp(car.slipstream || 0, 0, 1));
  const dragAccel = P.DRAG * dragFactor * vFnew * vFnew;
  const rollAccel = P.ROLLING + (surface.drag || 0) + (surface.quadDrag || 0) * vFnew * vFnew;
  const engineBrake = (1 - car.throttle) * (P.ENGINE_BRAKE_BASE + P.ENGINE_BRAKE_SPEED * vFnew);
  const brakeAccel = brakeEff * brakeCap;
  const aLong = drive - brakeAccel - dragAccel - rollAccel - engineBrake;
  let vFout = vFnew + aLong * dt;
  if (vFout < 0) vFout = 0;
  if (vFout < 0.25 && car.throttle < 0.05) vFout = 0;
  const vxOut = fx * vFout + rx * vLnew;
  const vyOut = fy * vFout + ry * vLnew;
  car.x += vxOut * dt;
  car.y += vyOut * dt;
  car.vx = vxOut;
  car.vy = vyOut;
  car.vF = vFout;
  car.vL = vLnew;
  speed = Math.hypot(vxOut, vyOut);
  car.speed = speed;
  car.longAccel = aLong;
  car.latAccel = latAccelActual;
  car.yawRate = yawRate;
  if (speed > (car.topSpeed || 0)) car.topSpeed = speed;

  // --- Tyre wear ---
  const loadSteer = clamp(rawSteerAbs * Math.min(1, speed / 28), 0, 1.3) * inCorner;
  const brakeWear = brakeEff * clamp(speed / 48, 0, 1);
  const heatFactor = car.tyreTemp > 112 ? 1.24 : 1;
  const offRoadFactor = surface.type === 'track' || surface.type === 'kerb' ? 1 : 1.35;
  const wearRate = P.WEAR_BASE
    + P.WEAR_STEER * loadSteer
    + P.WEAR_BRAKE * brakeWear
    + P.WEAR_WHEELSPIN * wheelspin
    + P.WEAR_LOCKUP * lockup;
  car.wear = clamp(car.wear + dt * comp.wearRate * wearRate * offRoadFactor * heatFactor, 0, 1);

  // --- Corner speed-reduction hint (assist, visual only) ---
  let brakeHint = false;
  if (car.isPlayer && assists.cornerHint && track) {
    const corner = track.cornerHint(car.s);
    if (corner && (corner.current || corner.distance < 300) && speed > 12) {
      const gScale = Math.sqrt(clamp(tg / 1.03, 0.72, 1.22));
      const decelCap = effGrip * surfGrip * (P.BRAKE_BASE + P.BRAKE_AERO * speed * speed)
        + P.DRAG * speed * speed + P.ROLLING;
      const baseThreshold = ASSIST.BRAKE_HINT_DECEL_FRACTION * decelCap;
      // While already lit, use a lower release threshold so grazing the limit
      // doesn't make the prompt flicker on and off every physics tick.
      const threshold = car.brakeHint ? baseThreshold * ASSIST.BRAKE_HINT_RELEASE : baseThreshold;
      const horizon = corner.current ? 130 : Math.min(250, corner.distance + 95);
      for (let d = 12; d <= horizon; d += 12) {
        const idx = (car.trackIdx + Math.round(d / track.step)) % track.n;
        const allowedV = track.baseSpeedProfile[idx] * gScale;
        if (allowedV >= speed) continue;
        const requiredDecel = (speed * speed - allowedV * allowedV) / (2 * d);
        if (requiredDecel > threshold) {
          brakeHint = true;
          break;
        }
      }
    }
  }
  if (brakeHint) {
    car.brakeHintTime = (car.brakeHintTime || 0) + dt;
  } else if (car.brakeHint && (car.brakeHintTime || 0) < ASSIST.BRAKE_HINT_MIN_HOLD) {
    brakeHint = true;
    car.brakeHintTime += dt;
  } else {
    car.brakeHintTime = 0;
  }
  car.brakeHint = brakeHint;

  // --- Gear / RPM display (automatic 8-speed) ---
  const gi = gearInfo(speed);
  car.gear = gi.gear;
  car.rpm = gi.rpm;
  return car;
}

/**
 * AI cars ride a constrained path model: their lateral target, throttle and
 * brake come from AIDriver, while race distance, aero, tyres and speed follow
 * the same physical laws as the player's car. This keeps the field robust
 * under wheel-to-wheel pressure without giving AI cars unrealistic grip.
 */
export function stepAiVehicle(car, dt, track) {
  const P = PHYS;
  const inp = car.input;
  car.brakeHint = false;
  car.brakeHintTime = 0;
  car.assistSteer = 0;
  const throttleTarget = clamp(inp.throttle || 0, 0, 1);
  car.throttle = moveToward(car.throttle, throttleTarget, (throttleTarget > car.throttle ? P.THROTTLE_RISE : P.THROTTLE_FALL) * dt);
  const brakeTarget = clamp(inp.brake || 0, 0, 1);
  car.brake = moveToward(car.brake, brakeTarget, (brakeTarget > car.brake ? P.BRAKE_RISE : P.BRAKE_FALL) * dt);
  if (car.recoverCooldown > 0) car.recoverCooldown = Math.max(0, car.recoverCooldown - dt);
  if (car.contactFlash > 0) car.contactFlash = Math.max(0, car.contactFlash - dt);

  let v = Math.max(0, car.vF || 0);
  const comp = COMPOUNDS[car.compound] || COMPOUNDS.medium;
  const grip = tyreGrip(car);
  const powerAccel = (P.ENGINE_POWER * (car.powerScale ?? 1)) / Math.max(v, P.POWER_FLOOR);
  const rawDrive = powerAccel * car.throttle * (1 - 0.86 * car.brake);
  const tractionBase = P.LAUNCH_TRACTION * grip;
  const drive = Math.min(rawDrive, tractionBase);
  const brakeCap = grip * (P.BRAKE_BASE + P.BRAKE_AERO * v * v);
  const dragFactor = (car.drsOpen ? P.DRS_DRAG_FACTOR : 1)
    * (1 - P.SLIP_DRAG_FACTOR * clamp(car.slipstream || 0, 0, 1));
  const dragAccel = P.DRAG * dragFactor * v * v;
  const engineBrake = (1 - car.throttle) * (P.ENGINE_BRAKE_BASE + P.ENGINE_BRAKE_SPEED * v);
  const aLong = drive - car.brake * brakeCap - dragAccel - P.ROLLING - engineBrake;
  let vNew = v + aLong * dt;
  if (vNew < 0) vNew = 0;
  if (vNew < 0.25 && car.throttle < 0.05) vNew = 0;

  const hwHere = track.halfWidthAt(car.s);
  const marginHere = Math.max(1.4, hwHere - 1.72);
  const targetOffset = clamp(car.aiTargetOffset ?? car.offset, -marginHere, marginHere);
  const prevOffset = car.offset;
  const maxLat = (v > 38 ? 4.5 : 4.0) * dt;
  car.offset = moveToward(car.offset, targetOffset, maxLat);
  const latSpeed = (car.offset - prevOffset) / Math.max(dt, 1e-5);

  const newS = mod(car.s + vNew * dt, track.length);
  const p = track.pointAt(newS, car.offset);
  car.x = p.x;
  car.y = p.y;
  const offDs = latSpeed / Math.max(vNew, 6);
  const newAngle = p.heading + Math.atan(offDs);
  car.yawRate = wrapAngle(newAngle - car.angle) / Math.max(dt, 1e-5);
  car.angle = newAngle;
  car.vx = p.tx * vNew + p.nx * latSpeed;
  car.vy = p.ty * vNew + p.ny * latSpeed;
  car.vF = vNew;
  car.vL = latSpeed;
  car.speed = Math.hypot(car.vx, car.vy);
  if (vNew > (car.topSpeed || 0)) car.topSpeed = vNew;
  const curvature = track.curvatureAt(newS);
  car.steer = clamp(Math.atan(P.WHEELBASE * curvature) + offDs * 1.3, -1, 1);
  car.steerVis = car.steer;
  car.longAccel = aLong;
  car.latAccel = curvature * vNew * vNew;
  car.wheelspin = 0;
  car.lockup = 0;
  car.wheelspinVisual *= Math.max(0, 1 - dt * 10);
  car.lockupVisual *= Math.max(0, 1 - dt * 10);

  // Keep the AI on the same wear / temperature scale as the player's tyres.
  const cornering = clamp(Math.abs(curvature) * vNew * vNew / 55, 0, 1.15);
  const loadSteer = cornering * 0.62;
  const brakeWear = car.brake * clamp(vNew / 48, 0, 1);
  const heatFactor = car.tyreTemp > 112 ? 1.24 : 1;
  const wearRate = P.WEAR_BASE + P.WEAR_STEER * loadSteer + P.WEAR_BRAKE * brakeWear;
  car.wear = clamp(car.wear + dt * comp.wearRate * wearRate * heatFactor, 0, 1);
  const tempLoad = clamp(car.brake * 0.65 + cornering * 0.34, 0, 1.6);
  const targetTemp = vNew < 2.5 ? 80 : 84 + 18 * tempLoad;
  car.tyreTemp += (targetTemp - car.tyreTemp) * Math.min(1, dt * 0.15);

  const gi = gearInfo(car.speed);
  car.gear = gi.gear;
  car.rpm = gi.rpm;
  // Prime localisation for the next Race.localize() call. car.s stays at the
  // previous value until localize() so lap-wrap detection remains exact.
  car.trackIdx = Math.floor(newS / track.step) % track.n;
  return car;
}

/**
 * Resolve two-circle capsule contacts between cars.
 * Returns an array of contact records; the caller emits race events and
 * re-localises the cars after we push them apart.
 */
export function resolveCarCollisions(cars, options = {}) {
  const contacts = [];
  const P = PHYS;
  const onlyWithPlayer = options.onlyWithPlayer !== false;
  const R = P.CAR_CAPSULE_RADIUS;
  const offset = P.CAR_CAPSULE_OFFSET;
  const minDist = R * 2;
  for (let a = 0; a < cars.length; a++) {
    const A = cars[a];
    for (let b = a + 1; b < cars.length; b++) {
      const B = cars[b];
      // AI cars settle their battles with driving logic and never grind to a
      // halt against each other. The player's car still collides with everyone.
      if (onlyWithPlayer && !(A.isPlayer || B.isPlayer)) continue;
      const dx0 = B.x - A.x;
      const dy0 = B.y - A.y;
      if (dx0 * dx0 + dy0 * dy0 > 8.2 * 8.2) continue;
      if ((A.recoverCooldown || 0) > 0 || (B.recoverCooldown || 0) > 0) continue;
      if (A.finished || B.finished) continue;
      const afx = Math.cos(A.angle) * offset, afy = Math.sin(A.angle) * offset;
      const bfx = Math.cos(B.angle) * offset, bfy = Math.sin(B.angle) * offset;
      const aCenters = [[A.x + afx, A.y + afy], [A.x - afx, A.y - afy]];
      const bCenters = [[B.x + bfx, B.y + bfy], [B.x - bfx, B.y - bfy]];
      let bestOverlap = 0;
      let bestNx = 0, bestNy = 0;
      for (const ac of aCenters) {
        for (const bc of bCenters) {
          let nx = bc[0] - ac[0];
          let ny = bc[1] - ac[1];
          let dist = Math.hypot(nx, ny);
          if (dist < 1e-5) {
            nx = Math.cos(B.angle);
            ny = Math.sin(B.angle);
            dist = 0;
          } else {
            nx /= dist;
            ny /= dist;
          }
          const overlap = minDist - dist;
          if (overlap > bestOverlap) {
            bestOverlap = overlap;
            bestNx = nx;
            bestNy = ny;
          }
        }
      }
      if (bestOverlap <= 0.002) continue;
      const push = (bestOverlap + 0.012) * 0.5;
      A.x -= bestNx * push;
      A.y -= bestNy * push;
      B.x += bestNx * push;
      B.y += bestNy * push;
      const rvx = B.vx - A.vx;
      const rvy = B.vy - A.vy;
      const relN = rvx * bestNx + rvy * bestNy;
      let strength = bestOverlap;
      if (relN < 0) {
        const j = -(1 + 0.16) * relN * 0.5;
        A.vx -= bestNx * j;
        A.vy -= bestNy * j;
        B.vx += bestNx * j;
        B.vy += bestNy * j;
        A.vx *= 0.965; A.vy *= 0.965;
        B.vx *= 0.965; B.vy *= 0.965;
        strength = Math.max(strength, -relN * 0.12 + bestOverlap * 0.4);
      }
      A.contactFlash = Math.max(A.contactFlash || 0, 0.35);
      B.contactFlash = Math.max(B.contactFlash || 0, 0.35);
      A.lastContactWith = B.id;
      B.lastContactWith = A.id;
      A.wallHit = Math.max(A.wallHit || 0, clamp(strength * 0.45, 0.12, 0.75));
      B.wallHit = Math.max(B.wallHit || 0, clamp(strength * 0.45, 0.12, 0.75));
      A.speed = Math.hypot(A.vx, A.vy);
      B.speed = Math.hypot(B.vx, B.vy);
      contacts.push({
        aId: A.id,
        bId: B.id,
        aIsPlayer: A.isPlayer,
        bIsPlayer: B.isPlayer,
        x: (A.x + B.x) * 0.5,
        y: (A.y + B.y) * 0.5,
        strength: clamp(strength, 0, 1.5),
      });
    }
  }
  return contacts;
}
