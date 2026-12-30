// Aurora Speedway — a standalone banked speedway environment for Oval Racing.
// It is generated from OvalTrack geometry (never from the road-circuit Track)
// and shares only the generic Three.js helpers and car models.

import * as THREE from '../../vendor/three/three.module.js?rev=20261230b';
import { canvasTexture, color, mulberry32, TriBuilder } from './utils.js?rev=20261230b';
import { CyberCityBuilder } from './cyber-city.js?rev=20261230b';

const EVENING = Object.freeze({
  grass: '#707a56',
  grassDark: '#5b684d',
  grassDry: '#928c63',
  dirt: '#9a8663',
  asphalt: '#303a36',
  asphaltAlt: '#333e39',
  line: '#e8e1cc',
  yellow: '#e6c75f',
  concrete: '#b7b4a3',
  concreteDark: '#767c70',
  wall: '#d4d0be',
  wallAlt: '#c3c0ae',
  steel: '#394842',
  roof: '#222d29',
  glass: '#214348',
  water: '#4f8790',
  sand: '#b6a27b',
  tyre: '#242a27',
  red: '#dd513d',
  orange: '#ff6b2e',
  acid: '#d9e36b',
});

export function buildOvalWorld(track) {
  return new OvalWorldBuilder(track).build();
}

class OvalWorldBuilder {
  constructor(track) {
    this.track = track;
    this.group = new THREE.Group();
    this.group.name = 'oval-speedway-world';
    this.instances = [];
    this.gantry = null;
    this.racingLine = null;
    this._matCache = new Map();
    this._animated = [];
    this.rng = mulberry32(78024);
    this.boxGeo = new THREE.BoxGeometry(1, 1, 1);
    this.cylGeo = new THREE.CylinderGeometry(1, 1, 1, 6);
    this.mats = {
      ribbons: new THREE.MeshStandardMaterial({
        vertexColors: true, roughness: 0.93, metalness: 0.01, side: THREE.DoubleSide,
      }),
      markings: new THREE.MeshBasicMaterial({
        vertexColors: true, side: THREE.DoubleSide, toneMapped: false,
        polygonOffset: true, polygonOffsetFactor: -2, polygonOffsetUnits: -2,
      }),
      terrain: new THREE.MeshStandardMaterial({
        vertexColors: true, roughness: 1, metalness: 0, side: THREE.DoubleSide, flatShading: true,
      }),
      boxes: new THREE.MeshStandardMaterial({
        color: 0xffffff, roughness: 0.86, metalness: 0.03, flatShading: true,
      }),
      foliage: new THREE.MeshStandardMaterial({
        color: 0xffffff, roughness: 0.96, metalness: 0, flatShading: true,
      }),
      water: new THREE.MeshStandardMaterial({ color: EVENING.water, roughness: 0.24, metalness: 0.18 }),
      sand: new THREE.MeshStandardMaterial({ color: EVENING.sand, roughness: 0.98 }),
      hill: new THREE.MeshStandardMaterial({ color: 0xffffff, roughness: 1, flatShading: true }),
      lamp: new THREE.MeshBasicMaterial({ color: '#ffe9b5', toneMapped: false }),
    };
  }

  p(s, offset, lift = 0) {
    const t = this.track;
    const q = t.pointAt(s, offset);
    return new THREE.Vector3(q.x, t.elevationAt(s, offset) + lift, q.y);
  }

  addBox(x, y, z, sx, sy, sz, hex, ry = 0) {
    this.instances.push({ x, y, z, sx, sy, sz, hex, ry });
  }

  addBoxAt(s, offset, y, sx, sy, sz, hex, lift = 0) {
    const q = this.track.pointAt(s, offset);
    this.addBox(q.x, y + lift, q.y, sx, sy, sz, hex, -q.heading);
  }

  addQuad(tb, a, b, c, d, hex) {
    tb.quad(a, b, c, d, color(hex));
  }

  _mat(hex, roughness = 0.82, metalness = 0.04) {
    const key = `${hex}|${roughness}|${metalness}`;
    if (!this._matCache.has(key)) {
      this._matCache.set(key, new THREE.MeshStandardMaterial({
        color: hex, roughness, metalness, flatShading: true,
      }));
    }
    return this._matCache.get(key);
  }

  /** A shared cylinder stretched between two world/local points. */
  _rod(parent, a, b, radius, material) {
    const va = new THREE.Vector3(a[0], a[1], a[2]);
    const vb = new THREE.Vector3(b[0], b[1], b[2]);
    const delta = vb.clone().sub(va);
    const length = delta.length() || 0.001;
    const mesh = new THREE.Mesh(this.cylGeo, material);
    mesh.position.copy(va).addScaledVector(delta, 0.5);
    mesh.quaternion.setFromUnitVectors(new THREE.Vector3(0, 1, 0), delta.normalize());
    mesh.scale.set(radius, length, radius);
    parent.add(mesh);
    return mesh;
  }

  // Horizontal strip following road elevation. s1 may be less than s0.
  addStrip(tb, s0, s1, o0, o1, hex, lift = 0) {
    const q0 = this.track.pointAt(s0, 0);
    const q1 = this.track.pointAt(s1, 0);
    const y00 = this.track.elevationAt(s0, o0) + lift;
    const y01 = this.track.elevationAt(s0, o1) + lift;
    const y10 = this.track.elevationAt(s1, o0) + lift;
    const y11 = this.track.elevationAt(s1, o1) + lift;
    const A = [q0.x + q0.nx * o0, y00, q0.y + q0.ny * o0];
    const B = [q0.x + q0.nx * o1, y01, q0.y + q0.ny * o1];
    const C = [q1.x + q1.nx * o1, y11, q1.y + q1.ny * o1];
    const D = [q1.x + q1.nx * o0, y10, q1.y + q1.ny * o0];
    tb.quad(A, B, C, D, color(hex));
  }

  // -------------------------------------------------------------------------
  // Ground / distant scenery
  // -------------------------------------------------------------------------

  _buildLandscape() {
    const t = this.track;
    const groundGeo = new THREE.PlaneGeometry(5200, 4300);
    const groundMat = new THREE.MeshStandardMaterial({
      color: EVENING.grass, roughness: 1, metalness: 0,
    });
    const ground = new THREE.Mesh(groundGeo, groundMat);
    ground.name = 'speedway-outfield';
    ground.rotation.x = -Math.PI / 2;
    ground.position.set(t.cx, -0.07, t.cy);
    ground.receiveShadow = true;
    this.group.add(ground);

    // Big soft sand/dry-grass patches break up the outfield at low cost.
    const patchMat = new THREE.MeshStandardMaterial({ color: '#7d7d57', roughness: 1, flatShading: true });
    for (let i = 0; i < 24; i++) {
      const a = this.rng() * Math.PI * 2;
      const rx = t.a + 48 + this.rng() * 360;
      const rz = t.b + 45 + this.rng() * 260;
      const geo = new THREE.CircleGeometry(18 + this.rng() * 34, 7);
      const mesh = new THREE.Mesh(geo, patchMat);
      mesh.rotation.x = -Math.PI / 2;
      mesh.rotation.z = this.rng() * Math.PI;
      mesh.position.set(t.cx + Math.cos(a) * rx, -0.06, t.cy + Math.sin(a) * rz);
      mesh.scale.set(1.6 + this.rng(), 1, 0.8 + this.rng() * 0.8);
      this.group.add(mesh);
    }

    // Low, distant ridge line (borrowed low-poly language from the road
    // circuit but a warmer, drier palette for the speedway).
    const hillColors = ['#78806a', '#6b7869', '#8b8766', '#657260'];
    for (let i = 0; i < 28; i++) {
      const a = (i / 28) * Math.PI * 2 + this.rng() * 0.16;
      const rx = t.a + 320 + this.rng() * 360;
      const rz = t.b + 240 + this.rng() * 330;
      const radius = 85 + this.rng() * 110;
      const height = 22 + this.rng() * 46;
      const geo = new THREE.ConeGeometry(radius, height, 6 + (i % 3));
      const mat = new THREE.MeshStandardMaterial({
        color: hillColors[i % hillColors.length], roughness: 1, flatShading: true,
      });
      const hill = new THREE.Mesh(geo, mat);
      hill.position.set(t.cx + Math.cos(a) * rx, height * 0.5 - 1.5, t.cy + Math.sin(a) * rz);
      hill.rotation.y = this.rng() * 2;
      hill.scale.z = 0.7 + this.rng() * 0.55;
      this.group.add(hill);
    }

    this._buildLake();
    this._buildTrees();
    this._buildScrub();
  }

  _buildLake() {
    const t = this.track;
    const cx = t.cx - 8; const cz = t.cy + 18;
    const shore = new THREE.Mesh(new THREE.CircleGeometry(1, 38), this.mats.sand);
    shore.rotation.x = -Math.PI / 2;
    shore.position.set(cx, -0.035, cz);
    shore.scale.set(152, 77, 1);
    shore.name = 'lake-shore';
    this.group.add(shore);
    const lake = new THREE.Mesh(new THREE.CircleGeometry(1, 38), this.mats.water);
    lake.rotation.x = -Math.PI / 2;
    lake.position.set(cx, -0.01, cz);
    lake.scale.set(138, 65, 1);
    lake.name = 'infield-lake';
    this.group.add(lake);
    // A little tree-covered island — an unmistakable speedway-infield landmark.
    const island = new THREE.Mesh(new THREE.CircleGeometry(1, 11), this.mats.sand);
    island.rotation.x = -Math.PI / 2;
    island.position.set(cx + 20, 0.01, cz - 4);
    island.scale.set(15, 8, 1);
    this.group.add(island);
    for (let i = 0; i < 4; i++) {
      const q = new THREE.Mesh(new THREE.ConeGeometry(2.6 + this.rng() * 1.3, 7 + this.rng() * 3, 6), this.mats.foliage);
      q.material = this.mats.foliage.clone();
      q.material.color.set(i % 2 ? '#3e5b47' : '#537154');
      q.position.set(cx + 18 + i * 3.4, 5.0 + this.rng(), cz - 7 + (i % 2) * 5);
      q.castShadow = true;
      this.group.add(q);
    }
    // Sailboats, a pontoon dock and a few buoys make the infield lake feel
    // alive rather than like a flat blue disc.
    const boats = [
      { x: cx - 58, z: cz + 18, c: '#e25439', c2: '#f4e8cd', r: 0.35 },
      { x: cx - 18, z: cz - 28, c: '#2f91a3', c2: '#f4e8cd', r: -0.6 },
      { x: cx + 48, z: cz + 26, c: '#f2c84b', c2: '#25322f', r: 1.1 },
      { x: cx + 82, z: cz - 10, c: '#7d5cff', c2: '#f4e8cd', r: -0.3 },
      { x: cx - 94, z: cz - 6, c: '#f068a5', c2: '#f4e8cd', r: 0.1 },
    ];
    for (const b of boats) {
      this.addBox(cx + b.x, 0.2, cz + b.z, 4.4, 0.6, 1.5, b.c, b.r);
      this.addBox(cx + b.x, 0.68, cz + b.z, 2.2, 0.34, 1.05, b.c2, b.r);
      this.addBox(cx + b.x - 0.1, 2.05, cz + b.z, 0.1, 3.0, 0.1, '#efe5ce', b.r);
      this.addBox(cx + b.x + 0.9, 2.25, cz + b.z, 0.07, 2.1, 1.4, b.c2, b.r);
    }
    // Pontoon dock + posts on the south shore.
    this.addBox(cx + 38, 0.16, cz + 76, 15, 0.2, 2.2, '#a58b68', 0.08);
    for (let i = -1; i <= 1; i++) this.addBox(cx + 38 + i * 5.5, 0.5, cz + 76, 0.22, 1.2, 0.22, '#5e4b3a', 0.08);
    // Floating lane buoys.
    for (let i = 0; i < 12; i++) {
      const a = i / 12 * Math.PI * 2;
      this.addBox(cx + Math.cos(a) * 112, 0.11, cz + Math.sin(a) * 52, 0.5, 0.55, 0.5,
        i % 2 ? '#f2e7cd' : '#ff6b2e', 0);
    }
  }

  _buildTrees() {
    const t = this.track;
    const trees = [];
    for (let tries = 0; tries < 24000 && trees.length < 720; tries++) {
      const x = t.cx + (this.rng() - 0.5) * 2250;
      const z = t.cy + (this.rng() - 0.5) * 1750;
      // Avoid the lake, pit complex and the banked ribbon itself.
      const lx = (x - (t.cx - 8)) / 176; const lz = (z - (t.cy + 18)) / 98;
      if (lx * lx + lz * lz < 1) continue;
      if (Math.abs(x - t.cx) < 340 && z > t.cy - t.b - 90 && z < t.cy - t.b + 10) continue;
      if (Math.abs(x - t.cx) < 255 && z > t.cy - t.b - 160 && z < t.cy - t.b - 36) continue; // fan parking
      let near = Infinity;
      for (let i = 0; i < t.n; i += 4) {
        const d = Math.hypot(x - t.px[i], z - t.py[i]);
        if (d < near) near = d;
      }
      if (near < 48 || near > 560) continue; // outside the ribbon, stands, ferris and pits
      if (near > 290 && this.rng() < 0.35) continue; // gild the near countryside more densely
      trees.push({ x, z, scale: 0.82 + this.rng() * 1.32, kind: this.rng() });
    }
    if (!trees.length) return;
    const trunkGeo = new THREE.CylinderGeometry(0.18, 0.26, 1.9, 5);
    const trunks = new THREE.InstancedMesh(trunkGeo, new THREE.MeshStandardMaterial({ color: '#5b4c3b', roughness: 0.95, flatShading: true }), trees.length);
    const crownGeo = new THREE.ConeGeometry(1.45, 5.1, 6);
    const crowns = new THREE.InstancedMesh(crownGeo, this.mats.foliage, trees.length);
    const m = new THREE.Matrix4(); const q = new THREE.Quaternion();
    const greens = ['#3f5d48', '#4e6c51', '#637c58', '#536a4d', '#71805e', '#8b8057', '#b06d45'];
    trees.forEach((tr, i) => {
      const s = tr.scale;
      q.setFromAxisAngle(new THREE.Vector3(0, 1, 0), tr.kind * Math.PI * 2);
      m.compose(new THREE.Vector3(tr.x, 0.95 * s, tr.z), q, new THREE.Vector3(s, s, s));
      trunks.setMatrixAt(i, m);
      m.compose(new THREE.Vector3(tr.x, (1.9 + 2.1) * s, tr.z), q, new THREE.Vector3(s, s, s));
      crowns.setMatrixAt(i, m);
      crowns.setColorAt(i, color(greens[i % greens.length]));
    });
    trunks.instanceMatrix.needsUpdate = true; crowns.instanceMatrix.needsUpdate = true;
    crowns.castShadow = true;
    crowns.name = 'speedway-trees';
    trunks.name = 'speedway-trunks';
    this.group.add(trunks, crowns);
  }

  _buildScrub() {
    const t = this.track;
    const bushes = [];
    const rocks = [];
    const lakeX = t.cx - 8; const lakeZ = t.cy + 18;
    for (let tries = 0; tries < 18000 && (bushes.length < 470 || rocks.length < 190); tries++) {
      const x = t.cx + (this.rng() - 0.5) * 1900;
      const z = t.cy + (this.rng() - 0.5) * 1450;
      const lx = (x - lakeX) / 165; const lz = (z - lakeZ) / 90;
      if (lx * lx + lz * lz < 1) continue;
      if (Math.abs(x - t.cx) < 335 && z > t.cy - t.b - 82 && z < t.cy - t.b + 12) continue;
      if (Math.abs(x - t.cx) < 255 && z > t.cy - t.b - 160 && z < t.cy - t.b - 36) continue; // fan parking
      let near = Infinity;
      for (let i = 0; i < t.n; i += 5) {
        const d = Math.hypot(x - t.px[i], z - t.py[i]);
        if (d < near) near = d;
      }
      if (near < 42 || near > 520) continue;
      if (bushes.length < 470 && this.rng() < 0.73) {
        bushes.push({ x, z, s: 0.45 + this.rng() * 1.5 });
      } else if (rocks.length < 190) {
        rocks.push({ x, z, s: 0.5 + this.rng() * 1.7 });
      }
    }
    if (bushes.length) {
      const mesh = new THREE.InstancedMesh(new THREE.IcosahedronGeometry(1, 0), this.mats.foliage, bushes.length);
      mesh.name = 'speedway-bushes';
      const m = new THREE.Matrix4(); const q = new THREE.Quaternion(); const axis = new THREE.Vector3(0, 1, 0);
      const cols = ['#526946', '#6b7650', '#7e8058', '#49624b', '#90845a'];
      bushes.forEach((b, i) => {
        q.setFromAxisAngle(axis, this.rng() * Math.PI * 2);
        m.compose(new THREE.Vector3(b.x, 0.35 * b.s, b.z), q, new THREE.Vector3(b.s, b.s * 0.52, b.s));
        mesh.setMatrixAt(i, m); mesh.setColorAt(i, color(cols[i % cols.length]));
      });
      mesh.instanceMatrix.needsUpdate = true;
      this.group.add(mesh);
    }
    if (rocks.length) {
      const mesh = new THREE.InstancedMesh(new THREE.DodecahedronGeometry(1, 0), this._mat('#938d78', 1, 0), rocks.length);
      mesh.name = 'speedway-rocks';
      const m = new THREE.Matrix4(); const q = new THREE.Quaternion(); const axis = new THREE.Vector3(0, 1, 0);
      rocks.forEach((r, i) => {
        q.setFromAxisAngle(axis, this.rng() * Math.PI * 2);
        m.compose(new THREE.Vector3(r.x, 0.24 * r.s, r.z), q, new THREE.Vector3(r.s, r.s * 0.55, r.s * 0.82));
        mesh.setMatrixAt(i, m); mesh.setColorAt(i, color(i % 3 ? '#9e967f' : '#827e70'));
      });
      mesh.instanceMatrix.needsUpdate = true;
      this.group.add(mesh);
    }
  }

  // -------------------------------------------------------------------------
  // Racing surface: banked ribbon, edges, lines, walls and fence
  // -------------------------------------------------------------------------

  _buildRoad() {
    const t = this.track; const n = t.n; const hw = t.halfWidth;
    const tb = new TriBuilder();
    const edges = [-hw, -4.4, 0, 4.4, hw];
    const tints = ['#2b3532', '#303b37', '#2d3835', '#323d38'];
    for (let i = 0; i < n; i++) {
      const j = (i + 1) % n;
      const s0 = i * t.step; const s1 = j === 0 ? t.length : s0 + t.step;
      for (let b = 0; b < 4; b++) {
        const A = [t.px[i] + t.nx[i] * edges[b], t.elevationAt(s0, edges[b]), t.py[i] + t.ny[i] * edges[b]];
        const B = [t.px[i] + t.nx[i] * edges[b + 1], t.elevationAt(s0, edges[b + 1]), t.py[i] + t.ny[i] * edges[b + 1]];
        const C = [t.px[j] + t.nx[j] * edges[b + 1], t.elevationAt(s1, edges[b + 1]), t.py[j] + t.ny[j] * edges[b + 1]];
        const D = [t.px[j] + t.nx[j] * edges[b], t.elevationAt(s1, edges[b]), t.py[j] + t.ny[j] * edges[b]];
        tb.quad(A, B, C, D, color(tints[(b + (i % 7 === 0 ? 1 : 0)) % tints.length]));
      }
    }
    const road = tb.mesh(this.mats.ribbons, 'banked-asphalt');
    road.receiveShadow = true;
    this.group.add(road);
  }

  _buildMarkings() {
    const t = this.track; const hw = t.halfWidth; const L = t.length;
    const tb = new TriBuilder();
    // Solid edge lines
    for (let s = 0; s < L; s += 4) {
      this.addStrip(tb, s, s + 4, -hw + 0.22, -hw + 0.38, EVENING.line, 0.018);
      this.addStrip(tb, s, s + 4, hw - 0.44, hw - 0.28, EVENING.line, 0.018);
      this.addStrip(tb, s, s + 4, -hw + 0.52, -hw + 0.61, EVENING.yellow, 0.02);
    }
    // Dashed three-lane separators
    for (const o of [-2.2, 2.2]) {
      for (let s = 0; s < L; s += 8.2) {
        this.addStrip(tb, s, s + 3.1, o - 0.055, o + 0.055, '#c7c7b6', 0.022);
      }
    }
    // Start / finish checker band, before the timing line.
    const cols = 14; const colW = (hw * 2 - 0.7) / cols;
    for (let r = 0; r < 3; r++) {
      const s0 = -2.1 + r * 1.05;
      for (let c = 0; c < cols; c++) {
        const o0 = -hw + 0.35 + c * colW;
        this.addStrip(tb, s0, s0 + 1.05, o0, o0 + colW, (r + c) % 2 ? '#171c1a' : '#e9e4d5', 0.034);
      }
    }
    this.group.add(tb.mesh(this.mats.markings, 'oval-markings'));
  }

  _buildWallsAndApron() {
    const t = this.track; const n = t.n; const hw = t.halfWidth;
    const apron = new TriBuilder();
    for (let i = 0; i < n; i++) {
      const j = (i + 1) % n;
      const sa = i * t.step; const sb = j === 0 ? t.length : sa + t.step;
      // Flat concrete apron inside the racing surface.
      const A = [t.px[i] - t.nx[i] * hw, t.elevationAt(sa, -hw) + 0.004, t.py[i] - t.ny[i] * hw];
      const B = [t.px[i] - t.nx[i] * (hw + 3.6), 0.03, t.py[i] - t.ny[i] * (hw + 3.6)];
      const C = [t.px[j] - t.nx[j] * (hw + 3.6), 0.03, t.py[j] - t.ny[j] * (hw + 3.6)];
      const D = [t.px[j] - t.nx[j] * hw, t.elevationAt(sb, -hw) + 0.004, t.py[j] - t.ny[j] * hw];
      apron.quad(A, B, C, D, color(i % 18 < 9 ? '#8f9485' : '#999c8d'));
      // Outer embankment (backside of the high bank) sloping down to the flat field.
      const yOuter = t.elevationAt(sa, hw);
      const yOuterB = t.elevationAt(sb, hw);
      const bands = [
        [hw + 0.42, hw + 2.4, -0.5, 3.4],
        [hw + 2.4, hw + 6.4, 3.4, 2.1],
        [hw + 6.4, hw + 14, 2.1, 0],
      ];
      for (const [oa, ob, fa, fb] of bands) {
        const ya = Math.max(0.035, yOuter - fa);
        const yb = Math.max(0.025, yOuter - fb);
        const yac = Math.max(0.035, yOuterB - fa);
        const ybc = Math.max(0.025, yOuterB - fb);
        const pA = [t.px[i] + t.nx[i] * oa, ya, t.py[i] + t.ny[i] * oa];
        const pB = [t.px[i] + t.nx[i] * ob, yb, t.py[i] + t.ny[i] * ob];
        const pC = [t.px[j] + t.nx[j] * ob, ybc, t.py[j] + t.ny[j] * ob];
        const pD = [t.px[j] + t.nx[j] * oa, yac, t.py[j] + t.ny[j] * oa];
        apron.quad(pA, pB, pC, pD, color(fa > 1 ? EVENING.grassDark : EVENING.grass));
      }
    }
    const apronMesh = apron.mesh(this.mats.terrain, 'oval-apron-banks');
    apronMesh.receiveShadow = true;
    this.group.add(apronMesh);

    // Steel SAFER barrier around the outside.
    const wall = new TriBuilder();
    const rail = new TriBuilder();
    const off = hw + 0.3;
    for (let s = 0; s < t.length; s += 2) {
      const s2 = s + 2;
      const qa = t.pointAt(s, off); const qb = t.pointAt(s2, off);
      const ya = t.elevationAt(s, off); const yb = t.elevationAt(s2, off);
      const hex = Math.floor(s / 24) % 7 === 0 ? EVENING.orange : ((Math.floor(s / 6) % 2) ? EVENING.wall : EVENING.wallAlt);
      wall.quad(
        [qa.x, ya - 0.35, qa.y], [qa.x, ya + 1.12, qa.y],
        [qb.x, yb + 1.12, qb.y], [qb.x, yb - 0.35, qb.y], color(hex),
      );
      rail.quad(
        [qa.x - qa.nx * 0.03, ya + 1.12, qa.y - qa.ny * 0.03], [qa.x - qa.nx * 0.03, ya + 1.24, qa.y - qa.ny * 0.03],
        [qb.x - qb.nx * 0.03, yb + 1.24, qb.y - qb.ny * 0.03], [qb.x - qb.nx * 0.03, yb + 1.12, qb.y - qb.ny * 0.03], color(EVENING.steel),
      );
    }
    this.group.add(wall.mesh(this.mats.ribbons, 'outer-safer-barrier'));
    this.group.add(rail.mesh(this.mats.ribbons, 'outer-barrier-cap'));
    // Catch-fence posts and horizontal rails above the barrier.
    const topRail1 = new TriBuilder();
    const topRail2 = new TriBuilder();
    for (let s = 0; s < t.length; s += 10) {
      const q = t.pointAt(s, off + 0.75);
      const base = t.elevationAt(s, off) + 1.15;
      this.addBox(q.x, base + 2.8, q.y, 0.16, 5.6, 0.16, EVENING.steel, -q.heading);
      const q2 = t.pointAt(s + 10, off + 0.75);
      const base2 = t.elevationAt(s + 10, off) + 1.15;
      for (const [tb, h] of [[topRail1, 2.6], [topRail2, 4.8]]) {
        tb.quad(
          [q.x, base + h, q.y], [q.x, base + h + 0.08, q.y],
          [q2.x, base2 + h + 0.08, q2.y], [q2.x, base2 + h, q2.y], color('#6d7a72'),
        );
      }
    }
    this.group.add(topRail1.mesh(this.mats.ribbons, 'catch-fence-rail-low'));
    this.group.add(topRail2.mesh(this.mats.ribbons, 'catch-fence-rail-high'));
  }

  // -------------------------------------------------------------------------
  // Pit road, garages, timing tower and infield campers
  // -------------------------------------------------------------------------

  _buildPits() {
    const t = this.track; const hw = t.halfWidth;
    const tb = new TriBuilder();
    for (let s = -76; s < 76; s += 4) {
      this.addStrip(tb, s, s + 4, -hw - 5.6, -hw - 1.8, '#3b4541', 0.02);
      this.addStrip(tb, s, s + 4, -hw - 3.85, -hw - 3.75, '#d5d0bb', 0.034);
      this.addStrip(tb, s, s + 4, -hw - 5.5, -hw - 5.4, '#d1ccb7', 0.034);
    }
    this.group.add(tb.mesh(this.mats.markings, 'pit-road'));
    for (let s = -73; s < 73; s += 4) {
      this.addBoxAt(s + 2, -hw - 1.35, 0.62, 4.03, 1.05, 0.22, Math.floor((s + 73) / 12) % 2 ? '#e1d9c3' : '#c6503c');
      this.addBoxAt(s + 2, -hw - 1.35, 1.17, 4.03, 0.09, 0.3, '#29332f');
    }
    // Garages / pit boxes along the inside of the front straight.
    const teamColors = ['#e1593d', '#2a9c9b', '#d4ae44', '#7b5de8', '#ff7c35', '#4691db', '#d86596', '#a9d24a'];
    for (let k = 0; k < 16; k++) {
      const s = -63 + k * 8;
      this.addBoxAt(s, -(hw + 8.1), 1.55, 7.3, 3.1, 5.0, '#27312e');
      this.addBoxAt(s, -(hw + 8.1), 3.22, 7.75, 0.24, 5.55, teamColors[k % teamColors.length]);
      this.addBoxAt(s, -(hw + 5.52), 1.18, 6.2, 2.35, 0.13, '#151e1b');
      this.addBoxAt(s - 2.4, -(hw + 8.8), 3.8, 0.5, 1.0, 2.4, '#b7b5a5');
    }
    // Pit control tower.
    this.addBoxAt(24, -(hw + 13.5), 5.0, 8.5, 10.0, 6.4, '#24312e');
    this.addBoxAt(24, -(hw + 13.5), 10.4, 9.4, 0.34, 7.1, '#1a2320');
    this.addBoxAt(24, -(hw + 10.25), 9.2, 7.6, 2.0, 0.12, EVENING.glass);
    this.addBoxAt(24, -(hw + 13.5), 13.2, 4.1, 5.0, 4.1, '#273531');
    this.addBoxAt(24, -(hw + 13.5), 15.9, 4.7, 0.26, 4.7, '#1b2522');
    // Scoreboard tower in the shadow of the central sanctum, facing the front stretch crowd.
    const sb = t.pointAt(31, -(hw + 24));
    this.addBoxAt(31, -(hw + 24), 4.3, 0.75, 8.6, 0.75, '#28342f');
    this.addBoxAt(31, -(hw + 24), 9.35, 13.2, 5.1, 0.55, '#17201d');
    const screen = this._makeScreen('AURORA SANCTUM', 'NEO DISTRICT · 12 CARS · 2.35 KM', '#090c1a', '#e9e1c7', '#39ddff');
    screen.position.set(sb.x, 9.35, sb.y);
    screen.lookAt(t.pointAt(31, 0).x, 7.0, t.pointAt(31, 0).y);
    this.group.add(screen);
  }

  _makeScreen(title, sub, bg, fg, accent) {
    const tex = canvasTexture(768, 240, (ctx, w, h) => {
      ctx.fillStyle = bg; ctx.fillRect(0, 0, w, h);
      ctx.fillStyle = accent; ctx.fillRect(0, 0, w, 10); ctx.fillRect(0, h - 10, w, 10);
      ctx.fillStyle = fg; ctx.textAlign = 'center';
      ctx.font = 'italic 900 92px "Barlow Condensed", "Arial Narrow", sans-serif';
      ctx.fillText(title, w / 2, h * 0.5);
      ctx.fillStyle = accent;
      ctx.font = '600 25px "Barlow Condensed", "Arial Narrow", sans-serif';
      ctx.fillText(sub, w / 2, h * 0.78);
    }, { anisotropy: 4 });
    return new THREE.Mesh(new THREE.PlaneGeometry(11.6, 3.65), new THREE.MeshBasicMaterial({ map: tex, side: THREE.DoubleSide, toneMapped: false }));
  }

  // -------------------------------------------------------------------------
  // Grandstands
  // -------------------------------------------------------------------------

  _buildStand(s0, s1, offsetStart, tiers, tierDepth, tierRise, baseY, palette, opts = {}) {
    const chunk = 4;
    const roofColor = opts.roofColor || EVENING.roof;
    for (let s = s0; s < s1; s += chunk) {
      const sm = s + chunk / 2;
      const idx = Math.round((s - s0) / chunk);
      // front retaining wall and a dark undercroft
      this.addBoxAt(sm, offsetStart - 0.3, baseY + 1.05, chunk + 0.03, 2.1, 0.4, '#7e8277');
      for (let tier = 0; tier < tiers; tier++) {
        const off = offsetStart + 0.95 + tier * tierDepth;
        const tcol = palette[(idx * 5 + tier * 3 + (idx % 3)) % palette.length];
        this.addBoxAt(sm, off, baseY + 1.15 + tier * tierRise, chunk + 0.03, tierRise * 0.88, tierDepth * 0.92, tcol);
        // rail + seat back edge
        this.addBoxAt(sm, off + tierDepth * 0.39, baseY + 1.2 + tier * tierRise, chunk + 0.04, 0.2, 0.12, '#343d38');
      }
      // back wall
      this.addBoxAt(sm, offsetStart + 1.0 + tiers * tierDepth, baseY + 1.15 + (tiers - 1) * tierRise / 2 + 0.7, chunk + 0.04, (tiers - 1) * tierRise + 2.4, 0.5, '#72786c');
      if (opts.roof !== false) {
        const roofOff = offsetStart + 1.4 + (tiers * tierDepth) / 2;
        this.addBoxAt(sm, roofOff, baseY + 1.15 + tiers * tierRise + 3.25, chunk + 0.08, 0.22, tiers * tierDepth + 3.4, roofColor);
        if (opts.flags !== false && idx % 3 === 1) {
          const roofTop = baseY + 1.15 + tiers * tierRise + 3.36;
          this.addBoxAt(sm, offsetStart + 2.1, roofTop + 0.75, 0.13, 1.5, 0.13, '#3a4842');
          this.addBoxAt(sm + 0.68, offsetStart + 2.1, roofTop + 1.35, 1.25, 0.62, 0.05,
            palette[(idx * 3 + 1) % palette.length]);
        }
      }
    }
    if (opts.roof !== false) {
      const colStep = opts.columnStep || 5;
      for (let s = s0 + 1; s < s1; s += chunk * colStep) {
        const sm = s + 0.5;
        this.addBoxAt(sm, offsetStart + 1.3 + tiers * tierDepth + 1.1, baseY + 1.15 + (tiers * tierRise) * 0.5 + 3.25, 0.3, tiers * tierRise + 5.7, 0.3, '#3c4740');
      }
    }
  }

  _buildGrandstands() {
    const t = this.track; const hw = t.halfWidth;
    const crowd = ['#b94c3c', '#cc5f43', '#244c5d', '#d8c9a7', '#405f52', '#cc9e48', '#d2d0b9', '#7b3642', '#665d86', '#8c4a32'];
    this._buildStand(-75, 75, hw + 5.2, 8, 2.15, 0.82, 0.2, crowd);
    this._buildStand(t.length / 2 - 72, t.length / 2 + 72, hw + 6.0, 6, 2.0, 0.78, 0.25,
      ['#2e5361', '#426b6d', '#c8b58c', '#b5583e', '#d4c8a8', '#3c5d4f', '#8a7a54'], { roofColor: '#26332e' });
    // A small infield pit grandstand over the garages.
    this._buildStand(-58, 58, -(hw + 18.5), 4, 1.6, 0.68, 4.3,
      ['#d3c7ad', '#cb6248', '#2c5261', '#3c6055', '#d7a64d'], { roof: false });
    // Two enormous curved end stands turn the speedway into a bowl.
    const turnCrowd = ['#d9ccb0', '#cc6347', '#31596b', '#d5a448', '#3d6052', '#8a4a5c', '#76728c'];
    this._turnStandCenters = [t.length * 0.25, t.length * 0.75];
    for (const center of this._turnStandCenters) {
      this._buildStand(center - 86, center + 86, hw + 19, 7, 2.12, 0.82, 0.35, turnCrowd,
        { roofColor: '#1e2c28', columnStep: 6 });
    }
  }

  // -------------------------------------------------------------------------
  // Light poles, sponsor boards, gantry
  // -------------------------------------------------------------------------

  _buildLightPoles() {
    const t = this.track; const hw = t.halfWidth;
    for (let k = 0; k < 20; k++) {
      const s = (k + 0.5) * t.length / 20;
      const off = hw + 45 + (k % 3) * 4.5;
      const q = t.pointAt(s, off);
      this.addBox(q.x, 10.0, q.y, 0.32, 20.0, 0.32, '#34433e', -q.heading);
      this.addBox(q.x, 20.05, q.y, 4.0, 0.3, 0.55, '#2a3632', -q.heading);
      this.addBox(q.x, 19.86, q.y, 3.5, 0.16, 0.45, '#f5e7b5', -q.heading);
    }
  }

  _buildBillboards() {
    const t = this.track; const hw = t.halfWidth;
    const specs = [
      { s: -72, off: hw + 17.3, y: 13.5, text: 'APEX GP', sub: 'SLINGSHOT SEASON', bg: '#12201b', fg: '#f1e6cd', accent: '#ff6b2e' },
      { s: -24, off: hw + 17.3, y: 13.5, text: 'ARCLIGHT', sub: '24° BANKING', bg: '#14242d', fg: '#e9e0cd', accent: '#67b6ff' },
      { s: 24, off: hw + 17.3, y: 13.5, text: 'KINETIC', sub: 'POWERED BY DRAFT', bg: '#14221f', fg: '#e6dfc8', accent: '#4bd8c4' },
      { s: 72, off: hw + 17.3, y: 13.5, text: 'AURORA', sub: 'OVAL RACING', bg: '#241b14', fg: '#f0e4c8', accent: '#e8be6a' },
    { s: t.length / 2 - 35, off: hw + 19.5, y: 12.2, text: 'SLINGSHOT', sub: 'PRESS SHIFT TO PASS', bg: '#161f1a', fg: '#ece0c5', accent: '#d9e36b' },
    { s: t.length / 2 + 35, off: hw + 19.5, y: 12.2, text: 'POLAR', sub: 'SIDE DRAFT', bg: '#122133', fg: '#eef2e8', accent: '#78beff' },
    { s: t.length * 0.25 - 48, off: hw + 27.8, y: 12.5, text: 'DURALINE', sub: 'HIGH BANK · 24°', bg: '#16201c', fg: '#f1e6cd', accent: '#f0b951' },
    { s: t.length * 0.25 - 16, off: hw + 27.8, y: 12.5, text: 'VANTA', sub: 'APEX ENERGY', bg: '#1c1720', fg: '#f0e7cc', accent: '#d091ff' },
    { s: t.length * 0.25 + 16, off: hw + 27.8, y: 12.5, text: 'SUMMIT', sub: 'OVAL SERIES', bg: '#142328', fg: '#e9e1ca', accent: '#67cbff' },
    { s: t.length * 0.25 + 48, off: hw + 27.8, y: 12.5, text: 'KINETIC', sub: 'NO LIFT', bg: '#16201d', fg: '#e6dfc8', accent: '#4bd8c4' },
    { s: t.length * 0.75 - 48, off: hw + 27.8, y: 12.5, text: 'ORBIT', sub: 'TYRES · FUEL · FAST', bg: '#241c18', fg: '#f0e4c8', accent: '#ff8c56' },
    { s: t.length * 0.75 - 16, off: hw + 27.8, y: 12.5, text: 'MERIDIAN', sub: 'AURORA SPEEDWAY', bg: '#10222a', fg: '#e6eddf', accent: '#72d3e4' },
    { s: t.length * 0.75 + 16, off: hw + 27.8, y: 12.5, text: 'NOVA', sub: 'OFFICIAL TIMING', bg: '#1f1714', fg: '#f6e6c6', accent: '#f0c364' },
    { s: t.length * 0.75 + 48, off: hw + 27.8, y: 12.5, text: 'EMBER', sub: 'KEEP IT LOUD', bg: '#231416', fg: '#f1dfcd', accent: '#ff7152' },
    ];
    for (const spec of specs) {
      const tex = canvasTexture(768, 240, (ctx, w, h) => {
        ctx.fillStyle = spec.bg; ctx.fillRect(0, 0, w, h);
        ctx.fillStyle = spec.accent; ctx.fillRect(0, 0, w, 12); ctx.fillRect(0, h - 12, w, 12);
        ctx.fillStyle = spec.fg; ctx.textAlign = 'center';
        ctx.font = 'italic 900 102px "Barlow Condensed", "Arial Narrow", sans-serif';
        ctx.fillText(spec.text, w / 2, h * 0.55);
        ctx.fillStyle = spec.accent;
        ctx.font = '600 27px "Barlow Condensed", "Arial Narrow", sans-serif';
        ctx.fillText(spec.sub, w / 2, h * 0.8);
      }, { anisotropy: 4 });
      const grp = new THREE.Group();
      const pos = t.pointAt(spec.s, spec.off);
      grp.position.set(pos.x, spec.y, pos.y);
      const target = t.pointAt(spec.s, 0);
      grp.lookAt(target.x, spec.y - 3, target.y);
      const panel = new THREE.Mesh(new THREE.PlaneGeometry(9.4, 2.95), new THREE.MeshBasicMaterial({ map: tex, side: THREE.DoubleSide, toneMapped: false }));
      grp.add(panel);
      const back = new THREE.Mesh(this.boxGeo, new THREE.MeshStandardMaterial({ color: '#1d2824', roughness: 0.8 }));
      back.scale.set(9.7, 3.2, 0.28); back.position.z = -0.16; grp.add(back);
      this.group.add(grp);
    }
  }

  // -------------------------------------------------------------------------
  // Wild scenery: fan village, landmarks, sky fleet
  // -------------------------------------------------------------------------

  _buildFanZone() {
    const t = this.track; const cx = t.cx; const cy = t.cy;
    // A broad dry concourse across the south infield.
    this.addBox(cx, -0.012, cy + 160, 540, 0.06, 126, '#77815e', 0);
    this.addBox(cx, 0.02, cy + 160, 528, 0.022, 3.2, '#a69a7e', 0);
    this.addBox(cx, 0.02, cy + 129, 528, 0.022, 2.2, '#8e876f', 0);
    this.addBox(cx, 0.02, cy + 204, 528, 0.022, 2.2, '#8e876f', 0);
    for (const side of [-1, 1]) this.addBox(cx + side * 250, 0.02, cy + 160, 2.4, 0.022, 118, '#8e876f', 0);
    const rvColors = ['#d8d0bc', '#ca5e45', '#5b8fa3', '#d1aa58', '#7d846b', '#b36c82', '#ebe1cb', '#836a54'];
    for (let i = 0; i < 10; i++) {
      const x = cx - 240 + i * 53; const z = cy + 122 + (i % 2) * 7;
      this.addBox(x, 1.45, z, 7.0, 2.6, 3.0, rvColors[i % rvColors.length], 0.05 * (i % 3));
      this.addBox(x, 2.82, z, 6.2, 0.18, 2.5, '#e3dac6', 0.05 * (i % 3));
      this.addBox(x - 2.3, 0.42, z + 1.2, 0.85, 0.8, 0.4, '#1f2623', 0.05 * (i % 3));
      this.addBox(x + 2.3, 0.42, z + 1.2, 0.85, 0.8, 0.4, '#1f2623', 0.05 * (i % 3));
    }
    // Food stalls.
    for (let i = 0; i < 4; i++) {
      const x = cx - 204 + i * 136; const z = cy + 147;
      this.addBox(x, 1.55, z, 8.0, 3.1, 4.0, '#293632', 0.02);
      this.addBox(x, 3.26, z, 8.6, 0.26, 4.8, i % 2 ? '#f26b36' : '#e5c266', 0.02);
      this.addBox(x, 2.78, z - 2.12, 6.4, 0.34, 0.22, '#e8dfc7', 0.02);
      this.addBox(x, 0.65, z - 2.15, 5.0, 0.8, 0.18, '#f0c75e', 0.02);
    }
    // Striped pop-up tents in two lively rows.
    for (let i = 0; i < 16; i++) {
      const row = Math.floor(i / 8); const x = cx - 231 + (i % 8) * 66; const z = cy + 183 + row * 34;
      const colors = row ? ['#d8c6a7', '#bd573f', '#3e7384', '#d4a945'] : ['#e2d6bd', '#4f7f7c', '#cb6d45', '#a6b05c'];
      this.addBox(x, 1.42, z, 6.8, 2.8, 5.8, colors[0], 0);
      this.addBox(x, 3.22, z, 5.6, 0.46, 4.9, colors[1], 0);
      this.addBox(x, 4.02, z, 3.4, 1.15, 3.1, colors[2], 0);
      this.addBox(x, 4.72, z, 1.2, 0.28, 1.0, colors[3], 0);
      this.addBox(x, 2.85, z, 6.9, 0.16, 5.9, colors[3], 0);
    }
    // Picnic tables and parasols dotted around the village.
    for (let i = 0; i < 24; i++) {
      const x = cx - 250 + this.rng() * 500;
      const z = cy + 136 + this.rng() * 86;
      const col = i % 3 ? '#a78e6a' : '#ddcfb3';
      this.addBox(x, 0.72, z, 2.8, 0.16, 1.0, col, this.rng() * 3);
      this.addBox(x, 0.38, z, 2.2, 0.55, 0.25, '#5d5142', this.rng() * 3);
      if (i % 5 === 0) {
        this.addBox(x, 1.9, z, 0.09, 2.4, 0.09, '#ddd3be', 0);
        this.addBox(x, 3.08, z, 3.0, 0.16, 3.0, ['#e35f48', '#45a5a5', '#e6c04e'][i % 3], 0.4);
      }
    }
  }

  _buildFerrisWheel() {
    const t = this.track; const cx = t.cx + 252; const cz = t.cy - 28; const hub = 26.5; const R = 18.5;
    const root = new THREE.Group(); root.name = 'oval-ferris-wheel';
    root.position.set(cx, hub, cz);
    const rim = this._mat('#e4dbc4', 0.46, 0.3); const accent = this._mat('#ff6b2e', 0.56, 0.16);
    for (const zz of [-1.15, 1.15]) {
      const outer = new THREE.Mesh(new THREE.TorusGeometry(R, 0.2, 5, 40), rim);
      outer.position.z = zz; root.add(outer);
      const inner = new THREE.Mesh(new THREE.TorusGeometry(R * 0.46, 0.13, 4, 24), accent);
      inner.position.z = zz; root.add(inner);
      for (let i = 0; i < 12; i++) {
        const a = (i / 12) * Math.PI * 2;
        this._rod(root, [Math.cos(a) * 0.55, Math.sin(a) * 0.55, zz],
          [Math.cos(a) * R, Math.sin(a) * R, zz], 0.055, rim);
      }
    }
    const hubMesh = new THREE.Mesh(this.cylGeo, accent);
    hubMesh.rotation.x = Math.PI / 2; hubMesh.scale.set(0.8, 2.9, 0.8); root.add(hubMesh);
    const gondolaGeo = new THREE.BoxGeometry(2.0, 2.25, 2.15);
    const gondolas = new THREE.InstancedMesh(gondolaGeo, this.mats.boxes, 16);
    const mm = new THREE.Matrix4(); const qq = new THREE.Quaternion(); const one = new THREE.Vector3(1, 1, 1);
    const cabinColors = ['#ff6b2e', '#f0d262', '#52c4b5', '#ff9abf', '#8fd1ff', '#cdbfff'];
    for (let i = 0; i < 16; i++) {
      const a = (i / 16) * Math.PI * 2;
      mm.compose(new THREE.Vector3(Math.cos(a) * (R - 1.0), Math.sin(a) * (R - 1.0), 0), qq, one);
      gondolas.setMatrixAt(i, mm);
      gondolas.setColorAt(i, color(cabinColors[i % cabinColors.length]));
    }
    gondolas.instanceMatrix.needsUpdate = true;
    root.add(gondolas);
    this.group.add(root); this._ferris = root;
    const legs = new THREE.Group(); legs.position.set(cx, 0, cz);
    const legMat = this._mat('#4d5a50', 0.64, 0.2);
    for (const side of [-1, 1]) for (const zz of [-2.3, 2.3]) {
      this._rod(legs, [side * 10.5, 0, zz], [0, hub, zz * 0.55], 0.34, legMat);
    }
    for (const side of [-1, 1]) this._rod(legs, [side * 9.2, 5.0, -2.0], [side * 9.2, 5.0, 2.0], 0.18, legMat);
    this.group.add(legs);
    this.addBox(cx, 1.5, cz + 15, 7.5, 3.0, 4.6, '#d65f47', 0.1);
    this.addBox(cx, 3.14, cz + 15, 8.2, 0.24, 5.2, '#f0d262', 0.1);
  }

  _buildParkingLot() {
    const t = this.track; const cx = t.cx; const z0 = t.cy - t.b - 100;
    this.addBox(cx, -0.005, z0, 478, 0.05, 78, '#666860', 0);
    for (const dz of [-18, 0, 18]) this.addBox(cx, 0.02, z0 + dz, 462, 0.018, 0.45, '#c6bfa8', 0);
    const cars = ['#e3dccb', '#ca5e45', '#5b8fa3', '#d1aa58', '#7d846b', '#b36c82', '#415b68', '#e0b64b'];
    for (let row = 0; row < 6; row++) for (let col = 0; col < 19; col++) {
      if ((col * 7 + row * 11) % 14 === 0) continue;
      const x = cx - 225 + col * 25; const z = z0 - 29 + row * 12;
      const colHex = cars[(row * 5 + col * 3) % cars.length];
      this.addBox(x, 0.62, z, 4.3, 1.12, 2.1, colHex, 0);
      this.addBox(x + 0.15, 1.31, z, 2.15, 0.2, 1.75, '#28312e', 0);
    }
    for (let i = 0; i < 5; i++) {
      const x = cx - 184 + i * 92;
      this.addBox(x, 1.8, z0 + 43, 12, 3.3, 3.2, ['#d35f42', '#285762', '#e0c268', '#d5ccb5', '#6b6d8e'][i], 0);
      this.addBox(x, 2.05, z0 + 41.3, 10.6, 1.2, 0.22, '#192523', 0);
    }
  }

  _buildWaterTower() {
    const t = this.track; const s = t.length * 0.112; const off = t.halfWidth + 66;
    const q = t.pointAt(s, off); const base = new THREE.Group(); base.name = 'aurora-water-tower';
    base.position.set(q.x, 0, q.y);
    const steel = this._mat('#4e5c53', 0.58, 0.24); const cream = this._mat('#e1d7be', 0.82, 0.05);
    const orange = this._mat('#ff6b2e', 0.6, 0.1);
    for (const sx of [-1, 1]) for (const sz of [-1, 1]) {
      this._rod(base, [sx * 4.0, 0, sz * 4.0], [sx * 2.7, 25.5, sz * 2.7], 0.3, steel);
    }
    for (const y of [9, 17]) this._rod(base, [-3.6, y, 0], [3.6, y, 0], 0.16, steel);
    this._rod(base, [0, 9, -3.6], [0, 9, 3.6], 0.16, steel);
    const tank = new THREE.Mesh(new THREE.CylinderGeometry(5.3, 5.3, 7.4, 14), cream);
    tank.position.y = 29.2; base.add(tank);
    const band = new THREE.Mesh(new THREE.CylinderGeometry(5.4, 5.4, 1.4, 14, 1, true), orange);
    band.position.y = 30.7; base.add(band);
    const roof = new THREE.Mesh(new THREE.ConeGeometry(5.65, 2.4, 14), this._mat('#2e423d', 0.68, 0.2));
    roof.position.y = 34.1; base.add(roof);
    const tip = new THREE.Mesh(new THREE.SphereGeometry(0.35, 6, 4), orange); tip.position.y = 35.45; base.add(tip);
    this.group.add(base);
    // Big AURORA lettering facing the middle of the oval.
    const tex = canvasTexture(640, 220, (ctx, w, h) => {
      ctx.clearRect(0, 0, w, h);
      ctx.fillStyle = '#f4ead5'; ctx.textAlign = 'center';
      ctx.font = 'italic 900 148px "Barlow Condensed", "Arial Narrow", sans-serif';
      ctx.fillText('AURORA', w / 2, h * 0.65);
      ctx.fillStyle = '#ff6b2e'; ctx.font = '600 30px "Barlow Condensed", "Arial Narrow", sans-serif';
      ctx.fillText('SPEEDWAY', w / 2, h * 0.93);
    });
    const sign = new THREE.Mesh(new THREE.PlaneGeometry(7.0, 2.4),
      new THREE.MeshBasicMaterial({ map: tex, transparent: true, toneMapped: false, side: THREE.DoubleSide }));
    const center = t.pointAt(s, 0); const dx = center.x - q.x; const dz = center.y - q.y;
    const dl = Math.hypot(dx, dz) || 1;
    sign.position.set(q.x + (dx / dl) * 5.38, 29.15, q.y + (dz / dl) * 5.38);
    sign.lookAt(center.x, 29.15, center.y);
    this.group.add(sign);
  }

  _buildSkyFleet() {
    const t = this.track;
    const palettes = [
      ['#e95e45', '#f7e9cd', '#f0c75e'], ['#2f8fa3', '#f0e8d7', '#ff8a5c'],
      ['#e6bd52', '#273e47', '#f4ead7'], ['#7c5be0', '#f1e3cc', '#ff9bb8'],
      ['#f0699a', '#f3ead6', '#70c6c2'], ['#64a85f', '#f1e6c8', '#f5b34e'],
      ['#d96e3b', '#1f3030', '#f6e0b0'], ['#5ca1d2', '#f1e5ca', '#e74e40'],
    ];
    const geo = new THREE.IcosahedronGeometry(1, 1);
    for (let i = 0; i < 9; i++) {
      const a = (i / 9) * Math.PI * 2 + this.rng() * 0.3;
      const rx = t.a + 70 + this.rng() * 190; const rz = t.b + 55 + this.rng() * 145;
      const y = 24 + this.rng() * 32;
      const g = new THREE.Group(); g.name = 'aurora-balloon';
      g.position.set(t.cx + Math.cos(a) * rx, y, t.cy + Math.sin(a) * rz);
      const pal = palettes[i % palettes.length];
      const body = new THREE.Mesh(geo, this._mat(pal[0], 0.84, 0)); body.scale.set(4.2, 5.0, 4.2); g.add(body);
      const cap = new THREE.Mesh(geo, this._mat(pal[1], 0.8, 0)); cap.scale.set(2.8, 1.55, 2.8); cap.position.y = 3.3; g.add(cap);
      const band = new THREE.Mesh(new THREE.CylinderGeometry(2.8, 2.2, 1.0, 10, 1, true), this._mat(pal[2], 0.7, 0));
      band.position.y = -3.7; g.add(band);
      const basket = new THREE.Mesh(this.boxGeo, this._mat('#473c2f', 0.9, 0));
      basket.scale.set(1.5, 1.1, 1.5); basket.position.y = -6.9; g.add(basket);
      this.group.add(g);
      this._animated.push({ type: 'balloon', group: g, baseY: y, phase: this.rng() * 6.283 });
    }
    // The AURORA airship slowly circles the whole speedway.
    const ship = new THREE.Group(); ship.name = 'aurora-airship';
    const hull = new THREE.Mesh(new THREE.SphereGeometry(1, 14, 8), this._mat('#ece4d0', 0.62, 0.06));
    hull.scale.set(21, 5.2, 5.2); ship.add(hull);
    const nose = new THREE.Mesh(new THREE.ConeGeometry(3.0, 6.0, 10), this._mat('#e45d3d', 0.6, 0.08));
    nose.rotation.z = -Math.PI / 2; nose.position.x = -22.5; ship.add(nose);
    for (const sy of [-1, 1]) {
      const fin = new THREE.Mesh(this.boxGeo, this._mat('#e45d3d', 0.64, 0.06));
      fin.scale.set(6.2, 0.24, 4.0); fin.position.set(-18.0, sy * 3.8, 0); fin.rotation.x = sy * 0.35; ship.add(fin);
    }
    const tail = new THREE.Mesh(this.boxGeo, this._mat('#e45d3d', 0.64, 0.06));
    tail.scale.set(5.8, 5.0, 0.26); tail.position.set(-19, 0, 0); ship.add(tail);
    const cab = new THREE.Mesh(this.boxGeo, this._mat('#233832', 0.75, 0.1));
    cab.scale.set(7.0, 1.7, 2.2); cab.position.set(1.5, -5.2, 0); ship.add(cab);
    ship.position.set(t.cx + t.a * 0.9, 55, t.cy + t.b * 0.2);
    this.group.add(ship); this._airship = ship;
  }

  updateScenery(dt = 0) {
    if (!(dt > 0)) return;
    this._sceneryT = (this._sceneryT || 0) + dt;
    if (this._ferris) this._ferris.rotation.z -= dt * 0.045;
    for (const b of this._animated) {
      if (b.type === 'balloon') b.group.position.y = b.baseY + Math.sin(this._sceneryT * 0.24 + b.phase) * 0.85;
    }
    if (this._airship) {
      const a = this._sceneryT * 0.032;
      const t = this.track;
      this._airship.position.set(t.cx + Math.cos(a) * (t.a + 150), 57 + Math.sin(a * 2) * 3.5,
        t.cy + Math.sin(a) * (t.b + 120));
      this._airship.rotation.y = -a + Math.PI;
    }
  }

  _buildGantry() {
    const t = this.track; const hw = t.halfWidth;
    const p = t.pointAt(0, 0);
    const groundY = 0.06;
    const g = new THREE.Group();
    g.name = 'oval-start-gantry';
    g.position.set(p.x, groundY, p.y);
    g.rotation.y = -p.heading;
    const postMat = new THREE.MeshStandardMaterial({ color: '#35423d', roughness: 0.56, metalness: 0.32, flatShading: true });
    const postGeo = new THREE.BoxGeometry(0.62, 8.4, 0.62);
    for (const side of [-1, 1]) {
      const post = new THREE.Mesh(postGeo, postMat);
      post.position.set(0, 4.2, side * (hw + 1.65));
      post.castShadow = true; g.add(post);
    }
    const beam = new THREE.Mesh(new THREE.BoxGeometry(0.78, 0.62, (hw + 1.65) * 2 + 0.7), postMat);
    beam.position.set(0, 8.1, 0); beam.castShadow = true; g.add(beam);
    const beam2 = new THREE.Mesh(new THREE.BoxGeometry(0.4, 0.24, (hw + 1.65) * 2 + 0.4), postMat);
    beam2.position.set(0, 7.25, 0); g.add(beam2);
    const tex = canvasTexture(1024, 190, (ctx, w, h) => {
      ctx.fillStyle = '#121d19'; ctx.fillRect(0, 0, w, h);
      ctx.fillStyle = '#ff6b2e'; ctx.fillRect(0, 0, 22, h); ctx.fillStyle = '#d9e36b'; ctx.fillRect(w - 22, 0, 22, h);
      ctx.fillStyle = '#f0e6ce'; ctx.textAlign = 'center';
      ctx.font = 'italic 900 118px "Barlow Condensed", "Arial Narrow", sans-serif';
      ctx.fillText('AURORA SPEEDWAY', w / 2, h * 0.67);
      ctx.fillStyle = '#ffb27e'; ctx.font = '600 24px "Barlow Condensed", "Arial Narrow", sans-serif';
      ctx.fillText('OVAL RACING  /  24° BANKING', w / 2, h * 0.92);
    }, { anisotropy: 4 });
    const sign = new THREE.Mesh(new THREE.PlaneGeometry(8.4, 1.56), new THREE.MeshBasicMaterial({ map: tex, side: THREE.DoubleSide, toneMapped: false }));
    sign.position.set(-0.43, 7.72, 0); sign.rotation.y = -Math.PI / 2; g.add(sign);
    const housing = new THREE.Mesh(new THREE.BoxGeometry(0.36, 0.68, 3.5), new THREE.MeshStandardMaterial({ color: '#121b17', roughness: 0.6 }));
    housing.position.set(-0.2, 6.78, 0); g.add(housing);
    const lightGeo = new THREE.SphereGeometry(0.19, 8, 6);
    const lights = [];
    for (let i = 0; i < 5; i++) {
      const mat = new THREE.MeshBasicMaterial({ color: 0x2b2521, toneMapped: false });
      const light = new THREE.Mesh(lightGeo, mat);
      light.position.set(-0.4, 6.78, (i - 2) * 0.57);
      g.add(light); lights.push(light);
    }
    this.group.add(g);
    this.gantry = { group: g, lights };
  }

  updateGantryLights(state) {
    if (!this.gantry) return;
    const lit = state.countdownLights || 0;
    const mode = state.mode;
    const go = mode === 'racing' && state.race && state.race.time < 1.7;
    for (let i = 0; i < this.gantry.lights.length; i++) {
      let hex = 0x2b2521;
      if (mode === 'countdown') hex = i < lit ? 0xff3d2e : 0x39271f;
      else if (go) hex = 0x9ce45f;
      this.gantry.lights[i].material.color.setHex(hex);
    }
  }

  _finishInstances() {
    if (!this.instances.length) return;
    const mesh = new THREE.InstancedMesh(this.boxGeo, this.mats.boxes, this.instances.length);
    mesh.name = 'speedway-structures';
    mesh.receiveShadow = true;
    mesh.castShadow = false;
    const m = new THREE.Matrix4();
    const q = new THREE.Quaternion();
    const axis = new THREE.Vector3(0, 1, 0);
    for (let i = 0; i < this.instances.length; i++) {
      const it = this.instances[i];
      q.setFromAxisAngle(axis, it.ry);
      m.compose(new THREE.Vector3(it.x, it.y, it.z), q, new THREE.Vector3(it.sx, it.sy, it.sz));
      mesh.setMatrixAt(i, m);
      mesh.setColorAt(i, color(it.hex));
    }
    mesh.instanceMatrix.needsUpdate = true;
    if (mesh.instanceColor) mesh.instanceColor.needsUpdate = true;
    this.group.add(mesh);
  }

  build() {
    this._buildRoad();
    this._buildWallsAndApron();
    this._buildMarkings();
    this._buildPits();
    this._buildGrandstands();
    this._buildLightPoles();
    this._buildGantry();
    this._buildBillboards();
    this.city = new CyberCityBuilder({
      track: this.track,
      center: { x: this.track.cx, y: this.track.cy },
      halfX: this.track.a, halfZ: this.track.b,
      seed: 40877, clearance: 42,
      temple: { x: this.track.cx, z: this.track.cy + 20, scale: 1 },
      name: 'oval-cyber-city',
      traffic: 34,
    }).build();
    this.group.add(this.city.group);
    this._finishInstances();
    return {
      mode: 'oval',
      group: this.group,
      city: this.city,
      gantry: this.gantry,
      racingLine: null,
      updateGantryLights: (state) => this.updateGantryLights(state),
      updateScenery: (dt) => this.city.update(dt),
    };
  }
}
