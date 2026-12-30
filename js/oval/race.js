// Oval Racing: standalone fixed-step race rules for the banked speedway.
// Nothing in this module is imported by the F1 Race, Track or AIDriver.
//
// The cars are still represented by the shared Car data/visual model, but the
// oval uses a lane-assist racing model: the driver manages throttle, brake and
// lane, while automatic steering follows the banked oval. This keeps the
// keyboard controls deliberately simple, as requested for this mode.

import { DIFFICULTIES, PHYS, clamp, mod } from '../config.js?rev=20261230b';
import { createCar, gearInfo, moveToward } from '../physics.js?rev=20261230b';
import { OvalAIDriver } from './ai.js?rev=20261230b';
import { OVAL, OVAL_DRIVERS } from './config.js?rev=20261230b';

const MAX_EVENTS = 120;

function wrapSigned(delta, length) {
  let d = delta % length;
  if (d > length / 2) d -= length;
  if (d <= -length / 2) d += length;
  return d;
}

export class OvalRace {
  constructor(track, options = {}) {
    this.mode = 'oval';
    this.track = track;
    this.options = options;
    this.difficultyId = options.difficultyId || 'rookie';
    this.difficulty = DIFFICULTIES[this.difficultyId] || DIFFICULTIES.rookie;
    this.laps = clamp(Math.round(options.laps || 8), 1, 99);
    this.compound = 'medium';
    this.settings = options.settings || {};
    this.autopilot = !!options.autopilot;
    this.time = 0;
    this.started = false;
    this.finished = false;
    this.countdownTime = 0;
    this.countdownLights = 0;
    this.goTime = null;
    this.goBannerFor = OVAL.goBannerFor;
    this.events = [];
    this.nextEventId = 1;
    this.cars = [];
    this.carById = new Map();
    this.finishOrder = [];
    this.fastestLap = null;
    this.fastestLapCarId = null;
    this.fastestLapTime = Infinity;
    this.totalDistance = this.laps * track.length;
    this.player = null;
    this.aiControllers = new Map();
    this.previousPlayerPosition = 1;
    this.playerPositionChanges = 0;
    this.overtakes = 0;
    this.contactLastTime = new Map();
    this._createField();
    this.standings = this._computeStandings(true);
    this.previousPlayerPosition = this.player.position;
    this.playerAnnouncedPosition = this.player.position;
    this._pendingPosition = null;
    this._pendingPositionSince = 0;
    this._lastOvertakeEventAt = -10;
  }

  _createField() {
    const track = this.track;
    const L = track.length;
    this.cars = OVAL_DRIVERS.map((driver, index) => {
      const car = createCar(driver, {
        difficulty: this.difficulty,
        compound: 'medium',
        gridPosition: index,
      });
      car.index = index;
      const row = Math.floor(index / 3);
      const col = index % 3;
      const s = L - 14 - row * 7.3 - (col === 1 ? 2.3 : 0);
      const offset = track.laneCenters[col];
      const p = track.pointAt(s, offset);
      car.s = s; car.prevS = s; car.laneTarget = offset; car.offset = offset; car.absOffset = Math.abs(offset);
      car.x = p.x; car.y = p.y; car.angle = p.heading; car.trackIdx = Math.round(s / track.step) % track.n;
      car.limitOffset = track.halfWidth - 0.9; car.roadHalfWidth = track.halfWidth;
      car.surface = track.surfaceInfo(car.trackIdx, offset);
      car.lap = -1;
      car.raceDist = car.lap * L + s;
      car.gridS = s; car.gridOffset = offset; car.gridPosition = index + 1;
      car.position = index + 1;
      car.lapStartTime = 0;
      car.lapTimes = []; car.lastLap = null; car.bestLap = null;
      car.finished = false; car.finishTime = null; car.finishPosition = null;
      car.speed = 0; car.vF = 0; car.vL = 0; car.vx = 0; car.vy = 0;
      // Draw pace from the same driver/difficulty data as the shared car
      // model, compressed into a tight pack. Sheer pace alone is never enough:
      // drafting and slingshots decide the order.
      const rawPace = driver.pace * (this.difficulty.paceScale ?? 0.978);
      car.ovalPace = car.isPlayer ? 1.0 : clamp(1 + (rawPace - 0.962) * 0.25 + 0.022, 0.99, 1.04);
      // Oval-only state. The renderer ignores / does not need most of these.
      car.draftCharge = 0; car.draftStrength = 0; car.slipstream = 0;
      car.slipAheadId = null; car.slipGap = 0; car.sideDraft = 0; car.sideDraftPartner = null;
      car.slingshotTime = 0; car.slingshotCooldown = 0; car.slingshotReady = false;
      car.slingshotsUsed = 0; car.lastSlingshotLane = null; car.slingshotFromLane = null;
      car.aiTargetOffset = offset; car.stuckTime = 0; car.recoverCooldown = 0;
      car.drsOpen = false; car.drsEligible = false; car.detectedThisLap = false;
      car.wear = 0; car.tyreTemp = 82;
      car.renderY = track.elevationAt(s, offset) + 0.012;
      car.bankRoll = -track.bankAt(s) * (track.outsideSign || 1);
      car.topSpeed = 0;
      car.overtakeCount = 0;
      if (!car.isPlayer || this.autopilot) {
        const ai = new OvalAIDriver(car, track, this.difficulty, this);
        car.ai = ai;
        this.aiControllers.set(car.id, ai);
      }
      this.carById.set(car.id, car);
      if (car.isPlayer) this.player = car;
      return car;
    });
  }

  emit(type, payload = {}) {
    const ev = { id: this.nextEventId++, type, t: this.time, ...payload };
    this.events.push(ev);
    if (this.events.length > MAX_EVENTS) this.events.splice(0, this.events.length - MAX_EVENTS);
    return ev;
  }

  drainEvents() {
    const out = this.events;
    this.events = [];
    return out;
  }

  updateCountdown(dt) {
    if (this.started) {
      this.countdownTime += dt;
      return { lights: 0, go: true, justGo: false };
    }
    this.countdownTime += dt;
    const t = this.countdownTime;
    let lights = 0;
    for (const at of OVAL.startLightsAt) if (t >= at) lights++;
    if (t >= OVAL.lightsOutAt) {
      this.started = true;
      this.goTime = t;
      this.countdownLights = 0;
      this.time = 0;
      this.previousPlayerPosition = this.player.position;
      this.playerAnnouncedPosition = this.player.position;
      this._pendingPosition = null;
      this.emit('go');
      return { lights: 0, go: true, justGo: true, t };
    }
    this.countdownLights = lights;
    return { lights, go: false, justGo: false, t };
  }

  startNow() {
    this.countdownTime = OVAL.lightsOutAt;
    this.countdownLights = 0;
    this.started = true;
    this.goTime = OVAL.lightsOutAt;
    this.time = 0;
    this.previousPlayerPosition = this.player.position;
    this.playerAnnouncedPosition = this.player.position;
    this._pendingPosition = null;
    return this;
  }

  get displayLap() { return clamp(this.player.lap + 1, 1, this.laps); }
  get completedLaps() { return clamp(this.player.lap, 0, this.laps); }

  /**
   * Read and update drafting wakes and side-draft interference. The wake is a
   * time-accumulated resource: sit in a lane wake to charge it, lose it when
   * you pull out of line, and spend it on a slingshot.
   */
  _updateAero(dt) {
    const cars = this.cars;
    const L = this.track.length;
    for (const car of cars) {
      car.draftStrength = 0; car.slipstream = 0; car.slipAheadId = null; car.slipGap = 0;
      car.sideDraft = 0; car.sideDraftPartner = null;
      car.trafficAheadId = null; car.trafficGap = 0;
    }
    for (const follower of cars) {
      let trafficLeader = null;
      for (const other of cars) {
        if (other === follower) continue;
        const gap = mod(other.s - follower.s, L);
        if (gap > 2 && gap <= 52 && (!trafficLeader || gap < follower.trafficGap)) {
          trafficLeader = other; follower.trafficGap = gap;
        }
      }
      follower.trafficAheadId = trafficLeader ? trafficLeader.id : null;
      if (!trafficLeader) follower.trafficGap = 0;
      let bestStrength = 0;
      let bestGap = 0;
      let bestLeader = null;
      for (const leader of cars) {
        if (leader === follower) continue;
        const gap = mod(leader.s - follower.s, L);
        if (gap < OVAL.draftMinGap || gap > OVAL.draftMaxGap) continue;
        const latDiff = Math.abs(leader.offset - follower.offset);
        if (latDiff > 5.0) continue;
        // Wake spreads across a lane: following one groove over gets a partial
        // tow, which keeps three-wide packs together instead of stranding cars
        // that happen to be one lane off-axis.
        const align = clamp(1 - (latDiff - 0.65) / 6.5, 0, 1);
        const close = clamp(1 - (gap - 3) / 86, 0, 1);
        const strength = align * close * (0.62 + 0.38 * clamp(follower.speed / 70, 0, 1));
        if (strength > bestStrength) {
          bestStrength = strength; bestGap = gap; bestLeader = leader;
        }
      }
      follower.draftStrength = clamp(bestStrength, 0, 1);
      follower.slipstream = follower.draftStrength;
      follower.slipGap = bestGap;
      follower.slipAheadId = bestLeader ? bestLeader.id : null;
      // Side draft: alongside, not directly behind. It works both ways and
      // is strongest when the two bodies are close in the next lane.
      let bestSide = 0;
      let sidePartner = null;
      for (const other of cars) {
        if (other === follower) continue;
        const ds = wrapSigned(other.s - follower.s, L);
        if (Math.abs(ds) > 7.2) continue;
        const lat = Math.abs(other.offset - follower.offset);
        if (lat < 1.55 || lat > 4.85) continue;
        const close = clamp(1 - Math.abs(ds) / 7.2, 0, 1);
        const strength = clamp(1 - (lat - 1.75) / 3.25, 0, 1) * close;
        if (strength > bestSide) { bestSide = strength; sidePartner = other; }
      }
      follower.sideDraft = clamp(bestSide, 0, 1);
      follower.sideDraftPartner = sidePartner ? sidePartner.id : null;
    }
    for (const car of cars) {
      const wasReady = car.draftCharge >= OVAL.draftReadyAt;
      const charging = car.draftStrength > 0.04 && car.sideDraft < 0.62 && car.speed > 20;
      if (charging) {
        const rate = (0.145 + 0.34 * car.draftStrength) * (1 - 0.55 * car.sideDraft);
        car.draftCharge = clamp(car.draftCharge + rate * dt, 0, 1);
      } else if (car.draftCharge > 0) {
        car.draftCharge = Math.max(0, car.draftCharge - 0.072 * dt);
      }
      const ready = car.draftCharge >= OVAL.draftReadyAt && !!car.trafficAheadId && car.trafficGap <= 42
        && car.slingshotTime <= 0 && car.slingshotCooldown <= 0 && !car.finished;
      if (car.isPlayer && ready && !wasReady && !car._slingshotReadyAnnounced) {
        car._slingshotReadyAnnounced = true;
        this.emit('slingshot-ready');
      }
      if (!ready && car.draftCharge < OVAL.draftReadyAt * 0.8) car._slingshotReadyAnnounced = false;
      car.slingshotReady = ready;
    }
  }

  _placeCar(car) {
    const p = this.track.pointAt(car.s, car.offset);
    car.x = p.x; car.y = p.y; car.trackIdx = Math.round(mod(car.s, this.track.length) / this.track.step) % this.track.n;
    car.surface = this.track.surfaceInfo(car.trackIdx, car.offset);
    car.renderY = this.track.elevationAt(car.s, car.offset) + 0.012;
    car.bankRoll = -this.track.bankAt(car.s) * (this.track.outsideSign || 1);
    void p;
  }

  _stepVehicle(car, dt) {
    const track = this.track;
    const P = PHYS;
    const inp = car.input;
    car.throttle = moveToward(car.throttle, clamp(inp.throttle || 0, 0, 1), dt * 7.0);
    car.brake = moveToward(car.brake, clamp(inp.brake || 0, 0, 1), dt * 13.0);
    const v = car.speed;
    const idx = Math.floor(mod(car.s, track.length) / track.step) % track.n;
    const bankN = track.bankNorm[idx];
    const kNow = Math.abs(track.curvature[idx]);
    const draft = clamp(car.draftStrength, 0, 1);
    const side = clamp(car.sideDraft, 0, 1);
    const active = car.slingshotTime > 0;
    const dragFactor = (1 - 0.32 * draft * (1 - 0.5 * side))
      * (1 + 0.13 * side)
      * (active ? 0.95 : 1);
    const engine = (P.ENGINE_POWER * car.ovalPace * OVAL.enginePowerScale * (1 + (car.packAssist || 0)) / Math.max(v, P.POWER_FLOOR)) * car.throttle * (1 - 0.86 * car.brake);
    const drive = Math.min(engine * (active ? 1.18 : 1), P.LAUNCH_TRACTION * 1.04);
    const brakeCap = P.BRAKE_BASE + P.BRAKE_AERO * v * v;
    const dragAccel = P.DRAG * dragFactor * v * v;
    const engineBrake = (1 - car.throttle) * (P.ENGINE_BRAKE_BASE + P.ENGINE_BRAKE_SPEED * v);
    let aLong = drive - car.brake * brakeCap - dragAccel - P.ROLLING - engineBrake;
    let nv = Math.max(0, v + aLong * dt);

    // Banked oval cornering limit. Going in too hot scrubs speed (understeer
    // scrub) and is a little worse when side-drafting or running high).
    const kAhead = Math.abs(track.curvatureAt(car.s + nv * dt));
    const bankAhead = track.bankNormalizedAt(car.s + nv * dt);
    const latLimit = (OVAL.latLimitFlat + (OVAL.latLimitBanked - OVAL.latLimitFlat) * bankAhead)
      * (1 - 0.055 * side) * (1 - 0.012 * Math.max(0, car.offset));
    const demand = nv * nv * kAhead;
    if (demand > latLimit) {
      const excess = demand - latLimit;
      const scrub = Math.min(42, excess * 0.82);
      nv = Math.max(0, nv - scrub * dt);
      aLong -= scrub;
    }
    car.speed = nv;

    // Lane auto-steer: keyboard A/D shifts the lane target, never the wheel.
    const laneLimit = OVAL.laneLimit;
    const target = clamp(car.laneTarget ?? car.offset, -laneLimit, laneLimit);
    const prevOffset = car.offset;
    car.offset = moveToward(car.offset, target, 4.15 * dt);
    const latSpeed = (car.offset - prevOffset) / Math.max(dt, 1e-5);
    const prevS = car.s;
    const newS = mod(prevS + nv * dt, track.length);
    if (prevS > track.length * 0.72 && newS < track.length * 0.28) car._ovalWrap = 'forward';
    else if (prevS < track.length * 0.28 && newS > track.length * 0.72) car._ovalWrap = 'backward';
    car.s = newS;
    const p = track.pointAt(newS, car.offset);
    car.x = p.x; car.y = p.y;
    car.trackIdx = Math.round(newS / track.step) % track.n;
    const offDs = latSpeed / Math.max(nv, 6);
    const oldAngle = car.angle;
    car.angle = p.heading + Math.atan(offDs);
    car.vx = p.tx * nv + p.nx * latSpeed;
    car.vy = p.ty * nv + p.ny * latSpeed;
    car.vF = nv; car.vL = latSpeed; car.speed = Math.hypot(car.vx, car.vy);
    car.steer = clamp(Math.atan(P.WHEELBASE * kNow) * Math.sign(track.curvature[idx] || 0) + offDs * 1.3, -1, 1);
    car.steerVis = car.steer;
    car.yawRate = Math.atan2(Math.sin(car.angle - oldAngle), Math.cos(car.angle - oldAngle)) / Math.max(dt, 1e-5);
    car.longAccel = aLong;
    car.latAccel = track.curvature[idx] * nv * nv;
    car.wheelspin = 0; car.lockup = 0;
    car.wheelspinVisual *= Math.max(0, 1 - dt * 10);
    car.lockupVisual *= Math.max(0, 1 - dt * 10);
    car.contactFlash = Math.max(0, (car.contactFlash || 0) - dt);
    car.wallHit = Math.max(0, (car.wallHit || 0) - dt);
    if (nv > (car.topSpeed || 0)) car.topSpeed = nv;
    const gi = gearInfo(car.speed);
    car.gear = gi.gear; car.rpm = gi.rpm;
    car.surface = track.surfaceInfo(car.trackIdx, car.offset);
    car.renderY = track.elevationAt(newS, car.offset) + 0.012;
    car.bankRoll = -track.bankAt(newS) * (track.outsideSign || 1);
    void kNow;

    // Timers happen in the same tick as the boost was requested.
    if (car.slingshotTime > 0) {
      car.slingshotTime = Math.max(0, car.slingshotTime - dt);
      if (car.slingshotTime === 0 && car.isPlayer) this.emit('slingshot-end');
    }
    if (car.slingshotCooldown > 0) car.slingshotCooldown = Math.max(0, car.slingshotCooldown - dt);
    if (car.recoverCooldown > 0) car.recoverCooldown = Math.max(0, car.recoverCooldown - dt);
  }

  _handleWrap(car) {
    const wrap = car._ovalWrap;
    car._ovalWrap = null;
    const L = this.track.length;
    if (wrap === 'forward') {
      car.lap += 1;
      if (!car.finished && car.lap >= 1) this._recordLap(car);
      if (!car.finished && car.lap >= this.laps) {
        car.finished = true; car.finishTime = this.time; car.finishPosition = 0;
        this.finishOrder.push(car.id);
        if (car.isPlayer) this.emit('finish', { position: car.position, time: this.time });
        else this.emit('ai-finish', { carId: car.id, carCode: car.code, time: this.time });
      } else if (car.isPlayer && !car.finished && car.lap === this.laps - 1 && this.laps > 1) {
        this.emit('final-lap');
      }
    } else if (wrap === 'backward') {
      car.lap -= 1;
    }
    car.raceDist = car.lap * L + car.s;
  }

  _recordLap(car) {
    const lapTime = this.time - car.lapStartTime;
    car.lastLap = lapTime;
    car.lapTimes.push(lapTime);
    const isPersonalBest = car.bestLap == null || lapTime < car.bestLap;
    if (isPersonalBest) car.bestLap = lapTime;
    car.lapStartTime = this.time;
    const isFastest = lapTime < this.fastestLapTime;
    if (isFastest) {
      this.fastestLapTime = lapTime; this.fastestLap = lapTime; this.fastestLapCarId = car.id;
    }
    if (car.isPlayer) {
      this.emit('lap-complete', {
        carId: car.id, lap: car.lap, time: lapTime, personalBest: isPersonalBest, fastest: isFastest,
      });
    }
  }

  _resolveContacts() {
    const cars = this.cars;
    const L = this.track.length;
    for (let i = 0; i < cars.length; i++) {
      for (let j = i + 1; j < cars.length; j++) {
        const A = cars[i]; const B = cars[j];
        if (A.finished || B.finished) continue;
        if ((A.recoverCooldown || 0) > 0.01 || (B.recoverCooldown || 0) > 0.01) continue;
        const ds = wrapSigned(B.s - A.s, L);
        const dl = B.offset - A.offset;
        if (Math.abs(ds) > 4.15 || Math.abs(dl) > 1.95) continue;
        if (A.speed < 1 && B.speed < 1) continue;
        const dir = Math.abs(dl) > 0.035 ? Math.sign(dl) : ((i + j) % 2 ? 1 : -1);
        // Keep contact physical but not explosive: a lateral shove of a few
        // centimetres per tick separates the cars over a fraction of a second
        // instead of flicking a touched car across the lane.
        const push = Math.min(0.05, (1.95 - Math.abs(dl)) * 0.16 + 0.008);
        A.offset -= dir * push; B.offset += dir * push;
        // After rubbing, AI cars aim apart into their nearest free lane for a
        // moment. Without this both would pull back to the same lane target,
        // making prolonged door-to-door contact instead of a pack fight.
        if (A.ai) {
          A.laneTarget = clamp((A.laneTarget ?? A.offset) - dir * 2.75, -OVAL.laneLimit, OVAL.laneLimit);
          A._avoidUntil = this.time + 0.55;
        }
        if (B.ai) {
          B.laneTarget = clamp((B.laneTarget ?? B.offset) + dir * 2.75, -OVAL.laneLimit, OVAL.laneLimit);
          B._avoidUntil = this.time + 0.55;
        }
        // Wheel-to-wheel contact slows both a touch and transfers momentum
        // from the overtaking car to the car being hit.
        const rear = ds >= 0 ? A : B;
        const front = ds >= 0 ? B : A;
        let strength = push * 2.4 + 0.06;
        if (rear.speed > front.speed) {
          const closing = rear.speed - front.speed;
          // Bump-draft / push: apply a gentle deceleration over time, not an
          // instant velocity chop on every 120 Hz tick. The touched car gets
          // a small forward nudge and the attacker stays tucked in, ready to
          // keep attacking instead of being flung back into the pack.
          const transfer = Math.min(closing * 0.40, 2.4);
          rear.speed = Math.max(0, rear.speed - transfer * PHYS.DT * 0.35);
          front.speed += transfer * PHYS.DT * 0.25;
          strength += clamp(closing * 0.08, 0, 0.5);
        }
        A.vF = A.speed; B.vF = B.speed;
        A.contactFlash = B.contactFlash = Math.max(A.contactFlash || 0, 0.35);
        A.lastContactWith = B.id; B.lastContactWith = A.id;
        A.wallHit = Math.max(A.wallHit || 0, clamp(strength * 0.4, 0.1, 0.6));
        B.wallHit = Math.max(B.wallHit || 0, clamp(strength * 0.4, 0.1, 0.6));
        this._placeCar(A); this._placeCar(B);
        // emit only when the player is involved, to keep the message feed
        // and audio focused on the player's race.
        if (A.isPlayer || B.isPlayer) {
          const pairKey = A.id < B.id ? `${A.id}|${B.id}` : `${B.id}|${A.id}`;
          const last = this.contactLastTime.get(pairKey) ?? -10;
          if (this.time - last >= 0.85) {
            this.contactLastTime.set(pairKey, this.time);
            const other = A.isPlayer ? B : A;
            this.emit('collision', {
              involvesPlayer: true, otherCode: other.code, otherId: other.id,
              strength: clamp(strength, 0.06, 0.9), x: (A.x + B.x) / 2, y: (A.y + B.y) / 2,
            });
          }
        }
      }
    }
  }

  _enforceBarriers() {
    const lim = this.track.halfWidth - 0.95;
    for (const car of this.cars) {
      if (Math.abs(car.offset) <= lim) continue;
      const sign = Math.sign(car.offset);
      const hit = clamp((Math.abs(car.offset) - lim) * 0.8 + 0.08, 0.08, 0.6);
      car.offset = sign * lim;
      car.speed = Math.max(0, car.speed * (1 - clamp(hit * 0.35, 0.05, 0.22)));
      car.vF = car.speed;
      car.laneTarget = sign * Math.min(OVAL.laneLimit, Math.abs(car.laneTarget ?? car.offset));
      car.wallHit = Math.max(car.wallHit || 0, hit);
      this._placeCar(car);
      if (car.isPlayer && this.time - (car._lastWallEventAt ?? -10) > 0.8) {
        car._lastWallEventAt = this.time;
        this.emit('wall-hit', { strength: hit });
      }
    }
  }

  _autoRecover() {
    if (!this.started) return;
    for (const car of this.cars) {
      if (car.finished) continue;
      if (car.speed < 2.2) car.stuckTime = (car.stuckTime || 0) + PHYS.DT;
      else car.stuckTime = 0;
      if (car.isPlayer && !this.autopilot) continue;
      if (car.stuckTime > 2.2 && this.time > 1.2) this.recoverCar(car);
    }
  }

  _computeStandings(assign = true) {
    const arr = [...this.cars];
    arr.sort((a, b) => {
      if (a.finished && b.finished) {
        const dt = (a.finishTime ?? Infinity) - (b.finishTime ?? Infinity);
        if (Math.abs(dt) > 1e-9) return dt;
      } else if (a.finished !== b.finished) {
        return a.finished ? -1 : 1;
      }
      const dd = b.raceDist - a.raceDist;
      if (Math.abs(dd) > 1e-6) return dd;
      return a.gridIndex - b.gridIndex;
    });
    if (assign) arr.forEach((car, i) => { car.position = i + 1; });
    return arr;
  }

  _updateStandings() {
    this.standings = this._computeStandings(true);
    const now = this.player.position;
    // On a pack oval P6 and P7 can swap by centimetres several times a second.
    // Announce only a position that has held for 0.75 s, so the message feed
    // reflects genuine pack moves rather than sorting noise.
    if (this.started) {
      if (now === this.playerAnnouncedPosition) {
        this._pendingPosition = null;
      } else {
        if (this._pendingPosition !== now) {
          this._pendingPosition = now;
          this._pendingPositionSince = this.time;
        }
        if (this.time - this._pendingPositionSince >= 0.75
          && this.time - this._lastOvertakeEventAt >= 0.5) {
          const before = this.playerAnnouncedPosition;
          this.playerAnnouncedPosition = now;
          this.overtakes += 1;
          this.playerPositionChanges += 1;
          this._lastOvertakeEventAt = this.time;
          this._pendingPosition = null;
          this.emit('overtake', { gained: now < before, from: before, to: now });
        }
      }
    }
    this.previousPlayerPosition = now;
  }

  /**
   * Activate the Shift slingshot. Requires an active wake, a charged meter
   * and a clear cooldown. AI drivers additionally pick a free adjacent lane;
   * a human player keeps full control of the lane target and pulls out with
   * A/D — Shift only spends the wake and starts the boost.
   */
  requestSlingshot(car) {
    if (!this.started || this.finished || !car || car.finished) return { ok: false, reason: 'inactive' };
    if (car.slingshotTime > 0) return { ok: false, reason: 'active' };
    if (car.slingshotCooldown > 0) return { ok: false, reason: 'cooldown' };
    if (car.draftCharge < OVAL.draftReadyAt || !car.trafficAheadId || car.trafficGap > 42) return { ok: false, reason: 'no-wake' };
    const track = this.track;
    const currentLane = track.laneCenters.reduce((best, lane) =>
      Math.abs(lane - (car.laneTarget ?? 0)) < Math.abs(best - (car.laneTarget ?? 0)) ? lane : best, track.laneCenters[0]);
    let bestLane = null; let bestScore = -Infinity;
    const humanDriver = car.isPlayer && !this.autopilot;
    if (!humanDriver) {
      for (const lane of track.laneCenters) {
        if (Math.abs(lane - currentLane) < 1.1) continue;
      let clearance = 30;
        for (const other of this.cars) {
          if (other === car) continue;
          const inLane = Math.abs(other.offset - lane) <= 2.3;
          const aimingForLane = Math.abs((other.laneTarget ?? other.offset) - lane) <= 2.3;
          if (!inLane && !aimingForLane) continue;
          const ds = wrapSigned(other.s - car.s, track.length);
          if (ds > -6.5 && ds < 12.5) clearance = Math.min(clearance, Math.abs(ds));
        }
        if (clearance < 3.3) continue;
        // favour the low line when both adjacent lanes are open
        const score = clearance + (lane < currentLane ? 0.5 : 0) - (Math.abs(lane - currentLane) > 5 ? 0.4 : 0);
        if (score > bestScore) { bestScore = score; bestLane = lane; }
      }
      if (bestLane == null) return { ok: false, reason: 'no-lane' };
    }
    car.draftCharge = Math.max(0, car.draftCharge - 0.30);
    car.slingshotTime = OVAL.slingshotDuration;
    car.slingshotCooldown = OVAL.slingshotCooldown;
    car.slingshotReady = false;
    car.slingshotFromLane = currentLane;
    car.slingshotsUsed = (car.slingshotsUsed || 0) + 1;
    if (bestLane != null) {
      car.lastSlingshotLane = bestLane;
      car.laneTarget = bestLane;
      car.aiTargetOffset = bestLane;
    } else {
      car.lastSlingshotLane = null;
    }
    const laneName = bestLane != null ? this.track.laneName(bestLane) : null;
    if (car.isPlayer) this.emit('slingshot-open', bestLane != null ? { lane: bestLane, laneName } : {});
    return { ok: true, lane: bestLane, laneName };
  }

  recoverCar(car) {
    if (!car) return;
    const wasPlayer = car.isPlayer;
    const L = this.track.length;
    // Place the car in the nearest lane at its current point on the lap.
    let lane = this.track.laneCenters[0];
    for (const l of this.track.laneCenters) if (Math.abs(l - car.offset) < Math.abs(lane - car.offset)) lane = l;
    car.laneTarget = lane; car.offset = lane;
    car.speed = Math.min(24, Math.max(12, car.speed * 0.25));
    car.vF = car.speed; car.vL = 0;
    car.angle = this.track.pointAt(car.s, lane).heading;
    car.slingshotTime = 0; car.slingshotCooldown = 0; car.draftCharge = 0;
    car.draftStrength = 0; car.sideDraft = 0; car.slipAheadId = null;
    car.slingshotReady = false; car.stuckTime = 0; car.recoverCooldown = 1.1;
    car.recoveryCount = (car.recoveryCount || 0) + 1;
    car.raceDist = car.lap * L + car.s;
    car.input.throttle = 0; car.input.brake = 0;
    car.throttle = 0; car.brake = 0;
    this._placeCar(car);
    if (wasPlayer) this.emit('recover');
  }

  step(dt, playerInputs) {
    if (!this.started || this.finished || dt <= 0) return;
    this.time += dt;
    const player = this.player;
    if (playerInputs) {
      player.input.throttle = clamp(playerInputs.throttle || 0, 0, 1);
      player.input.brake = clamp(playerInputs.brake || 0, 0, 1);
      player.input.steer = clamp(playerInputs.steer || 0, -1, 1);
    } else if (!player.ai) {
      player.input.throttle = 0; player.input.brake = 0; player.input.steer = 0;
    }
    // AI decisions (including the autopilot driver of the player's car).
    for (const car of this.cars) {
      if (car.isPlayer && !this.autopilot) continue;
      const ctrl = this.aiControllers.get(car.id);
      if (!ctrl) continue;
      const decision = ctrl.update(car, this, dt);
      if (decision.wantsSlingshot) this.requestSlingshot(car);
    }
    // Oval pack assist for AI: when a car has lost the tow and fallen well
    // behind the lead group, its engine is allowed a little extra pace to
    // rejoin the pack. This is only for AI drivers; the human keeps exactly
    // the same physical model all race. It prevents one bad lane choice from
    // turning a pack race into a time trial.
    const leader = this.standings[0];
    for (const car of this.cars) {
      if (!car.ai || !leader) { car.packAssist = 0; continue; }
      const gapToLead = Math.max(0, leader.raceDist - car.raceDist);
      car.packAssist = car.finished ? 0 : clamp((gapToLead - 12) / 45, 0, 1) * 0.28;
    }
    // Player lane choice: hold A/D to slide the lane target; the car follows
    // automatically, so there is no fine steering to learn.
    if (!this.autopilot) {
      const laneInput = clamp(player.input.steer || 0, -1, 1);
      if (Math.abs(laneInput) > 0.02) {
        player.laneTarget = clamp((player.laneTarget ?? 0) + laneInput * 4.0 * dt, -OVAL.laneLimit, OVAL.laneLimit);
      }
    }
    this._updateAero(dt);
    for (const car of this.cars) this._stepVehicle(car, dt);
    this._resolveContacts();
    this._enforceBarriers();
    for (const car of this.cars) this._handleWrap(car);
    this._autoRecover();
    this._updateStandings();
    if (this.player.finished) this.finished = true;
  }

  getResults() {
    const order = this.standings.length ? this.standings : this._computeStandings(false);
    const L = this.track.length;
    const rows = [];
    let winnerTime = null;
    let prevUnfinished = null;
    for (let i = 0; i < order.length; i++) {
      const car = order[i];
      let time = car.finishTime;
      let estimated = false;
      if (time == null) {
        const remain = Math.max(0, this.totalDistance - car.raceDist);
        if (prevUnfinished) {
          const closing = Math.max(0, remain - prevUnfinished.remain);
          const dt = closing / Math.max((prevUnfinished.speed + car.vF) * 0.5, 28);
          time = prevUnfinished.time + Math.max(0.02, dt);
        } else {
          time = this.time + remain / Math.max(car.vF, 30) + remain * 0.0006;
        }
        prevUnfinished = { time, remain, speed: car.vF };
        estimated = true;
      } else prevUnfinished = null;
      if (winnerTime == null) winnerTime = time;
      rows.push({
        position: i + 1, car, id: car.id, code: car.code, name: car.name, team: car.team,
        number: car.number, color: car.color, color2: car.color2, isPlayer: car.isPlayer,
        finishTime: time, gap: i === 0 ? 0 : time - winnerTime, estimated,
        bestLap: car.bestLap, laps: Math.max(0, Math.min(this.laps, Math.floor(Math.max(0, car.raceDist) / L))),
        compound: 'medium', slingshots: car.slingshotsUsed || 0,
      });
    }
    return rows;
  }
}
