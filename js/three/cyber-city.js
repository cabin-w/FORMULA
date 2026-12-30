// CYBER AURORA: a shared procedural night-city kit used by both world builders.
// Everything is local geometry/texture; no external models or network requests.

import * as THREE from '../../vendor/three/three.module.js?rev=20261230b';
import { canvasTexture, mulberry32, color } from './utils.js?rev=20261230b';

const BODY_COLORS = ['#29355b', '#34376f', '#452e66', '#1c3a59', '#4b365c', '#2f3a5d', '#224260', '#50324e'];
const NEON_COLORS = ['#39ddff', '#ff428f', '#ffb95c', '#9a7bff', '#72ffd0', '#e7f6ff', '#ff6060', '#dcff8b'];
const BODY_SIZES = [
  { e: 74, n: 34, w: [12, 22], d: [12, 20], h: [28, 100] },
  { e: 140, n: 26, w: [17, 30], d: [18, 26], h: [55, 185] },
  { e: 235, n: 20, w: [22, 38], d: [22, 36], h: [100, 280] },
  { e: 380, n: 16, w: [28, 50], d: [30, 44], h: [160, 390] },
  { e: 545, n: 14, w: [36, 64], d: [36, 56], h: [150, 430] },
];

const mix = (a, b, t) => a + (b - a) * t;

export class CyberCityBuilder {
  constructor({
    track, center, halfX, halfZ, seed = 1227, clearance = 42,
    groundY = -0.062, temple = { x: center.x, z: center.y, scale: 1 },
    name = 'cyber-city', traffic = 28,
  }) {
    this.track = track;
    this.center = center;
    this.halfX = halfX;
    this.halfZ = halfZ;
    this.clearance = clearance;
    this.groundY = groundY;
    this.temple = temple;
    this.trafficCount = traffic;
    this.rng = mulberry32(seed);
    this.group = new THREE.Group();
    this.group.name = name;
    this.bodies = [];
    this.neons = [];
    this._matCache = new Map();
    this._basicCache = new Map();
    this.boxGeo = new THREE.BoxGeometry(1, 1, 1);
    this.cylGeo = new THREE.CylinderGeometry(1, 1, 1, 8);
    this._traffic = [];
    this._haloRings = [];
    this._spinGroups = [];
    this._time = 0;
    this._towerCount = 0;
    this._trafficColor = 0;
    this._reserved = [];
    this._megaCount = 0;
    this._minTowerClearance = Infinity;
  }

  _mat(hex, roughness = 0.7, metalness = 0.24) {
    const key = `${hex}|${roughness}|${metalness}`;
    if (!this._matCache.has(key)) {
      this._matCache.set(key, new THREE.MeshStandardMaterial({
        color: hex, roughness, metalness, flatShading: true,
      }));
    }
    return this._matCache.get(key);
  }

  _basic(hex, additive = false) {
    const key = `${hex}|${additive}`;
    if (!this._basicCache.has(key)) {
      this._basicCache.set(key, new THREE.MeshBasicMaterial({
        color: hex, toneMapped: false, fog: false,
        transparent: additive, opacity: additive ? 0.8 : 1,
        blending: additive ? THREE.AdditiveBlending : THREE.NormalBlending,
        depthWrite: !additive,
      }));
    }
    return this._basicCache.get(key);
  }

  _addBody(x, y, z, sx, sy, sz, hex, ry = 0) {
    this.bodies.push({ x, y, z, sx, sy, sz, hex, ry });
  }

  _addNeon(x, y, z, sx, sy, sz, hex, ry = 0) {
    this.neons.push({ x, y, z, sx, sy, sz, hex, ry });
  }

  _neonLocal(px, pz, ry, lx, y, lz, sx, sy, sz, hex) {
    const c = Math.cos(ry); const s = Math.sin(ry);
    this._addNeon(px + c * lx + s * lz, y, pz - s * lx + c * lz, sx, sy, sz, hex, ry);
  }

  _addBodyLocal(px, pz, ry, lx, y, lz, sx, sy, sz, hex) {
    const c = Math.cos(ry); const s = Math.sin(ry);
    this._addBody(px + c * lx + s * lz, y, pz - s * lx + c * lz, sx, sy, sz, hex, ry);
  }

  _footprintClearance(px, pz, w, d, ry = 0) {
    const c = Math.cos(ry); const s = Math.sin(ry); let best = Infinity;
    for (const fx of [-0.5, 0, 0.5]) for (const fz of [-0.5, 0, 0.5]) {
      if (!fx && !fz) continue;
      const lx = w * fx; const lz = d * fz;
      best = Math.min(best, this._clearance(px + c * lx + s * lz, pz - s * lx + c * lz));
    }
    return best;
  }

  _reserve(px, pz, radius) { this._reserved.push({ x: px, z: pz, r: radius }); }

  _findSpot(angle, e, radius, fallbackStep = 36) {
    for (let k = 0; k < 9; k++) {
      const ee = e + k * fallbackStep;
      const rx = this.halfX + ee; const rz = this.halfZ + ee * 0.74;
      const x = this.center.x + Math.cos(angle) * rx;
      const z = this.center.y + Math.sin(angle) * rz;
      if (this._clearance(x, z) > radius + this.clearance) return { x, z, e: ee };
    }
    return null;
  }

  _rod(parent, a, b, radius, material) {
    const va = new THREE.Vector3(a[0], a[1], a[2]);
    const vb = new THREE.Vector3(b[0], b[1], b[2]);
    const delta = vb.clone().sub(va);
    const mesh = new THREE.Mesh(this.cylGeo, material);
    mesh.position.copy(va).addScaledVector(delta, 0.5);
    mesh.quaternion.setFromUnitVectors(new THREE.Vector3(0, 1, 0), delta.normalize());
    mesh.scale.set(radius, delta.length(), radius);
    parent.add(mesh);
    return mesh;
  }

  _clearance(x, z) {
    const t = this.track; let bestD2 = Infinity; let bestHW = 0;
    const hwArray = typeof t.halfWidth === 'number' ? null : t.halfWidth;
    for (let i = 0; i < t.n; i += 2) {
      const dx = x - t.px[i]; const dz = z - t.py[i];
      const d2 = dx * dx + dz * dz;
      if (d2 < bestD2) { bestD2 = d2; bestHW = hwArray ? hwArray[i] : t.halfWidth; }
    }
    return Math.sqrt(bestD2) - bestHW;
  }

  _buildGround() {
    const tex = canvasTexture(512, 512, (ctx, w, h) => {
      ctx.fillStyle = '#060916'; ctx.fillRect(0, 0, w, h);
      ctx.strokeStyle = 'rgba(62,130,175,0.35)'; ctx.lineWidth = 2;
      for (let i = 0; i <= 8; i++) {
        const p = (i / 8) * w;
        ctx.beginPath(); ctx.moveTo(p, 0); ctx.lineTo(p, h); ctx.stroke();
        ctx.beginPath(); ctx.moveTo(0, p); ctx.lineTo(w, p); ctx.stroke();
      }
      ctx.strokeStyle = 'rgba(255,72,145,0.34)'; ctx.lineWidth = 6;
      ctx.beginPath(); ctx.moveTo(w * 0.25, 0); ctx.lineTo(w * 0.25, h); ctx.stroke();
      ctx.beginPath(); ctx.moveTo(0, h * 0.75); ctx.lineTo(w, h * 0.75); ctx.stroke();
      for (let i = 0; i < 7; i++) {
        ctx.fillStyle = i % 2 ? 'rgba(77,221,255,0.25)' : 'rgba(255,192,92,0.18)';
        ctx.fillRect((i / 7) * w + 12, (i / 7) * h + 18, 32, 8);
      }
    }, { anisotropy: 4 });
    tex.wrapS = THREE.RepeatWrapping; tex.wrapT = THREE.RepeatWrapping;
    tex.repeat.set(82, 68);
    const ground = new THREE.Mesh(new THREE.PlaneGeometry(6200, 5200),
      new THREE.MeshStandardMaterial({ map: tex, color: '#c0b9dd', roughness: 0.58, metalness: 0.32 }));
    ground.name = 'cyber-city-ground';
    ground.rotation.x = -Math.PI / 2;
    ground.position.set(this.center.x, this.groundY, this.center.y);
    ground.receiveShadow = true;
    this.group.add(ground);
  }

  _addTower(px, pz, w, d, h, ry, layer, index) {
    const variant = index % 6;
    if (variant === 3) { this._addTwinSlab(px, pz, w, d, h, ry, index); return; }
    if (variant === 5) { this._addPagodaTower(px, pz, w, d, h, ry, index); return; }
    this._addSteppedTower(px, pz, w, d, h, ry, layer, index, variant);
  }

  _addSteppedTower(px, pz, w, d, h, ry, layer, index, variant = 0) {
    const rng = this.rng;
    const body = BODY_COLORS[Math.floor(rng() * BODY_COLORS.length)];
    const accent = NEON_COLORS[index % NEON_COLORS.length];
    const warm = NEON_COLORS[(index * 3 + 1) % NEON_COLORS.length];
    const ratios = [[0.60, 0.25, 0.15], [0.67, 0.21, 0.12], [0.54, 0.30, 0.16]][variant % 3];
    const lowH = h * ratios[0]; const crownH = h * ratios[1]; const topH = h - lowH - crownH;
    this._addBody(px, lowH / 2, pz, w, lowH, d, body, ry);
    this._addBody(px, lowH + crownH / 2, pz, w * 0.72, crownH, d * 0.72,
      BODY_COLORS[(Math.floor(rng() * BODY_COLORS.length) + 2) % BODY_COLORS.length], ry);
    if (topH > 2.5) this._addBody(px, lowH + crownH + topH / 2, pz, w * 0.38, topH, d * 0.38, '#0a1120', ry);
    const spire = 3 + h * 0.16;
    this._addBody(px, h + spire / 2, pz, 0.65, spire, 0.65, '#25283d', ry);
    this._addNeon(px, h + spire + 1.0, pz, 1.1, 1.8, 1.1, accent, ry);

    // Neon edge on the inner face (toward the speedway) and each side.
    const floors = Math.max(3, Math.min(22, Math.round(lowH / 7)));
    for (let j = 1; j <= floors; j++) {
      if (rng() < 0.12) continue;
      const y = lowH * j / (floors + 0.35);
      const col = j % 5 === 0 ? accent : j % 4 === 0 ? warm : '#b6dcff';
      this._neonLocal(px, pz, ry, 0, y, -d / 2 - 0.12, w * 0.78, 0.62, 0.16, col);
      if (rng() < 0.68) this._neonLocal(px, pz, ry, -w / 2 - 0.12, y, 0, 0.16, 0.62, d * 0.72, col);
      if (rng() < 0.55) this._neonLocal(px, pz, ry, w / 2 + 0.12, y, 0, 0.16, 0.62, d * 0.72, warm);
    }
    this._neonLocal(px, pz, ry, -w * 0.43, lowH * 0.5, -d / 2 - 0.14, 0.30, lowH * 0.86, 0.18, accent);
    this._neonLocal(px, pz, ry, w * 0.43, lowH * 0.5, -d / 2 - 0.14, 0.30, lowH * 0.86, 0.18, accent);
    this._neonLocal(px, pz, ry, 0, lowH + crownH * 0.55, -d * 0.36 - 0.1, w * 0.56, 0.5, 0.14, accent);
    this._neonLocal(px, pz, ry, 0, lowH + crownH * 0.92, -d * 0.36 - 0.1, w * 0.6, 0.42, 0.14, warm);
    const rimY = lowH + crownH + 0.25;
    this._neonLocal(px, pz, ry, 0, rimY, d * 0.36 + 0.1, w * 0.64, 0.6, 0.16, accent);
    this._neonLocal(px, pz, ry, -w * 0.36 - 0.1, rimY, 0, 0.16, 0.6, d * 0.55, warm);
    this._neonLocal(px, pz, ry, w * 0.36 + 0.1, rimY, 0, 0.16, 0.6, d * 0.55, accent);
    if (layer === 0) {
      // Street-level shop windows, brighter than the residential floors above.
      this._neonLocal(px, pz, ry, 0, 3.6, -d / 2 - 0.16, w * 0.82, 1.1, 0.18, index % 2 ? '#ffb45c' : '#5be6ff');
    }
    this._towerCount += 1;
  }

  _addTwinSlab(px, pz, w, d, h, ry, index) {
    const rng = this.rng;
    const accent = NEON_COLORS[index % NEON_COLORS.length];
    const warm = NEON_COLORS[(index * 3 + 1) % NEON_COLORS.length];
    const slabW = w * 0.42; const gap = w * 0.12;
    for (const [side, hh] of [[-1, h], [1, h * 0.82]]) {
      const lx = side * (gap / 2 + slabW / 2);
      const body = BODY_COLORS[Math.floor(rng() * BODY_COLORS.length)];
      this._addBodyLocal(px, pz, ry, lx, hh / 2, 0, slabW, hh, d, body);
      const capH = h * 0.06;
      this._addBodyLocal(px, pz, ry, lx, hh + capH / 2, 0, slabW * 0.62, capH, d * 0.7, '#0b1222');
      const floors = Math.max(4, Math.min(20, Math.round(hh / 8)));
      for (let j = 1; j <= floors; j++) {
        if (rng() < 0.12) continue;
        const y = hh * j / (floors + 0.3);
        const col = j % 4 === 0 ? warm : j % 3 === 0 ? accent : '#b8ddff';
        this._neonLocal(px, pz, ry, lx, y, -d / 2 - 0.12, slabW * 0.76, 0.58, 0.16, col);
        if (rng() < 0.5) this._neonLocal(px, pz, ry, lx + side * (slabW / 2 + 0.12), y, 0, 0.16, 0.58, d * 0.68, col);
      }
      this._neonLocal(px, pz, ry, lx - slabW * 0.38, hh * 0.5, -d / 2 - 0.14, 0.24, hh * 0.84, 0.16, accent);
      this._neonLocal(px, pz, ry, lx + slabW * 0.38, hh * 0.5, -d / 2 - 0.14, 0.24, hh * 0.84, 0.16, accent);
      this._neonLocal(px, pz, ry, lx, hh + capH + 0.2, 0, slabW * 0.58, 0.5, d * 0.5, accent);
      this._addBodyLocal(px, pz, ry, lx, hh + capH + h * 0.05, 0, 0.55, h * 0.12, 0.55, '#1d2741');
      this._neonLocal(px, pz, ry, lx, hh + capH + h * 0.115, 0, 1.0, 1.5, 1.0, warm);
    }
    const by = h * 0.64;
    this._addBodyLocal(px, pz, ry, 0, by, 0, w * 0.7, h * 0.055, d * 0.56, '#17233d');
    this._neonLocal(px, pz, ry, 0, by + h * 0.036, -d * 0.28 - 0.12, w * 0.64, 0.46, 0.16, accent);
    this._neonLocal(px, pz, ry, 0, by - h * 0.036, d * 0.28 + 0.12, w * 0.64, 0.46, 0.16, warm);
    this._towerCount += 1;
  }

  _addPagodaTower(px, pz, w, d, h, ry, index) {
    const accent = NEON_COLORS[index % NEON_COLORS.length];
    const warm = NEON_COLORS[(index * 3 + 1) % NEON_COLORS.length];
    let y = 0; let tw = w; let td = d;
    const fracs = [0.34, 0.26, 0.19, 0.13, 0.08];
    for (let l = 0; l < fracs.length; l++) {
      const hh = h * fracs[l];
      const body = BODY_COLORS[(index + l * 2) % BODY_COLORS.length];
      this._addBodyLocal(px, pz, ry, 0, y + hh / 2, 0, tw, hh, td, body);
      const bandCol = l % 2 ? accent : warm;
      const ty = y + hh + 0.18;
      this._neonLocal(px, pz, ry, 0, ty, -td / 2 - 0.16, tw * 0.86, 0.55, 0.16, bandCol);
      this._neonLocal(px, pz, ry, 0, ty, td / 2 + 0.16, tw * 0.86, 0.55, 0.16, bandCol);
      this._neonLocal(px, pz, ry, -tw / 2 - 0.16, ty, 0, 0.16, 0.55, td * 0.86, bandCol);
      this._neonLocal(px, pz, ry, tw / 2 + 0.16, ty, 0, 0.16, 0.55, td * 0.86, warm);
      this._neonLocal(px, pz, ry, 0, y + hh * 0.5, -td / 2 - 0.15, tw * 0.72, hh * 0.12, 0.16, accent);
      y += hh; tw *= 0.78; td *= 0.78;
    }
    this._addBodyLocal(px, pz, ry, 0, y + h * 0.08, 0, tw * 0.62, h * 0.16, td * 0.62, '#101a2e');
    this._neonLocal(px, pz, ry, 0, y + h * 0.165, 0, tw * 0.74, 0.52, td * 0.74, accent);
    this._neonLocal(px, pz, ry, 0, y + h * 0.205, 0, 1.1, 2.2, 1.1, warm);
    this._towerCount += 1;
  }

  _buildSkyline() {
    const tm = typeof performance !== 'undefined' ? performance.now() : Date.now();
    this._buildMegastructures();
    this._timingMega = (typeof performance !== 'undefined' ? performance.now() : Date.now()) - tm;
    const tt = typeof performance !== 'undefined' ? performance.now() : Date.now();
    const placed = [];
    let index = 0;
    for (let li = 0; li < BODY_SIZES.length; li++) {
      const layer = BODY_SIZES[li];
      const rx = this.halfX + layer.e; const rz = this.halfZ + layer.e * 0.74;
      for (let i = 0; i < layer.n; i++) {
        const a = (i + 0.5) / layer.n * Math.PI * 2 + (this.rng() - 0.5) * (Math.PI * 2 / layer.n) * 0.46;
        const jitter = 0.95 + this.rng() * 0.1;
        const px = this.center.x + Math.cos(a) * rx * jitter;
        const pz = this.center.y + Math.sin(a) * rz * jitter;
        const w = mix(layer.w[0], layer.w[1], this.rng());
        const d = mix(layer.d[0], layer.d[1], this.rng());
        const h = mix(layer.h[0], layer.h[1], this.rng() ** 1.28);
        const half = Math.max(w, d) * 0.5;
        const ry = Math.atan2(px - this.center.x, pz - this.center.y);
        const towerClearance = this._footprintClearance(px, pz, w, d, ry);
        if (towerClearance < this.clearance) continue;
        if (this._reserved.some((r) => Math.hypot(px - r.x, pz - r.z) < r.r + half)) continue;
        if (placed.some((p) => Math.hypot(px - p.x, pz - p.z) < (half + p.half) * 0.72)) continue;
        this._addTower(px, pz, w, d, h, ry, li, index++);
        this._minTowerClearance = Math.min(this._minTowerClearance, towerClearance);
        placed.push({ x: px, z: pz, half });
      }
    }
    this._timingTowers = (typeof performance !== 'undefined' ? performance.now() : Date.now()) - tt;
  }

  // -------------------------------------------------------------------------
  // Bespoke megastructures. These are intentionally few and very large.
  // -------------------------------------------------------------------------

  _ring(x, y, z, radius, tube, hex, { horizontal = true, arc = Math.PI * 2 } = {}) {
    const m = new THREE.Mesh(new THREE.TorusGeometry(radius, tube, 8, 64, arc), this._basic(hex));
    if (horizontal) m.rotation.x = Math.PI / 2;
    m.position.set(x, y, z);
    this.megaGroup.add(m);
    return m;
  }

  _cyl(x, y, z, rx, rz, height, hex, segments = 8) {
    const m = new THREE.Mesh(new THREE.CylinderGeometry(1, 1, 1, segments), this._mat(hex, 0.58, 0.28));
    m.position.set(x, y, z); m.scale.set(rx, height, rz); m.name = 'mega-cylinder';
    this.megaGroup.add(m);
    return m;
  }

  _cone(x, y, z, radius, height, hex, segments = 8) {
    const m = new THREE.Mesh(new THREE.ConeGeometry(radius, height, segments), this._mat(hex, 0.56, 0.28));
    m.position.set(x, y, z); m.name = 'mega-spire';
    this.megaGroup.add(m);
    return m;
  }

  _orb(x, y, z, radius, hex) {
    const m = new THREE.Mesh(new THREE.IcosahedronGeometry(radius, 2), this._basic(hex));
    m.position.set(x, y, z); m.name = 'mega-orb';
    this.megaGroup.add(m);
    return m;
  }

  _facingGroup(x, y, z) {
    const g = new THREE.Group();
    g.position.set(x, y, z);
    g.lookAt(this.center.x, y, this.center.y);
    this.megaGroup.add(g);
    return g;
  }

  _megaCathedral(x, z) {
    const stone = this._mat('#222b49', 0.62, 0.26); const dark = this._mat('#0e1427', 0.7, 0.2);
    this._addBody(x, 16, z, 78, 32, 78, '#131a2f', 0);
    this._addNeon(x, 32.4, z - 39.4, 76, 0.6, 0.5, '#ffd180', 0);
    this._addNeon(x, 32.4, z + 39.4, 76, 0.6, 0.5, '#ffd180', 0);
    this._cyl(x, 110, z, 31, 31, 160, '#263255', 8);
    this._cyl(x, 250, z, 20, 20, 120, '#202d50', 8);
    this._cone(x, 380, z, 15, 140, '#151d3b', 8);
    for (const [yy, rr, col] of [[50, 32, '#61e8ff'], [86, 32, '#ff579a'], [122, 31, '#ffd17c'],
      [158, 29, '#5fe8ff'], [200, 21, '#ffd17c'], [245, 21, '#ff5a9f'], [286, 19, '#6de9ff'], [320, 16, '#ffd17c']]) {
      this._ring(x, yy, z, rr + 1.2, 0.9, col);
    }
    // Tall flying buttresses hold the tower against the district.
    for (let i = 0; i < 6; i++) {
      const a = i / 6 * Math.PI * 2 + 0.3;
      const bx = x + Math.cos(a) * 52; const bz = z + Math.sin(a) * 52;
      this._addBody(bx, 18, bz, 8, 36, 8, '#19223a', -a);
      this._rod(this.megaGroup, [bx, 34, bz], [x + Math.cos(a) * 25, 154, z + Math.sin(a) * 25], 2.0, stone);
      this._rod(this.megaGroup, [bx, 34, bz], [x + Math.cos(a) * 17, 255, z + Math.sin(a) * 17], 1.25, dark);
      this._addNeon(bx, 36.3, bz, 8.5, 0.5, 8.5, '#5fe8ff', -a);
    }
    // The great rose window faces the circuit.
    const g = new THREE.Group(); g.position.set(x, 150, z); g.lookAt(this.center.x, 150, this.center.y);
    this.megaGroup.add(g);
    for (const [rr, tube, col] of [[28, 1.6, '#ffd17c'], [19, 1.2, '#62e8ff'], [9, 1.1, '#ff579a']]) {
      const r = new THREE.Mesh(new THREE.TorusGeometry(rr, tube, 8, 56), this._basic(col)); g.add(r);
    }
    for (let i = 0; i < 12; i++) {
      const a = i / 12 * Math.PI * 2;
      this._rod(g, [Math.cos(a) * 5, Math.sin(a) * 5, 0.4], [Math.cos(a) * 27.5, Math.sin(a) * 27.5, 0.4], 0.38, this._mat('#d5a75d', 0.45, 0.42));
    }
    const eye = new THREE.Mesh(new THREE.CircleGeometry(8, 24), this._basic('#fff1c5'));
    eye.position.z = 0.5; g.add(eye);
    this._orb(x, 462, z, 4.5, '#ffe4a5');
    this._ring(x, 462, z, 17, 0.8, '#ffd17c', { horizontal: false });
  }

  _megaGates(x, z, ry) {
    const halfSpan = 62; const H = 270;
    for (const side of [-1, 1]) {
      const lx = side * halfSpan;
      const hh = side < 0 ? H : H * 0.86;
      this._addBodyLocal(x, z, ry, lx, hh * 0.42, 0, 45, hh * 0.84, 42, '#172540');
      this._addBodyLocal(x, z, ry, lx, hh * 0.87, 0, 32, hh * 0.08, 31, '#101b33');
      this._addBodyLocal(x, z, ry, lx, hh * 0.945, 0, 22, hh * 0.075, 22, '#1e2e51');
      const topX = x + Math.cos(ry) * lx; const topZ = z - Math.sin(ry) * lx;
      this._cone(topX, hh + 14, topZ, 15, 28, '#141d38', 8);
      for (let j = 0; j < 8; j++) {
        const yy = hh * (j + 0.6) / 8.5;
        this._neonLocal(x, z, ry, lx, yy, -21.15, 37, 0.75, 0.18, j % 3 ? '#a8dcff' : '#ffd17c');
        this._neonLocal(x, z, ry, lx, yy, 21.15, 37, 0.75, 0.18, j % 3 ? '#a8dcff' : '#ffd17c');
      }
      this._neonLocal(x, z, ry, lx - 20.5, hh * 0.5, -21.2, 0.42, hh * 0.78, 0.2, '#5fe8ff');
      this._neonLocal(x, z, ry, lx + 20.5, hh * 0.5, -21.2, 0.42, hh * 0.78, 0.2, '#ffd17c');
      this._addNeon(topX, hh + 29, topZ, 1.2, 2.0, 1.2, '#ffd17c', ry);
    }
    // A habitable skybridge joins the two monoliths.
    const by = H * 0.68;
    this._addBodyLocal(x, z, ry, 0, by, 0, 84, 18, 24, '#212e4d');
    this._neonLocal(x, z, ry, 0, by + 10, -12.3, 82, 0.7, 0.2, '#5fe8ff');
    this._neonLocal(x, z, ry, 0, by - 10, -12.3, 82, 0.7, 0.2, '#ffd17c');
    this._neonLocal(x, z, ry, 0, by, -12.35, 52, 9.5, 0.25, '#13223e');
    // Pylons at the feet.
    for (const side of [-1, 1]) for (let k = 0; k < 3; k++) {
      const lx = side * (halfSpan + 28 + k * 11);
      this._addBodyLocal(x, z, ry, lx, (28 - k * 6) / 2, 0, 5.2, 28 - k * 6, 5.2, '#10192e');
      this._neonLocal(x, z, ry, lx, 28 - k * 6 + 0.8, 0, 6, 0.7, 6, k % 2 ? '#ffd17c' : '#5fe8ff');
    }
    const sign = this._makeNeonPlane('AURORA GATES', 'TWIN SPIRES · DISTRICT 08', '#ffd27a', 54, 15);
    sign.position.set(x, H * 0.99, z); sign.lookAt(this.center.x, H * 0.99, this.center.y);
    this.megaGroup.add(sign);
  }

  _megaHive(x, z) {
    this._addBody(x, 10, z, 152, 20, 112, '#121b30', 0);
    this._addNeon(x, 20.4, z - 56.3, 150, 0.55, 0.5, '#5fe8ff', 0);
    this._addNeon(x, 20.4, z + 56.3, 150, 0.55, 0.5, '#ffd17c', 0);
    const pods = [
      [-48, -22, 25, 150, '#2b3c64'], [38, -28, 30, 225, '#3a3260'], [12, 34, 32, 178, '#243e62'],
      [-32, 28, 23, 260, '#46345c'], [58, 20, 22, 138, '#2c4868'],
    ];
    for (let i = 0; i < pods.length; i++) {
      const [dx, dz, rr, hh, col] = pods[i]; const px = x + dx; const pz = z + dz;
      this._cyl(px, 20 + hh / 2, pz, rr, rr, hh, col, 8);
      this._cone(px, 20 + hh + 8, pz, rr * 0.88, 16, '#121b34', 8);
      const bands = Math.max(3, Math.round(hh / 42));
      for (let k = 1; k <= bands; k++) this._ring(px, 20 + hh * k / (bands + 0.35), pz, rr + 1.2, 0.8, i % 2 ? '#ffd17c' : '#5fe8ff');
      this._orb(px, 20 + hh + 24, pz, 3.4, i % 2 ? '#ffd17c' : '#77eaff');
      if (i < pods.length - 1) {
        const [dx2, dz2, , , ] = pods[i + 1];
        const mx = x + (dx + dx2) / 2; const mz = z + (dz + dz2) / 2;
        const yy = 64 + i * 26;
        this._addBody(mx, yy, mz, Math.abs(dx2 - dx) + 24, 9, Math.abs(dz2 - dz) + 10, '#182644', Math.atan2(dz2 - dz, dx2 - dx));
        this._addNeon(mx, yy + 5.2, mz, Math.abs(dx2 - dx) + 22, 0.55, 0.25, i % 2 ? '#5fe8ff' : '#ffd17c', Math.atan2(dz2 - dz, dx2 - dx));
      }
    }
    this._cyl(x, 125, z, 18, 18, 240, '#283255', 8);
    for (const yy of [145, 190, 235]) this._ring(x, yy, z, 19, 1.0, '#ffd17c');
    this._orb(x, 265, z, 8.5, '#ffe1a0');
    this._ring(x, 264, z, 32, 1.1, '#5fe8ff', { horizontal: false });
  }

  _megaLens(x, z) {
    this._addBody(x, 20, z, 156, 40, 118, '#111a30', 0);
    this._addBody(x, 88, z, 68, 98, 52, '#16233f', 0);
    this._addNeon(x, 48, z - 59.3, 150, 0.7, 0.5, '#ffd17c', 0);
    for (let k = 0; k < 4; k++) this._addNeon(x, 60 + k * 26, z - 26.3, 60, 0.5, 0.3, k % 2 ? '#5fe8ff' : '#ff579a', 0);
    const g = new THREE.Group(); g.position.set(x, 215, z); g.lookAt(this.center.x, 215, this.center.y);
    this.megaGroup.add(g); this.lensGroup = g;
    for (const [rr, tube, col] of [[116, 3.6, '#ffd17c'], [86, 2.1, '#5fe8ff'], [49, 1.4, '#ff579a']]) {
      const ring = new THREE.Mesh(new THREE.TorusGeometry(rr, tube, 8, 72), this._basic(col)); g.add(ring);
      this._haloRings.push(ring);
    }
    for (let i = 0; i < 20; i++) {
      const a = i / 20 * Math.PI * 2;
      this._rod(g, [Math.cos(a) * 12, Math.sin(a) * 12, 0], [Math.cos(a) * 114, Math.sin(a) * 114, 0], i % 2 ? 0.65 : 0.38,
        this._mat('#b98b50', 0.43, 0.5));
    }
    const iris = new THREE.Mesh(new THREE.CircleGeometry(15, 30), this._basic('#c8f4ff')); iris.position.z = 0.4; g.add(iris);
    const core = new THREE.Mesh(new THREE.SphereGeometry(8, 16, 12), this._basic('#fff1c6')); core.position.z = 0.7; g.add(core);
    this._orb(x, 215, z + 1.2, 8, '#ffe3a8');
  }

  _megaCrown(x, z) {
    this._addBody(x, 44, z, 68, 88, 68, '#172341', 0);
    let y = 88;
    const widths = [92, 128, 168, 212, 255];
    for (let i = 0; i < widths.length; i++) {
      const w = widths[i]; const d = w * 0.62;
      this._addBody(x, y + 9, z, w, 18, d, i % 2 ? '#2d2c59' : '#242a54', i * 0.3);
      this._addNeon(x, y + 18.2, z - d / 2 - 0.4, w + 2, 0.9, 0.5, i % 2 ? '#ffd17c' : '#5fe8ff', i * 0.3);
      this._addNeon(x, y + 18.2, z + d / 2 + 0.4, w + 2, 0.9, 0.5, i % 2 ? '#ffd17c' : '#5fe8ff', i * 0.3);
      this._addNeon(x, y + 18.2, z, w + 1, 0.9, d + 1, i % 2 ? '#ffd17c' : '#5fe8ff', i * 0.3);
      if (i === widths.length - 1) this._ring(x, y + 19, z, w * 0.5, 1.1, '#ffd17c');
      y += 18;
    }
    for (let i = 0; i < 8; i++) {
      const a = i / 8 * Math.PI * 2;
      this._rod(this.megaGroup, [x + Math.cos(a) * 28, 64, z + Math.sin(a) * 28],
        [x + Math.cos(a) * 118, y - 12, z + Math.sin(a) * 72], 1.5, this._mat('#9c703f', 0.45, 0.46));
      this._orb(x + Math.cos(a) * 112, y + 5, z + Math.sin(a) * 69, 3.2, i % 2 ? '#ffd17c' : '#5fe8ff');
    }
    this._orb(x, y + 54, z, 23, '#ffe3a8');
    this._ring(x, y + 54, z, 49, 2.4, '#ffd17c', { horizontal: false });
    this._ring(x, y + 54, z, 68, 1.4, '#66e9ff', { horizontal: false });
    for (let k = 1; k <= 4; k++) this._ring(x, 30 + k * 17, z, 35, 0.85, k % 2 ? '#ffd17c' : '#5fe8ff');
  }

  _megaColossus(x, z) {
    const dx = this.center.x - x; const dz = this.center.y - z;
    const g = new THREE.Group(); g.position.set(x, 0, z); g.rotation.y = Math.atan2(-dx, -dz);
    this.megaGroup.add(g);
    const inner = new THREE.Group(); inner.scale.setScalar(4.15); g.add(inner);
    this._buildGuardian(inner, 0, 0, 1, 1);
    this._orb(x, 305, z, 6, '#ffe4a6');
    const halo = new THREE.Mesh(new THREE.TorusGeometry(62, 2.4, 8, 72), this._basic('#ffd17c'));
    halo.position.set(x, 298, z); halo.lookAt(this.center.x, 298, this.center.y); this.megaGroup.add(halo);
  }

  _makeNeonPlane(text, sub, accent, w, h) {
    const tex = this._signTexture(text, sub, accent, false);
    return new THREE.Mesh(new THREE.PlaneGeometry(w, h),
      new THREE.MeshBasicMaterial({ map: tex, toneMapped: false, side: THREE.DoubleSide }));
  }

  _megaSkyIsland(x, z) {
    const g = this._facingGroup(x, 0, z);
    const rock = this._mat('#3a3e5b', 0.88, 0.1); const moss = this._mat('#2b5d62', 0.72, 0.12);
    const islands = [[0, 188, 62, 0, 0], [72, 143, 32, 2, 30], [-70, 168, 28, -2, 18]];
    for (let n = 0; n < islands.length; n++) {
      const [ox, oy, rr, , oz] = islands[n];
      const rockBody = new THREE.Mesh(new THREE.DodecahedronGeometry(rr, 1), rock);
      rockBody.scale.set(1.24, 0.56, 1.0); rockBody.position.set(ox, oy, oz); rockBody.rotation.y = n * 0.9; g.add(rockBody);
      const keel = new THREE.Mesh(new THREE.ConeGeometry(rr * 0.42, rr * 1.05, 7), rock);
      keel.rotation.x = Math.PI; keel.position.set(ox, oy - rr * 0.63, oz); g.add(keel);
      const grass = new THREE.Mesh(new THREE.DodecahedronGeometry(rr * 0.82, 1), moss);
      grass.scale.set(1.14, 0.25, 0.9); grass.position.set(ox, oy + rr * 0.22, oz); g.add(grass);
      const halo = new THREE.Mesh(new THREE.TorusGeometry(rr * 1.24, 1.2, 7, 48), this._basic(n % 2 ? '#ffd17c' : '#5fe8ff'));
      halo.position.set(ox, oy - 3, oz); g.add(halo);
      if (n === 0) {
        this._addTempleTree(g, ox, oy + rr * 0.38, oz, 1.0);
        for (let k = 0; k < 3; k++) {
          const fall = new THREE.Mesh(new THREE.CylinderGeometry(1.0, 2.6, rr * (1.2 + k * 0.25), 6), this._basic(k % 2 ? '#a6f1ff' : '#60dfff'));
          fall.position.set(ox + (k - 1) * 21, oy - rr * (0.78 + k * 0.15), oz + 8); g.add(fall);
        }
        for (let k = 0; k < 8; k++) this._orb(ox + (k - 3.5) * 12, oy - rr * 1.58, oz + 8, 2.4, k % 2 ? '#a6f1ff' : '#5fe8ff');
      }
      for (let k = 0; k < 5; k++) {
        const a = k / 5 * Math.PI * 2; this._orb(ox + Math.cos(a) * rr * 0.85, oy + rr * 0.42, oz + Math.sin(a) * rr * 0.85, 3.2, k % 2 ? '#ffd17c' : '#69edff');
      }
    }
  }

  _addTempleTree(parent, x, y, z, scale) {
    const m = new THREE.Mesh(new THREE.ConeGeometry(8 * scale, 26 * scale, 6), this._mat('#253c5b', 0.7, 0.2));
    m.position.set(x, y + 13 * scale, z); parent.add(m);
    const orb = new THREE.Mesh(new THREE.IcosahedronGeometry(3.4 * scale, 1), this._basic('#ffe2a1'));
    orb.position.set(x, y + 29 * scale, z); parent.add(orb);
    const halo = new THREE.Mesh(new THREE.TorusGeometry(5.4 * scale, 0.55 * scale, 6, 24), this._basic('#ffd17c'));
    halo.position.set(x, y + 29 * scale, z + 0.5); parent.add(halo);
  }

  _megaBlade(x, z) {
    const g = this._facingGroup(x, 0, z);
    const steel = this._mat('#a9c7d8', 0.3, 0.62); const gold = this._mat('#d3a34b', 0.42, 0.55);
    const blade = new THREE.Mesh(this.boxGeo, steel); blade.scale.set(23, 174, 4); blade.position.y = 143; g.add(blade);
    const tip = new THREE.Mesh(new THREE.ConeGeometry(13.2, 44, 4), steel); tip.position.y = 251; tip.rotation.y = Math.PI / 4; g.add(tip);
    const guard = new THREE.Mesh(this.boxGeo, gold); guard.scale.set(110, 13, 16); guard.position.y = 50; g.add(guard);
    for (const side of [-1, 1]) {
      const horn = new THREE.Mesh(new THREE.ConeGeometry(5.2, 28, 5), gold); horn.position.set(side * 54, 60, 0); horn.rotation.z = -side * 0.44; g.add(horn);
    }
    const grip = new THREE.Mesh(new THREE.CylinderGeometry(4.5, 4.5, 31, 8), this._mat('#1d2942', 0.6, 0.3)); grip.position.y = 28; g.add(grip);
    const pommel = new THREE.Mesh(new THREE.IcosahedronGeometry(9.2, 1), gold); pommel.position.y = 8; g.add(pommel);
    for (const side of [-1, 1]) {
      const edge = new THREE.Mesh(this.boxGeo, this._basic(side < 0 ? '#6feeff' : '#ffd17c'));
      edge.scale.set(0.72, 172, 0.5); edge.position.set(side * 11.7, 143, 2.15); g.add(edge);
    }
    const rune = new THREE.Mesh(this.boxGeo, this._basic('#ffd17c')); rune.scale.set(0.7, 130, 0.35); rune.position.set(0, 148, -2.2); g.add(rune);
    for (const [rr, col] of [[56, '#ffd17c'], [72, '#5fe8ff'], [88, '#ff559b']]) {
      const ring = new THREE.Mesh(new THREE.TorusGeometry(rr, 1.25, 8, 60), this._basic(col)); ring.position.y = 173; g.add(ring);
    }
    for (let i = 0; i < 10; i++) {
      const a = i / 10 * Math.PI * 2;
      this._orb(x + Math.cos(a) * 70, 173 + Math.sin(a) * 70, z + 1, 2.0, i % 2 ? '#5fe8ff' : '#ffd17c');
    }
    this._ring(x, 17, z, 24, 0.9, '#5fe8ff');
  }

  _megaClock(x, z) {
    this._addBody(x, 55, z, 28, 110, 28, '#182442', 0);
    for (let i = 0; i < 4; i++) this._addNeon(x, 20 + i * 22, z - 14.3, 25, 0.6, 0.3, i % 2 ? '#5fe8ff' : '#ffd17c', 0);
    const g = this._facingGroup(x, 198, z);
    for (const [rr, tube, col] of [[92, 3.2, '#ffd17c'], [69, 2.0, '#5fe8ff'], [45, 1.2, '#ff569b']]) {
      g.add(new THREE.Mesh(new THREE.TorusGeometry(rr, tube, 8, 64), this._basic(col)));
    }
    const goldMat = this._mat('#d5a852', 0.42, 0.5);
    for (let i = 0; i < 24; i++) {
      const a = i / 24 * Math.PI * 2;
      const tooth = new THREE.Mesh(this.boxGeo, goldMat); tooth.position.set(Math.cos(a) * 99, Math.sin(a) * 99, 0);
      tooth.rotation.z = a; tooth.scale.set(13, i % 2 ? 5 : 9, 4); g.add(tooth);
    }
    for (let i = 0; i < 12; i++) {
      const a = i / 12 * Math.PI * 2;
      this._orb(x + Math.cos(a) * 81, 198 + Math.sin(a) * 81, z - 1, i % 3 === 0 ? 3.6 : 2.0, i % 3 === 0 ? '#fff0be' : '#8cecff');
    }
    this._rod(g, [0, 0, 3], [Math.cos(0.66) * 66, Math.sin(0.66) * 66, 3], 2.3, goldMat);
    this._rod(g, [0, 0, 4], [Math.cos(-1.1) * 53, Math.sin(-1.1) * 53, 4], 1.4, this._basic('#6feeff'));
    const hub = new THREE.Mesh(new THREE.IcosahedronGeometry(8, 1), this._basic('#ffe1a0')); hub.position.z = 4; g.add(hub);
    this._spinGroups.push({ group: g, z: 0.065 });
  }

  _megaTesseract(x, z) {
    const g = this._facingGroup(x, 212, z);
    const wire = (parent, s, mat, tube) => {
      const c = s / 2;
      for (const a of [-c, c]) for (const b of [-c, c]) {
        this._rod(parent, [-c, a, b], [c, a, b], tube, mat);
        this._rod(parent, [a, -c, b], [a, c, b], tube, mat);
        this._rod(parent, [a, b, -c], [a, b, c], tube, mat);
      }
    };
    const outer = new THREE.Group(); g.add(outer);
    wire(outer, 160, this._basic('#5fe8ff'), 1.5);
    const inner = new THREE.Group(); g.add(inner);
    wire(inner, 82, this._basic('#ff4f9b'), 1.2);
    inner.rotation.set(0.55, 0.72, 0.18);
    const core = new THREE.Mesh(new THREE.OctahedronGeometry(28, 0), this._basic('#ffe1a1', true)); outer.add(core);
    const crown = new THREE.Mesh(new THREE.TorusGeometry(86, 1.25, 7, 64), this._basic('#ffd17c')); g.add(crown);
    for (let i = 0; i < 8; i++) {
      const a = i / 8 * Math.PI * 2;
      this._orb(x + Math.cos(a) * 102, 212 + Math.sin(a) * 102, z - 2, 3.2, i % 2 ? '#5fe8ff' : '#ff559b');
    }
    this._spinGroups.push({ group: outer, x: 0.11, y: 0.15, z: 0.035 });
    this._spinGroups.push({ group: inner, x: -0.2, y: 0.14, z: -0.08 });
  }

  _megaSpiralStair(x, z) {
    const core = new THREE.Mesh(new THREE.CylinderGeometry(1.3, 2.8, 304, 6), this._basic('#72e9ff'));
    core.position.set(x, 158, z); this.megaGroup.add(core);
    for (let i = 0; i < 78; i++) {
      const t = i / 77; const a = i * 0.43; const rad = 86 - 48 * t; const y = 10 + i * 3.65;
      const px = x + Math.cos(a) * rad; const pz = z + Math.sin(a) * rad;
      this._addBody(px, y, pz, 17, 1.7, 5.4, i % 3 ? '#28365a' : '#344366', -a);
      this._addNeon(px + Math.cos(a) * 4.0, y + 1.2, pz + Math.sin(a) * 4.0, 13, 0.26, 0.95, i % 2 ? '#ffd17c' : '#5fe8ff', -a);
      this._addNeon(px - Math.sin(a) * 2.9, y + 2.2, pz + Math.cos(a) * 2.9, 1.0, 1.2, 1.0, i % 2 ? '#5fe8ff' : '#ffd17c', -a);
    }
    this._addBody(x, 293, z, 37, 5, 37, '#16243f', 0);
    this._addNeon(x, 296, z - 18.6, 34, 0.6, 0.5, '#ffd17c', 0);
    this._orb(x, 316, z, 9.2, '#ffe1a1'); this._ring(x, 316, z, 28, 1.05, '#ffd17c', { horizontal: false });
  }

  _megaSerpent(x, z) {
    const g = this._facingGroup(x, 0, z);
    const n = 38;
    for (let i = 0; i < n; i++) {
      const t = i / (n - 1); const ang = t * Math.PI * 3.1 + 0.25;
      const rad = 72 * Math.pow(1 - t, 0.68) + 18; const yy = 92 + t * 235;
      const rr = 20 * (1 - t * 0.62) * (i === 0 ? 1.15 : 1);
      const seg = new THREE.Mesh(new THREE.IcosahedronGeometry(rr, 1), this._basic(i % 2 ? '#5fe8ff' : '#ff5b9d'));
      seg.position.set(Math.cos(ang) * rad, yy, Math.sin(ang) * rad * 0.72); seg.name = 'sky-serpent-segment'; g.add(seg);
      if (i % 3 === 0) this._orb(x + Math.cos(ang) * rad, yy, z + Math.sin(ang) * rad * 0.72, rr * 0.33, '#fff0be');
    }
    const head = new THREE.Mesh(new THREE.IcosahedronGeometry(26, 1), this._basic('#e9fbff'));
    head.position.set(Math.cos(0.25) * 87.5, 92, Math.sin(0.25) * 87.5 * 0.72); head.scale.set(1.2, 0.9, 1.4); g.add(head);
    for (const side of [-1, 1]) {
      this._rod(g, [Math.cos(0.25) * 86, 108, Math.sin(0.25) * 86 * 0.72 + side * 10], [Math.cos(0.25) * 110, 153, Math.sin(0.25) * 110 * 0.72 + side * 23], 2.5,
        this._basic(side < 0 ? '#ffd17c' : '#ff5b9d'));
      this._orb(x + Math.cos(0.25) * 98, 104, z + Math.sin(0.25) * 98 * 0.72 + side * 16, 3.1, '#fff0be');
    }
    this._spinGroups.push({ group: g, z: 0.025 });
  }

  _megaChandelier(x, z) {
    const g = this._facingGroup(x, 236, z);
    g.add(new THREE.Mesh(new THREE.IcosahedronGeometry(22, 2), this._basic('#ffe2aa')));
    for (const [rr, tube, col] of [[43, 1.1, '#5fe8ff'], [72, 1.5, '#ffd17c'], [104, 2.0, '#ff579f']]) {
      g.add(new THREE.Mesh(new THREE.TorusGeometry(rr, tube, 8, 64), this._basic(col)));
    }
    const goldMat = this._mat('#d2a64d', 0.44, 0.5);
    for (let i = 0; i < 32; i++) {
      const a = i / 32 * Math.PI * 2 + (i % 2) * 0.06;
      const rr = [46, 72, 104][i % 3]; const len = 18 + ((i * 13) % 47);
      const ax = Math.cos(a) * rr; const ay = Math.sin(a) * rr;
      this._rod(g, [ax, ay, 0], [ax, ay - len, 0], 0.55, goldMat);
      const crystal = new THREE.Mesh(new THREE.OctahedronGeometry(4.3 + (i % 4), 0), this._basic(['#8ff1ff', '#ff8fc4', '#ffe1a0'][i % 3]));
      crystal.position.set(ax, ay - len - 5, 0); crystal.scale.set(0.55, 1.7, 0.55); g.add(crystal);
    }
    for (let i = 0; i < 4; i++) {
      const a = i / 4 * Math.PI * 2;
      this._rod(g, [0, 0, 0], [Math.cos(a) * 31, Math.sin(a) * 31, 0], 0.9, goldMat);
      this._orb(x + Math.cos(a) * 118 * 0.5, 236 + Math.sin(a) * 118 * 0.5, z, 3.0, '#fff0be');
    }
    this._spinGroups.push({ group: g, z: 0.042 });
  }

  _megaRibcage(x, z) {
    const g = this._facingGroup(x, 0, z);
    const bone = this._mat('#b6cad8', 0.48, 0.32); const glass = this._basic('#86ecff'); const gold = this._basic('#ffcf80');
    const radii = [40, 56, 70, 80, 86, 83, 75, 62, 49, 34];
    for (let i = 0; i < radii.length; i++) {
      const rr = radii[i]; const zz = -92 + i * 20;
      const rib = new THREE.Mesh(new THREE.TorusGeometry(rr, 2.7, 6, 30, Math.PI), bone);
      rib.position.set(0, 23, zz); g.add(rib);
      const light = new THREE.Mesh(new THREE.TorusGeometry(rr * 0.92, 0.55, 5, 28, Math.PI), i % 2 ? glass : gold);
      light.position.set(0, 23, zz); g.add(light);
    }
    this._rod(g, [0, 23, -106], [0, 23, 112], 4.2, bone);
    const skull = new THREE.Mesh(new THREE.IcosahedronGeometry(26, 1), bone);
    skull.position.set(0, 34, -125); skull.scale.set(1.1, 0.92, 1.32); g.add(skull);
    for (const side of [-1, 1]) {
      const socket = new THREE.Mesh(new THREE.SphereGeometry(6.8, 10, 8), this._basic('#0a0b14'));
      socket.position.set(side * 11, 43, -148); g.add(socket);
      const eye = new THREE.Mesh(new THREE.SphereGeometry(2.4, 8, 6), glass);
      eye.position.set(side * 11, 43, -152); g.add(eye);
      this._rod(g, [side * 16, 53, -133], [side * 40, 102, -170], 3.2, bone);
      this._rod(g, [side * 40, 102, -170], [side * 31, 128, -194], 2.0, bone);
    }
    for (let i = 0; i < 7; i++) this._orb((i - 3) * 5.4, 12, -149 - Math.abs(i - 3) * 1.6, 2.0, i % 2 ? '#d5ebff' : '#ffd17c');
  }

  _megaTether(x, z) {
    const steel = this._mat('#23314f', 0.55, 0.32);
    this._addBody(x, 20, z, 92, 40, 92, '#111a31', 0);
    this._cyl(x, 248, z, 38, 38, 416, '#263656', 10);
    this._cyl(x, 544, z, 22, 22, 176, '#223150', 10);
    this._cone(x, 735, z, 24, 210, '#151f3d', 8);
    this._ring(x, 70, z, 48, 1.2, '#5fe8ff'); this._ring(x, 142, z, 47, 1.0, '#ffd17c');
    for (const [yy, rr, col] of [[220, 42, '#ff5b9b'], [300, 34, '#5fe8ff'], [380, 27, '#ffd17c'], [475, 21, '#ff5b9b'], [600, 15, '#5fe8ff'], [700, 11, '#ffd17c']]) {
      this._ring(x, yy, z, rr, yy > 500 ? 0.9 : 1.35, col);
    }
    const beam = new THREE.Mesh(new THREE.CylinderGeometry(1.6, 3.2, 950, 6), this._basic('#9ff2ff'));
    beam.position.set(x, 520, z); this.megaGroup.add(beam);
    this._orb(x, 850, z, 14, '#ffe3a6'); this._ring(x, 850, z, 33, 1.0, '#ffd17c', { horizontal: false });
    for (let i = 0; i < 6; i++) {
      const a = i / 6 * Math.PI * 2;
      this._rod(this.megaGroup, [x + Math.cos(a) * 76, 25, z + Math.sin(a) * 76], [x + Math.cos(a) * 23, 220, z + Math.sin(a) * 23], 2.4, steel);
      this._orb(x + Math.cos(a) * 70, 28, z + Math.sin(a) * 70, 3.2, i % 2 ? '#5fe8ff' : '#ffd17c');
    }
  }

  _megaAscension(x, z) {
    this._addBody(x, 16, z, 118, 32, 118, '#11192f', 0);
    this._addNeon(x, 32.4, z - 59.4, 114, 0.65, 0.5, '#ffd17c', 0);
    const beam = new THREE.Mesh(new THREE.CylinderGeometry(1.5, 4.5, 650, 6), this._basic('#7deeff'));
    beam.position.set(x, 352, z); this.megaGroup.add(beam);
    for (let i = 0; i < 8; i++) {
      const rr = [74, 66, 59, 53, 47, 41, 34, 23][i];
      this._ring(x, 105 + i * 73, z, rr, i % 2 ? 1.1 : 1.8, i % 2 ? '#ffd17c' : '#5fe8ff');
    }
    for (let i = 0; i < 4; i++) {
      const a = i / 4 * Math.PI * 2 + 0.4;
      this._cyl(x + Math.cos(a) * 45, 100, z + Math.sin(a) * 45, 6, 6, 200, '#263354', 6);
      this._addNeon(x + Math.cos(a) * 45, 203, z + Math.sin(a) * 45, 7, 1.1, 7, '#5fe8ff', 0);
    }
    this._orb(x, 705, z, 16, '#ffe1a1'); this._ring(x, 705, z, 40, 1.4, '#ffd17c', { horizontal: false });
    for (let i = 0; i < 8; i++) {
      const a = i / 8 * Math.PI * 2;
      this._orb(x + Math.cos(a) * 29, 705 + Math.sin(a) * 29, z, 2.6, i % 2 ? '#fff1c6' : '#7cecff');
    }
  }

  _megaOculus(x, z) {
    const g = this._facingGroup(x, 195, z);
    const sclera = new THREE.Mesh(new THREE.SphereGeometry(52, 28, 18), this._mat('#d5e2ef', 0.34, 0.16)); g.add(sclera);
    const lid = new THREE.Mesh(new THREE.TorusGeometry(56, 4.2, 8, 60), this._mat('#2a3655', 0.5, 0.25)); g.add(lid);
    const iris = new THREE.Mesh(new THREE.CircleGeometry(24, 40), this._basic('#40e5ff')); iris.position.z = 51.3; g.add(iris);
    const irisRing = new THREE.Mesh(new THREE.TorusGeometry(25, 1.3, 6, 40), this._basic('#ff5097')); irisRing.position.z = 51.5; g.add(irisRing);
    const pupil = new THREE.Mesh(new THREE.CircleGeometry(10.5, 30), this._basic('#03040c')); pupil.position.z = 51.7; g.add(pupil);
    const glint = new THREE.Mesh(new THREE.CircleGeometry(3.2, 16), this._basic('#f8f0dc')); glint.position.set(-7, 8, 51.9); g.add(glint);
    for (const [rr, tube, col] of [[88, 1.3, '#ffd17c'], [106, 0.8, '#ff559b']]) {
      const r = new THREE.Mesh(new THREE.TorusGeometry(rr, tube, 8, 64), this._basic(col)); g.add(r);
    }
    for (let i = 0; i < 8; i++) {
      const a = i / 8 * Math.PI * 2;
      this._rod(g, [Math.cos(a) * 57, Math.sin(a) * 57, -10], [Math.cos(a) * 71, Math.sin(a) * 71, -34], 1.8, this._mat('#b88d52', 0.44, 0.48));
      const shard = new THREE.Mesh(new THREE.OctahedronGeometry(7, 0), this._basic(i % 2 ? '#66e9ff' : '#ffd17c'));
      shard.position.set(Math.cos(a) * 74, Math.sin(a) * 74, -35); shard.scale.set(0.7, 1.9, 0.7); g.add(shard);
    }
    this._orb(x, 57, z, 14, '#ffdca0'); this._ring(x, 57, z, 32, 1.2, '#ffd17c');
  }

  _megaHand(x, z) {
    const g = this._facingGroup(x, 120, z);
    const stone = this._mat('#415270', 0.5, 0.28); const gold = this._basic('#ffd17c'); const cyan = this._basic('#6cecff');
    const palm = new THREE.Mesh(this.boxGeo, stone); palm.scale.set(76, 72, 34); palm.position.y = 34; g.add(palm);
    const wrist = new THREE.Mesh(new THREE.TorusGeometry(42, 4.2, 8, 30), gold); wrist.rotation.x = Math.PI / 2; wrist.position.y = -4; g.add(wrist);
    const xs = [-27, -9, 9, 27];
    for (let i = 0; i < 4; i++) {
      const top = [xs[i] * 1.35, 150 + (i === 1 || i === 2 ? 16 : 0), 0];
      this._rod(g, [xs[i], 65, 0], top, 8.1, stone);
      const joint = new THREE.Mesh(new THREE.IcosahedronGeometry(8, 1), gold); joint.position.set(top[0], top[1] + 5, 0); g.add(joint);
      const nail = new THREE.Mesh(this.boxGeo, cyan); nail.scale.set(5, 2.0, 5); nail.position.set(top[0], top[1] + 13, 0); g.add(nail);
    }
    this._rod(g, [34, 30, 4], [68, 68, 10], 9.0, stone);
    this._rod(g, [68, 68, 10], [77, 106, 12], 7.3, stone);
    const sun = new THREE.Mesh(new THREE.IcosahedronGeometry(20, 2), this._basic('#ffe3a5')); sun.position.set(0, 194, 0); g.add(sun);
    this._ring(x, 120 + 194, z, 29, 1.3, '#ffd17c', { horizontal: false });
    for (let i = 0; i < 12; i++) {
      const a = i / 12 * Math.PI * 2;
      this._rod(g, [Math.cos(a) * 25, 194 + Math.sin(a) * 25, 0], [Math.cos(a) * 37, 194 + Math.sin(a) * 37, 0], 0.7, gold);
    }
    for (let i = 0; i < 10; i++) this._orb(x + Math.cos(i / 10 * Math.PI * 2) * 43, 30 + i * 4, z + Math.sin(i / 10 * Math.PI * 2) * 43, 1.8, i % 2 ? '#6cecff' : '#ffd17c');
  }

  _megaWorldTree(x, z) {
    const g = this._facingGroup(x, 0, z);
    const bark = this._mat('#2f3959', 0.68, 0.16); const leafM = this._mat('#2e6070', 0.52, 0.2);
    const trunk = new THREE.Mesh(new THREE.CylinderGeometry(18, 37, 244, 10), bark); trunk.position.y = 134; g.add(trunk);
    for (const [yy, rr, col] of [[32, 37, '#ffd17c'], [74, 31, '#5fe8ff'], [120, 27, '#ff559b'], [170, 23, '#5fe8ff'], [212, 20, '#ffd17c']]) {
      this._ring(x, yy, z, rr, 1.15, col);
    }
    for (let i = 0; i < 10; i++) {
      const a = i / 10 * Math.PI * 2;
      this._rod(g, [Math.cos(a) * 32, 26, Math.sin(a) * 32], [Math.cos(a) * 86, 3, Math.sin(a) * 86], 7.2, bark);
      this._orb(x + Math.cos(a) * 83, 5, z + Math.sin(a) * 83, 2.8, i % 2 ? '#5fe8ff' : '#ffd17c');
    }
    const leafCols = ['#48d5cd', '#58b9ff', '#ba7dff', '#ff5b9b', '#ffd17c', '#58d5a8'];
    for (let i = 0; i < 14; i++) {
      const a = i / 14 * Math.PI * 2 + 0.22; const rr = 64 + (i % 4) * 20; const top = [Math.cos(a) * rr, 260 + (i % 5) * 16, Math.sin(a) * rr];
      this._rod(g, [Math.cos(a) * 8, 220 + (i % 3) * 10, Math.sin(a) * 8], top, 6.2, bark);
      const crown = new THREE.Mesh(new THREE.IcosahedronGeometry(22 + (i % 3) * 7, 1), this._mat(leafCols[i % leafCols.length], 0.58, 0.14));
      crown.position.set(top[0], top[1] + 8, top[2]); crown.rotation.y = i; g.add(crown);
      this._orb(top[0] + Math.cos(a) * 14, top[1] + 20, top[2] + Math.sin(a) * 14, 3.2, leafCols[i % leafCols.length]);
    }
    this._orb(x, 364, z, 10, '#ffe3a2'); this._ring(x, 364, z, 28, 1.1, '#ffd17c', { horizontal: false });
  }

  _megaEclipse(x, z) {
    const g = this._facingGroup(x, 242, z);
    const black = new THREE.MeshBasicMaterial({ color: '#02030a', toneMapped: false, fog: false, side: THREE.DoubleSide });
    g.add(new THREE.Mesh(new THREE.CircleGeometry(97, 72), black));
    const halo = new THREE.Mesh(new THREE.CircleGeometry(107, 72), new THREE.MeshBasicMaterial({
      color: '#ff8e4f', transparent: true, opacity: 0.11, toneMapped: false, fog: false, side: THREE.DoubleSide,
      blending: THREE.AdditiveBlending, depthWrite: false,
    })); halo.position.z = -2; g.add(halo);
    for (const [rr, tube, col] of [[102, 2.7, '#ffd17c'], [112, 1.2, '#ff5b9a'], [78, 0.7, '#61e8ff']]) {
      g.add(new THREE.Mesh(new THREE.TorusGeometry(rr, tube, 8, 72), this._basic(col)));
    }
    for (let i = 0; i < 28; i++) {
      const a = i / 28 * Math.PI * 2; const r1 = 109; const r2 = 128 + (i % 5) * 10;
      this._rod(g, [Math.cos(a) * r1, Math.sin(a) * r1, -1], [Math.cos(a) * r2, Math.sin(a) * r2, -3], i % 3 === 0 ? 1.5 : 0.7,
        this._basic(i % 3 === 0 ? '#ffd17c' : '#ff7a55'));
    }
    for (let i = 0; i < 3; i++) this._ring(x, 90 + i * 26, z, 36 - i * 7, 0.9, i % 2 ? '#5fe8ff' : '#ffd17c');
    this._orb(x, 38, z, 8.5, '#ffe1a0');
  }

  _buildMegastructures() {
    this.megaGroup = new THREE.Group(); this.megaGroup.name = 'cyber-megastructures'; this.group.add(this.megaGroup);
    const specs = [
      { kind: 'Cathedral', a: -2.984, e: 250, r: 60, step: 44 },
      { kind: 'Ribcage', a: -2.670, e: 330, r: 228, step: 44 },
      { kind: 'Tether', a: -2.356, e: 320, r: 92, step: 44 },
      { kind: 'Ascension', a: -2.042, e: 280, r: 96, step: 44 },
      { kind: 'Oculus', a: -1.728, e: 340, r: 132, step: 44 },
      { kind: 'WorldTree', a: -1.414, e: 320, r: 166, step: 44 },
      { kind: 'Gates', a: -1.100, e: 300, r: 126, step: 44 },
      { kind: 'Eclipse', a: -0.785, e: 400, r: 184, step: 44 },
      { kind: 'Hive', a: -0.471, e: 300, r: 94, step: 44 },
      { kind: 'Hand', a: -0.157, e: 340, r: 114, step: 44 },
      { kind: 'Blade', a: 0.157, e: 360, r: 108, step: 44 },
      { kind: 'Clock', a: 0.471, e: 380, r: 124, step: 44 },
      { kind: 'Tesseract', a: 0.785, e: 360, r: 170, step: 44 },
      { kind: 'SkyIsland', a: 1.100, e: 360, r: 146, step: 44 },
      { kind: 'Lens', a: 1.414, e: 380, r: 152, step: 44 },
      { kind: 'Crown', a: 1.728, e: 320, r: 164, step: 44 },
      { kind: 'SpiralStair', a: 2.042, e: 320, r: 116, step: 44 },
      { kind: 'Colossus', a: 2.356, e: 320, r: 98, step: 44 },
      { kind: 'Serpent', a: 2.670, e: 340, r: 142, step: 44 },
      { kind: 'Chandelier', a: 2.984, e: 400, r: 130, step: 44 },
    ];
    const build = {
      Cathedral: (x, z) => this._megaCathedral(x, z),
      Ribcage: (x, z) => this._megaRibcage(x, z),
      Tether: (x, z) => this._megaTether(x, z),
      Ascension: (x, z) => this._megaAscension(x, z),
      Oculus: (x, z) => this._megaOculus(x, z),
      WorldTree: (x, z) => this._megaWorldTree(x, z),
      Gates: (x, z) => this._megaGates(x, z, Math.atan2(x - this.center.x, z - this.center.y)),
      Eclipse: (x, z) => this._megaEclipse(x, z),
      Hive: (x, z) => this._megaHive(x, z),
      Hand: (x, z) => this._megaHand(x, z),
      Blade: (x, z) => this._megaBlade(x, z),
      Clock: (x, z) => this._megaClock(x, z),
      Tesseract: (x, z) => this._megaTesseract(x, z),
      SkyIsland: (x, z) => this._megaSkyIsland(x, z),
      Lens: (x, z) => this._megaLens(x, z),
      Crown: (x, z) => this._megaCrown(x, z),
      SpiralStair: (x, z) => this._megaSpiralStair(x, z),
      Colossus: (x, z) => this._megaColossus(x, z),
      Serpent: (x, z) => this._megaSerpent(x, z),
      Chandelier: (x, z) => this._megaChandelier(x, z),
    };
    for (const spec of specs) {
      let spot = null;
      for (let k = 0; k < 20; k++) {
        const candidate = this._findSpot(spec.a, spec.e + k * spec.step, spec.r);
        if (!candidate) break;
        if (this._reserved.every((r) => Math.hypot(candidate.x - r.x, candidate.z - r.z) >= r.r + spec.r + 14)) {
          spot = candidate; break;
        }
      }
      if (!spot) continue;
      this._reserve(spot.x, spot.z, spec.r);
      build[spec.kind]?.(spot.x, spot.z);
      this._megaCount += 1;
    }
  }

  _signTexture(text, sub, accent, vertical = false) {
    const w = vertical ? 256 : 1024; const h = vertical ? 768 : 288;
    return canvasTexture(w, h, (ctx, cw, ch) => {
      const bg = ctx.createLinearGradient(0, 0, 0, ch);
      bg.addColorStop(0, '#060713'); bg.addColorStop(0.55, '#100b22'); bg.addColorStop(1, '#04060e');
      ctx.fillStyle = bg; ctx.fillRect(0, 0, cw, ch);
      ctx.strokeStyle = accent; ctx.lineWidth = 5; ctx.strokeRect(7, 7, cw - 14, ch - 14);
      ctx.strokeStyle = 'rgba(255,255,255,0.18)'; ctx.lineWidth = 1.5;
      for (let i = 1; i < 7; i++) {
        const y = i / 7 * ch; ctx.beginPath(); ctx.moveTo(14, y); ctx.lineTo(cw - 14, y); ctx.stroke();
      }
      ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
      ctx.shadowColor = accent; ctx.shadowBlur = 26;
      if (vertical) {
        const chars = [...text];
        const step = ch * 0.78 / chars.length;
        ctx.font = '900 ' + Math.min(126, step * 0.82) + 'px "Microsoft YaHei", "Noto Sans SC", "Arial Narrow", sans-serif';
        chars.forEach((c, i) => {
          ctx.fillStyle = i % 2 ? '#f8eddb' : accent;
          ctx.fillText(c, cw / 2, ch * 0.09 + step * (i + 0.5));
        });
      } else {
        ctx.fillStyle = '#fff4e5'; ctx.font = 'italic 900 145px "Barlow Condensed", "Arial Narrow", "Microsoft YaHei", sans-serif';
        ctx.fillText(text, cw / 2, ch * 0.47);
        ctx.shadowBlur = 10; ctx.fillStyle = accent;
        ctx.font = '700 34px "Barlow Condensed", "Microsoft YaHei", "Arial Narrow", sans-serif';
        ctx.fillText(sub, cw / 2, ch * 0.80);
      }
      ctx.shadowBlur = 0;
      ctx.fillStyle = 'rgba(255,255,255,0.25)';
      for (let i = 0; i < 12; i++) ctx.fillRect(18 + i * 31, 18, 12, 3);
    }, { anisotropy: 4 });
  }

  _buildSigns() {
    const group = new THREE.Group(); group.name = 'cyber-holograms'; this.group.add(group);
    const sc = this.temple.scale || 1;
    const horizontal = [
      [-Math.PI * 0.5, 98, 34, 26, 8.8, 'NEO AURORA', '新九龍 · NIGHT MARKET', '#5be9ff'],
      [-Math.PI * 0.5 - 0.48, 148, 56, 25, 9, 'AETHER', 'ASCEND TO SPEED', '#ffbb63'],
      [-Math.PI * 0.5 + 0.5, 122, 50, 30, 9, 'ZERO // 2077', 'HOLY MACHINE', '#ff4d95'],
      [-Math.PI * 0.5 - 1.15, 160, 44, 28, 9, 'HYPERION', 'ETERNAL MOTOR', '#a88aff'],
      [-Math.PI * 0.5 + 1.22, 152, 72, 32, 10, 'SANCTUM', 'CATHEDRAL OF VELOCITY', '#ffd27a'],
      [Math.PI * 0.5, 164, 58, 34, 11, 'DAEDALUS', 'NO SIGNS ABOVE THE SKY', '#70ffd1'],
      [0.35, 155, 61, 27, 9, 'OMNIA', 'ONE CITY · ONE LINE', '#ffd08a'],
      [Math.PI - 0.3, 138, 48, 30, 9, 'LUMEN', 'LIGHT IS LAW', '#ff5a75'],
      [Math.PI - 0.92, 166, 76, 28, 9, 'INFINITY', 'DISTRICT 09', '#6ce8ff'],
      [-0.24, 168, 82, 26, 9, 'EVE-9', 'DREAMING ELECTRIC', '#d4ff8d'],
    ];
    for (const [a, e, y, w, h, text, sub, accent] of horizontal) {
      let spot = null;
      for (let k = 0; k < 14; k++) {
        const ee = e + k * 30;
        const rx = this.halfX + ee * sc; const rz = this.halfZ + ee * 0.74 * sc;
        const px = this.center.x + Math.cos(a) * rx; const pz = this.center.y + Math.sin(a) * rz;
        const ry = Math.atan2(px - this.center.x, pz - this.center.y);
        if (this._footprintClearance(px, pz, w, Math.max(4, h * 0.2), ry) >= 16) { spot = { px, pz }; break; }
      }
      if (!spot) continue;
      const tex = this._signTexture(text, sub, accent, false);
      const mesh = new THREE.Mesh(new THREE.PlaneGeometry(w, h),
        new THREE.MeshBasicMaterial({ map: tex, toneMapped: false, side: THREE.DoubleSide }));
      mesh.position.set(spot.px, y, spot.pz);
      mesh.lookAt(this.center.x, y, this.center.y);
      group.add(mesh);
    }
    const verticals = [
      [-Math.PI * 0.5 - 0.75, 174, 68, 6.6, 28, '天界', '#55e7ff'],
      [-Math.PI * 0.5 + 0.95, 188, 72, 6.8, 30, 'SANCTUM', '#ffd47a'],
      [0.8, 198, 70, 7.0, 32, '九龍城', '#ff5b96'],
      [Math.PI - 0.62, 180, 62, 6.4, 27, 'AURORA', '#a88aff'],
      [-1.02, 210, 85, 6.8, 30, 'NEON', '#ffe8a3'],
    ];
    for (const [a, e, y, w, h, text, accent] of verticals) {
      let spot = null;
      for (let k = 0; k < 14; k++) {
        const ee = e + k * 30;
        const rx = this.halfX + ee * sc; const rz = this.halfZ + ee * 0.74 * sc;
        const px = this.center.x + Math.cos(a) * rx; const pz = this.center.y + Math.sin(a) * rz;
        const ry = Math.atan2(px - this.center.x, pz - this.center.y);
        if (this._footprintClearance(px, pz, w, Math.max(4, h * 0.2), ry) >= 16) { spot = { px, pz }; break; }
      }
      if (!spot) continue;
      const tex = this._signTexture(text, '', accent, true);
      const mesh = new THREE.Mesh(new THREE.PlaneGeometry(w, h),
        new THREE.MeshBasicMaterial({ map: tex, toneMapped: false, side: THREE.DoubleSide }));
      mesh.position.set(spot.px, y, spot.pz);
      mesh.lookAt(this.center.x, y, this.center.y);
      group.add(mesh);
    }
  }

  _buildGuardian(parent, x, z, scale, flip) {
    const g = new THREE.Group(); g.name = 'sanctum-guardian'; g.position.set(x, 0, z); g.scale.setScalar(scale);
    parent.add(g);
    const robe = this._mat('#29334d', 0.74, 0.22);
    const stone = this._mat('#1d2540', 0.68, 0.24);
    const dark = this._mat('#0c1020', 0.82, 0.18);
    const gold = this._basic('#ffd37c');
    const cyan = this._basic('#6cecff');
    const addBox = (sx, sy, sz, yy, xx = 0, zz = 0, mat = stone) => {
      const m = new THREE.Mesh(this.boxGeo, mat); m.position.set(xx, yy, zz); m.scale.set(sx, sy, sz); g.add(m); return m;
    };
    addBox(20, 1.4, 20, 0.7, 0, 0, gold);
    addBox(16, 10, 16, 6, 0, 0, stone);
    addBox(18, 0.6, 18, 11.2, 0, 0, gold);
    const robeMesh = new THREE.Mesh(new THREE.ConeGeometry(6.7, 35, 7), robe);
    robeMesh.position.set(0, 28.7, 0); g.add(robeMesh);
    const torso = new THREE.Mesh(new THREE.CylinderGeometry(3.7, 5.1, 20, 7), robe);
    torso.position.set(0, 55.5, 0); g.add(torso);
    const shoulder = new THREE.Mesh(this.boxGeo, stone); shoulder.position.set(0, 65, 0); shoulder.scale.set(11, 3.1, 6); g.add(shoulder);
    const head = new THREE.Mesh(new THREE.SphereGeometry(4.5, 10, 8), stone); head.position.set(0, 71.3, 0); g.add(head);
    const crownMesh = new THREE.Mesh(new THREE.ConeGeometry(3.0, 8.5, 6), gold); crownMesh.position.set(0, 77.6, 0); g.add(crownMesh);
    const halo = new THREE.Mesh(new THREE.TorusGeometry(7.1, 0.40, 6, 28), gold); halo.position.set(0, 71.5, 0.6); g.add(halo);
    // Two pairs of huge blade-like wings.
    for (const side of [-1, 1]) {
      for (let k = 0; k < 2; k++) {
        const wing = new THREE.Mesh(this.boxGeo, dark);
        wing.position.set(side * (11 + k * 6), 58 - k * 8, 3 + k); wing.rotation.z = -side * (0.36 + k * 0.28);
        wing.scale.set(2.4, 34 - k * 7, 1.1); g.add(wing);
        const rib = new THREE.Mesh(this.boxGeo, cyan);
        rib.position.set(side * (12.5 + k * 6.1), 58 - k * 8, 2.4 + k); rib.rotation.z = -side * (0.36 + k * 0.28);
        rib.scale.set(0.28, 33 - k * 7, 0.3); g.add(rib);
      }
    }
    // One hand holds a blade, the other an oracle orb.
    const bladeArm = this._rod(g, [flip * 4.4, 63, 0], [flip * 10, 49, -1.5], 1.05, stone);
    bladeArm.name = 'guardian-blade-arm';
    const blade = new THREE.Mesh(this.boxGeo, this._mat('#a9dceb', 0.3, 0.55));
    blade.position.set(flip * 10.5, 32, -1.6); blade.scale.set(1.0, 31, 0.45); blade.rotation.z = flip * 0.06; g.add(blade);
    const orbArm = this._rod(g, [-flip * 4.4, 63, 0], [-flip * 9.2, 52, -3.0], 1.05, stone);
    orbArm.name = 'guardian-orb-arm';
    const orb = new THREE.Mesh(new THREE.IcosahedronGeometry(2.5, 1), cyan);
    orb.position.set(-flip * 9.3, 49.5, -4.0); g.add(orb);
  }

  _buildTemple() {
    const sx = this.temple.x; const sz = this.temple.z; const sc = this.temple.scale || 1;
    const temple = new THREE.Group(); temple.name = 'aurora-megatemple'; this.group.add(temple);
    this.templeGroup = temple;
    this._addBody(sx, 0.045, sz, 420 * sc, 0.09, 260 * sc, '#070911', 0);
    this._addNeon(sx, 0.12, sz - 131 * sc, 418 * sc, 0.16, 0.6, '#4fddff', 0);
    this._addNeon(sx, 0.12, sz + 131 * sc, 418 * sc, 0.16, 0.6, '#ff4f96', 0);
    const tiers = [
      [330, 190, 8], [300, 168, 9], [270, 146, 10], [236, 124, 11], [202, 102, 12],
      [168, 82, 13], [134, 62, 14], [100, 44, 15], [66, 28, 18],
    ];
    let y = 0;
    tiers.forEach((t, i) => {
      const w = t[0] * sc; const d = t[1] * sc; const h = t[2] * sc;
      this._addBody(sx, y + h / 2, sz, w, h, d, i % 2 ? '#171c30' : '#1d2137', 0);
      const band = i < 4 ? '#ffcf7d' : i < 7 ? '#5fe8ff' : '#ff589f';
      const yy = y + h + 0.15 * sc;
      this._addNeon(sx, yy, sz - d / 2 - 0.2 * sc, w + 0.4 * sc, 0.44 * sc, 0.5 * sc, band, 0);
      this._addNeon(sx, yy, sz + d / 2 + 0.2 * sc, w + 0.4 * sc, 0.44 * sc, 0.5 * sc, band, 0);
      this._addNeon(sx - w / 2 - 0.2 * sc, yy, sz, 0.5 * sc, 0.44 * sc, d + 0.4 * sc, band, 0);
      this._addNeon(sx + w / 2 + 0.2 * sc, yy, sz, 0.5 * sc, 0.44 * sc, d + 0.4 * sc, band, 0);
      y += h;
    });
    const top = y;
    // monumental front stairs
    for (let k = 0; k < 8; k++) {
      const h = (8.8 - k * 1.1) * sc;
      const z = sz - tiers[0][1] * sc / 2 - (1.7 + k * 2.6) * sc;
      if (this._footprintClearance(sx, z, (78 - k * 2) * sc, 2.8 * sc, 0) < 3) continue;
      this._addBody(sx, h / 2, z, (78 - k * 2) * sc, h, 2.8 * sc, '#12182a', 0);
      if (k % 2 === 0) this._addNeon(sx, h + 0.15, z - 1.38 * sc, (77 - k * 2) * sc, 0.22 * sc, 0.3 * sc, '#ffd079', 0);
    }
    // portal pillars, lintel and a cyan holy door
    for (const side of [-1, 1]) {
      this._addBody(sx + side * 24 * sc, 22 * sc, sz - 97 * sc, 8.5 * sc, 44 * sc, 10 * sc, '#0e1222', 0);
      this._addNeon(sx + side * 24 * sc, 22 * sc, sz - 102.2 * sc, 1.2 * sc, 43 * sc, 0.35 * sc, '#ffd27c', 0);
    }
    this._addBody(sx, 47.5 * sc, sz - 97 * sc, 56 * sc, 7 * sc, 11 * sc, '#0e1222', 0);
    this._addNeon(sx, 45.7 * sc, sz - 102.4 * sc, 51 * sc, 0.65 * sc, 0.35 * sc, '#ffd27c', 0);
    this._addNeon(sx, 23 * sc, sz - 95.1 * sc, 39 * sc, 37 * sc, 0.25 * sc, '#4ce7ff', 0);
    // crown spire and crystalline needle
    this._addBody(sx, top + 15 * sc, sz, 26 * sc, 30 * sc, 26 * sc, '#1d2138', 0);
    this._addNeon(sx, top + 30.3 * sc, sz - 13.3 * sc, 26 * sc, 0.5 * sc, 0.5 * sc, '#5fe8ff', 0);
    this._addNeon(sx, top + 30.3 * sc, sz + 13.3 * sc, 26 * sc, 0.5 * sc, 0.5 * sc, '#5fe8ff', 0);
    this._addBody(sx, top + 45 * sc, sz, 8.5 * sc, 32 * sc, 8.5 * sc, '#0c1120', 0);
    this._addNeon(sx, top + 61.4 * sc, sz, 8.9 * sc, 0.45 * sc, 8.9 * sc, '#ffce78', 0);
    const crystal = new THREE.Mesh(new THREE.OctahedronGeometry(7.2 * sc, 0),
      new THREE.MeshBasicMaterial({ color: '#9df4ff', toneMapped: false, fog: false }));
    crystal.position.set(sx, top + 78 * sc, sz); temple.add(crystal);
    // Oracle halo: three luminous rings + a central orb, high above the spire.
    const haloY = top + 100 * sc;
    const haloSpecs = [[49, 2.2, '#ffd27b'], [39, 1.05, '#5fe8ff'], [30, 0.75, '#ff4e99']];
    for (const [r, tube, hex] of haloSpecs) {
      const ring = new THREE.Mesh(new THREE.TorusGeometry(r * sc, tube * sc, 8, 72), this._basic(hex));
      ring.position.set(sx, haloY, sz); temple.add(ring); this._haloRings.push(ring);
    }
    const orb = new THREE.Mesh(new THREE.SphereGeometry(8.4 * sc, 18, 12), this._basic('#ffe0a1', true));
    orb.position.set(sx, haloY, sz); temple.add(orb);
    const aura = new THREE.Mesh(new THREE.SphereGeometry(14 * sc, 18, 12), this._basic('#ffba6c', true));
    aura.position.set(sx, haloY, sz); aura.material.opacity = 0.16; temple.add(aura);
    // Twin colossal guardians flank the stairs.
    this._buildGuardian(temple, sx - 114 * sc, sz - 112 * sc, sc, 1);
    this._buildGuardian(temple, sx + 114 * sc, sz - 112 * sc, sc, -1);
    // An avenue of monumental pylons toward the track.
    for (const side of [-1, 1]) for (let k = 0; k < 5; k++) {
      const px = sx + side * (60 + k * 18) * sc; const pz = sz - (132 + k * 22) * sc;
      const hh = (20 + k * 3.5) * sc;
      if (this._footprintClearance(px, pz, 5 * sc, 5 * sc, 0) < 10) continue;
      this._addBody(px, hh / 2, pz, 5 * sc, hh, 5 * sc, '#111729', 0);
      this._addNeon(px, hh / 2, pz - 2.6 * sc, 0.7 * sc, hh * 0.9, 0.25 * sc, k % 2 ? '#57e8ff' : '#ffd27b', 0);
      this._addNeon(px, hh + 0.5 * sc, pz, 2.8 * sc, 0.5 * sc, 2.8 * sc, '#ffc878', 0);
    }
  }

  _buildTraffic() {
    const group = new THREE.Group(); group.name = 'sky-traffic'; this.group.add(group);
    const colors = ['#7ee9ff', '#ffb75e', '#ff538c', '#e8e6ff', '#b4a0ff'];
    for (let i = 0; i < this.trafficCount; i++) {
      const m = new THREE.MeshBasicMaterial({ color: colors[i % colors.length], toneMapped: false, fog: false });
      const car = new THREE.Mesh(this.boxGeo, m);
      car.scale.set(3.2 + this.rng() * 2.8, 0.34, 0.78 + this.rng() * 0.4);
      car.name = 'sky-car';
      this._trafficColor++;
      const rx = this.halfX + 100 + this.rng() * 440;
      const rz = this.halfZ + 70 + this.rng() * 350;
      this._traffic.push({
        mesh: car, rx, rz, angle: this.rng() * Math.PI * 2,
        y: 62 + this.rng() * 210, phase: this.rng() * Math.PI * 2,
        speed: (this.rng() < 0.5 ? -1 : 1) * (0.035 + this.rng() * 0.12),
      });
      group.add(car);
    }
  }

  _finishSet(items, material, name, castShadow = false, receiveShadow = false) {
    if (!items.length) return null;
    const mesh = new THREE.InstancedMesh(this.boxGeo, material, items.length);
    mesh.name = name; mesh.castShadow = castShadow; mesh.receiveShadow = receiveShadow;
    mesh.frustumCulled = false;
    const m = new THREE.Matrix4(); const q = new THREE.Quaternion(); const axis = new THREE.Vector3(0, 1, 0);
    for (let i = 0; i < items.length; i++) {
      const it = items[i];
      q.setFromAxisAngle(axis, it.ry || 0);
      m.compose(new THREE.Vector3(it.x, it.y, it.z), q, new THREE.Vector3(it.sx, it.sy, it.sz));
      mesh.setMatrixAt(i, m); mesh.setColorAt(i, color(it.hex));
    }
    mesh.instanceMatrix.needsUpdate = true;
    if (mesh.instanceColor) mesh.instanceColor.needsUpdate = true;
    this.group.add(mesh);
    return mesh;
  }

  update(dt = 0) {
    if (!(dt > 0)) return;
    this._time += dt;
    for (const f of this._traffic) {
      f.angle += dt * f.speed;
      const tx = -Math.sin(f.angle) * f.rx * Math.sign(f.speed);
      const tz = Math.cos(f.angle) * f.rz * Math.sign(f.speed);
      f.mesh.position.set(
        this.center.x + Math.cos(f.angle) * f.rx,
        f.y + Math.sin(f.angle * 2 + f.phase) * 3.2,
        this.center.y + Math.sin(f.angle) * f.rz,
      );
      f.mesh.rotation.y = Math.atan2(-tz, tx);
    }
    for (let i = 0; i < this._haloRings.length; i++) {
      this._haloRings[i].rotation.z += dt * (i % 2 ? -0.055 : 0.036);
    }
    for (const sp of this._spinGroups) {
      sp.group.rotation.x += dt * (sp.x || 0);
      sp.group.rotation.y += dt * (sp.y || 0);
      sp.group.rotation.z += dt * (sp.z || 0);
    }
  }

  build() {
    const t0 = (typeof performance !== 'undefined' ? performance.now() : Date.now());
    this._buildGround();
    const t1 = (typeof performance !== 'undefined' ? performance.now() : Date.now());
    this._buildSkyline();
    const t2 = (typeof performance !== 'undefined' ? performance.now() : Date.now());
    this._buildSigns();
    const t3 = (typeof performance !== 'undefined' ? performance.now() : Date.now());
    this._buildTemple();
    const t4 = (typeof performance !== 'undefined' ? performance.now() : Date.now());
    this._buildTraffic();
    const t5 = (typeof performance !== 'undefined' ? performance.now() : Date.now());
    this._finishSet(this.bodies, new THREE.MeshStandardMaterial({
      color: 0xffffff, roughness: 0.66, metalness: 0.26, flatShading: true,
    }), 'cyber-skyscraper-bodies', false, false);
    this._finishSet(this.neons, new THREE.MeshBasicMaterial({
      color: 0xffffff, toneMapped: false, fog: false,
    }), 'cyber-neon-city', false, false);
    const buildMs = (typeof performance !== 'undefined' ? performance.now() : Date.now()) - t0;
    return {
      group: this.group,
      update: (dt) => this.update(dt),
      info: {
        towers: this._towerCount, bodies: this.bodies.length, neon: this.neons.length,
        megastructures: this._megaCount, minTowerClearance: this._minTowerClearance,
        buildMs: +buildMs.toFixed(1),
        timings: [t1 - t0, t2 - t1, t3 - t2, t4 - t3, t5 - t4, t5 - t0].map((v) => +v.toFixed(1)),
        megasMs: +this._timingMega.toFixed(1), towersMs: +this._timingTowers.toFixed(1),
      },
    };
  }
}
