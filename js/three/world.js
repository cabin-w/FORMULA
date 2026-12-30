// Static Three.js world built from the existing Track data.
// The 2D simulation stays authoritative: points, normals, kerbs, runoff,
// walls, racing line, DRS zone and grid slots are all derived from Track.

import * as THREE from '../../vendor/three/three.module.js?rev=20261230b';
import { CIRCUIT, DRIVERS } from '../config.js?rev=20261230b';
import { COLORS, TriBuilder, canvasTexture, mulberry32, color } from './utils.js?rev=20261230b';

const Y = Object.freeze({
  road: 0.0,
  runoff: -0.018,
  kerb: 0.028,
  line: 0.033,
  racingLine: 0.04,
  ground: -0.035,
  water: 0.038,
  sideBottom: -0.3,
});

function smooth(a, b, x) {
  const t = Math.min(1, Math.max(0, (x - a) / (b - a)));
  return t * t * (3 - 2 * t);
}

function tiltYaw(angle) {
  return new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(0, 1, 0), angle);
}

export function buildWorld(track) {
  return new WorldBuilder(track).build();
}

class WorldBuilder {
  constructor(track) {
    this.track = track;
    this.group = new THREE.Group();
    this.group.name = 'formula-world';
    this.boxGeo = new THREE.BoxGeometry(1, 1, 1);
    this.structureInstances = [];
    this.barrierPostInstances = [];
    this.gantry = null;
    this.racingLine = null;
    this.lake = { cx: 486, cy: 344, rx: 154, ry: 61, rot: -0.07 };
    this.terrainBounds = null;
    this._rng = mulberry32(90210);
    this.mats = this._makeMaterials();
  }

  _makeMaterials() {
    return {
      road: new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.93, metalness: 0.02 }),
      ribbon: new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.9, metalness: 0.0, side: THREE.DoubleSide }),
      top: new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.86, metalness: 0.0 }),
      wall: new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.82, metalness: 0.04, side: THREE.DoubleSide }),
      terrain: new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 1.0, metalness: 0.0, flatShading: true }),
      box: new THREE.MeshStandardMaterial({ color: 0xffffff, roughness: 0.84, metalness: 0.03, flatShading: true }),
      foliage: new THREE.MeshStandardMaterial({ color: 0xffffff, roughness: 0.96, metalness: 0.0, flatShading: true }),
      rock: new THREE.MeshStandardMaterial({ color: 0xffffff, roughness: 1.0, metalness: 0.0, flatShading: true }),
      mountain: new THREE.MeshStandardMaterial({ color: 0xffffff, roughness: 1.0, metalness: 0.0, flatShading: true }),
      water: new THREE.MeshStandardMaterial({ color: COLORS.water, roughness: 0.22, metalness: 0.15 }),
      sand: new THREE.MeshStandardMaterial({ color: COLORS.sand, roughness: 0.95, metalness: 0.0 }),
      racingLine: new THREE.MeshStandardMaterial({
        vertexColors: true, roughness: 0.7, metalness: 0.0, transparent: true, opacity: 0.76,
        depthWrite: false, polygonOffset: true, polygonOffsetFactor: -2, polygonOffsetUnits: -2,
      }),
      lamp: new THREE.MeshBasicMaterial({ color: COLORS.lamp }),
    };
  }

  build() {
    this._buildTerrain();
    this._buildLake();
    this._buildRoad();
    this._buildRunoff();
    this._buildKerbs();
    this._buildMarkings();
    this._buildRacingLine();
    this._buildBarriers();
    this._buildStands();
    this._buildPitComplex();
    this._buildTrees();
    this._buildMountains();
    this._buildLightPoles();
    this._buildBillboards();
    this._buildMarkers();
    this._buildGantry();
    this._finishBoxInstances(this.structureInstances, this.mats.box, 'architecture', true, true);
    this._finishBoxInstances(this.barrierPostInstances, this.mats.box, 'barrier-posts', false, false);

    return {
      group: this.group,
      gantry: this.gantry,
      racingLine: this.racingLine,
      terrainBounds: this.terrainBounds,
      lake: this.lake,
      updateGantryLights: (state) => this.updateGantryLights(state),
    };
  }

  // -------------------------------------------------------------------------
  // Terrain helpers
  // -------------------------------------------------------------------------

  _nearestSample(x, z) {
    const t = this.track;
    let bestD2 = Infinity;
    let best = 0;
    for (let i = 0; i < t.n; i += 2) {
      const dx = x - t.px[i];
      const dz = z - t.py[i];
      const d2 = dx * dx + dz * dz;
      if (d2 < bestD2) { bestD2 = d2; best = i; }
    }
    return { dist: Math.sqrt(bestD2), index: best };
  }

  _lakeMetric(x, z) {
    const l = this.lake;
    const dx = x - l.cx;
    const dz = z - l.cy;
    const lx = dx * Math.cos(l.rot) + dz * Math.sin(l.rot);
    const ly = -dx * Math.sin(l.rot) + dz * Math.cos(l.rot);
    return Math.hypot(lx / l.rx, ly / l.ry);
  }

  _heightAt(x, z, dist, lakeD = this._lakeMetric(x, z)) {
    const lakeMask = 1 - smooth(0.95, 1.32, lakeD);
    const ridge = 0.5 + 0.25 * Math.sin(x * 0.012 + z * 0.0045 + 1.3)
      + 0.2 * Math.cos(z * 0.013 - x * 0.0045 + 0.4);
    const near = smooth(32, 72, dist) * (0.5 + 0.9 * Math.sin(x * 0.052 + 0.3) * Math.cos(z * 0.047 - 0.2));
    const far = smooth(36, 210, dist) * (10 + 22 * ridge);
    return Y.ground + (near + far) * (1 - 0.97 * lakeMask);
  }

  _sceneryForbidden(x, z, dist, nearestIndex) {
    const t = this.track;
    if (dist < 32) return true;
    if (this._lakeMetric(x, z) < 1.35) return true;
    if (dist < 66) {
      const i = nearestIndex;
      const s = i * t.step;
      const lat = (x - t.px[i]) * t.nx[i] + (z - t.py[i]) * t.ny[i];
      if (lat > 0 && s > 24 && s < 655 && lat < t.wallOffsetR[i] + 48) return true;
      for (const [a, b] of (this.standZones || [])) {
        if (lat < 0 && s > a - 10 && s < b + 10 && -lat < t.wallOffsetL[i] + 17) return true;
      }
    }
    return false;
  }

  _buildTerrain() {
    const t = this.track;
    const margin = 430;
    const x0 = t.bounds.minX - margin;
    const x1 = t.bounds.maxX + margin;
    const z0 = t.bounds.minY - margin;
    const z1 = t.bounds.maxY + margin;
    const cols = 86;
    const rows = 76;
    this.terrainBounds = { x0, x1, z0, z1 };
    const positions = new Float32Array((cols + 1) * (rows + 1) * 3);
    const colors = new Float32Array((cols + 1) * (rows + 1) * 3);
    const indices = [];
    const gBase = color(COLORS.grass);
    const gLight = color(COLORS.grassLight);
    const gDark = color(COLORS.grassDark);
    const gDry = color(COLORS.grassDry);
    const sand = color(COLORS.sand);
    const tmp = new THREE.Color();
    let k = 0;
    for (let iz = 0; iz <= rows; iz++) {
      const z = z0 + (z1 - z0) * (iz / rows);
      for (let ix = 0; ix <= cols; ix++) {
        const x = x0 + (x1 - x0) * (ix / cols);
        const near = this._nearestSample(x, z);
        const lakeD = this._lakeMetric(x, z);
        const lakeMask = 1 - smooth(0.95, 1.32, lakeD);
        const h = this._heightAt(x, z, near.dist, lakeD);
        positions[k * 3] = x; positions[k * 3 + 1] = h; positions[k * 3 + 2] = z;
        const n1 = 0.5 + 0.28 * Math.sin(x * 0.021 + z * 0.013 + 1.1) + 0.22 * Math.sin(x * 0.055 - z * 0.047);
        tmp.copy(gBase).lerp(gLight, Math.min(1, Math.max(0, n1)));
        if (near.dist < 42) tmp.lerp(gDark, 0.28);
        const dry = smooth(8, 24, h - Y.ground);
        tmp.lerp(gDry, dry * 0.36);
        if (lakeMask > 0.15) tmp.lerp(sand, Math.min(1, lakeMask) * 0.68);
        colors[k * 3] = tmp.r; colors[k * 3 + 1] = tmp.g; colors[k * 3 + 2] = tmp.b;
        k += 1;
      }
    }
    for (let iz = 0; iz < rows; iz++) {
      for (let ix = 0; ix < cols; ix++) {
        const a = iz * (cols + 1) + ix;
        const b = a + 1;
        const d = a + (cols + 1);
        const c = d + 1;
        indices.push(a, c, b, a, d, c);
      }
    }
    const geo = new THREE.BufferGeometry();
    geo.setAttribute('position', new THREE.BufferAttribute(positions, 3));
    geo.setAttribute('color', new THREE.BufferAttribute(colors, 3));
    geo.setIndex(indices);
    geo.computeVertexNormals();
    geo.computeBoundingSphere();
    const terrain = new THREE.Mesh(geo, this.mats.terrain);
    terrain.name = 'terrain';
    terrain.receiveShadow = true;
    this.group.add(terrain);
    this.terrain = terrain;

    // A huge, quiet ground disc below everything fills the horizon under fog.
    const outer = new THREE.CircleGeometry(2100, 36);
    outer.rotateX(-Math.PI / 2);
    const outerMesh = new THREE.Mesh(
      outer,
      new THREE.MeshStandardMaterial({ color: '#5a6c57', roughness: 1.0, metalness: 0 }),
    );
    outerMesh.position.set(t.cx, -0.16, t.cy);
    outerMesh.name = 'outer-ground';
    outerMesh.receiveShadow = false;
    this.group.add(outerMesh);
  }

  _buildLake() {
    const l = this.lake;
    const lobes = [1, 0.96, 1.05, 0.93, 1.02, 0.89, 1.03, 0.95, 1.07, 0.94, 0.98, 1.03];
    const points = [];
    for (let k = 0; k < 20; k++) {
      const a = (k / 20) * Math.PI * 2;
      const rr = lobes[k % lobes.length];
      const lx = Math.cos(a) * l.rx * rr;
      const ly = Math.sin(a) * l.ry * rr;
      points.push([
        l.cx + lx * Math.cos(l.rot) - ly * Math.sin(l.rot),
        l.cy + lx * Math.sin(l.rot) + ly * Math.cos(l.rot),
      ]);
    }
    const makeShape = (scale) => {
      const shape = new THREE.Shape();
      points.forEach(([wx, wz], i) => {
        const x = l.cx + (wx - l.cx) * scale;
        const z = l.cy + (wz - l.cy) * scale;
        if (i === 0) shape.moveTo(x, -z); else shape.lineTo(x, -z);
      });
      shape.closePath();
      const geo = new THREE.ShapeGeometry(shape, 24);
      geo.rotateX(-Math.PI / 2);
      return geo;
    };
    const sandGeo = makeShape(1.075);
    const sand = new THREE.Mesh(sandGeo, this.mats.sand);
    sand.position.y = Y.ground + 0.008;
    sand.name = 'lake-shore';
    sand.receiveShadow = false;
    this.group.add(sand);
    const waterGeo = makeShape(0.96);
    const water = new THREE.Mesh(waterGeo, this.mats.water);
    water.position.y = Y.water;
    water.name = 'lake-water';
    water.receiveShadow = false;
    this.group.add(water);
    this.lakeOutline = points;

    // A few low-poly instanced reeds / rocks break up the shoreline.
    const rng = mulberry32(482);
    const rocks = [];
    for (let i = 0; i < 26; i++) {
      const k = Math.floor(rng() * points.length);
      const pt = points[k];
      const f = 1.03 + rng() * 0.06;
      const x = l.cx + (pt[0] - l.cx) * f;
      const z = l.cy + (pt[1] - l.cy) * f;
      const s = 0.45 + rng() * 1.15;
      rocks.push({ x, y: Y.ground + s * 0.24, z, sx: s, sy: s * 0.62, sz: s * 0.86, ry: rng() * 6 });
    }
    this._buildRocks(rocks, 'lake-rocks');
  }

  // -------------------------------------------------------------------------
  // Circuit surface
  // -------------------------------------------------------------------------

  _buildRoad() {
    const t = this.track;
    const n = t.n;
    const tb = new TriBuilder();
    const palette = [color(COLORS.asphalt), color(COLORS.asphaltAlt), color(COLORS.asphalt), color('#303a37')];
    for (let i = 0; i < n; i++) {
      const j = (i + 1) % n;
      const hi = t.halfWidth[i];
      const hj = t.halfWidth[j];
      const A = [t.px[i] - t.nx[i] * hi, Y.road, t.py[i] - t.ny[i] * hi];
      const B = [t.px[i] + t.nx[i] * hi, Y.road, t.py[i] + t.ny[i] * hi];
      const C = [t.px[j] + t.nx[j] * hj, Y.road, t.py[j] + t.ny[j] * hj];
      const D = [t.px[j] - t.nx[j] * hj, Y.road, t.py[j] - t.ny[j] * hj];
      tb.quad(A, B, C, D, palette[i % palette.length]);
    }
    const road = tb.mesh(this.mats.road, 'road');
    road.receiveShadow = true;
    road.castShadow = false;
    this.group.add(road);

    // Real road thickness: visible side walls drop to the terrain.
    const sides = new TriBuilder();
    const sideDark = color('#1e2724');
    const sideLight = color('#28322e');
    for (let i = 0; i < n; i++) {
      const j = (i + 1) % n;
      for (const side of [-1, 1]) {
        const ai = side * t.halfWidth[i];
        const aj = side * t.halfWidth[j];
        const p0 = [t.px[i] + t.nx[i] * ai, Y.road, t.py[i] + t.ny[i] * ai];
        const p1 = [t.px[j] + t.nx[j] * aj, Y.road, t.py[j] + t.ny[j] * aj];
        const q0 = [p0[0], Y.sideBottom, p0[2]];
        const q1 = [p1[0], Y.sideBottom, p1[2]];
        sides.quad(p0, q0, q1, p1, (i + (side > 0 ? 1 : 0)) % 5 === 0 ? sideLight : sideDark);
      }
    }
    const sideMesh = sides.mesh(this.mats.wall, 'road-sides');
    sideMesh.receiveShadow = false;
    this.group.add(sideMesh);
  }

  _buildRunoff() {
    const t = this.track;
    const n = t.n;
    const tb = new TriBuilder();
    const cRunoff = color(COLORS.runoff);
    const cGravelA = color(COLORS.gravel);
    const cGravelB = color('#ad946f');
    for (let i = 0; i < n; i++) {
      const j = (i + 1) % n;
      for (const side of [-1, 1]) {
        const hwI = t.halfWidth[i];
        const hwJ = t.halfWidth[j];
        const kWi = t.kerbWidth[i];
        const kWj = t.kerbWidth[j];
        const rwI = side > 0 ? t.runoffR[i] : t.runoffL[i];
        const rwJ = side > 0 ? t.runoffR[j] : t.runoffL[j];
        const innerI = hwI + kWi;
        const innerJ = hwJ + kWj;
        const outerI = innerI + rwI;
        const outerJ = innerJ + rwJ;
        let aI; let aJ; let bI; let bJ;
        if (side > 0) {
          aI = innerI; aJ = innerJ; bI = outerI; bJ = outerJ;
        } else {
          aI = -outerI; aJ = -outerJ; bI = -innerI; bJ = -innerJ;
        }
        const A = [t.px[i] + t.nx[i] * aI, Y.runoff, t.py[i] + t.ny[i] * aI];
        const B = [t.px[i] + t.nx[i] * bI, Y.runoff, t.py[i] + t.ny[i] * bI];
        const C = [t.px[j] + t.nx[j] * bJ, Y.runoff, t.py[j] + t.ny[j] * bJ];
        const D = [t.px[j] + t.nx[j] * aJ, Y.runoff, t.py[j] + t.ny[j] * aJ];
        const gravel = side > 0 ? t.gravelR[i] : t.gravelL[i];
        const col = gravel ? (i % 5 === 0 ? cGravelB : cGravelA) : cRunoff;
        tb.quad(A, B, C, D, col);
      }
    }
    const mesh = tb.mesh(this.mats.ribbon, 'runoff');
    mesh.receiveShadow = true;
    this.group.add(mesh);
  }

  _buildKerbs() {
    const t = this.track;
    const n = t.n;
    const tb = new TriBuilder();
    const cRed = color(COLORS.kerbRed);
    const cCream = color(COLORS.kerbCream);
    for (let i = 0; i < n; i++) {
      const j = (i + 1) % n;
      if (t.kerbWidth[i] < 0.15 || t.kerbWidth[j] < 0.15) continue;
      for (const side of [-1, 1]) {
        const hwI = t.halfWidth[i];
        const hwJ = t.halfWidth[j];
        const kwI = t.kerbWidth[i];
        const kwJ = t.kerbWidth[j];
        let aI; let aJ; let bI; let bJ;
        if (side > 0) {
          aI = hwI + 0.02; aJ = hwJ + 0.02; bI = hwI + kwI; bJ = hwJ + kwJ;
        } else {
          aI = -(hwI + kwI); aJ = -(hwJ + kwJ); bI = -(hwI + 0.02); bJ = -(hwJ + 0.02);
        }
        const A = [t.px[i] + t.nx[i] * aI, Y.kerb, t.py[i] + t.ny[i] * aI];
        const B = [t.px[i] + t.nx[i] * bI, Y.kerb, t.py[i] + t.ny[i] * bI];
        const C = [t.px[j] + t.nx[j] * bJ, Y.kerb, t.py[j] + t.ny[j] * bJ];
        const D = [t.px[j] + t.nx[j] * aJ, Y.kerb, t.py[j] + t.ny[j] * aJ];
        tb.quad(A, B, C, D, i % 2 === 0 ? cRed : cCream);
      }
    }
    const mesh = tb.mesh(this.mats.top, 'kerbs');
    mesh.receiveShadow = true;
    this.group.add(mesh);
  }

  _paintRect(tb, sA, sB, oA, oB, col, y = Y.line) {
    const t = this.track;
    const A = t.pointAt(sA, oA);
    const B = t.pointAt(sA, oB);
    const C = t.pointAt(sB, oB);
    const D = t.pointAt(sB, oA);
    tb.quad([A.x, y, A.y], [B.x, y, B.y], [C.x, y, C.y], [D.x, y, D.y], col);
  }

  _buildMarkings() {
    const t = this.track;
    const n = t.n;
    const tb = new TriBuilder();
    const cLine = color(COLORS.line);
    const cDim = color(COLORS.lineDim);
    const cBlack = color('#151a19');
    const cAcid = color(COLORS.acid);
    // Continuous edge lines just inside both sides of the asphalt.
    for (let i = 0; i < n; i++) {
      const j = (i + 1) % n;
      for (const side of [-1, 1]) {
        const inI = side > 0 ? t.halfWidth[i] - 0.44 : -(t.halfWidth[i] - 0.29);
        const outI = side > 0 ? t.halfWidth[i] - 0.29 : -(t.halfWidth[i] - 0.44);
        const inJ = side > 0 ? t.halfWidth[j] - 0.44 : -(t.halfWidth[j] - 0.29);
        const outJ = side > 0 ? t.halfWidth[j] - 0.29 : -(t.halfWidth[j] - 0.44);
        const A = t.pointAt(i * t.step, inI);
        const B = t.pointAt(i * t.step, outI);
        const C = t.pointAt(j * t.step, outJ);
        const D = t.pointAt(j * t.step, inJ);
        tb.quad([A.x, Y.line, A.y], [B.x, Y.line, B.y], [C.x, Y.line, C.y], [D.x, Y.line, D.y], cLine);
      }
    }
    // Dashed centre markings make the direction of travel legible in 3D.
    for (let i = 0; i < n; i += 5) {
      const s = i * t.step;
      this._paintRect(tb, s, s + 2.7, -0.06, 0.06, cDim, Y.line - 0.004);
    }
    // Grid slots exactly where Race places the cars.
    for (let slot = 0; slot < DRIVERS.length; slot++) {
      const row = Math.floor(slot / 2);
      const col = slot % 2;
      const s = t.length - 9.5 - row * 8.8 - (col === 1 ? 2.6 : 0);
      const o = col === 1 ? 2.15 : -2.15;
      this._paintRect(tb, s - 0.11, s + 0.11, o - 0.95, o + 0.95, cLine, Y.line + 0.001);
      this._paintRect(tb, s - 2.5, s, o + 0.86, o + 0.95, cLine, Y.line + 0.001);
      this._paintRect(tb, s - 2.5, s, o - 0.95, o - 0.86, cLine, Y.line + 0.001);
    }
    // Start / finish chequered strip.
    const cols = 16;
    const hw0 = t.halfWidthAt(0) - 0.35;
    for (let c = 0; c < cols; c++) {
      const o0 = -hw0 + (2 * hw0) * (c / cols);
      const o1 = -hw0 + (2 * hw0) * ((c + 1) / cols);
      for (let r = 0; r < 2; r++) {
        const s0 = -0.9 + r * 0.9;
        this._paintRect(tb, s0, s0 + 0.9, o0, o1, (c + r) % 2 === 0 ? cLine : cBlack, Y.line + 0.006);
      }
    }
    // DRS detection line and the lime glow of the DRS zone.
    this._paintRect(tb, CIRCUIT.drsDetectS - 0.16, CIRCUIT.drsDetectS + 0.16, -hw0, hw0, cLine, Y.line + 0.004);
    this._paintRect(tb, CIRCUIT.drsStartS - 0.15, CIRCUIT.drsStartS + 0.15, -hw0, hw0, cAcid, Y.line + 0.003);
    this._paintRect(tb, CIRCUIT.drsEndS - 0.15, CIRCUIT.drsEndS + 0.15, -hw0, hw0, cAcid, Y.line + 0.003);
    const i0 = Math.floor(CIRCUIT.drsStartS / t.step);
    const i1 = Math.floor(CIRCUIT.drsEndS / t.step);
    for (let i = i0; i < i1; i++) {
      const j = i + 1;
      const sI = i * t.step;
      const sJ = j * t.step;
      for (const side of [-1, 1]) {
        const a = side > 0 ? t.halfWidth[i] - 0.77 : -(t.halfWidth[i] - 0.65);
        const b = side > 0 ? t.halfWidth[i] - 0.65 : -(t.halfWidth[i] - 0.77);
        const aa = side > 0 ? t.halfWidth[j] - 0.77 : -(t.halfWidth[j] - 0.65);
        const bb = side > 0 ? t.halfWidth[j] - 0.65 : -(t.halfWidth[j] - 0.77);
        const A = t.pointAt(sI, a); const B = t.pointAt(sI, b);
        const C = t.pointAt(sJ, bb); const D = t.pointAt(sJ, aa);
        tb.quad([A.x, Y.line + 0.005, A.y], [B.x, Y.line + 0.005, B.y],
          [C.x, Y.line + 0.005, C.y], [D.x, Y.line + 0.005, D.y], cAcid);
      }
    }
    const mesh = tb.mesh(this.mats.top, 'track-markings');
    mesh.receiveShadow = false;
    this.group.add(mesh);
  }

  _buildRacingLine() {
    const t = this.track;
    const n = t.n;
    const tb = new TriBuilder();
    const cNormal = color('#dce4cf');
    const cBrake = color('#ff874c');
    for (let i = 0; i < n; i++) {
      const j = (i + 1) % n;
      const A = [t.lineX[i] - t.nx[i] * 0.2, Y.racingLine, t.lineY[i] - t.ny[i] * 0.2];
      const B = [t.lineX[i] + t.nx[i] * 0.2, Y.racingLine, t.lineY[i] + t.ny[i] * 0.2];
      const C = [t.lineX[j] + t.nx[j] * 0.2, Y.racingLine, t.lineY[j] + t.ny[j] * 0.2];
      const D = [t.lineX[j] - t.nx[j] * 0.2, Y.racingLine, t.lineY[j] - t.ny[j] * 0.2];
      const brake = t.baseSpeedProfile[j] < t.baseSpeedProfile[i] - 1.8;
      tb.quad(A, B, C, D, brake ? cBrake : cNormal);
    }
    const mesh = tb.mesh(this.mats.racingLine, 'racing-line');
    mesh.renderOrder = 2;
    mesh.visible = true;
    this.group.add(mesh);
    this.racingLine = mesh;
  }

  _buildBarriers() {
    const t = this.track;
    const n = t.n;
    const tb = new TriBuilder();
    const cA = color(COLORS.barrier);
    const cB = color(COLORS.barrierAlt);
    const cRail = color(COLORS.rail);
    const cTop = color('#6e7b74');
    for (const side of [-1, 1]) {
      const pts = side > 0 ? t.wallRightPts : t.wallLeftPts;
      const wallOff = side > 0 ? t.wallOffsetR : t.wallOffsetL;
      for (let i = 0; i < n; i++) {
        const j = (i + 1) % n;
        const a = pts[i];
        const b = pts[j];
        const col = Math.floor(i / 4) % 2 === 0 ? cA : cB;
        // Lower concrete / barrier face.
        tb.quad(
          [a[0], Y.ground, a[1]], [a[0], 0.5, a[1]], [b[0], 0.5, b[1]], [b[0], Y.ground, b[1]], col,
        );
        // Upper steel rail.
        tb.quad(
          [a[0], 0.5, a[1]], [a[0], 0.94, a[1]], [b[0], 0.94, b[1]], [b[0], 0.5, b[1]], cRail,
        );
        // Top cap gives the barrier a readable thickness.
        const oInI = side * (wallOff[i] - 0.08);
        const oOutI = side * (wallOff[i] + 0.08);
        const oInJ = side * (wallOff[j] - 0.08);
        const oOutJ = side * (wallOff[j] + 0.08);
        const q0 = side > 0 ? [t.px[i] + t.nx[i] * oInI, 0.94, t.py[i] + t.ny[i] * oInI] : [t.px[i] + t.nx[i] * oOutI, 0.94, t.py[i] + t.ny[i] * oOutI];
        const q1 = side > 0 ? [t.px[i] + t.nx[i] * oOutI, 0.94, t.py[i] + t.ny[i] * oOutI] : [t.px[i] + t.nx[i] * oInI, 0.94, t.py[i] + t.ny[i] * oInI];
        const q2 = side > 0 ? [t.px[j] + t.nx[j] * oOutJ, 0.94, t.py[j] + t.ny[j] * oOutJ] : [t.px[j] + t.nx[j] * oInJ, 0.94, t.py[j] + t.ny[j] * oInJ];
        const q3 = side > 0 ? [t.px[j] + t.nx[j] * oInJ, 0.94, t.py[j] + t.ny[j] * oInJ] : [t.px[j] + t.nx[j] * oOutJ, 0.94, t.py[j] + t.ny[j] * oOutJ];
        tb.quad(q0, q1, q2, q3, cTop);
        if (i % 4 === 0) {
          const p = t.pointAt(i * t.step, side * wallOff[i]);
          this._addBox(
            this.barrierPostInstances,
            p.x, Y.ground + 0.50, p.y,
            0.13, 1.04, 0.13,
            COLORS.post, -p.heading,
          );
        }
      }
    }
    const mesh = tb.mesh(this.mats.wall, 'barriers');
    mesh.receiveShadow = true;
    this.group.add(mesh);
  }

  // -------------------------------------------------------------------------
  // Grandstands, pit complex, architecture
  // -------------------------------------------------------------------------

  _addBox(list, x, y, z, sx, sy, sz, col, yaw = 0) {
    const m = new THREE.Matrix4().compose(
      new THREE.Vector3(x, y, z),
      tiltYaw(yaw),
      new THREE.Vector3(sx, sy, sz),
    );
    list.push({ matrix: m, color: color(col) });
  }

  _finishBoxInstances(list, material, name, castShadow, receiveShadow) {
    if (!list.length) return null;
    const mesh = new THREE.InstancedMesh(this.boxGeo, material, list.length);
    for (let i = 0; i < list.length; i++) {
      mesh.setMatrixAt(i, list[i].matrix);
      mesh.setColorAt(i, list[i].color);
    }
    mesh.instanceMatrix.needsUpdate = true;
    if (mesh.instanceColor) mesh.instanceColor.needsUpdate = true;
    mesh.instanceMatrix.setUsage(THREE.StaticDrawUsage);
    mesh.name = name;
    mesh.castShadow = castShadow;
    mesh.receiveShadow = receiveShadow;
    mesh.computeBoundingSphere();
    this.group.add(mesh);
    return mesh;
  }

  _buildStands() {
    const t = this.track;
    const specs = [
      { s0: 58, s1: 590, side: -1, depth: 8.8, rows: 5, accent: '#FF5A1F', seed: 11 },
      { s0: 706, s1: 868, side: -1, depth: 7.8, rows: 4, accent: '#F2E9D8', seed: 21 },
      { s0: 1128, s1: 1206, side: -1, depth: 6.4, rows: 4, accent: '#5EDDD1', seed: 31 },
      { s0: 1392, s1: 1516, side: -1, depth: 6.4, rows: 4, accent: '#FFD34E', seed: 41 },
    ];
    this.standZones = specs.map((s) => [s.s0, s.s1]);
    const seatRows = [color(COLORS.seatDark), color(COLORS.seatMid), color(COLORS.seatLight)];
    const crowdCols = ['#f2e9d8', '#e2dccd', '#ff5a1f', '#ffd34e', '#5eddd1', '#e63b2e', '#7d5cff', '#f068a5', '#a8df38'];
    const crowd = [];
    const idxAt = (s) => Math.floor((((s % t.length) + t.length) % t.length) / t.step) % t.n;
    for (const spec of specs) {
      const rng = mulberry32(spec.seed);
      const wallArr = spec.side > 0 ? t.wallOffsetR : t.wallOffsetL;
      const segs = Math.max(2, Math.round((spec.s1 - spec.s0) / 22));
      for (let b = 0; b < segs; b++) {
        const sA = spec.s0 + ((spec.s1 - spec.s0) * b) / segs;
        const sB = spec.s0 + ((spec.s1 - spec.s0) * (b + 1)) / segs;
        const sm = (sA + sB) / 2;
        const iMid = idxAt(sm);
        const wall = wallArr[iMid];
        const chord = t.pointAt(sm, 0);
        const yaw = -chord.heading;
        const segLen = (sB - sA) * 0.93;
        for (let r = 0; r < spec.rows; r++) {
          const dep = spec.depth / spec.rows;
          const off = spec.side * (wall + 2.15 + dep * (r + 0.5));
          const p = t.pointAt(sm, off);
          const topH = 0.58 + (r + 1) * 0.4;
          this._addBox(
            this.structureInstances,
            p.x, Y.ground + topH / 2, p.y,
            segLen, topH, dep - 0.16,
            seatRows[(r + b) % seatRows.length], yaw,
          );
          // Small crowd blocks sitting on each tier.
          const dots = Math.max(2, Math.round((sB - sA) / 6.5));
          for (let d = 0; d < dots; d++) {
            if (rng() < 0.22) continue;
            const ds = (rng() - 0.5) * segLen * 0.92;
            const sDot = sm + ds;
            const idxDot = idxAt(sDot);
            const wDot = wallArr[idxDot];
            const pDot = t.pointAt(sDot, spec.side * (wDot + 2.15 + dep * (r + 0.5)));
            const hSeg = 0.44 + rng() * 0.16;
            crowd.push({
              pDot, y: Y.ground + topH + hSeg * 0.5,
              scale: [0.3, hSeg, 0.32], yaw: -pDot.heading,
              color: color(crowdCols[Math.floor(rng() * crowdCols.length)]),
            });
          }
        }
        // Coloured fascia on the front edge.
        const fp = t.pointAt(sm, spec.side * (wall + 1.95));
        this._addBox(
          this.structureInstances,
          fp.x, Y.ground + 0.42, fp.y,
          segLen * 0.98, 0.68, 0.20,
          b % 2 === 0 ? spec.accent : COLORS.buildingDark, yaw,
        );
        // Canopy roof + slim support columns.
        const roofY = Y.ground + 0.58 + (spec.rows + 1) * 0.4 + 1.95;
        const rp = t.pointAt(sm, spec.side * (wall + 2.15 + spec.depth * 0.58));
        this._addBox(
          this.structureInstances,
          rp.x, roofY, rp.y,
          segLen * 1.02, 0.16, spec.depth * 1.02,
          COLORS.buildingDark, yaw,
        );
        for (const st of [sA + 0.8, sB - 0.8]) {
          const ii = idxAt(st);
          const wallSt = wallArr[ii];
          const pSt = t.pointAt(st, spec.side * (wallSt + 2.15 + spec.depth * 0.96));
          this._addBox(
            this.structureInstances,
            pSt.x, Y.ground + roofY / 2, pSt.y,
            0.16, roofY, 0.16,
            COLORS.post, -pSt.heading,
          );
        }
      }
    }

    // Crowd instanced mesh (renderer-friendly: hundreds of tiny boxes, one call).
    if (crowd.length) {
      const crowdMesh = new THREE.InstancedMesh(this.boxGeo, this.mats.box, crowd.length);
      const tmp = new THREE.Matrix4();
      for (let i = 0; i < crowd.length; i++) {
        const c = crowd[i];
        tmp.compose(
          new THREE.Vector3(c.pDot.x, c.y, c.pDot.y),
          tiltYaw(c.yaw),
          new THREE.Vector3(...c.scale),
        );
        crowdMesh.setMatrixAt(i, tmp);
        crowdMesh.setColorAt(i, c.color);
      }
      crowdMesh.instanceMatrix.needsUpdate = true;
      if (crowdMesh.instanceColor) crowdMesh.instanceColor.needsUpdate = true;
      crowdMesh.name = 'grandstand-crowd';
      crowdMesh.castShadow = false;
      crowdMesh.receiveShadow = false;
      crowdMesh.computeBoundingSphere();
      this.group.add(crowdMesh);
    }
  }

  _buildPitComplex() {
    const t = this.track;
    const step = t.step;
    const idxAt = (s) => Math.floor((((s % t.length) + t.length) % t.length) / step) % t.n;
    const wallR = (s) => t.wallOffsetR[idxAt(s)];

    // Apron and pit lane.
    const apron = new TriBuilder();
    const lane = new TriBuilder();
    const cApron = color('#737b70');
    const cLane = color('#38423f');
    const cEdge = color(COLORS.lineDim);
    const sA = 40;
    const sB = 640;
    const segs = 50;
    for (let k = 0; k < segs; k++) {
      const a = sA + ((sB - sA) * k) / segs;
      const b = sA + ((sB - sA) * (k + 1)) / segs;
      // Apron between pit lane and paddock buildings.
      {
        const pA0 = t.pointAt(a, wallR(a) + 7.4);
        const pA1 = t.pointAt(a, wallR(a) + 41);
        const pB1 = t.pointAt(b, wallR(b) + 41);
        const pB0 = t.pointAt(b, wallR(b) + 7.4);
        apron.quad([pA0.x, Y.ground + 0.02, pA0.y], [pA1.x, Y.ground + 0.02, pA1.y],
          [pB1.x, Y.ground + 0.02, pB1.y], [pB0.x, Y.ground + 0.02, pB0.y], cApron);
      }
      {
        const a0 = t.pointAt(a, wallR(a) + 2.2);
        const a1 = t.pointAt(a, wallR(a) + 7.15);
        const b1 = t.pointAt(b, wallR(b) + 7.15);
        const b0 = t.pointAt(b, wallR(b) + 2.2);
        lane.quad([a0.x, -0.004, a0.y], [a1.x, -0.004, a1.y], [b1.x, -0.004, b1.y], [b0.x, -0.004, b0.y], cLane);
        // Lane boundary lines.
        for (const [o0, o1] of [[2.2, 2.32], [7.03, 7.15]]) {
          const l0 = t.pointAt(a, wallR(a) + o0); const l1 = t.pointAt(a, wallR(a) + o1);
          const l2 = t.pointAt(b, wallR(b) + o1); const l3 = t.pointAt(b, wallR(b) + o0);
          lane.quad([l0.x, 0.008, l0.y], [l1.x, 0.008, l1.y], [l2.x, 0.008, l2.y], [l3.x, 0.008, l3.y], cEdge);
        }
      }
    }
    const apronMesh = apron.mesh(this.mats.ribbon, 'pit-apron');
    apronMesh.receiveShadow = true;
    this.group.add(apronMesh);
    const laneMesh = lane.mesh(this.mats.top, 'pit-lane');
    laneMesh.receiveShadow = true;
    this.group.add(laneMesh);

    // Pit garages: 16 low-poly bays wrapping the long right-hand pit straight.
    const g0 = 92;
    const g1 = 580;
    const bays = 16;
    for (let b = 0; b < bays; b++) {
      const sa = g0 + ((g1 - g0) * b) / bays;
      const sb = g0 + ((g1 - g0) * (b + 1)) / bays;
      const sm = (sa + sb) / 2;
      const wall = wallR(sm);
      const team = DRIVERS[b % DRIVERS.length];
      const chord = t.pointAt(sm, 0);
      const yaw = -chord.heading;
      const bayLen = (sb - sa) - 0.7;
      const pBody = t.pointAt(sm, wall + 21.3);
      this._addBox(this.structureInstances, pBody.x, Y.ground + 2.55, pBody.y,
        bayLen, 5.1, 7.0, b % 2 ? COLORS.concrete : COLORS.concreteAlt, yaw);
      // Dark garage opening on the track-facing side.
      const pDoor = t.pointAt(sm, wall + 17.73);
      this._addBox(this.structureInstances, pDoor.x, Y.ground + 1.55, pDoor.y,
        bayLen * 0.44, 3.05, 0.12, COLORS.glass, yaw);
      // Team-coloured header above the opening.
      const pHead = t.pointAt(sm, wall + 17.72);
      this._addBox(this.structureInstances, pHead.x, Y.ground + 4.28, pHead.y,
        bayLen - 0.35, 1.0, 0.18, team.color, yaw);
      // Roof slab.
      const pRoof = t.pointAt(sm, wall + 21.3);
      this._addBox(this.structureInstances, pRoof.x, Y.ground + 5.25, pRoof.y,
        bayLen + 0.5, 0.26, 7.55, COLORS.buildingDark, yaw);
    }
    // Paddock trucks behind the garages.
    for (let k = 0; k < 8; k++) {
      const s = 124 + k * 58;
      const wall = wallR(s);
      const team = DRIVERS[(k * 3) % DRIVERS.length];
      const chord = t.pointAt(s, 0);
      const p = t.pointAt(s, wall + 34.2);
      const yaw = -chord.heading;
      this._addBox(this.structureInstances, p.x, Y.ground + 1.45, p.y, 9.2, 2.3, 2.75, COLORS.buildingDark, yaw);
      const cab = t.pointAt(s + 4.2, wall + 34.2);
      this._addBox(this.structureInstances, cab.x, Y.ground + 1.15, cab.y, 2.3, 1.7, 2.5, team.color, yaw);
    }
    // Race control tower: a small skyline anchor above the pit roofs.
    {
      const s = 330;
      const wall = wallR(s);
      const chord = t.pointAt(s, 0);
      const yaw = -chord.heading;
      const p = t.pointAt(s, wall + 33);
      this._addBox(this.structureInstances, p.x, Y.ground + 6.4, p.y, 6.2, 12.8, 5.8, COLORS.concreteAlt, yaw);
      this._addBox(this.structureInstances, p.x, Y.ground + 10.3, p.y, 6.35, 2.25, 5.95, COLORS.glass, yaw);
      this._addBox(this.structureInstances, p.x, Y.ground + 12.9, p.y, 6.9, 0.35, 6.5, COLORS.buildingDark, yaw);
      this._addBox(this.structureInstances, p.x, Y.ground + 14.55, p.y, 0.13, 3.0, 0.13, COLORS.post, yaw);
    }
  }

  // -------------------------------------------------------------------------
  // Vegetation, mountains, props
  // -------------------------------------------------------------------------

  _makeInstanced(geo, material, list, { castShadow = false, receiveShadow = false, name = '' } = {}) {
    if (!list.length) return null;
    const mesh = new THREE.InstancedMesh(geo, material, list.length);
    const m = new THREE.Matrix4();
    const q = new THREE.Quaternion();
    const p = new THREE.Vector3();
    const s = new THREE.Vector3();
    for (let i = 0; i < list.length; i++) {
      const d = list[i];
      p.set(d.x, d.y, d.z);
      q.copy(d.quat || tiltYaw(d.ry || 0));
      s.set(d.sx, d.sy, d.sz);
      m.compose(p, q, s);
      mesh.setMatrixAt(i, m);
      if (d.color) mesh.setColorAt(i, d.color);
    }
    mesh.instanceMatrix.needsUpdate = true;
    if (mesh.instanceColor) mesh.instanceColor.needsUpdate = true;
    mesh.name = name;
    mesh.castShadow = castShadow;
    mesh.receiveShadow = receiveShadow;
    mesh.computeBoundingSphere();
    this.group.add(mesh);
    return mesh;
  }

  _buildTrees() {
    const t = this.track;
    const b = this.terrainBounds;
    const rng = mulberry32(8675309);
    const trees = [];
    let attempts = 0;
    while (trees.length < 430 && attempts < 16000) {
      attempts += 1;
      const x = b.x0 + 18 + rng() * (b.x1 - b.x0 - 36);
      const z = b.z0 + 18 + rng() * (b.z1 - b.z0 - 36);
      const near = this._nearestSample(x, z);
      if (this._sceneryForbidden(x, z, near.dist, near.index)) continue;
      const lakeD = this._lakeMetric(x, z);
      const y = this._heightAt(x, z, near.dist, lakeD);
      const type = rng() < 0.66 ? 'pine' : 'round';
      const scale = 0.82 + rng() * 0.72;
      trees.push({ x, z, y, scale, type, rot: rng() * Math.PI * 2 });
    }
    const trunkGeo = new THREE.CylinderGeometry(1, 1, 1, 5, 1);
    const coneGeo = new THREE.ConeGeometry(1, 1, 6, 1);
    const blobGeo = new THREE.IcosahedronGeometry(1, 0);
    const trunks = [];
    const pinesLow = [];
    const pinesHigh = [];
    const rounds = [];
    const cTrunk = color(COLORS.trunk);
    const pineCols = [color(COLORS.pineDark), color(COLORS.pine), color(COLORS.pineLight), color('#3b5b4c')];
    const roundCols = [color(COLORS.leafOlive), color('#6f845a'), color('#89986a'), color('#516c55')];
    for (const tr of trees) {
      trunks.push({ x: tr.x, y: tr.y + 0.8 * tr.scale, z: tr.z, sx: 0.13 * tr.scale, sy: 1.6 * tr.scale, sz: 0.13 * tr.scale, color: cTrunk });
      if (tr.type === 'pine') {
        const c = pineCols[Math.floor(rng() * pineCols.length)];
        pinesLow.push({ x: tr.x, y: tr.y + 2.55 * tr.scale, z: tr.z, sx: 1.62 * tr.scale, sy: 2.55 * tr.scale, sz: 1.62 * tr.scale, ry: tr.rot, color: c });
        pinesHigh.push({ x: tr.x, y: tr.y + 4.4 * tr.scale, z: tr.z, sx: 1.1 * tr.scale, sy: 2.1 * tr.scale, sz: 1.1 * tr.scale, ry: tr.rot + 0.4, color: c.clone().offsetHSL(0.01, 0.02, 0.035) });
      } else {
        rounds.push({ x: tr.x, y: tr.y + 2.75 * tr.scale, z: tr.z, sx: 1.7 * tr.scale, sy: 1.55 * tr.scale, sz: 1.7 * tr.scale, ry: tr.rot, color: roundCols[Math.floor(rng() * roundCols.length)] });
        trunks[trunks.length - 1].sy = 1.9 * tr.scale;
        trunks[trunks.length - 1].y = tr.y + 0.95 * tr.scale;
      }
    }
    this._makeInstanced(trunkGeo, this.mats.foliage, trunks, { name: 'tree-trunks' });
    this._makeInstanced(coneGeo, this.mats.foliage, pinesLow, { name: 'pines-low' });
    this._makeInstanced(coneGeo, this.mats.foliage, pinesHigh, { name: 'pines-high' });
    this._makeInstanced(blobGeo, this.mats.foliage, rounds, { name: 'round-trees' });

    // Low bushes soften the grass right outside the barriers.
    const bushes = [];
    attempts = 0;
    while (bushes.length < 180 && attempts < 4500) {
      attempts += 1;
      const x = b.x0 + 15 + rng() * (b.x1 - b.x0 - 30);
      const z = b.z0 + 15 + rng() * (b.z1 - b.z0 - 30);
      const near = this._nearestSample(x, z);
      if (near.dist < 26) continue;
      if (this._sceneryForbidden(x, z, near.dist, near.index)) continue;
      const s = 0.45 + rng() * 0.9;
      const y = this._heightAt(x, z, near.dist);
      bushes.push({
        x, y: y + s * 0.42, z,
        sx: s * 1.15, sy: s * 0.65, sz: s * 1.0, ry: rng() * 6,
        color: roundCols[Math.floor(rng() * roundCols.length)].clone().offsetHSL(0.02, 0, -0.025),
      });
    }
    this._makeInstanced(blobGeo, this.mats.foliage, bushes, { name: 'bushes' });

    const rocks = [];
    attempts = 0;
    while (rocks.length < 64 && attempts < 1200) {
      attempts += 1;
      const x = b.x0 + 20 + rng() * (b.x1 - b.x0 - 40);
      const z = b.z0 + 20 + rng() * (b.z1 - b.z0 - 40);
      const near = this._nearestSample(x, z);
      if (near.dist < 34 || this._sceneryForbidden(x, z, near.dist, near.index)) continue;
      const y = this._heightAt(x, z, near.dist);
      const s = 0.55 + rng() * 1.7;
      rocks.push({ x, y: y + s * 0.24, z, sx: s, sy: s * 0.62, sz: s * 0.82, ry: rng() * 6, color: color(rng() < 0.5 ? COLORS.rock : COLORS.rockDark) });
    }
    this._buildRocks(rocks, 'rocks');
  }

  _buildRocks(rocks, name) {
    const geo = new THREE.IcosahedronGeometry(1, 0);
    this._makeInstanced(geo, this.mats.rock, rocks, { name });
  }

  _buildMountains() {
    const t = this.track;
    const geo = new THREE.ConeGeometry(1, 1, 6, 1);
    const rng = mulberry32(773);
    const list = [];
    const baseR = Math.max(t.bounds.width, t.bounds.height) * 0.5;
    const cols = [color('#476563'), color('#55716e'), color('#647e79'), color('#405c5b')];
    for (let ring = 0; ring < 2; ring++) {
      const count = ring === 0 ? 15 : 17;
      for (let k = 0; k < count; k++) {
        const a = (k / count) * Math.PI * 2 + ring * 0.17 + (rng() - 0.5) * 0.15;
        const radius = baseR + (ring === 0 ? 430 : 720) + rng() * 110;
        const height = (ring === 0 ? 56 : 92) + rng() * (ring === 0 ? 52 : 82);
        const width = height * (1.08 + rng() * 0.5);
        list.push({
          x: t.cx + Math.cos(a) * radius,
          y: -7 + height * 0.5,
          z: t.cy + Math.sin(a) * radius,
          sx: width, sy: height, sz: width * (0.8 + rng() * 0.35),
          ry: rng() * 6,
          color: cols[(k + ring) % cols.length].clone().offsetHSL(0, 0, (rng() - 0.5) * 0.04),
        });
      }
    }
    this._makeInstanced(geo, this.mats.mountain, list, { name: 'mountains' });
  }

  _buildLightPoles() {
    const t = this.track;
    const poles = [];
    const lamps = [];
    const list = [28, 112, 205, 300, 390, 480, 570, 680, 790, 900, 1000, 1100, 1210, 1320, 1440, 1560, 1680, 1800, 1930, 2050, 2180, 2290];
    for (let k = 0; k < list.length; k++) {
      const s = list[k];
      const side = k % 2 === 0 ? -1 : 1;
      const idx = Math.floor(s / t.step) % t.n;
      const wall = side > 0 ? t.wallOffsetR[idx] : t.wallOffsetL[idx];
      const p = t.pointAt(s, side * (wall + 1.15));
      const baseY = this._heightAt(p.x, p.y, wall + 1.15);
      poles.push({ x: p.x, y: baseY + 3.8, z: p.y, sx: 0.085, sy: 7.6, sz: 0.085, color: color(COLORS.post) });
      lamps.push({ x: p.x, y: baseY + 7.66, z: p.y, sx: 0.32, sy: 0.16, sz: 0.5, ry: -p.heading, color: color(COLORS.lamp) });
    }
    const poleGeo = new THREE.CylinderGeometry(1, 1, 1, 6, 1);
    const poleMat = new THREE.MeshStandardMaterial({ color: 0xffffff, roughness: 0.6, metalness: 0.3, flatShading: true });
    this._makeInstanced(poleGeo, poleMat, poles, { name: 'light-poles' });
    const lampMat = new THREE.MeshBasicMaterial({ color: 0xffffff });
    this._makeInstanced(new THREE.BoxGeometry(1, 1, 1), lampMat, lamps, { name: 'lamp-heads' });
  }

  _bannerTexture(text, bg, fg, accent) {
    return canvasTexture(768, 144, (ctx, w, h) => {
      ctx.fillStyle = bg;
      ctx.fillRect(0, 0, w, h);
      ctx.fillStyle = accent;
      ctx.fillRect(0, 0, 18, h);
      ctx.fillRect(w - 72, 0, 72, h);
      ctx.fillStyle = fg;
      ctx.textBaseline = 'middle';
      ctx.textAlign = 'left';
      ctx.font = 'italic 900 90px "Barlow Condensed", "Arial Narrow", sans-serif';
      ctx.fillText(text, 46, h / 2 + 4);
      ctx.font = '500 19px "JetBrains Mono", Consolas, monospace';
      ctx.globalAlpha = 0.6;
      ctx.fillText('FORMULA  /  AURORA 07', 48, h - 23);
    }, { anisotropy: 8 });
  }

  _buildBillboards() {
    const t = this.track;
    const boards = [
      this._bannerTexture('FORMULA', '#131b19', '#f1e9da', '#ff5a1f'),
      this._bannerTexture('AURORA', '#e8dfcb', '#18201d', '#ff5a1f'),
      this._bannerTexture('APEX GP', '#ff5a1f', '#131715', '#131715'),
      this._bannerTexture('SLIPSTREAM', '#15211e', '#d9ff57', '#5eddd1'),
      this._bannerTexture('DRS ZONE', '#d9ff57', '#101512', '#101512'),
    ];
    const groups = boards.map(() => []);
    const positions = [24, 118, 232, 342, 456, 540, 704, 796, 884, 992, 1088, 1184, 1272, 1360, 1458, 1552, 1640, 1744, 1848, 1950, 2070, 2180, 2270];
    for (let k = 0; k < positions.length; k++) {
      const s = positions[k];
      const side = k % 2 === 0 ? -1 : 1;
      const idx = Math.floor(s / t.step) % t.n;
      const wall = side > 0 ? t.wallOffsetR[idx] : t.wallOffsetL[idx];
      const p = t.pointAt(s, side * (wall + 0.22));
      const nx = p.nx; const ny = p.ny;
      const yaw = Math.atan2(-side * nx, -side * ny);
      groups[k % boards.length].push({
        x: p.x, y: Y.ground + 1.74, z: p.y,
        quat: tiltYaw(yaw),
        sx: 1, sy: 1, sz: 1,
      });
    }
    const geo = new THREE.PlaneGeometry(8.0, 1.28);
    for (let b = 0; b < boards.length; b++) {
      const mat = new THREE.MeshStandardMaterial({
        map: boards[b], side: THREE.DoubleSide, roughness: 0.72, metalness: 0.0,
        emissive: 0xffffff, emissiveMap: boards[b], emissiveIntensity: 0.16,
      });
      const list = groups[b];
      if (!list.length) continue;
      const mesh = new THREE.InstancedMesh(geo, mat, list.length);
      const m = new THREE.Matrix4();
      for (let i = 0; i < list.length; i++) {
        m.compose(new THREE.Vector3(list[i].x, list[i].y, list[i].z), list[i].quat, new THREE.Vector3(1, 1, 1));
        mesh.setMatrixAt(i, m);
      }
      mesh.instanceMatrix.needsUpdate = true;
      mesh.name = `billboard-${b}`;
      mesh.castShadow = false;
      mesh.receiveShadow = false;
      mesh.computeBoundingSphere();
      this.group.add(mesh);
    }
  }

  _signTexture(lines, { w = 640, h = 200, bg = '#111817', fg = '#f1e9da', accent = '#ff5a1f' } = {}) {
    return canvasTexture(w, h, (ctx) => {
      ctx.fillStyle = bg; ctx.fillRect(0, 0, w, h);
      ctx.fillStyle = accent; ctx.fillRect(0, 0, 16, h);
      ctx.strokeStyle = 'rgba(243,237,223,0.28)'; ctx.lineWidth = 4; ctx.strokeRect(10, 10, w - 20, h - 20);
      ctx.textBaseline = 'middle';
      ctx.textAlign = 'left';
      for (const line of lines) {
        ctx.fillStyle = line.color || fg;
        ctx.font = line.font || '900 92px "Barlow Condensed", "Arial Narrow", sans-serif';
        ctx.fillText(line.text, line.x ?? 44, line.y ?? h / 2);
      }
    }, { anisotropy: 8 });
  }

  _buildMarkers() {
    const t = this.track;
    const idxAt = (s) => Math.floor((((s % t.length) + t.length) % t.length) / t.step) % t.n;
    const backYaw = (p) => Math.atan2(-p.tx, -p.ty);
    // Corner name boards at the apex, outside the barrier line.
    for (const c of t.corners) {
      const idx = idxAt(c.sApex);
      const wall = c.outside > 0 ? t.wallOffsetR[idx] : t.wallOffsetL[idx];
      const p = t.pointAt(c.sApex, c.outside * (wall - 2.55));
      const tex = this._signTexture([
        { text: `T${String(c.num).padStart(2, '0')}  ${c.name}`, font: '900 72px "Barlow Condensed", "Arial Narrow", sans-serif', y: 82 },
        { text: `${c.dir > 0 ? 'RIGHT' : 'LEFT'}  ·  AURORA CIRCUIT`, color: '#b8b8a9', font: '500 20px "JetBrains Mono", Consolas, monospace', y: 160 },
      ], { w: 640, h: 200, bg: '#111817', accent: c.dir > 0 ? '#ff5a1f' : '#5eddd1' });
      const mat = new THREE.MeshStandardMaterial({ map: tex, side: THREE.DoubleSide, roughness: 0.75, emissive: 0xffffff, emissiveMap: tex, emissiveIntensity: 0.12 });
      const mesh = new THREE.Mesh(new THREE.PlaneGeometry(3.7, 1.16), mat);
      mesh.position.set(p.x, Y.ground + 2.2, p.y);
      mesh.rotation.y = backYaw(p);
      mesh.name = `corner-sign-${c.num}`;
      this.group.add(mesh);
      this._addBox(this.structureInstances, p.x, Y.ground + 0.95, p.y, 0.1, 1.9, 0.1, COLORS.post, -p.heading);
    }
    // Brake distance boards: shared texture per distance, instanced.
    const byDist = new Map();
    for (const c of t.corners) {
      const dists = c.heavy ? [150, 100, 50] : [100, 50];
      for (const d of dists) {
        const s = (((c.sEntry - d) % t.length) + t.length) % t.length;
        const idx = idxAt(s);
        const wall = c.outside > 0 ? t.wallOffsetR[idx] : t.wallOffsetL[idx];
        const p = t.pointAt(s, c.outside * (wall - 2.45));
        if (!byDist.has(d)) byDist.set(d, []);
        byDist.get(d).push({ p, yaw: backYaw(p) });
        this._addBox(this.structureInstances, p.x, Y.ground + 0.82, p.y, 0.09, 1.64, 0.09, COLORS.post, -p.heading);
      }
    }
    for (const [d, list] of byDist) {
      const tex = this._signTexture([
        { text: `${d}`, font: '900 122px "Barlow Condensed", "Arial Narrow", sans-serif', y: 90 },
        { text: d === 50 ? 'BRAKE' : 'METRES', color: '#ff8c59', font: '500 21px "JetBrains Mono", Consolas, monospace', y: 172 },
      ], { w: 320, h: 200, bg: '#111817', accent: d === 50 ? '#ff5a1f' : '#c1b9a6' });
      const mat = new THREE.MeshStandardMaterial({ map: tex, side: THREE.DoubleSide, roughness: 0.78 });
      const mesh = new THREE.InstancedMesh(new THREE.PlaneGeometry(1.9, 1.18), mat, list.length);
      const m = new THREE.Matrix4();
      for (let i = 0; i < list.length; i++) {
        const it = list[i];
        m.compose(new THREE.Vector3(it.p.x, Y.ground + 1.7, it.p.y), tiltYaw(it.yaw), new THREE.Vector3(1, 1, 1));
        mesh.setMatrixAt(i, m);
      }
      mesh.instanceMatrix.needsUpdate = true;
      mesh.name = `brake-board-${d}`;
      mesh.computeBoundingSphere();
      this.group.add(mesh);
    }
    // DRS detection board on the left side of the main straight.
    {
      const s = CIRCUIT.drsDetectS - 24;
      const idx = idxAt(s);
      const p = t.pointAt(s, -(t.wallOffsetL[idx] - 2.6));
      const tex = this._signTexture([
        { text: 'DRS', font: '900 122px "Barlow Condensed", "Arial Narrow", sans-serif', y: 86 },
        { text: 'DETECTION  ·  LAP 2+', color: '#111715', font: '500 20px "JetBrains Mono", Consolas, monospace', y: 168 },
      ], { w: 520, h: 200, bg: '#d9ff57', fg: '#111715', accent: '#111715' });
      const mat = new THREE.MeshStandardMaterial({ map: tex, side: THREE.DoubleSide, roughness: 0.75 });
      const mesh = new THREE.Mesh(new THREE.PlaneGeometry(3.1, 1.2), mat);
      mesh.position.set(p.x, Y.ground + 2.05, p.y);
      mesh.rotation.y = backYaw(p);
      mesh.name = 'drs-board';
      this.group.add(mesh);
      this._addBox(this.structureInstances, p.x, Y.ground + 0.95, p.y, 0.1, 1.9, 0.1, COLORS.post, -p.heading);
    }
  }

  _buildGantry() {
    const t = this.track;
    const p = t.pointAt(0, 0);
    const hw = Math.max(t.wallOffsetL[0], t.wallOffsetR[0]) + 0.9;
    const g = new THREE.Group();
    g.name = 'start-gantry';
    g.position.set(p.x, 0, p.y);
    g.rotation.y = -p.heading;
    const postMat = new THREE.MeshStandardMaterial({ color: '#37433f', roughness: 0.56, metalness: 0.35, flatShading: true });
    const post = new THREE.BoxGeometry(0.56, 7.2, 0.56);
    for (const side of [-1, 1]) {
      const m = new THREE.Mesh(post, postMat);
      m.position.set(0, Y.ground + 3.6, side * hw);
      m.castShadow = true;
      g.add(m);
    }
    const beam = new THREE.Mesh(new THREE.BoxGeometry(0.68, 0.52, hw * 2 + 0.6), postMat);
    beam.position.set(0, Y.ground + 6.9, 0);
    beam.castShadow = true;
    g.add(beam);
    // Sign facing the approaching cars (local -X).
    const tex = this._signTexture([
      { text: 'FORMULA', font: 'italic 900 108px "Barlow Condensed", "Arial Narrow", sans-serif', y: 90 },
    ], { w: 900, h: 170, bg: '#131a18', fg: '#f2eadb', accent: '#ff5a1f' });
    const sign = new THREE.Mesh(new THREE.PlaneGeometry(5.6, 0.86), new THREE.MeshBasicMaterial({ map: tex, side: THREE.DoubleSide }));
    sign.position.set(-0.36, Y.ground + 6.52, 0);
    sign.rotation.y = -Math.PI / 2;
    g.add(sign);
    // Light housing hung under the beam.
    const housing = new THREE.Mesh(new THREE.BoxGeometry(0.34, 0.82, 3.6), new THREE.MeshStandardMaterial({ color: '#131917', roughness: 0.64 }));
    housing.position.set(0, Y.ground + 5.91, 0);
    g.add(housing);
    const lightGeo = new THREE.SphereGeometry(0.2, 8, 6);
    const lights = [];
    for (let i = 0; i < 5; i++) {
      const mat = new THREE.MeshBasicMaterial({ color: 0x2a2420 });
      const mesh = new THREE.Mesh(lightGeo, mat);
      mesh.position.set(-0.22, Y.ground + 5.91, (i - 2) * 0.56);
      g.add(mesh);
      lights.push(mesh);
    }
    this.group.add(g);
    this.gantry = { group: g, lights };
  }

  updateGantryLights(state) {
    if (!this.gantry) return;
    const lights = this.gantry.lights;
    const lit = state.countdownLights || 0;
    const mode = state.mode;
    const go = mode === 'racing' && state.race && state.race.time < 1.7;
    for (let i = 0; i < lights.length; i++) {
      let col = 0x2b2521;
      if (mode === 'countdown') col = i < lit ? 0xff3d2e : 0x39271f;
      else if (go) col = 0x93e15f;
      lights[i].material.color.setHex(col);
    }
  }
}
