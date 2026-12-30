// Chase camera for the 3D version. It follows the same car pose the physics
// already produces, with a damped yaw spring (inertia / lag), smoothed FOV,
// distance and height. No positional "drone" shots: it is always a modest
// third-person chase camera behind and above the player's car.

import { clamp, lerp, smoothstep, wrapAngle } from '../config.js?rev=20261230b';

const YAW_OMEGA = 4.8;
const YAW_ZETA = 0.9;
const YAW_MAX_LAG = 0.32;

export class ChaseCamera {
  constructor(camera) {
    this.camera = camera;
    this.yaw = 0;
    this.yawVel = 0;
    this.fov = 56;
    this.dist = 8.3;
    this.height = 3.95;
    this.lookAhead = 4.4;
    this.lookHeight = 0.72;
    this.rumble = 0;
    this.kick = 0;
    this.inited = false;
    this.lastX = 0;
    this.lastZ = 0;
    this.lastUpdateMs = 0;
    this.baseY = 0;
    this.ovalFraming = false;
  }

  reset(player) {
    this.yaw = player.angle;
    this.yawVel = 0;
    this.lastX = player.x;
    this.lastZ = player.y;
    this.fov = 55;
    this.dist = 7.6;
    this.height = 3.75;
    this.lookAhead = 4.0;
    this.lookHeight = 0.72;
    if (this.ovalFraming) {
      // Oval framing puts the car itself near the centre of the viewport
      // instead of the road-course lower-third framing.
      this.fov = 56;
      this.dist = 7.5;
      this.height = 3.75;
      this.lookAhead = 1.55;
      this.lookHeight = 0.75;
    }
    this.rumble = 0;
    this.kick = 0;
    this.baseY = Number.isFinite(player.renderY) ? player.renderY : 0;
    this.inited = true;
  }

  addKick(amount) {
    this.kick = Math.max(this.kick, amount);
  }

  /**
   * @param {number} dt seconds (0 while paused)
   * @param {object} player simulation car
   * @param {object} settings user settings (cameraShake)
   * @param {string} mode countdown / racing / paused / finished
   * @param {number} time renderer clock
   */
  update(dt, player, settings, mode, time) {
    if (!this.inited) this.reset(player);

    // Teleports (recover to track, restart) should not make the camera fly
    // across the whole circuit; snap the rig behind the car.
    if (dt > 0 && Math.hypot(player.x - this.lastX, player.y - this.lastZ) > 16) {
      this.reset(player);
    }
    this.lastX = player.x;
    this.lastZ = player.y;
    const targetBaseY = Number.isFinite(player.renderY) ? player.renderY : 0;

    const speedF = clamp((player.speed || 0) / 82, 0, 1);
    const easedSpeed = smoothstep(0.04, 1, speedF);
    let targetFov = lerp(57, 64, easedSpeed);
    let targetDist = lerp(8.25, 9.15, easedSpeed);
    let targetHeight = lerp(3.9, 4.25, easedSpeed);
    let targetLookAhead = lerp(4.25, 5.8, easedSpeed);
    let targetLookHeight = 0.72;
    if (mode === 'countdown') {
      targetFov = 55;
      targetDist = 7.6;
      targetHeight = 3.75;
      targetLookAhead = 3.8;
    } else if (mode === 'finished') {
      targetFov = 59;
      targetDist = 9.4;
      targetHeight = 4.4;
      targetLookAhead = 5.0;
    }
    if (this.ovalFraming) {
      targetFov = lerp(58, 66, easedSpeed);
      targetDist = lerp(8.0, 8.9, easedSpeed);
      targetHeight = lerp(4.0, 4.35, easedSpeed);
      targetLookAhead = lerp(1.55, 2.25, easedSpeed);
      targetLookHeight = 0.75;
      if (mode === 'countdown') {
        targetFov = 56; targetDist = 7.5; targetHeight = 3.75; targetLookAhead = 1.55;
      } else if (mode === 'finished') {
        targetFov = 60; targetDist = 8.8; targetHeight = 4.35; targetLookAhead = 2.1;
      }
    }

    if (dt > 0) {
      // Damped angular spring toward the car heading. The lag is deliberately
      // visible through a corner, but bounded so the car never spins around
      // the view and the camera never becomes a top-down view.
      const subSteps = Math.min(8, Math.max(1, Math.ceil(dt / 0.012)));
      const h = dt / subSteps;
      for (let i = 0; i < subSteps; i++) {
        const err = wrapAngle(player.angle - this.yaw);
        const accel = YAW_OMEGA * YAW_OMEGA * err - 2 * YAW_ZETA * YAW_OMEGA * this.yawVel;
        this.yawVel += accel * h;
        this.yaw += this.yawVel * h;
        const lag = wrapAngle(this.yaw - player.angle);
        if (Math.abs(lag) > YAW_MAX_LAG) {
          this.yaw -= lag - Math.sign(lag) * YAW_MAX_LAG;
          this.yawVel *= 0.35;
        }
      }
      const kFast = 1 - Math.exp(-dt * 6);
      const kSlow = 1 - Math.exp(-dt * 2.5);
      this.fov += (targetFov - this.fov) * kSlow;
      this.dist += (targetDist - this.dist) * kSlow;
      this.height += (targetHeight - this.height) * kSlow;
      this.lookAhead += (targetLookAhead - this.lookAhead) * kFast;
      this.lookHeight += (targetLookHeight - this.lookHeight) * kFast;
      this.baseY += (targetBaseY - this.baseY) * (1 - Math.exp(-dt * 5.2));

      let rumble = 0;
      if (settings?.cameraShake !== false && mode === 'racing') {
        const surf = player.surface || {};
        rumble = (surf.rumble || 0) * clamp(player.speed / 35, 0, 1) * 0.22;
        rumble += clamp(player.wheelspinVisual || 0, 0, 1) * 0.075;
      }
      this.rumble += (rumble - this.rumble) * Math.min(1, dt * 12);
      this.kick *= Math.exp(-dt * 7.2);
      if (this.kick < 0.002) this.kick = 0;
    } else this.baseY = targetBaseY;

    // Keep the car anchored horizontally on the camera axis. Position is
    // derived from the smoothed yaw so the camera naturally eases behind
    // corners instead of snapping. The car's look-at point sits ahead of it,
    // which leaves the nose at the centre-lower part of the frame.
    const fx = Math.cos(this.yaw);
    const fz = Math.sin(this.yaw);
    const shakeAmp = (settings?.cameraShake !== false ? this.kick * 0.2 + this.rumble : 0);
    this.lastUpdateMs = time;
    const ox = shakeAmp * (Math.sin(time * 49) + Math.sin(time * 73 + 1.7) * 0.45);
    const oy = shakeAmp * Math.cos(time * 57 + 0.6) * 0.55;
    const oz = shakeAmp * Math.cos(time * 41) * 0.55;
    this.camera.position.set(
      player.x - fx * this.dist + ox,
      this.baseY + this.height + oy,
      player.y - fz * this.dist + oz,
    );
    const lx = player.x + fx * this.lookAhead;
    const lz = player.y + fz * this.lookAhead;
    this.camera.lookAt(lx + ox * 0.2, this.baseY + this.lookHeight + oy * 0.2, lz + oz * 0.2);
    this.camera.fov = this.fov;
    this.camera.updateProjectionMatrix();
  }
}
