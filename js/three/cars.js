// Low-poly 3D Formula cars. RaceCarView is purely a presentation adapter:
// every metre of travel, steering angle, DRS state and brake input comes from
// the already-existing 2D simulation car object.

import * as THREE from '../../vendor/three/three.module.js?rev=20261230b';
import { clamp, smoothstep } from '../config.js?rev=20261230b';

const ROAD_Y = 0.012;
const stylesheet = { shadowOn: true };

/** Tapered eight-corner prism, forward = +X, up = +Y, right = +Z. */
function taperGeometry(length, rearHalfW, frontHalfW, rearBottom, rearTop, frontBottom, frontTop) {
  const xr = -length / 2;
  const xf = length / 2;
  const v = [
    [xr, rearTop, -rearHalfW], [xr, rearTop, rearHalfW],
    [xr, rearBottom, rearHalfW], [xr, rearBottom, -rearHalfW],
    [xf, frontTop, -frontHalfW], [xf, frontTop, frontHalfW],
    [xf, frontBottom, frontHalfW], [xf, frontBottom, -frontHalfW],
  ];
  const faces = [
    0, 1, 5, 0, 5, 4,       // top
    3, 7, 6, 3, 6, 2,       // bottom
    0, 4, 7, 0, 7, 3,       // left
    1, 2, 6, 1, 6, 5,       // right
    0, 3, 2, 0, 2, 1,       // rear
    4, 5, 6, 4, 6, 7,       // front
  ];
  const pos = new Float32Array(faces.length * 3);
  for (let i = 0; i < faces.length; i++) {
    const p = v[faces[i]];
    pos[i * 3] = p[0]; pos[i * 3 + 1] = p[1]; pos[i * 3 + 2] = p[2];
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.BufferAttribute(pos, 3));
  g.computeVertexNormals();
  g.computeBoundingSphere();
  return g;
}

const GEO = {
  box: new THREE.BoxGeometry(1, 1, 1).toNonIndexed(),
  tub: taperGeometry(2.0, 0.47, 0.31, 0.25, 0.63, 0.22, 0.50),
  nose: taperGeometry(1.9, 0.29, 0.09, 0.22, 0.46, 0.17, 0.29),
  engineCover: taperGeometry(1.4, 0.17, 0.28, 0.25, 0.78, 0.25, 0.82),
  helmet: new THREE.SphereGeometry(0.19, 9, 6),
  wheelF: new THREE.CylinderGeometry(0.34, 0.34, 0.30, 12, 1).rotateX(Math.PI / 2),
  wheelR: new THREE.CylinderGeometry(0.38, 0.38, 0.40, 12, 1).rotateX(Math.PI / 2),
  hubF: new THREE.CylinderGeometry(0.19, 0.19, 0.315, 8, 1).rotateX(Math.PI / 2),
  hubR: new THREE.CylinderGeometry(0.21, 0.21, 0.415, 8, 1).rotateX(Math.PI / 2),
  light: new THREE.BoxGeometry(0.055, 0.09, 0.16).toNonIndexed(),
};

const sharedMaterials = {
  dark: new THREE.MeshStandardMaterial({ color: 0x1b2220, roughness: 0.72, metalness: 0.18, flatShading: true }),
  tire: new THREE.MeshStandardMaterial({ color: 0x141817, roughness: 0.96, metalness: 0.0, flatShading: true }),
  hub: new THREE.MeshStandardMaterial({ color: 0xc7bfab, roughness: 0.55, metalness: 0.35, flatShading: true }),
  helmet: new THREE.MeshStandardMaterial({ color: 0xf1eadb, roughness: 0.55, metalness: 0.02, flatShading: true }),
  headlight: new THREE.MeshBasicMaterial({ color: 0xffe6ad }),
};

function transformMatrix(px, py, pz, sx = 1, sy = 1, sz = 1, rx = 0, ry = 0, rz = 0) {
  return new THREE.Matrix4().compose(
    new THREE.Vector3(px, py, pz),
    new THREE.Quaternion().setFromEuler(new THREE.Euler(rx, ry, rz, 'XYZ')),
    new THREE.Vector3(sx, sy, sz),
  );
}

function mergeParts(parts, material) {
  const positions = [];
  const normals = [];
  for (const part of parts) {
    const g = part.geo.index ? part.geo.toNonIndexed() : part.geo.clone();
    g.applyMatrix4(part.matrix);
    positions.push(...g.attributes.position.array);
    normals.push(...g.attributes.normal.array);
    g.dispose();
  }
  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
  geo.setAttribute('normal', new THREE.Float32BufferAttribute(normals, 3));
  geo.computeBoundingSphere();
  const mesh = new THREE.Mesh(geo, material);
  mesh.castShadow = stylesheet.shadowOn;
  return mesh;
}

function addPart(parts, geo, matrix) {
  parts.push({ geo, matrix });
}

function addBox(parts, sx, sy, sz, px, py, pz, rx = 0, ry = 0, rz = 0) {
  addPart(parts, GEO.box, transformMatrix(px, py, pz, sx, sy, sz, rx, ry, rz));
}

function addRod(parts, ax, ay, az, bx, by, bz, thickness = 0.038) {
  const dx = bx - ax;
  const dy = by - ay;
  const dz = bz - az;
  const len = Math.hypot(dx, dz);
  const ry = -Math.atan2(dz, dx);
  addBox(parts, len, thickness, thickness, (ax + bx) / 2, (ay + by) / 2, (az + bz) / 2, 0, ry, 0);
}

export class RaceCarView {
  constructor(car) {
    this.car = car;
    this.isPlayer = car.isPlayer;
    this.root = new THREE.Group();
    this.root.name = `car-${car.code}`;
    this.tilt = new THREE.Group();
    this.root.add(this.tilt);
    this.wheels = [];
    this.frontPivots = [];
    this.ownMaterials = [];
    this.ownGeometries = [];
    this.pitch = 0;
    this.roll = 0;
    this.flapAngle = 0.06;
    this.brakeGlow = 0.75;
    this.wheelSpin = 0;

    const paint = new THREE.MeshStandardMaterial({
      color: car.driver.color, roughness: 0.55, metalness: 0.12, flatShading: true,
    });
    const accent = new THREE.MeshStandardMaterial({
      color: car.driver.color2, roughness: 0.62, metalness: 0.06, flatShading: true,
    });
    const brakeMat = new THREE.MeshStandardMaterial({
      color: 0x3a0907, emissive: 0xff2418, emissiveIntensity: 0.75, roughness: 0.5, flatShading: true,
    });
    this.ownMaterials.push(paint, accent, brakeMat);
    this.brakeMat = brakeMat;

    // ---- static body: merged into a handful of coloured draw calls ----------
    const team = [];
    const trim = [];
    const dark = [];
    const lights = [];

    addPart(team, GEO.tub, transformMatrix(-0.16, 0, 0));
    addPart(team, GEO.nose, transformMatrix(1.66, 0, 0));
    addPart(team, GEO.engineCover, transformMatrix(-0.80, 0, 0));
    addBox(team, 1.55, 0.34, 0.40, -0.47, 0.45, 0.56, 0, 0, -0.035);
    addBox(team, 1.55, 0.34, 0.40, -0.47, 0.45, -0.56, 0, 0, -0.035);
    addBox(team, 0.36, 0.26, 0.30, -0.45, 0.86, 0);          // airbox
    addBox(team, 0.34, 0.05, 1.48, -2.12, 1.02, 0);          // rear wing main plane
    addBox(team, 0.46, 0.045, 1.68, 2.42, 0.14, 0);          // front wing main plane
    addBox(trim, 0.44, 0.50, 0.05, -2.12, 0.82, 0.75);       // rear endplates
    addBox(trim, 0.44, 0.50, 0.05, -2.12, 0.82, -0.75);
    addBox(trim, 0.44, 0.19, 0.045, 2.42, 0.19, 0.82);       // front endplates
    addBox(trim, 0.44, 0.19, 0.045, 2.42, 0.19, -0.82);
    addBox(trim, 0.27, 0.035, 1.54, 2.56, 0.225, 0, 0, 0, -0.24); // front flap
    addBox(trim, 0.78, 0.025, 0.20, 0.93, 0.585, 0, 0, 0, -0.095); // nose stripe
    addBox(trim, 0.48, 0.035, 0.22, -0.80, 0.805, 0);       // engine cover stripe
    addBox(trim, 0.30, 0.035, 0.14, -2.12, 1.06, 0.38);       // wing detail

    addBox(dark, 3.62, 0.06, 1.25, -0.15, 0.16, 0);           // floor
    addBox(dark, 0.74, 0.085, 0.37, 0.03, 0.61, 0);           // cockpit opening
    addBox(dark, 0.16, 0.22, 0.32, 0.31, 0.50, 0.56);         // sidepod intakes
    addBox(dark, 0.16, 0.22, 0.32, 0.31, 0.50, -0.56);
    addBox(dark, 0.10, 0.56, 0.05, -2.15, 0.64, 0.33);        // rear wing pylons
    addBox(dark, 0.10, 0.56, 0.05, -2.15, 0.64, -0.33);
    addBox(dark, 0.11, 0.05, 0.27, 0.08, 0.69, 0);            // visor
    addBox(dark, 0.16, 0.20, 0.26, -0.06, 0.60, 0);            // seat / headrest
    addRod(dark, 0.86, 0.38, 0.25, 1.45, 0.34, 0.78);         // upper wishbones
    addRod(dark, 0.86, 0.38, -0.25, 1.45, 0.34, -0.78);
    addRod(dark, -1.12, 0.38, 0.25, -1.45, 0.38, 0.79);
    addRod(dark, -1.12, 0.38, -0.25, -1.45, 0.38, -0.79);
    addRod(dark, 0.90, 0.29, 0.25, 1.45, 0.22, 0.77, 0.03);
    addRod(dark, 0.90, 0.29, -0.25, 1.45, 0.22, -0.77, 0.03);
    addRod(dark, -1.10, 0.29, 0.25, -1.45, 0.24, 0.78, 0.03);
    addRod(dark, -1.10, 0.29, -0.25, -1.45, 0.24, -0.78, 0.03);
    addBox(dark, 0.34, 0.11, 1.05, -2.05, 0.21, 0, 0, 0, 0.10); // diffuser

    addBox(lights, 0.055, 0.09, 0.16, 2.60, 0.255, 0.82);     // front wing light slivers
    addBox(lights, 0.055, 0.09, 0.16, 2.60, 0.255, -0.82);

    this.bodyMeshes = [
      mergeParts(team, paint),
      mergeParts(trim, accent),
      mergeParts(dark, sharedMaterials.dark),
      mergeParts(lights, sharedMaterials.headlight),
    ];
    const helmetGeo = GEO.helmet.clone();
    helmetGeo.applyMatrix4(transformMatrix(-0.06, 0.75, 0, 0.92, 1.05, 1.0));
    this.ownGeometries.push(helmetGeo);
    const helmetMesh = new THREE.Mesh(helmetGeo, sharedMaterials.helmet);
    helmetMesh.castShadow = stylesheet.shadowOn;
    this.bodyMeshes.push(helmetMesh);
    for (const mesh of this.bodyMeshes) {
      this.tilt.add(mesh);
      if (mesh !== helmetMesh) this.ownGeometries.push(mesh.geometry);
    }

    // ---- DRS rear-wing flap ------------------------------------------------
    this.flapPivot = new THREE.Group();
    this.flapPivot.position.set(-2.10, 1.045, 0);
    this.flapPivot.rotation.z = this.flapAngle;
    const flapGeo = new THREE.BoxGeometry(0.25, 0.035, 1.36).toNonIndexed();
    this.ownGeometries.push(flapGeo);
    this.flap = new THREE.Mesh(flapGeo, accent);
    this.flap.position.set(-0.015, 0, 0);
    this.flap.castShadow = stylesheet.shadowOn;
    this.flapPivot.add(this.flap);
    this.tilt.add(this.flapPivot);

    // ---- wheels (four spinning cylinders + lighter hubs) -------------------
    const wheelDefs = [
      { x: 1.45, z: 0.84, r: 0.34, geo: GEO.wheelF, hub: GEO.hubF, front: true },
      { x: 1.45, z: -0.84, r: 0.34, geo: GEO.wheelF, hub: GEO.hubF, front: true },
      { x: -1.45, z: 0.89, r: 0.38, geo: GEO.wheelR, hub: GEO.hubR, front: false },
      { x: -1.45, z: -0.89, r: 0.38, geo: GEO.wheelR, hub: GEO.hubR, front: false },
    ];
    for (const def of wheelDefs) {
      const holder = new THREE.Group();
      holder.position.set(def.x, def.r, def.z);
      const spin = new THREE.Group();
      const tire = new THREE.Mesh(def.geo, sharedMaterials.tire);
      const hub = new THREE.Mesh(def.hub, sharedMaterials.hub);
      tire.castShadow = stylesheet.shadowOn;
      hub.castShadow = false;
      spin.add(tire, hub);
      holder.add(spin);
      this.tilt.add(holder);
      this.wheels.push({ spin, radius: def.r, holder });
      if (def.front) this.frontPivots.push(holder);
    }

    // ---- rear rain light / brake light -------------------------------------
    const brakeGeo = new THREE.BoxGeometry(0.055, 0.11, 0.17).toNonIndexed();
    this.ownGeometries.push(brakeGeo);
    this.brakeLight = new THREE.Mesh(brakeGeo, brakeMat);
    this.brakeLight.position.set(-2.27, 0.70, 0);
    this.tilt.add(this.brakeLight);

    this.root.position.set(car.x, ROAD_Y, car.y);
    this.root.rotation.y = -car.angle;
  }

  update(car, dt) {
    this.root.position.set(car.x, Number.isFinite(car.renderY) ? car.renderY : ROAD_Y, car.y);
    this.root.rotation.y = -car.angle;
    const speedF = clamp((car.speed || 0) / 82, 0, 1);
    const rollTarget = clamp(-car.steer * (0.2 + 0.8 * speedF) * 0.052, -0.06, 0.06);
    const pitchTarget = clamp((car.longAccel || 0) * 0.0022, -0.042, 0.036);
    if (dt > 0) {
      const k = 1 - Math.exp(-dt * 8.5);
      this.roll += (rollTarget - this.roll) * k;
      this.pitch += (pitchTarget - this.pitch) * k;
      this.wheelSpin -= (car.vF || 0) * dt / 0.36;
    }
    // Oval Racing supplies bankRoll (the banked surface's cross-slope);
    // formula cars leave it undefined, so their pose is bit-for-bit unchanged.
    this.tilt.rotation.x = this.roll + (car.bankRoll || 0);
    this.tilt.rotation.z = this.pitch;
    this.tilt.position.y = Math.sin(this.wheelSpin * 0.015) * 0.004 * speedF;
    for (const w of this.wheels) w.spin.rotation.z = this.wheelSpin / (w.radius / 0.36);
    const steerAngle = -clamp(car.steer || 0, -1, 1) * 0.34;
    for (const p of this.frontPivots) p.rotation.y = steerAngle;
    const flapTarget = car.drsOpen ? 0.58 : 0.055;
    if (dt > 0) this.flapAngle += (flapTarget - this.flapAngle) * (1 - Math.exp(-dt * 12));
    this.flapPivot.rotation.z = this.flapAngle;
    const brakeTarget = (car.brake || 0) > 0.08 ? 3.1 : 0.75;
    if (dt > 0) this.brakeGlow += (brakeTarget - this.brakeGlow) * (1 - Math.exp(-dt * 16));
    this.brakeMat.emissiveIntensity = this.brakeGlow;
  }

  dispose() {
    for (const g of this.ownGeometries) g.dispose();
    for (const m of this.ownMaterials) m.dispose();
  }
}
