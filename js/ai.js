// AI race drivers: pace control, slipstream following, overtaking, defending
// and collision avoidance. AI produces the same inputs a human can produce.

import { PHYS, clamp, lerp, mod, smoothstep, wrapAngle } from './config.js?rev=20261230b';
import { nominalTyreGrip, tyreGrip } from './physics.js?rev=20261230b';
import { moveToward } from './physics.js?rev=20261230b';

function hashString(str) {
  let h = 2166136261;
  for (let i = 0; i < str.length; i++) {
    h ^= str.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  return h >>> 0;
}

export class AIDriver {
  /**
   * @param {object} car
   * @param {Track} track
   * @param {object} difficulty
   * @param {object} [options]
   */
  constructor(car, track, difficulty, options = {}) {
    this.car = car;
    this.track = track;
    const diff = difficulty || {};
    const driver = car.driver;
    this.aggression = clamp((driver.aggression ?? 0.75) * (diff.aggressionScale ?? 1), 0, 1.2);
    this.defence = clamp((driver.defence ?? 0.7) * (diff.defenseScale ?? 1), 0, 1.2);
    this.consistency = clamp(driver.consistency ?? 0.85, 0, 1);
    this.nominalGrip = nominalTyreGrip(car);
    // Profile includes starting compound, engine/difficulty scale and driver pace.
    this.profile = track.buildSpeedProfile({
      gripFactor: this.nominalGrip,
      powerScale: car.powerScale,
      pace: car.pace,
    });
    this.safety = 0.985;
    this.phase = (hashString(car.id) % 628) / 100;
    this.laneBias = 0;
    this.attackSide = 0;
    this.attackTarget = null;
    this.defenseSide = 0;
    this.defenseTarget = null;
    this.paceJitterPhase = (hashString(car.id + 'p') % 628) / 100;
    this.lastDecision = 'race';
    this.lastTargetSpeed = 0;
    this.debug = {};
    void options;
  }

  _lineCurvatureAt(s) {
    const track = this.track;
    const u = mod(s, track.length) / track.step;
    const i = Math.floor(u) % track.n;
    return track.lineCurvature[i];
  }

  /** Speed cap for running away from the ideal line (curvature rises on the inside). */
  _laneSpeedCap(car, s, deltaOffset) {
    const track = this.track;
    const tg = tyreGrip(car);
    const kLine = this._lineCurvatureAt(s);
    const denom = Math.max(0.28, 1 - kLine * deltaOffset);
    const kPath = Math.abs(kLine / denom);
    if (kPath < 1e-5) return 140;
    const aero = tg * PHYS.GRIP_AERO;
    let vLimit = 140;
    if (kPath > aero * 1.02) {
      vLimit = Math.sqrt((tg * PHYS.GRIP_BASE) / (kPath - aero));
    }
    // pace of the driver; a small extra margin protects against using the kerb.
    return Math.min(115, vLimit * car.pace * 0.975);
  }

  /**
   * Fill car.input for this step and tell Race whether the driver wants DRS.
   */
  update(car, race, dt) {
    const track = this.track;
    const L = track.length;
    const n = track.n;
    const done = car.finished;
    if (car.recoverCooldown > 0) {
      car.input.steer = 0;
      car.input.throttle = 0;
      car.input.brake = 0;
      return { wantsDrs: false };
    }

    const s = car.s;
    const speed = Math.max(car.vF, 0);
    const lookDist = clamp(5.5 + speed * 0.31, 8.5, 31);
    const targetS = s + lookDist;
    const hwFuture = track.halfWidthAt(targetS);
    const margin = Math.max(1.5, hwFuture - 1.72);
    const baseFuture = track.racingOffsetAt(targetS);
    const i0 = car.trackIdx;
    const profile = this.profile;
    // Look a fraction of a second down the road so braking starts with a
    // human-like reaction buffer rather than exactly on the speed limit.
    const profileLead = clamp(Math.round((4 + speed * 0.25) / track.step), 2, 14);
    let vProf = profile[i0];
    for (let k = 1; k <= profileLead; k++) {
      const vv = profile[(i0 + k) % n];
      if (vv < vProf) vProf = vv;
    }
    const tyreRatio = clamp(tyreGrip(car) / Math.max(0.1, this.nominalGrip), 0.72, 1.06);
    let targetV = vProf * Math.pow(tyreRatio, 0.55) * this.safety;

    // Gentle pace undulation so the field doesn't look robotic.
    const consistencyRange = (1 - this.consistency) * 0.035;
    targetV *= 1 + Math.sin(race.time * 0.33 + this.paceJitterPhase) * consistencyRange;
    if (done) targetV *= 0.7;
    if (car.dirtyAir > 0.05) targetV *= 1 - 0.014 * car.dirtyAir;
    if (car.absOffset > car.roadHalfWidth - 0.15) targetV *= 0.84;
    if (car.surface && car.surface.type !== 'track' && car.surface.type !== 'kerb') targetV *= 0.86;

    // --- Find the nearest cars physically ahead / behind ---
    let ahead = null, aheadGap = Infinity;
    let behind = null, behindGap = Infinity;
    for (const other of race.cars) {
      if (other === car) continue;
      const fwd = mod(other.s - s, L);
      if (fwd < L * 0.5) {
        if (fwd < 70 && fwd < aheadGap) {
          ahead = other;
          aheadGap = fwd;
        }
      } else {
        const back = L - fwd;
        if (back < 34 && back < behindGap) {
          behind = other;
          behindGap = back;
        }
      }
    }
    const speedRef = Math.max(speed, 20);
    const aheadTime = ahead ? aheadGap / speedRef : Infinity;
    const behindTime = behindGap / speedRef;

    const curCorner = track.cornerAt(s);
    const nextInfo = track.nextCorner(s, 290);
    const cornerDist = nextInfo ? nextInfo.distance : Infinity;
    const insideDir = curCorner ? curCorner.dir : (nextInfo ? nextInfo.corner.dir : 0);
    const straightNear = !curCorner
      && Math.abs(track.curvatureAt(s + 10)) < 0.0085
      && Math.abs(track.curvatureAt(s + 26)) < 0.011;
    const wobble = Math.sin(race.time * (0.72 + (this.phase % 1) * 0.2) + this.phase)
      * (1 - this.consistency) * 0.32;

    let decision = 'race';
    let desiredActual = baseFuture;
    let attacking = false;
    let laneRate = 3.8;
    // On the opening run hold the qualifying lane across the start line and
    // all the way down the first straight. This avoids eight cars diving for
    // the racing line together at lights-out.
    const launchHold = !done && (speed < 6
      || (car.lap <= 0 && (s > L - 90 || s < 1360)));

    if (done) {
      // Cool-down lap: ease off and keep well to the right.
      decision = 'cool';
      desiredActual = margin * 0.58;
      this.attackSide = 0;
      this.attackTarget = null;
      this.defenseSide = 0;
      this.defenseTarget = null;
    } else if (launchHold) {
      decision = 'launch';
      desiredActual = clamp(car.gridOffset, -margin, margin);
      laneRate = 0;
      this.attackSide = 0;
      this.attackTarget = null;
      this.defenseSide = 0;
      this.defenseTarget = null;
    } else {
      const aheadLatDiff = ahead ? Math.abs(ahead.offset - car.offset) : Infinity;
      const alongsideAhead = !!ahead && aheadGap < 8.2 && aheadLatDiff < 3.4;
      const alongsideBehind = !!behind && behindGap < 8.2
        && Math.abs(behind.offset - car.offset) < 3.4;

      // --- Attack: pick a side, get alongside, make the pass stick ---
      if (ahead) {
        const stillAttack = this.attackSide !== 0
          && this.attackTarget === ahead.id
          && aheadGap < 70
          && aheadGap > 0.5;
        const attackWindow = cornerDist < 180 || !!curCorner || aheadGap < 6.0;
        const threshold = 0.5 + this.aggression * 0.45;
        const hasRoomFor = (side) => (side > 0 ? margin - ahead.offset : ahead.offset + margin);
        const linedUp = aheadLatDiff < 2.35;
        if ((stillAttack || (attackWindow && aheadGap > 7.0 && aheadTime < threshold && linedUp))
          && aheadGap > 1.7) {
          let side = stillAttack ? this.attackSide : 0;
          if (!side) {
            side = insideDir !== 0
              ? insideDir
              : (hasRoomFor(1) >= hasRoomFor(-1) ? 1 : -1);
            if (hasRoomFor(side) < 2.45) {
              const other = -side;
              side = hasRoomFor(other) >= 2.45 ? other : 0;
            }
          } else if (hasRoomFor(side) < 1.55) {
            const other = -side;
            side = hasRoomFor(other) >= 2.45 ? other : 0;
          }
          if (side !== 0) {
            // Do not pull into a lane that another car is already using. A wide
            // corridor is used for a fresh move, a tighter one once alongside.
            const targetAtEdge = side * margin;
            const clearance = stillAttack ? 2.78 : 3.8;
            let blocked = false;
            for (const other of race.cars) {
              if (other === car || other === ahead) continue;
              const raw = mod(other.s - s, L);
              const signed = raw > L * 0.5 ? raw - L : raw;
              if (Math.abs(signed) < 11.2 && Math.abs(targetAtEdge - other.offset) < clearance) {
                blocked = true;
                break;
              }
            }
            if (!blocked) {
              attacking = true;
              this.attackSide = side;
              this.attackTarget = ahead.id;
              desiredActual = targetAtEdge;
              decision = 'attack';
            }
          }
        }
        if (!attacking) {
          this.attackSide = 0;
          this.attackTarget = null;
        }
      } else {
        this.attackSide = 0;
        this.attackTarget = null;
      }

      // --- Defend: cover the inside before the braking zone ---
      if (!attacking && behind && !behind.finished && !done) {
        const defenseThreshold = 0.48 + this.defence * 0.5;
        const coverDistance = 65 + this.defence * 85;
        const hold = this.defenseSide !== 0
          && this.defenseTarget === behind.id
          && behindGap < 29
          && (curCorner || cornerDist < coverDistance + 24);
        const coverZone = curCorner || cornerDist < coverDistance;
        const alongsideOnInside = behindGap < 6.8
          && Math.abs(behind.offset - car.offset) < 3.35;
        if ((hold || (coverZone && behindTime < defenseThreshold)) && insideDir !== 0 && !alongsideOnInside) {
          const targetAtEdge = insideDir * margin;
          let blocked = false;
          for (const other of race.cars) {
            if (other === car || other === behind) continue;
            const raw = mod(other.s - s, L);
            const signed = raw > L * 0.5 ? raw - L : raw;
            if (Math.abs(signed) < 11.0 && Math.abs(targetAtEdge - other.offset) < 3.15) {
              blocked = true;
              break;
            }
          }
          if (!blocked) {
            this.defenseSide = insideDir;
            this.defenseTarget = behind.id;
            desiredActual = targetAtEdge;
            decision = 'defend';
          }
        } else if (!hold) {
          this.defenseSide = 0;
          this.defenseTarget = null;
        }
      } else if (!attacking) {
        this.defenseSide = 0;
        this.defenseTarget = null;
      }

      // Hold a stable lane while a rival is alongside instead of turning in on it.
      if (decision === 'race' && (alongsideAhead || alongsideBehind)) {
        desiredActual = clamp(car.offset, -margin, margin);
        decision = 'hold';
      }

      // --- Slipstream: sit in the tow until it's time to pull out ---
      if (decision === 'race' && ahead && aheadGap < 58 && aheadGap > 7.8) {
        if (aheadLatDiff < 3.15 || aheadGap > 16) {
          desiredActual = clamp(ahead.offset, -margin, margin);
          decision = 'tow';
        }
      }
      desiredActual += wobble;
      desiredActual = clamp(desiredActual, -margin, margin);
    }

    const desiredBias = clamp(desiredActual - baseFuture, -margin - baseFuture, margin - baseFuture);
    if (decision === 'attack') laneRate = 4.2;
    else if (decision === 'defend') laneRate = 4.0;
    else if (decision === 'tow') laneRate = 3.5;
    else if (decision === 'hold') laneRate = 3.0;
    else if (decision === 'race') laneRate = 3.0;
    if (decision === 'launch') {
      const launchOffset = clamp(car.gridOffset, -margin, margin);
      this.laneBias = clamp(launchOffset - baseFuture, -margin - baseFuture, margin - baseFuture);
    } else {
      this.laneBias = moveToward(this.laneBias, desiredBias, laneRate * dt);
    }
    let targetActual = decision === 'launch'
      ? clamp(car.gridOffset, -margin, margin)
      : clamp(baseFuture + this.laneBias, -margin, margin);

    // --- Car-to-car separation: never aim at a piece of another car ---
    let avoidSpeedCap = Infinity;
    let closestAheadLaneDist = Infinity;
    if (decision !== 'launch') {
      for (const other of race.cars) {
        if (other === car) continue;
        const raw = mod(other.s - s, L);
        const signed = raw > L * 0.5 ? raw - L : raw; // + ahead, - behind
        if (Math.abs(signed) > 16) continue;
        const longitudinalClose = Math.abs(signed) < 12.5;
        if (longitudinalClose && Math.abs(targetActual - other.offset) < 2.72) {
          let away = targetActual >= other.offset ? 1 : -1;
          if (Math.abs(targetActual - other.offset) < 0.25) {
            away = (car.offset >= other.offset) ? 1 : -1;
            if (Math.abs(car.offset - other.offset) < 0.25) {
              away = (margin - other.offset) >= (other.offset + margin) ? 1 : -1;
            }
          }
          const separation = 2.82;
          let cand = other.offset + away * separation;
          if (cand > margin || cand < -margin) cand = other.offset - away * separation;
          cand = clamp(cand, -margin, margin);
          if (Math.abs(cand - other.offset) < 2.45) {
            // No room on either side: hold current lane instead of crossing over.
            cand = clamp(car.offset, -margin, margin);
          }
          targetActual = cand;
        }
      }
    }
    // Safe-following applies in every mode, including the launch and the
    // cool-down lap: cap our speed so we could still stop behind a slower car.
    for (const other of race.cars) {
      if (other === car) continue;
      const raw = mod(other.s - s, L);
      const signed = raw > L * 0.5 ? raw - L : raw;
      if (signed <= 0 || signed > 34) continue;
      const laneGapTarget = Math.abs(targetActual - other.offset);
      const laneGapNow = Math.abs(car.offset - other.offset);
      if (laneGapTarget < 2.35 && laneGapNow < 2.55) {
        // Hold a stable time gap when lining up behind a car in the same lane.
        // The follower must pull out to a different lane (or the leader must
        // make a mistake) to close the last few metres and overtake.
        const followGap = 5.2 + speed * 0.125;
        const edgeCap = other.vF + clamp((signed - followGap) * 0.7, -6, 1.5);
        if (edgeCap < avoidSpeedCap) avoidSpeedCap = edgeCap;
        // Emergency stopping envelope for a suddenly slow car.
        const gapClear = Math.max(0, signed - 3.5);
        const gripNow = tyreGrip(car);
        const decel = 0.72 * gripNow * (PHYS.BRAKE_BASE + PHYS.BRAKE_AERO * speed * speed);
        const allowed = Math.sqrt(Math.max(0, other.vF * other.vF + 2 * decel * gapClear));
        // Only the stopping envelope throttles us below the normal follow cap
        // when the closing rate is dangerous; otherwise keep the smooth cap.
        if (speed > other.vF + 0.4) avoidSpeedCap = Math.min(avoidSpeedCap, allowed);
        closestAheadLaneDist = Math.min(closestAheadLaneDist, signed);
      }
    }
    car.aiTargetOffset = targetActual;

    // --- Pace limit for running off the ideal line (inside line gets tighter) ---
    const actualDelta = car.offset - track.racingOffsetAt(s);
    const laneDelta = this.laneBias;
    const capHere = this._laneSpeedCap(car, s, actualDelta);
    const capLane = this._laneSpeedCap(car, s, laneDelta);
    const capAhead = this._laneSpeedCap(car, s + 7, this.laneBias);
    targetV = Math.min(targetV, capHere, capLane, capAhead);
    if (avoidSpeedCap < targetV) targetV = Math.max(0, avoidSpeedCap);
    if (done) targetV = Math.max(8, targetV * 0.62);

    // --- Path tracking: short-horizon pursuit plus cross-track correction ---
    const followBias = targetActual - baseFuture;
    const marginHere = Math.max(1.5, track.halfWidthAt(s) - 1.72);
    const desiredHere = decision === 'launch'
      ? clamp(car.gridOffset, -marginHere, marginHere)
      : clamp(track.racingOffsetAt(s) + followBias, -marginHere, marginHere);
    const crossTrack = car.offset - desiredHere;
    const steerAhead = clamp(7.2 + speed * 0.055, 8.2, 13.2);
    const steerS = s + steerAhead;
    const steerMargin = Math.max(1.5, track.halfWidthAt(steerS) - 1.72);
    const steerOffset = decision === 'launch'
      ? clamp(car.gridOffset, -steerMargin, steerMargin)
      : clamp(track.racingOffsetAt(steerS) + followBias, -steerMargin, steerMargin);
    const tp = track.pointAt(steerS, steerOffset);
    const headingToTarget = Math.atan2(tp.y - car.y, tp.x - car.x);
    const headingError = wrapAngle(headingToTarget - car.angle);
    const crossTerm = Math.atan2(1.7 * crossTrack, speed + 6);
    let steer = headingError * 2.2 - crossTerm * 1.85 - (car.yawRate || 0) * 0.1;
    steer = clamp(steer, -1, 1);

    // --- Throttle / brake controller ---
    let throttle = 0;
    let brake = 0;
    const deltaV = targetV - speed;
    if (deltaV < -0.15) {
      brake = clamp((-deltaV) * 0.48 + 0.2, 0.16, 1);
      throttle = 0;
    } else if (deltaV < 1.4) {
      throttle = clamp(0.3 + deltaV * 0.5, 0.28, 1);
      brake = 0;
    } else {
      throttle = 1;
      brake = 0;
    }
    // If about to get squeezed by a car alongside, be a little cautious.
    if (closestAheadLaneDist < 3.6 && !attacking) brake = Math.max(brake, 0.25);
    if (curCorner && Math.abs(car.steer) > 0.7 && speed < 14) {
      throttle = Math.min(throttle, 0.86);
    }
    // Recover if the car is off the road: lift, steer back gently.
    if (car.surface && (car.surface.type === 'grass' || car.surface.type === 'gravel')) {
      throttle = Math.min(throttle, 0.45);
    }

    car.input.steer = steer;
    car.input.throttle = clamp(throttle, 0, 1);
    car.input.brake = clamp(brake, 0, 1);
    this.lastDecision = decision;
    this.lastTargetSpeed = targetV;
    this.debug = { aheadGap, behindGap, cornerDist, targetV, laneBias: this.laneBias, attackSide: this.attackSide, defenseSide: this.defenseSide, decision };
    void smoothstep;
    void lerp;

    const inDrs = track.isDrsZone(s)
      && s > 68 && s < 444 && car.throttle > 0.45 && car.brake < 0.12;
    return { wantsDrs: !done && car.drsEligible && inDrs };
  }
}
