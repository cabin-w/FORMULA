// Race rules, timing, DRS state, aero interactions and fixed-step orchestration.
// Headless-friendly: import this module from Node to run complete simulations.

import {
  CIRCUIT,
  DIFFICULTIES,
  DRIVERS,
  PHYS,
  PLAYER_INDEX,
  clamp,
  mod,
  smoothstep,
} from './config.js?rev=20261230b';
import {
  createCar,
  placeCar,
  recoverCar,
  resolveCarCollisions,
  stepAiVehicle,
  stepVehicle,
} from './physics.js?rev=20261230b';
import { AIDriver } from './ai.js?rev=20261230b';

const MAX_EVENTS = 120;

export class Race {
  constructor(track, options = {}) {
    this.track = track;
    this.options = options;
    this.difficultyId = options.difficultyId || 'pro';
    this.difficulty = DIFFICULTIES[this.difficultyId] || DIFFICULTIES.pro;
    this.laps = clamp(options.laps || 3, 1, 99);
    this.compound = options.compound || 'medium';
    this.settings = options.settings || {};
    this.autopilot = !!options.autopilot;
    this.time = 0;
    this.started = false;
    this.finished = false;
    this.countdownTime = 0;
    this.countdownLights = 0;
    this.goTime = null;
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
    this.previousPlayerPosition = PLAYER_INDEX + 1;
    this.playerPositionChanges = 0;
    this.overtakes = 0;
    this.contactLastTime = new Map();
    this._createField();
    this.standings = this._computeStandings();
    this.previousPlayerPosition = this.player.position;
  }

  _createField() {
    const track = this.track;
    const L = track.length;
    this.cars = DRIVERS.map((driver, gridPosition) => {
      const car = createCar(driver, {
        difficulty: this.difficulty,
        compound: this.compound,
        gridPosition,
        tcs: this.settings.tcs !== false,
        assists: {
          steerAssist: this.settings.steerAssist !== false,
          cornerHint: this.settings.cornerHint !== false,
          exitAssist: this.settings.exitAssist !== false,
          abs: this.settings.abs !== false,
        },
      });
      const row = Math.floor(gridPosition / 2);
      const col = gridPosition % 2;
      const s = L - 9.5 - row * 8.8 - (col === 1 ? 2.6 : 0);
      const offset = col === 1 ? 2.15 : -2.15;
      car.lap = -1;
      placeCar(car, track, s, offset, 0);
      car.gridS = car.s;
      car.gridOffset = offset;
      car.gridPosition = gridPosition + 1;
      car.position = gridPosition + 1;
      car.lapStartTime = 0;
      if (!car.isPlayer || this.autopilot) {
        const ai = new AIDriver(car, track, this.difficulty);
        car.ai = ai;
        ai.laneBias = 0;
        this.aiControllers.set(car.id, ai);
      }
      this.carById.set(car.id, car);
      if (car.isPlayer) this.player = car;
      return car;
    });
    this.standings = [...this.cars];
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

  /**
   * Advance the start-light sequence. Once the lights go out, this.started
   * becomes true and timing begins on the following physics step.
   */
  updateCountdown(dt) {
    if (this.started) {
      this.countdownTime += dt;
      return { lights: 0, go: true, justGo: false };
    }
    this.countdownTime += dt;
    const t = this.countdownTime;
    let lights = 0;
    for (const at of CIRCUIT.startLightsAt) {
      if (t >= at) lights++;
    }
    if (t >= CIRCUIT.lightsOutAt) {
      this.started = true;
      this.goTime = t;
      this.countdownLights = 0;
      this.time = 0;
      this.previousPlayerPosition = this.player.position;
      this.emit('go');
      return { lights: 0, go: true, justGo: true, t };
    }
    this.countdownLights = lights;
    return { lights, go: false, justGo: false, t };
  }

  startNow() {
    this.countdownTime = CIRCUIT.lightsOutAt;
    this.countdownLights = 0;
    this.started = true;
    this.goTime = CIRCUIT.lightsOutAt;
    this.time = 0;
    this.previousPlayerPosition = this.player.position;
    return this;
  }

  get displayLap() {
    return clamp(this.player.lap + 1, 1, this.laps);
  }

  get completedLaps() {
    return clamp(this.player.lap, 0, this.laps);
  }

  requestDrs(car) {
    if (!this.started || this.finished || car.finished) return false;
    if (!car.drsEligible || car.drsOpen) return false;
    const s = car.s;
    if (!this.track.isDrsZone(s) || s < CIRCUIT.drsStartS + 0.5) return false;
    const throttleWanted = car.isPlayer
      ? Math.max(car.input.throttle || 0, car.throttle)
      : Math.max(car.input.throttle || 0, car.throttle);
    if (throttleWanted < 0.15 || car.brake > 0.2) return false;
    car.drsEligible = false;
    car.drsOpen = true;
    if (car.isPlayer) this.emit('drs-open');
    return true;
  }

  recoverCar(car) {
    const wasPlayer = car.isPlayer;
    recoverCar(car, this.track);
    car.raceDist = car.lap * this.track.length + car.s;
    if (car.ai) {
      car.ai.laneBias = 0;
      car.ai.attackSide = 0;
      car.ai.attackTarget = null;
      car.ai.defenseSide = 0;
      car.ai.defenseTarget = null;
    }
    car.wrongWayTime = 0;
    car.offTrackTime = 0;
    car.stuckTime = 0;
    car.wallHit = 0;
    if (wasPlayer) this.emit('recover');
  }

  _aeroInteractions(dt) {
    void dt;
    const track = this.track;
    const L = track.length;
    for (const car of this.cars) {
      car.slipStrength = 0;
      car.slipstream = 0;
      car.dirtyAir = 0;
      car.slipGap = 0;
      car.slipAheadId = null;
    }
    for (const follower of this.cars) {
      let bestStrength = 0;
      let bestSlip = 0;
      let bestDirty = 0;
      let bestGap = 0;
      let bestLeader = null;
      const speedFactor = clamp((follower.speed - 16) / 34, 0, 1);
      for (const leader of this.cars) {
        if (leader === follower) continue;
        const gap = mod(leader.s - follower.s, L);
        if (gap < 1.2 || gap > 68) continue;
        const latDiff = Math.abs(leader.offset - follower.offset);
        if (latDiff > 3.1) continue;
        const align = clamp(1 - (latDiff - 0.75) / 2.35, 0, 1);
        const close = clamp(1 - (gap - 7) / 58, 0, 1);
        const strength = align * close;
        const slip = strength * (0.34 + 0.66 * speedFactor);
        const dirty = clamp(1 - (gap - 4) / 38, 0, 1) * clamp(1 - (latDiff - 0.9) / 2.6, 0, 1);
        if (slip > bestSlip) {
          bestSlip = slip;
          bestStrength = strength;
          bestGap = gap;
          bestLeader = leader;
        }
        if (dirty > bestDirty) bestDirty = dirty;
      }
      follower.slipstream = clamp(bestSlip, 0, 1);
      follower.slipStrength = clamp(bestStrength, 0, 1);
      follower.dirtyAir = clamp(bestDirty, 0, 1);
      follower.slipGap = bestGap;
      follower.slipAheadId = bestLeader ? bestLeader.id : null;
    }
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
      this.fastestLapTime = lapTime;
      this.fastestLap = lapTime;
      this.fastestLapCarId = car.id;
    }
    if (car.isPlayer) {
      this.emit('lap-complete', {
        carId: car.id,
        lap: car.lap,
        time: lapTime,
        personalBest: isPersonalBest,
        fastest: isFastest,
      });
    }
  }

  _handleLocalize(car, wrap) {
    const L = this.track.length;
    if (wrap === 'forward') {
      car.lap += 1;
      car.detectedThisLap = false;
      car.drsEligible = false;
      car.drsOpen = false;
      // Crossing the line for the first time (lap -1 -> 0) starts lap 1.
      // A lap time is recorded only when a subsequent crossing completes it.
      if (car.lap >= 1) this._recordLap(car);
      if (car.lap >= this.laps && !car.finished) {
        car.finished = true;
        car.finishTime = this.time;
        if (car.isPlayer) {
          this.emit('finish', { position: car.position, time: this.time });
        } else {
          this.emit('ai-finish', { carId: car.id, carCode: car.code, time: this.time });
        }
      } else if (car.isPlayer && car.lap === this.laps - 1 && this.laps > 1) {
        this.emit('final-lap');
      }
    } else if (wrap === 'backward') {
      car.lap -= 1;
      car.detectedThisLap = false;
      car.drsEligible = false;
      car.drsOpen = false;
    }
    car.raceDist = car.lap * L + car.s;

    if (car.surface.type === 'grass' || car.surface.type === 'gravel') {
      car.offTrackTime = (car.offTrackTime || 0) + PHYS.DT;
    } else if (car.surface.type === 'track') {
      car.offTrackTime = 0;
    }

    const t = this.track;
    const i = car.trackIdx;
    const forwardDot = Math.cos(car.angle) * t.tx[i] + Math.sin(car.angle) * t.ty[i];
    if (forwardDot < -0.18 && car.speed > 3.5) {
      car.wrongWayTime = (car.wrongWayTime || 0) + PHYS.DT;
    } else {
      car.wrongWayTime = 0;
    }
  }

  _checkZones(car) {
    if (car.finished) return;
    const track = this.track;
    const s = car.s;
    const L = track.length;
    const D = CIRCUIT;
    // Detection line sits at the start of the DRS zone. Eligibility is only
    // available from lap 2 and only when within one second of the car ahead.
    if (!car.detectedThisLap && s >= D.drsDetectS && s < D.drsStartS - 0.5) {
      car.detectedThisLap = true;
      let eligible = false;
      let gapTime = Infinity;
      let gapDist = Infinity;
      if (car.lap >= 1) {
        const order = this._computeStandings(false);
        const pos = order.indexOf(car);
        const aheadCar = pos > 0 ? order[pos - 1] : null;
        if (aheadCar) {
          gapDist = aheadCar.raceDist - car.raceDist;
          if (gapDist > 0) gapTime = gapDist / Math.max(car.speed, 18);
          eligible = gapDist > 0.2 && gapTime <= 1.0;
        }
      }
      car.drsEligible = eligible;
      if (car.isPlayer) {
        this.emit('drs-check', {
          eligible,
          gapTime: Number.isFinite(gapTime) ? gapTime : null,
          gapDist: Number.isFinite(gapDist) ? gapDist : null,
          lapOne: car.lap < 1,
        });
      }
    }
    if (car.drsEligible && s > D.drsEndS + 0.5 && s < D.drsDetectS - 1) {
      car.drsEligible = false;
    }
    if (car.drsOpen && !track.isDrsZone(s)) {
      car.drsOpen = false;
      if (car.isPlayer) this.emit('drs-close');
    }
    void L;
  }

  _enforceBarrier(car) {
    const hit = this.track.enforceBarrier(car);
    if (hit > 0.2) {
      if (car.isPlayer) {
        this.emit('wall-hit', { strength: hit });
      }
      car.vx *= 0.92;
      car.vy *= 0.92;
    }
    return hit;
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
    if (assign) {
      arr.forEach((car, i) => {
        car.position = i + 1;
      });
    }
    return arr;
  }

  _updateStandings() {
    const before = this.player.position;
    this.standings = this._computeStandings(true);
    const now = this.player.position;
    if (this.started && now !== before) {
      if (now < before) {
        this.overtakes += 1;
        this.playerPositionChanges += 1;
        this.emit('overtake', { gained: true, from: before, to: now });
      } else {
        this.playerPositionChanges += 1;
        this.emit('overtake', { gained: false, from: before, to: now });
      }
    }
    this.previousPlayerPosition = now;
  }

  _autoRecover() {
    if (!this.started) return;
    for (const car of this.cars) {
      if (car.finished) continue;
      if (car.speed < 2.5) {
        car.stuckTime = (car.stuckTime || 0) + PHYS.DT;
      } else {
        car.stuckTime = 0;
      }
      if (car.isPlayer && !this.autopilot) continue;
      const bad = car.wrongWayTime > 2.1
        || car.offTrackTime > 3.2
        || car.stuckTime > 2.6
        || car.absOffset > Math.max(18, car.limitOffset + 8);
      if (bad && this.time > 1.2) {
        this.recoverCar(car);
      }
    }
  }

  _stepPlayerAuto(dt) {
    if (!this.autopilot) return;
    const ctrl = this.aiControllers.get(this.player.id);
    if (!ctrl) return;
    const decision = ctrl.update(this.player, this, dt);
    if (decision.wantsDrs) this.requestDrs(this.player);
  }

  /**
   * Fixed-step simulation tick.
   * @param {number} dt seconds
   * @param {{steer:number,throttle:number,brake:number}} [playerInputs]
   */
  step(dt, playerInputs) {
    if (!this.started || this.finished) return;
    this.time += dt;
    const track = this.track;
    const player = this.player;

    if (playerInputs) {
      player.input.steer = clamp(playerInputs.steer || 0, -1, 1);
      player.input.throttle = clamp(playerInputs.throttle || 0, 0, 1);
      player.input.brake = clamp(playerInputs.brake || 0, 0, 1);
    }

    // AI decisions (including AI takeover of the player in headless tests).
    for (const car of this.cars) {
      if (car.isPlayer && !this.autopilot) continue;
      if (car.isPlayer) continue; // handled by _stepPlayerAuto below
      const ctrl = this.aiControllers.get(car.id);
      if (!ctrl) continue;
      const decision = ctrl.update(car, this, dt);
      if (decision.wantsDrs) this.requestDrs(car);
    }
    this._stepPlayerAuto(dt);

    this._aeroInteractions(dt);

    // Save input state before stepping; DRS closes if braking or outside zone.
    for (const car of this.cars) {
      if (car.drsOpen && (car.brake > 0.22 || !track.isDrsZone(car.s) || car.vF < 6)) {
        car.drsOpen = false;
        if (car.isPlayer) this.emit('drs-close');
      }
      if (!car.isPlayer || this.autopilot) stepAiVehicle(car, dt, track);
      else stepVehicle(car, dt, track);
    }

    for (const car of this.cars) {
      const wrap = track.localize(car, { global: false, detectWrap: true });
      this._handleLocalize(car, wrap);
      this._checkZones(car);
      this._enforceBarrier(car);
    }

    // Contacts between cars — checked after all cars have moved.
    const contacts = resolveCarCollisions(this.cars, { onlyWithPlayer: true });
    if (contacts.length > 0) {
      for (const car of this.cars) {
        track.localize(car, { global: false, detectWrap: false });
        car.raceDist = car.lap * track.length + car.s;
        if (!car.isPlayer || this.autopilot) {
          car.vF = Math.min(car.vF, Math.hypot(car.vx, car.vy));
        }
        this._enforceBarrier(car);
      }
      for (const c of contacts) {
        const a = this.carById.get(c.aId);
        const b = this.carById.get(c.bId);
        const pairKey = c.aId < c.bId ? `${c.aId}|${c.bId}` : `${c.bId}|${c.aId}`;
        const last = this.contactLastTime.get(pairKey) ?? -10;
        if (this.time - last < 0.32) continue;
        this.contactLastTime.set(pairKey, this.time);
        const involvesPlayer = a.isPlayer || b.isPlayer;
        const other = a.isPlayer ? b : b.isPlayer ? a : null;
        this.emit('collision', {
          involvesPlayer,
          otherCode: other ? other.code : null,
          otherId: other ? other.id : null,
          strength: c.strength,
          x: c.x,
          y: c.y,
        });
      }
    }

    this._autoRecover();
    this._updateStandings();
    if (this.player.finished) this.finished = true;
  }

  /**
   * Final classification: finishers by time, then remaining runners by distance.
   * For cars that did not finish when the player crossed the line, an estimated
   * finish time is supplied for display gaps.
   */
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
      } else {
        prevUnfinished = null;
      }
      if (winnerTime == null) winnerTime = time;
      rows.push({
        position: i + 1,
        car,
        id: car.id,
        code: car.code,
        name: car.name,
        team: car.team,
        number: car.number,
        color: car.color,
        color2: car.color2,
        isPlayer: car.isPlayer,
        finishTime: time,
        gap: i === 0 ? 0 : time - winnerTime,
        estimated,
        bestLap: car.bestLap,
        laps: Math.max(0, Math.min(this.laps, Math.floor(Math.max(0, car.raceDist) / L))),
        compound: car.compound,
      });
    }
    return rows;
  }
}
