// Oval pack-racing AI. Keeps the road-course AIDriver completely separate.
// The AI only reads the field, chooses a lane, works the throttle/brake and
// asks the race for permission to fire a slingshot.

import { clamp, mod } from '../config.js?rev=20261230b';
import { OVAL } from './config.js?rev=20261230b';

function wrapSigned(delta, length) {
  let d = delta % length;
  if (d > length / 2) d -= length;
  if (d <= -length / 2) d += length;
  return d;
}

export class OvalAIDriver {
  constructor(car, track, difficulty, race) {
    this.car = car;
    this.track = track;
    this.difficulty = difficulty;
    this.race = race;
    this.team = car.driver.team;
    this.teamwork = car.driver.teammate ? 1.0 : (car.driver.team !== 'APEX GP' ? 0.35 : 0);
    this.aggression = clamp((car.driver.aggression ?? 0.7) * (difficulty.aggressionScale ?? 1) * 1.15, 0, 1.3);
    this.defence = clamp((car.driver.defence ?? 0.5) * (difficulty.defenseScale ?? 1), 0, 1.2);
    this.consistency = car.driver.consistency ?? 0.8;
    const skill = clamp(((difficulty.paceScale ?? 0.978) - 0.93) / 0.07, 0, 1);
    this.skill = skill;
    // Race-tuned to the longer speedway: even Rookie AI carries real corner
    // speed and brakes late enough to pressure the player, while Legend stays
    // a little sharper. The gap to the player is no longer a free head start.
    this.cornerFactor = 0.990 + 0.008 * skill;
    this.brakeEff = 29.0 + 2.5 * skill;
    this.decisionTimer = 0.07 + ((car.index ?? 0) % 7) * 0.028;
    this.laneCooldown = 0;
    this.targetLane = car.laneTarget ?? 0;
    this.teamLane = null;
    this._lastLeaderId = null;
  }

  /**
   * Highest speed this driver is willing to carry now, taking the banked
   * corner limits and a comfortable braking distance ahead into account.
   */
  _allowedSpeed(car) {
    const track = this.track;
    const n = track.n;
    const idx = Math.floor(mod(car.s, track.length) / track.step) % n;
    let allowed = track.speedLimit[idx] * this.cornerFactor;
    // Look through the next braking zone. Scanning in 8 m increments is
    // plenty for a 66 m/s corner entry and keeps 12 AI cars cheap.
    for (let d = 8; d <= 176; d += 8) {
      const j = (idx + Math.round(d / track.step)) % n;
      const vLimit = track.speedLimit[j] * this.cornerFactor;
      const now = Math.sqrt(vLimit * vLimit + 2 * this.brakeEff * d);
      if (now < allowed) allowed = now;
    }
    // A slingshot is a deliberate temporary overspeed; the boosted driver
    // gives away a little margin before the next corner, not during the pass.
    if (car.slingshotTime > 0) allowed += 1.6;
    return allowed;
  }

  _laneClearance(car, lane, cars, length, forward = 11, backward = 6.0) {
    let minGap = Infinity;
    for (const other of cars) {
      if (other === car) continue;
      const inLane = Math.abs((other.offset ?? 0) - lane) <= 2.3;
      const headingToLane = Math.abs((other.laneTarget ?? other.offset ?? 0) - lane) <= 2.3;
      if (!inLane && !headingToLane) continue;
      const ds = wrapSigned(other.s - car.s, length);
      if (ds < forward && ds > -backward) minGap = Math.min(minGap, Math.abs(ds));
    }
    return minGap;
  }

  _carInLaneAhead(car, lane, cars, length, maxGap = OVAL.draftMaxGap) {
    let best = null;
    let bestGap = Infinity;
    for (const other of cars) {
      if (other === car) continue;
      if (Math.abs((other.offset ?? 0) - lane) > 2.25) continue;
      const gap = mod(other.s - car.s, length);
      if (gap > 2 && gap < bestGap && gap < maxGap) { best = other; bestGap = gap; }
    }
    return best ? { car: best, gap: bestGap } : null;
  }

  _chooseLane(car, race) {
    const track = this.track;
    const cars = race.cars;
    const L = track.length;
    const lanes = track.laneCenters;
    const current = car.laneTarget ?? 0;
    let currentIdx = 0;
    for (let i = 1; i < lanes.length; i++) {
      if (Math.abs(lanes[i] - current) < Math.abs(lanes[currentIdx] - current)) currentIdx = i;
    }
    let bestLane = current;
    let bestScore = -Infinity;
    let currentScore = -Infinity;
    const leader = car.slipAheadId ? race.carById.get(car.slipAheadId) : null;
    const ahead = leader || (this._carInLaneAhead(car, current, cars, L)?.car ?? null);

    for (let li = 0; li < lanes.length; li++) {
      const lane = lanes[li];
      // Never jump two lanes in a single decision: changing lanes takes over a
      // second, and cutting across the middle lane causes pile-ups.
      if (Math.abs(li - currentIdx) > 1) continue;
      // Never step across a car that is currently alongside or within this
      // lane's immediate safety window.
      const clearance = this._laneClearance(car, lane, cars, L);
      let score = 0;
      if (clearance < 3.8) score -= 50;
      if (li === currentIdx) score += 0.2;
      // Low line is a touch shorter; high line is useful for side drafting.
      if (lane < -1) score += 0.045;
      if (lane > 1) score += 0.01;
      const aheadInLane = this._carInLaneAhead(car, lane, cars, L, 30);
      if (aheadInLane) {
        const gap = aheadInLane.gap;
        const isMate = aheadInLane.car.driver.team === car.driver.team;
        const drafting = clamp(1 - (gap - 4) / 26, 0, 1);
        score += drafting * (0.38 + (isMate ? 0.24 * this.teamwork : 0.08));
        // Aggressive racecraft: a car close ahead in our lane prompts a move
        // to a clear adjacent lane before the slingshot is even fully charged.
        if (gap < 12) {
          const immediate = clamp(1 - gap / 12, 0.2, 1);
          const mateHold = isMate && car.lap < Math.max(1, race.laps - 2) ? 0.25 : 1;
          score -= (0.11 + 0.19 * this.aggression) * immediate * mateHold;
        }
      }
      // Reward pulling out of a wake into clean air when we have a target to
      // chase. Combined with the close-car penalty, this turns the AI into
      // persistent attackers instead of passive fuel-savers.
      if (li !== currentIdx && clearance >= 3.4 && car.trafficAheadId) {
        score += 0.07 + 0.12 * this.aggression;
      }
      // Side drafting is uncomfortable; avoid sitting directly alongside a
      // rival for long, but a defender may choose to lean on them.
      for (const other of cars) {
        if (other === car) continue;
        const sameTeam = other.driver.team === car.driver.team;
        const ds = wrapSigned(other.s - car.s, L);
        const lat = Math.abs((other.offset ?? 0) - lane);
        if (Math.abs(ds) < 6.8 && lat > 1.1 && lat < 4.65) {
          const close = 1 - Math.abs(ds) / 7.2;
          score -= sameTeam ? 0.025 * close : 0.13 * close * (1 - 0.35 * this.aggression);
        }
        // Cover a rival directly behind in this lane (team orders excepted:
        // we do not block a teammate's preferred lane).
        if (!sameTeam && ds < -4 && ds > -15 && Math.abs((other.offset ?? 0) - lane) < 2.2) {
          const mate = other.driver.teammate && other.driver.team === car.driver.team;
          if (!mate) score += 0.11 * this.defence;
        }
        // Let a teammate behind use our lane: if they are close and in the
        // target lane, moving out of the way is the cooperative play unless
        // we are currently defending a position on the final laps.
        if (sameTeam && ds < -2.5 && ds > -15 && Math.abs((other.offset ?? 0) - lane) < 2.2) {
          const finalPhase = car.lap >= Math.max(1, race.laps - 2);
          if (!finalPhase) score -= 0.26 * this.teamwork;
        }
      }
      // A little patience: do not leave a good wake just to chase the moon.
      if (leader && Math.abs(lane - current) > 2) score -= 0.06;
      // Keep a jitter margin around the currently chosen lane, but stay
      // predictable for the cars behind.
      if (li === currentIdx) currentScore = score;
      if (score > bestScore) { bestScore = score; bestLane = lane; }
    }
    // If the currently held layer is blocked, we still have to leave it. Our
    // scoring already gives blocked lanes a large penalty so bestLane wins.
    if (bestLane !== lanes[currentIdx]) {
      const clear = this._laneClearance(car, bestLane, cars, L);
      if (clear > 3.4 && bestScore > currentScore + 0.04) {
        car.laneTarget = bestLane;
        this.targetLane = bestLane;
      } else {
        car.laneTarget = lanes[currentIdx];
      }
    } else {
      // Collision avoidance temporarily uses a partial-lane target. Once the
      // avoidance window is over, snap back to a real lane centre rather than
      // riding between lanes (which causes endless side-draft rubbing).
      car.laneTarget = lanes[currentIdx];
    }
    void ahead;
    return car.laneTarget;
  }

  update(car, race, dt) {
    if (!race.started || race.finished) {
      car.input.throttle = 0; car.input.brake = 0;
      return {};
    }
    const track = this.track;
    const t = race.time;

    // --- throttle / braking -------------------------------------------------
    if (car.recoverCooldown > 0.01) {
      car.input.throttle = 0;
      car.input.brake = 0;
    } else {
      const allowed = this._allowedSpeed(car);
      const margin = car.speed - allowed;
      if (margin > 0.70) {
        car.input.throttle = 0;
        car.input.brake = clamp(0.25 + margin * 0.70, 0.25, 1);
      } else if (margin > -0.85) {
        car.input.throttle = clamp(0.72 + margin * 0.34, 0.60, 1);
        car.input.brake = 0;
      } else {
        car.input.throttle = 1;
        car.input.brake = 0;
      }
      // A pack driver in clean air uses full throttle even if slightly above
      // the nominal corner factor — the speed scrub in the oval model is the
      // final arbiter, just like understeer on a real banked corner.
      if (car.draftStrength > 0.15 && car.slingshotTime > 0) {
        car.input.throttle = 1;
        car.input.brake = 0;
      }
    }

    // --- lane choice --------------------------------------------------------
    this.decisionTimer -= dt;
    if (car.slingshotTime > 0.05) {
      this.decisionTimer = Math.max(this.decisionTimer, 0.16);
    } else if (this.decisionTimer <= 0 && !(car._avoidUntil > t)) {
      this.decisionTimer = 0.16 + ((car.index ?? 0) % 5) * 0.03;
      this._chooseLane(car, race);
    }
    car.aiTargetOffset = car.laneTarget;

    // --- slingshot request --------------------------------------------------
    if (!car.finished && car.slingshotTime <= 0 && car.slingshotCooldown <= 0
      && car.draftCharge >= OVAL.draftReadyAt * 0.80 && car.trafficAheadId
      && !(car._avoidUntil > t)) {
      const leader = race.carById.get(car.trafficAheadId);
      const finalPhase = car.lap >= Math.max(1, race.laps - 2);
      const mateAhead = leader && leader.driver.team === car.driver.team;
      // Team orders: hold station behind a teammate until the closing laps
      // unless we're much faster (e.g. on a different tyre/strategy).
      const threshold = mateAhead && !finalPhase ? 0.60 : Math.min(0.8, 0.30 + (0.62 - this.aggression) * 0.08);
      if (car.draftCharge >= threshold) {
        // Check there is at least one usable adjacent lane before asking.
        const usable = track.laneCenters.some((l) => Math.abs(l - car.laneTarget) > 1
          && this._laneClearance(car, l, race.cars, track.length, 11, 5.5) > 3.0);
        if (usable) return { wantsSlingshot: true };
      }
    }
    return {};
  }
}
