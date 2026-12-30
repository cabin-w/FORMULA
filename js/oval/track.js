// Aurora Speedway — a standalone banked super-oval.
// The 2D centreline is a superellipse sampled at 2 m intervals, with a smooth
// bank profile driven by curvature. It is intentionally not a Track subclass:
// OvalRace owns all of its rules and uses only this geometric description.

import { clamp, mod } from '../config.js?rev=20261230b';
import { OVAL } from './config.js?rev=20261230b';

function smoothClosed(values, radius = 2, passes = 1) {
  const n = values.length;
  let src = values;
  for (let p = 0; p < passes; p++) {
    const dst = new Float64Array(n);
    const inv = 1 / (radius * 2 + 1);
    for (let i = 0; i < n; i++) {
      let sum = 0;
      for (let k = -radius; k <= radius; k++) sum += src[(i + k + n) % n];
      dst[i] = sum * inv;
    }
    src = dst;
  }
  return src;
}

function smoothstep(a, b, x) {
  const t = clamp((x - a) / (b - a), 0, 1);
  return t * t * (3 - 2 * t);
}

export class OvalTrack {
  constructor() {
    this.mode = 'oval';
    this.id = 'oval';
    this.name = OVAL.name;
    this.shortName = OVAL.shortName;
    this.round = OVAL.round;
    this.country = OVAL.country;
    this.turnsLabel = OVAL.turnsLabel;
    this.bankingLabel = OVAL.bankingLabel;
    this.cx = 500;
    this.cy = 420;
    this.a = 430;
    this.b = 255;
    this.exponent = 3.2;
    this.halfWidth = OVAL.halfWidth;
    this.laneCenters = [...OVAL.lanes];
    this.laneLimit = OVAL.laneLimit;
    this.maxBank = OVAL.maxBank;
    this.corners = [];
    this.kerbFlag = new Uint8Array(0);
    this.kerbWidth = new Float64Array(0);
    this.runoffL = new Float64Array(0);
    this.runoffR = new Float64Array(0);
    this.gravelL = new Uint8Array(0);
    this.gravelR = new Uint8Array(0);
    this.wallOffsetL = new Float64Array(0);
    this.wallOffsetR = new Float64Array(0);
    this.limitL = new Float64Array(0);
    this.limitR = new Float64Array(0);
    this._buildCenterline();
    this._buildBanking();
    this._rotateToStraight();
    this._buildSpeedLimits();
  }

  _denseOval(sign = -1, count = 2400) {
    const dense = [];
    const p = 2 / this.exponent;
    for (let k = 0; k < count; k++) {
      const phi = sign * (k / count) * Math.PI * 2;
      const c = Math.cos(phi);
      const s = Math.sin(phi);
      dense.push([
        this.cx + this.a * Math.sign(c) * Math.pow(Math.abs(c), p),
        this.cy + this.b * Math.sign(s) * Math.pow(Math.abs(s), p),
      ]);
    }
    return dense;
  }

  _buildCenterline() {
    // Reverse the parameter direction so that both bends are left-hand turns
    // and the outside of the banking is always the positive offset side.
    const dense = this._denseOval(-1, 2400);
    const m = dense.length;
    const cum = new Float64Array(m + 1);
    for (let i = 0; i < m; i++) {
      const a = dense[i];
      const b = dense[(i + 1) % m];
      cum[i + 1] = cum[i] + Math.hypot(b[0] - a[0], b[1] - a[1]);
    }
    const total = cum[m];
    const n = Math.round(total / 2);
    const step = total / n;
    const px = new Float64Array(n);
    const py = new Float64Array(n);
    let cursor = 0;
    for (let i = 0; i < n; i++) {
      const target = i * step;
      while (cursor < m - 1 && cum[cursor + 1] < target) cursor++;
      const a = dense[cursor];
      const b = dense[(cursor + 1) % m];
      const segLen = cum[cursor + 1] - cum[cursor];
      const f = segLen > 1e-9 ? (target - cum[cursor]) / segLen : 0;
      px[i] = a[0] + (b[0] - a[0]) * f;
      py[i] = a[1] + (b[1] - a[1]) * f;
    }
    const tx = new Float64Array(n);
    const ty = new Float64Array(n);
    const nx = new Float64Array(n);
    const ny = new Float64Array(n);
    const heading = new Float64Array(n);
    for (let i = 0; i < n; i++) {
      const a = (i - 1 + n) % n;
      const b = (i + 1) % n;
      let dx = px[b] - px[a];
      let dy = py[b] - py[a];
      const l = Math.hypot(dx, dy) || 1;
      dx /= l; dy /= l;
      tx[i] = dx; ty[i] = dy;
      nx[i] = -dy; ny[i] = dx;
      heading[i] = Math.atan2(dy, dx);
    }
    const kRaw = new Float64Array(n);
    for (let i = 0; i < n; i++) {
      const b = (i + 1) % n;
      const d = Math.atan2(Math.sin(heading[b] - heading[i]), Math.cos(heading[b] - heading[i]));
      kRaw[i] = d / step;
    }
    let meanK = 0;
    for (let i = 0; i < n; i++) meanK += kRaw[i];
    meanK /= n;
    // Guarantee left-turning traversal (negative heading rate in this
    // coordinate system). A right-turning profile would invert all banking.
    if (meanK > 0) {
      // Reverse geometry while keeping the start point s=0 at (cx+a, cy).
      const rev = (arr) => { const out = new Float64Array(n); out[0] = arr[0]; for (let i = 1; i < n; i++) out[i] = arr[n - i]; return out; };
      const rpx = rev(px); const rpy = rev(py); px.set(rpx); py.set(rpy);
      const rtx = rev(tx); const rty = rev(ty); tx.set(rtx); ty.set(rty);
      heading.set(rev(heading)); nx.set(rev(nx)); ny.set(rev(ny));
      for (let i = 0; i < n; i++) { nx[i] = -ty[i]; ny[i] = tx[i]; heading[i] = Math.atan2(ty[i], tx[i]); }
    }
    const curvature = smoothClosed(kRaw, 4, 2);
    this.n = n; this.step = step; this.length = total; this.px = px; this.py = py;
    this.tx = tx; this.ty = ty; this.nx = nx; this.ny = ny; this.heading = heading;
    this.curvature = curvature;
    this.meanCurvature = meanK;
    this.lengthLabel = `${(total / 1000).toFixed(2)} KM`;
    this.bounds = {
      minX: this.cx - this.a, maxX: this.cx + this.a,
      minY: this.cy - this.b, maxY: this.cy + this.b,
      width: this.a * 2, height: this.b * 2,
    };
    // Flat fallback arrays so shared visualization helpers can inspect the
    // circuit bounds with the same field names as the road course Track.
    this.kerbFlag = new Uint8Array(n);
    this.kerbWidth = new Float64Array(n);
    this.runoffL = new Float64Array(n);
    this.runoffR = new Float64Array(n);
    this.gravelL = new Uint8Array(n);
    this.gravelR = new Uint8Array(n);
    this.wallOffsetL = new Float64Array(n).fill(this.halfWidth + 1.1);
    this.wallOffsetR = new Float64Array(n).fill(this.halfWidth + 1.1);
    this.limitL = new Float64Array(n).fill(this.halfWidth - 0.9);
    this.limitR = new Float64Array(n).fill(this.halfWidth - 0.9);
    this.edgeLeft = Array.from({ length: n }, (_, i) => [px[i] - nx[i] * this.halfWidth, py[i] - ny[i] * this.halfWidth]);
    this.edgeRight = Array.from({ length: n }, (_, i) => [px[i] + nx[i] * this.halfWidth, py[i] + ny[i] * this.halfWidth]);
    this.linePoints = Array.from({ length: n }, (_, i) => [px[i], py[i]]);
    this.lineX = new Float64Array(n);
    this.lineY = new Float64Array(n);
    this.racingOffset = new Float64Array(n);
    this.baseSpeedProfile = new Float64Array(n);
  }

  _buildBanking() {
    const n = this.n;
    const raw = new Float64Array(n);
    for (let i = 0; i < n; i++) {
      // 24° banking comes in quickly at corner entry with a long smooth exit.
      raw[i] = smoothstep(0.0012, 0.0046, Math.abs(this.curvature[i]));
    }
    const smoothBank = smoothClosed(raw, 5, 2);
    this.bank = new Float64Array(n);
    this.bankNorm = new Float64Array(n);
    this.bankTan = new Float64Array(n);
    this.baseY = new Float64Array(n);
    this.outsideSign = this.meanCurvature < 0 ? 1 : -1;
    for (let i = 0; i < n; i++) {
      const bn = clamp(smoothBank[i], 0, 1);
      this.bankNorm[i] = bn;
      this.bank[i] = OVAL.maxBank * bn;
      this.bankTan[i] = Math.tan(this.bank[i]);
      this.baseY[i] = this.halfWidth * this.bankTan[i] + 0.055;
    }
  }

  _buildSpeedLimits() {
    const n = this.n;
    this.speedLimit = new Float64Array(n);
    for (let i = 0; i < n; i++) {
      const k = Math.abs(this.curvature[i]);
      const latLimit = OVAL.latLimitFlat + (OVAL.latLimitBanked - OVAL.latLimitFlat) * this.bankNorm[i];
      this.speedLimit[i] = Math.min(108, Math.sqrt(latLimit / Math.max(k, 0.0008)));
      this.baseSpeedProfile[i] = this.speedLimit[i];
    }
  }

  /** Move s=0 to the centre of the longest straight (lowest-bank section). */
  _rotateToStraight() {
    const n = this.n;
    const low = (i) => this.bankNorm[i] < 0.02;
    let bestStart = 0;
    let bestLen = 0;
    let i = 0;
    while (i < n && low(i)) i++;
    let seen = 0;
    while (seen < n) {
      while (seen < n && !low(i % n)) { i++; seen++; }
      const start = i;
      let len = 0;
      while (seen < n && low(i % n)) { i++; seen++; len++; }
      if (len > bestLen) { bestLen = len; bestStart = start % n; }
    }
    if (bestLen < 20) return; // fallback: keep the original origin
    const shift = (bestStart + Math.floor(bestLen / 2)) % n;
    this.startShift = shift;
    const rotTyped = (arr) => {
      const out = new arr.constructor(n);
      for (let k = 0; k < n; k++) out[k] = arr[(k + shift) % n];
      return out;
    };
    const rotArray = (arr) => arr.slice(shift).concat(arr.slice(0, shift));
    for (const key of ['px', 'py', 'tx', 'ty', 'nx', 'ny', 'heading', 'curvature',
      'bank', 'bankNorm', 'bankTan', 'baseY', 'kerbFlag', 'kerbWidth', 'runoffL', 'runoffR',
      'gravelL', 'gravelR', 'wallOffsetL', 'wallOffsetR', 'limitL', 'limitR',
      'lineX', 'lineY', 'racingOffset', 'baseSpeedProfile']) {
      this[key] = rotTyped(this[key]);
    }
    for (const key of ['edgeLeft', 'edgeRight', 'linePoints']) this[key] = rotArray(this[key]);
    this.bounds = { ...this.bounds };
  }

  pointAt(s, offset = 0) {
    const L = this.length;
    const u = mod(s, L) / this.step;
    const i0 = Math.floor(u) % this.n;
    const i1 = (i0 + 1) % this.n;
    const f = u - Math.floor(u);
    const px = this.px[i0] + (this.px[i1] - this.px[i0]) * f;
    const py = this.py[i0] + (this.py[i1] - this.py[i0]) * f;
    let tx = this.tx[i0] + (this.tx[i1] - this.tx[i0]) * f;
    let ty = this.ty[i0] + (this.ty[i1] - this.ty[i0]) * f;
    const tl = Math.hypot(tx, ty) || 1;
    tx /= tl; ty /= tl;
    const nx = -ty; const ny = tx;
    return {
      x: px + nx * offset, y: py + ny * offset, tx, ty, nx, ny,
      heading: Math.atan2(ty, tx),
      bank: this.bank[i0] + (this.bank[i1] - this.bank[i0]) * f,
      bankNorm: this.bankNorm[i0] + (this.bankNorm[i1] - this.bankNorm[i0]) * f,
      elevation: this.elevationAt(s, offset),
    };
  }

  curvatureAt(s) {
    const u = mod(s, this.length) / this.step;
    const i0 = Math.floor(u) % this.n;
    const i1 = (i0 + 1) % this.n;
    const f = u - Math.floor(u);
    return this.curvature[i0] + (this.curvature[i1] - this.curvature[i0]) * f;
  }

  bankAt(s) {
    const u = mod(s, this.length) / this.step;
    const i0 = Math.floor(u) % this.n;
    const i1 = (i0 + 1) % this.n;
    const f = u - Math.floor(u);
    return this.bank[i0] + (this.bank[i1] - this.bank[i0]) * f;
  }

  bankNormalizedAt(s) {
    const u = mod(s, this.length) / this.step;
    const i0 = Math.floor(u) % this.n;
    const i1 = (i0 + 1) % this.n;
    const f = u - Math.floor(u);
    return this.bankNorm[i0] + (this.bankNorm[i1] - this.bankNorm[i0]) * f;
  }

  elevationAt(s, offset = 0) {
    const u = mod(s, this.length) / this.step;
    const i0 = Math.floor(u) % this.n;
    const i1 = (i0 + 1) % this.n;
    const f = u - Math.floor(u);
    const by = this.baseY[i0] + (this.baseY[i1] - this.baseY[i0]) * f;
    const bt = this.bankTan[i0] + (this.bankTan[i1] - this.bankTan[i0]) * f;
    return by + offset * bt * this.outsideSign;
  }

  halfWidthAt() { return this.halfWidth; }
  isDrsZone() { return false; }
  cornerHint() { return null; }
  nextCorner() { return null; }
  curvatureUnused() {}
  racingOffsetAt() { return 0; }
  limitAt(offset) { return this.halfWidth - 0.9; }

  laneName(offset) {
    if (offset < -1.5) return 'LOW LINE';
    if (offset > 1.5) return 'HIGH LINE';
    return 'MIDDLE GROOVE';
  }

  surfaceInfo(index, offset) {
    const d = Math.abs(offset);
    if (d <= this.halfWidth + 0.15) {
      return { type: 'track', grip: 1, drag: 0, quadDrag: 0.001, rumble: 0, label: 'BANKED OVAL' };
    }
    if (d <= this.halfWidth + 3.2) {
      return { type: 'apron', grip: 0.95, drag: 0.2, quadDrag: 0.0015, rumble: 0.35, label: 'APRON' };
    }
    return { type: 'grass', grip: 0.55, drag: 2.8, quadDrag: 0.012, rumble: 0.8, label: 'INFIELD' };
  }

  localize(car, { detectWrap = true } = {}) {
    const n = this.n;
    const { px, py, tx, ty, nx, ny } = this;
    let best = car.trackIdx != null ? car.trackIdx | 0 : Math.round(mod(car.s, this.length) / this.step) % n;
    if (!(best >= 0 && best < n)) best = 0;
    let bestD = Infinity;
    let start = Math.max(0, best - 24);
    let end = Math.min(n - 1, best + 24);
    for (let i = start; i <= end; i++) {
      const dx = car.x - px[i]; const dy = car.y - py[i];
      const d = dx * dx + dy * dy;
      if (d < bestD) { bestD = d; best = i; }
    }
    if (bestD > 40 * 40) {
      bestD = Infinity;
      for (let i = 0; i < n; i++) {
        const dx = car.x - px[i]; const dy = car.y - py[i];
        const d = dx * dx + dy * dy;
        if (d < bestD) { bestD = d; best = i; }
      }
    }
    const dx = car.x - px[best]; const dy = car.y - py[best];
    let offset = dx * nx[best] + dy * ny[best];
    let newS = mod(best * this.step + dx * tx[best] + dy * ty[best], this.length);
    const prevS = Number.isFinite(car.s) ? car.s : newS;
    let wrap = null;
    if (detectWrap) {
      const delta = newS - prevS;
      if (delta < -this.length * 0.5) wrap = 'forward';
      else if (delta > this.length * 0.5) wrap = 'backward';
    }
    car.trackIdx = Math.round(newS / this.step) % n;
    car.s = newS; car.prevS = newS; car.offset = offset; car.absOffset = Math.abs(offset);
    car.surface = this.surfaceInfo(car.trackIdx, offset);
    car.limitOffset = this.halfWidth - 0.9;
    car.roadHalfWidth = this.halfWidth;
    return wrap;
  }

  enforceBarrier(car) {
    const lim = this.halfWidth - 0.9;
    if (Math.abs(car.offset) <= lim) return 0;
    const sign = Math.sign(car.offset);
    const excess = Math.abs(car.offset) - lim;
    car.offset = sign * lim;
    const p = this.pointAt(car.s, car.offset);
    car.x = p.x; car.y = p.y; car.angle = p.heading;
    car.vx *= 0.93; car.vy *= 0.93; car.vF *= 0.93; car.speed = Math.hypot(car.vx, car.vy);
    return clamp(excess * 0.6, 0, 1);
  }
}
