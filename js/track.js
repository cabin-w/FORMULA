// Track geometry, racing line, corner detection and speed profiles.
// Pure maths — safe to import from Node for headless simulation.

import {
  CIRCUIT,
  TRACK_CONTROL_POINTS,
  TRACK_STEP,
  PHYS,
  clamp,
  lerp,
  mod,
  smoothstep,
  wrapAngle,
} from './config.js?rev=20261230b';

const CORNER_NAMES = [
  'SIGNAL',
  'TIDELINE',
  'SPECTRE',
  'THE HOOK',
  'CROSSWIND',
  'THE BOWL',
  'SERPENT',
  'RIDGELINE',
  'SANDS',
  'HOMESTEAD',
  'ECHO',
  'ORBIT',
  'LAST LIGHT',
];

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

function catmullRomCentripetal(p0, p1, p2, p3, t) {
  const d01 = Math.hypot(p1[0] - p0[0], p1[1] - p0[1]);
  const d12 = Math.hypot(p2[0] - p1[0], p2[1] - p1[1]);
  const d23 = Math.hypot(p3[0] - p2[0], p3[1] - p2[1]);
  const t0 = 0;
  const t1 = t0 + Math.pow(Math.max(d01, 1e-5), 0.5);
  const t2 = t1 + Math.pow(Math.max(d12, 1e-5), 0.5);
  const t3 = t2 + Math.pow(Math.max(d23, 1e-5), 0.5);
  const tt = t1 + (t2 - t1) * t;
  const lerpP = (a, b, ta, tb) => {
    const f = (tt - ta) / (tb - ta);
    return [a[0] + (b[0] - a[0]) * f, a[1] + (b[1] - a[1]) * f];
  };
  const A1 = [
    (t1 - tt) / (t1 - t0) * p0[0] + (tt - t0) / (t1 - t0) * p1[0],
    (t1 - tt) / (t1 - t0) * p0[1] + (tt - t0) / (t1 - t0) * p1[1],
  ];
  const A2 = [
    (t2 - tt) / (t2 - t1) * p1[0] + (tt - t1) / (t2 - t1) * p2[0],
    (t2 - tt) / (t2 - t1) * p1[1] + (tt - t1) / (t2 - t1) * p2[1],
  ];
  const A3 = [
    (t3 - tt) / (t3 - t2) * p2[0] + (tt - t2) / (t3 - t2) * p3[0],
    (t3 - tt) / (t3 - t2) * p2[1] + (tt - t2) / (t3 - t2) * p3[1],
  ];
  const B1 = [
    (t2 - tt) / (t2 - t0) * A1[0] + (tt - t0) / (t2 - t0) * A2[0],
    (t2 - tt) / (t2 - t0) * A1[1] + (tt - t0) / (t2 - t0) * A2[1],
  ];
  const B2 = [
    (t3 - tt) / (t3 - t1) * A2[0] + (tt - t1) / (t3 - t1) * A3[0],
    (t3 - tt) / (t3 - t1) * A2[1] + (tt - t1) / (t3 - t1) * A3[1],
  ];
  void lerpP;
  return [
    (t2 - tt) / (t2 - t1) * B1[0] + (tt - t1) / (t2 - t1) * B2[0],
    (t2 - tt) / (t2 - t1) * B1[1] + (tt - t1) / (t2 - t1) * B2[1],
  ];
}

export class Track {
  constructor() {
    this.controlPoints = TRACK_CONTROL_POINTS;
    this._buildCenterline();
    this._buildRacingLine();
    this._buildCornersAndKerbs();
    this._buildBaseSpeedProfile();
    this._buildRunoffAndGravel();
    this._buildBoundaries();
    this._buildHelpers();
    this.speedProfileCache = new Map();
  }

  _buildCenterline() {
    const P = this.controlPoints;
    const nP = P.length;
    const dense = [];
    const sub = 48;
    for (let i = 0; i < nP; i++) {
      const p0 = P[(i - 1 + nP) % nP];
      const p1 = P[i];
      const p2 = P[(i + 1) % nP];
      const p3 = P[(i + 2) % nP];
      for (let k = 0; k < sub; k++) {
        dense.push(catmullRomCentripetal(p0, p1, p2, p3, k / sub));
      }
    }
    const cum = new Float64Array(dense.length + 1);
    for (let i = 0; i < dense.length; i++) {
      const a = dense[i];
      const b = dense[(i + 1) % dense.length];
      cum[i + 1] = cum[i] + Math.hypot(b[0] - a[0], b[1] - a[1]);
    }
    const totalLength = cum[dense.length];
    const n = Math.round(totalLength / TRACK_STEP);
    const step = totalLength / n;
    const px = new Float64Array(n);
    const py = new Float64Array(n);
    let cursor = 0;
    for (let i = 0; i < n; i++) {
      const target = i * step;
      while (cursor < dense.length - 1 && cum[cursor + 1] < target) cursor++;
      const a = dense[cursor];
      const b = dense[(cursor + 1) % dense.length];
      const segLen = cum[cursor + 1] - cum[cursor];
      const f = segLen > 1e-9 ? (target - cum[cursor]) / segLen : 0;
      px[i] = a[0] + (b[0] - a[0]) * f;
      py[i] = a[1] + (b[1] - a[1]) * f;
    }
    this.n = n;
    this.step = step;
    this.length = totalLength;
    this.px = px;
    this.py = py;
    this.controlCount = nP;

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
      dx /= l;
      dy /= l;
      tx[i] = dx;
      ty[i] = dy;
      nx[i] = -dy;
      ny[i] = dx;
      heading[i] = Math.atan2(dy, dx);
    }
    const kRaw = new Float64Array(n);
    for (let i = 0; i < n; i++) {
      const b = (i + 1) % n;
      kRaw[i] = wrapAngle(heading[b] - heading[i]) / step;
    }
    this.tx = tx;
    this.ty = ty;
    this.nx = nx;
    this.ny = ny;
    this.heading = heading;
    this.curvatureRaw = kRaw;
    this.curvature = smoothClosed(kRaw, 4, 2);

    let minX = Infinity, maxX = -Infinity, minY = Infinity, maxY = -Infinity;
    for (let i = 0; i < n; i++) {
      if (px[i] < minX) minX = px[i];
      if (px[i] > maxX) maxX = px[i];
      if (py[i] < minY) minY = py[i];
      if (py[i] > maxY) maxY = py[i];
    }
    this.bounds = { minX, maxX, minY, maxY, width: maxX - minX, height: maxY - minY };
    this.cx = (minX + maxX) / 2;
    this.cy = (minY + maxY) / 2;

    // Half width: main straight is a touch wider, corners tighten slightly.
    const hw = new Float64Array(n);
    for (let i = 0; i < n; i++) {
      const s = i * step;
      const straight = (1 - smoothstep(490, 540, s)) * (1 - smoothstep(totalLength - 100, totalLength - 45, s));
      const cornerFactor = clamp(Math.abs(this.curvature[i]) / 0.022, 0, 1);
      hw[i] = 6.85 + 0.62 * straight - 0.2 * cornerFactor;
    }
    this.halfWidth = smoothClosed(hw, 3, 2);
  }

  _buildRacingLine() {
    const n = this.n;
    const { px, py, nx, ny, halfWidth } = this;
    const margin = new Float64Array(n);
    for (let i = 0; i < n; i++) margin[i] = Math.max(1.4, halfWidth[i] - 1.5);
    const off = new Float64Array(n);
    const lambda = 0.004;
    const iterations = 1500;
    // Minimum-curvature racing line via cyclic coordinate descent on the
    // lateral offset of every centreline sample.
    for (let it = 0; it < iterations; it++) {
      for (let i = 0; i < n; i++) {
        const im = (i - 1 + n) % n;
        const ip = (i + 1) % n;
        const ax = px[im] + nx[im] * off[im];
        const ay = py[im] + ny[im] * off[im];
        const bx = px[ip] + nx[ip] * off[ip];
        const by = py[ip] + ny[ip] * off[ip];
        const avgX = (ax + bx) * 0.5 - px[i];
        const avgY = (ay + by) * 0.5 - py[i];
        const o = (nx[i] * avgX + ny[i] * avgY) / (1 + lambda);
        off[i] = clamp(o, -margin[i], margin[i]);
      }
    }
    let smoothed = smoothClosed(off, 2, 2);
    for (let i = 0; i < n; i++) smoothed[i] = clamp(smoothed[i], -margin[i], margin[i]);
    this.racingOffsetRaw = off;
    this.racingOffset = smoothed;

    const lx = new Float64Array(n);
    const ly = new Float64Array(n);
    for (let i = 0; i < n; i++) {
      lx[i] = px[i] + nx[i] * smoothed[i];
      ly[i] = py[i] + ny[i] * smoothed[i];
    }
    this.lineX = lx;
    this.lineY = ly;
    const lineHeading = new Float64Array(n);
    for (let i = 0; i < n; i++) {
      const a = (i - 1 + n) % n;
      const b = (i + 1) % n;
      lineHeading[i] = Math.atan2(ly[b] - ly[a], lx[b] - lx[a]);
    }
    const lk = new Float64Array(n);
    for (let i = 0; i < n; i++) {
      const b = (i + 1) % n;
      // central angle difference, less sensitive to short chord noise
      lk[i] = wrapAngle(lineHeading[b] - lineHeading[i]) / this.step;
    }
    this.lineCurvatureRaw = lk;
    this.lineCurvature = smoothClosed(lk, 2, 2);
  }

  _buildCornersAndKerbs() {
    const n = this.n;
    const step = this.step;
    const L = this.length;
    const flag = new Uint8Array(n);
    const threshold = 1 / 132;
    for (let i = 0; i < n; i++) flag[i] = Math.abs(this.curvature[i]) > threshold ? 1 : 0;
    // Start scanning from a non-corner sample so wrapped corners are one run.
    let startIndex = 0;
    while (startIndex < n && flag[startIndex]) startIndex++;
    const runs = [];
    let runStart = -1;
    for (let k = 0; k <= n; k++) {
      const idx = (startIndex + k) % n;
      if (k < n && flag[idx]) {
        if (runStart < 0) runStart = k;
      } else if (runStart >= 0) {
        runs.push({ a: runStart, b: k - 1 });
        runStart = -1;
      }
    }
    // Convert to unwrapped s values.
    let corners = runs.map((r, index) => {
      const sA = mod((startIndex + r.a) * step, L);
      const len = (r.b - r.a + 1) * step;
      let sE = mod(sA + len, L);
      let bestI = (startIndex + r.a) % n;
      let maxAbs = 0;
      let signSum = 0;
      for (let j = 0; j <= r.b - r.a; j++) {
        const idx = (startIndex + r.a + j) % n;
        const k = this.curvature[idx];
        signSum += k * Math.abs(k);
        if (Math.abs(k) > maxAbs) {
          maxAbs = Math.abs(k);
          bestI = idx;
        }
      }
      return {
        _order: index,
        rawStart: r.a,
        rawEnd: r.b,
        sEntry: sA,
        sExit: sE,
        length: len,
        dir: signSum >= 0 ? 1 : -1,
        peakIndex: bestI,
        peakCurvature: maxAbs,
        radius: 1 / maxAbs,
      };
    });
    // Merge a short lead-in bend with the following corner when they share
    // direction, are close together and the first is a minor kink.
    const merged = [];
    for (let i = 0; i < corners.length; i++) {
      const c = corners[i];
      const next = corners[i + 1];
      if (next && c.length < 32 && c.dir === next.dir) {
        const gap = mod(next.sEntry - c.sExit, L);
        if (gap < 42) {
          next.sEntry = c.sEntry;
          const wrappedLen = mod(next.sExit - next.sEntry, L) || L;
          next.length = wrappedLen;
          next.mergedLead = true;
          continue;
        }
      }
      if (c.length < 13) continue; // tiny noise on corner exit
      merged.push(c);
    }

    // F1 corner numbering runs in the direction of travel from the line.
    merged.sort((a, b) => a.sEntry - b.sEntry);
    merged.forEach((c, i) => {
      c.num = i + 1;
      c.name = CORNER_NAMES[i % CORNER_NAMES.length];
      c.sApex = mod(c.peakIndex * step, L);
      c.outside = -c.dir;
      c.heavy = false;
      // Approaching distance helpers, all wrapped to [0, L).
      c.approachStart = mod(c.sEntry - 30, L);
      c.afterExit = mod(c.sExit + 24, L);
    });
    this.corners = merged;

    // Kerbs wrap each corner and extend a little for trail-braking and exits.
    const kerb = new Uint8Array(n);
    for (const c of merged) {
      const a = mod(c.sEntry - 9, L);
      const len = mod(c.sExit + 13 - a, L) || L;
      const ia = Math.floor(a / step);
      const count = Math.ceil(len / step);
      for (let k = 0; k < count; k++) kerb[(ia + k) % n] = 1;
    }
    this.kerbFlag = kerb;
    this.kerbWidth = new Float64Array(n);
    for (let i = 0; i < n; i++) this.kerbWidth[i] = kerb[i] ? 1.25 : 0;
  }

  _buildBaseSpeedProfile() {
    this.baseSpeedProfile = this.buildSpeedProfile({ gripFactor: 1, powerScale: 1, pace: 1 });
    // Mark heavy braking corners using the base profile.
    for (const c of this.corners) {
      const iEntry = Math.round(mod(c.sEntry - 150, this.length) / this.step) % this.n;
      const iApex = c.peakIndex;
      const vBefore = this.baseSpeedProfile[iEntry];
      const vMin = this.baseSpeedProfile[iApex];
      c.brakingDropKmh = (vBefore - vMin) * 3.6;
      c.heavy = c.brakingDropKmh > 42;
      c.brakingTarget = vMin;
    }
  }

  _buildRunoffAndGravel() {
    const n = this.n;
    const step = this.step;
    const L = this.length;
    const runoffL = new Float64Array(n).fill(5.1);
    const runoffR = new Float64Array(n).fill(5.1);
    const gravelL = new Uint8Array(n);
    const gravelR = new Uint8Array(n);

    // Along the main straight, keep the apron tight.
    for (let i = 0; i < n; i++) {
      const s = i * step;
      const straight = 1 - smoothstep(610, 680, s);
      const pitStraight = smoothstep(L - 65, L - 45, s);
      const k = Math.max(straight, pitStraight);
      runoffL[i] = lerp(runoffL[i], 2.5, k);
      runoffR[i] = lerp(runoffR[i], 2.5, k);
    }
    for (const c of this.corners) {
      const a = mod(c.sEntry - 24, L);
      const len = mod(c.sExit + 30 - a, L) || L;
      const ia = Math.floor(a / step);
      const count = Math.ceil(len / step);
      for (let k = 0; k < count; k++) {
        const i = (ia + k) % n;
        // fade at the ends so the ribbons grow out smoothly
        const f = Math.sin(clamp(k / Math.max(1, count - 1), 0, 1) * Math.PI);
        const blend = smoothstep(0, 0.22, f);
        const outsideW = c.heavy ? 8.3 : 6.9;
        const insideW = 4.1;
        if (c.dir > 0) {
          runoffR[i] = lerp(runoffR[i], insideW, blend);
          runoffL[i] = lerp(runoffL[i], outsideW, blend);
        } else {
          runoffL[i] = lerp(runoffL[i], insideW, blend);
          runoffR[i] = lerp(runoffR[i], outsideW, blend);
        }
      }
      if (c.heavy) {
        // Gravel trap on the outside of heavy braking zones, through the apex.
        const ga = mod(c.sEntry - 16, L);
        const glen = mod(c.sApex + 26 - ga, L) || L;
        const gia = Math.floor(ga / step);
        const gcount = Math.ceil(glen / step);
        for (let k = 0; k < gcount; k++) {
          const f = clamp(k / Math.max(1, gcount - 1), 0, 1);
          const edge = smoothstep(0, 0.08, f) * (1 - smoothstep(0.9, 1, f));
          const i = (gia + k) % n;
          if (c.outside > 0) gravelR[i] = edge > 0.5 ? 1 : 0;
          else gravelL[i] = edge > 0.5 ? 1 : 0;
        }
      }
    }
    this.runoffL = smoothClosed(runoffL, 1, 1);
    this.runoffR = smoothClosed(runoffR, 1, 1);
    this.gravelL = gravelL;
    this.gravelR = gravelR;
    for (const c of this.corners) {
      // Samples where a gravel flag is true right at the braking zone are used
      // by the HUD copy; keep a simple count for diagnostics.
      c.gravel = c.heavy;
    }
  }

  _offsetPoints(offsetFn) {
    const pts = new Array(this.n);
    for (let i = 0; i < this.n; i++) {
      const o = offsetFn(i);
      pts[i] = [this.px[i] + this.nx[i] * o, this.py[i] + this.ny[i] * o];
    }
    return pts;
  }

  _buildBoundaries() {
    const n = this.n;
    const step = this.step;
    const L = this.length;
    const wallL = new Float64Array(n);
    const wallR = new Float64Array(n);
    const limitL = new Float64Array(n);
    const limitR = new Float64Array(n);
    const GRASS_BUFFER = 3.3;
    for (let i = 0; i < n; i++) {
      wallL[i] = this.halfWidth[i] + this.kerbWidth[i] + this.runoffL[i] + GRASS_BUFFER;
      wallR[i] = this.halfWidth[i] + this.kerbWidth[i] + this.runoffR[i] + GRASS_BUFFER;
      limitL[i] = wallL[i] - 0.86;
      limitR[i] = wallR[i] - 0.86;
    }
    this.wallOffsetL = wallL;
    this.wallOffsetR = wallR;
    this.limitL = limitL;
    this.limitR = limitR;
    this.edgeLeft = this._offsetPoints((i) => -this.halfWidth[i]);
    this.edgeRight = this._offsetPoints((i) => this.halfWidth[i]);
    this.wallLeftPts = this._offsetPoints((i) => -wallL[i]);
    this.wallRightPts = this._offsetPoints((i) => wallR[i]);
    this.runoffOuterLeft = this._offsetPoints((i) => -(this.halfWidth[i] + this.kerbWidth[i] + this.runoffL[i]));
    this.runoffOuterRight = this._offsetPoints((i) => this.halfWidth[i] + this.kerbWidth[i] + this.runoffR[i]);
    void step;
    void L;
  }

  _buildHelpers() {
    this.linePoints = new Array(this.n);
    for (let i = 0; i < this.n; i++) this.linePoints[i] = [this.lineX[i], this.lineY[i]];
  }

  /**
   * Pre-compute a speed profile for a given grip, engine scale and pace.
   * Lines and corner speeds are solved together with a backward braking pass
   * and a forward traction pass (cyclically, twice).
   */
  buildSpeedProfile({ gripFactor = 1, powerScale = 1, pace = 1 } = {}) {
    const key = `${gripFactor.toFixed(4)}:${powerScale.toFixed(4)}:${pace.toFixed(4)}`;
    if (this.speedProfileCache && this.speedProfileCache.has(key)) {
      return this.speedProfileCache.get(key);
    }
    const n = this.n;
    const step = this.step;
    const g = clamp(gripFactor, 0.4, 2.2);
    const p = clamp(pace, 0.5, 1.1);
    const v = new Float64Array(n);
    for (let i = 0; i < n; i++) {
      const k = Math.abs(this.lineCurvature[i]);
      const aero = g * PHYS.GRIP_AERO;
      let limit = 115;
      if (k > aero * 1.0001) {
        limit = Math.sqrt((g * PHYS.GRIP_BASE) / (k - aero));
      }
      v[i] = Math.min(limit * p, 93 * p);
    }
    for (let pass = 0; pass < 2; pass++) {
      for (let jj = n - 1; jj >= 0; jj--) {
        const i = jj;
        const nxt = (i + 1) % n;
        const vn = v[nxt];
        const decel = g * (PHYS.BRAKE_BASE + PHYS.BRAKE_AERO * vn * vn)
          + PHYS.ROLLING + PHYS.DRAG * vn * vn;
        const allowed = Math.sqrt(vn * vn + 2 * decel * step);
        if (allowed < v[i]) v[i] = allowed;
      }
      for (let jj = 0; jj < n; jj++) {
        const i = jj;
        const prev = (i - 1 + n) % n;
        const vp = v[prev];
        const drive = Math.min(
          (PHYS.ENGINE_POWER * powerScale) / Math.max(vp, PHYS.POWER_FLOOR),
          PHYS.LAUNCH_TRACTION * g,
        ) - PHYS.ROLLING - PHYS.DRAG * vp * vp;
        const allowed = Math.sqrt(vp * vp + 2 * Math.max(0.05, drive) * step);
        if (allowed < v[i]) v[i] = allowed;
      }
    }
    const out = Float32Array.from(v);
    if (this.speedProfileCache) this.speedProfileCache.set(key, out);
    return out;
  }

  /** Returns interpolated centreline data at arc distance s (metres). */
  pointAt(s, offset = 0) {
    const L = this.length;
    const ss = mod(s, L);
    let u = ss / this.step;
    let i0 = Math.floor(u);
    if (i0 >= this.n) i0 = this.n - 1;
    const f = u - i0;
    const i1 = (i0 + 1) % this.n;
    const px = this.px[i0] + (this.px[i1] - this.px[i0]) * f;
    const py = this.py[i0] + (this.py[i1] - this.py[i0]) * f;
    let tx = this.tx[i0] + (this.tx[i1] - this.tx[i0]) * f;
    let ty = this.ty[i0] + (this.ty[i1] - this.ty[i0]) * f;
    const tl = Math.hypot(tx, ty) || 1;
    tx /= tl;
    ty /= tl;
    const nx = -ty;
    const ny = tx;
    return {
      x: px + nx * offset,
      y: py + ny * offset,
      tx,
      ty,
      nx,
      ny,
      heading: Math.atan2(ty, tx),
    };
  }

  curvatureAt(s) {
    const u = mod(s, this.length) / this.step;
    const i0 = Math.floor(u) % this.n;
    const i1 = (i0 + 1) % this.n;
    const f = u - Math.floor(u);
    return this.curvature[i0] + (this.curvature[i1] - this.curvature[i0]) * f;
  }

  racingOffsetAt(s) {
    const u = mod(s, this.length) / this.step;
    const i0 = Math.floor(u) % this.n;
    const i1 = (i0 + 1) % this.n;
    const f = u - Math.floor(u);
    return this.racingOffset[i0] + (this.racingOffset[i1] - this.racingOffset[i0]) * f;
  }

  halfWidthAt(s) {
    const u = mod(s, this.length) / this.step;
    const i0 = Math.floor(u) % this.n;
    const i1 = (i0 + 1) % this.n;
    const f = u - Math.floor(u);
    return this.halfWidth[i0] + (this.halfWidth[i1] - this.halfWidth[i0]) * f;
  }

  isDrsZone(s) {
    const ss = mod(s, this.length);
    return ss >= CIRCUIT.drsStartS && ss <= CIRCUIT.drsEndS;
  }

  /** True when s lies between sA and sB walking forward around the lap. */
  isBetween(s, sA, sB) {
    const L = this.length;
    const dAB = mod(sB - sA, L);
    const dAS = mod(s - sA, L);
    return dAS <= dAB + 1e-6;
  }

  cornerAt(s) {
    for (const c of this.corners) {
      if (this.isBetween(s, c.sEntry, c.sExit)) return c;
    }
    return null;
  }

  /** Next corner whose entry is ahead; if just before the line this wraps safely. */
  nextCorner(s, maxAhead = Infinity) {
    const L = this.length;
    let best = null;
    let bestD = Infinity;
    for (const c of this.corners) {
      let d = mod(c.sEntry - s, L);
      if (d < 0.01) d = L;
      if (d <= maxAhead && d < bestD) {
        best = c;
        bestD = d;
      }
    }
    return best ? { corner: best, distance: bestD } : null;
  }

  cornerHint(s) {
    const current = this.cornerAt(s);
    if (current) return { corner: current, distance: 0, current: true };
    const next = this.nextCorner(s, 900);
    return next ? { ...next, current: false } : null;
  }

  surfaceInfo(index, offset) {
    const i = ((index % this.n) + this.n) % this.n;
    const d = Math.abs(offset);
    const hw = this.halfWidth[i];
    const kw = this.kerbWidth[i];
    const right = offset >= 0;
    const rw = right ? this.runoffR[i] : this.runoffL[i];
    const gravel = right ? this.gravelR[i] : this.gravelL[i];
    if (d <= hw - 0.12) {
      return { type: 'track', grip: PHYS.SURFACE.track.grip, drag: 0, quadDrag: 0, rumble: 0, label: 'TRACK' };
    }
    if (kw > 0 && d <= hw + kw) {
      const s = PHYS.SURFACE.kerb;
      return { type: 'kerb', grip: s.grip, drag: s.drag, quadDrag: s.extraQuadDrag, rumble: s.rumble, label: s.label };
    }
    if (d <= hw + kw + rw) {
      const type = gravel ? 'gravel' : 'runoff';
      const s = PHYS.SURFACE[type];
      return { type, grip: s.grip, drag: s.drag, quadDrag: s.extraQuadDrag, rumble: s.rumble, label: s.label };
    }
    const s = PHYS.SURFACE.grass;
    return { type: 'grass', grip: s.grip, drag: s.drag, quadDrag: s.extraQuadDrag, rumble: s.rumble, label: s.label };
  }

  /**
   * Locate a car against the centreline. Updates s, offset, surface, trackIdx.
   * Returns wrap information: 'forward' / 'backward' / null.
   */
  localize(car, { global = false, detectWrap = true } = {}) {
    const n = this.n;
    const { px, py, tx, ty, nx, ny } = this;
    let best = car.trackIdx | 0;
    let bestD = Infinity;
    if (!global || best < 0 || best >= n) {
      const window = 16;
      let searchStart = 0;
      let searchEnd = n - 1;
      if (best >= 0 && best < n && !global) {
        searchStart = Math.max(0, best - window);
        searchEnd = Math.min(n - 1, best + window);
      }
      for (let i = searchStart; i <= searchEnd; i++) {
        const dx = car.x - px[i];
        const dy = car.y - py[i];
        const d2 = dx * dx + dy * dy;
        if (d2 < bestD) {
          bestD = d2;
          best = i;
        }
      }
      // If the local search drifted too far away, re-scan the whole circuit.
      if (!global && bestD > 34 * 34) {
        bestD = Infinity;
        for (let i = 0; i < n; i++) {
          const dx = car.x - px[i];
          const dy = car.y - py[i];
          const d2 = dx * dx + dy * dy;
          if (d2 < bestD) {
            bestD = d2;
            best = i;
          }
        }
      }
    }
    const dx = car.x - px[best];
    const dy = car.y - py[best];
    const along = dx * tx[best] + dy * ty[best];
    // Initial arc-distance estimate, then refine using the interpolated
    // centreline frame. This matters on tight corners, where projecting onto
    // a raw sample normal would bias the offset and slowly pull cars sideways.
    let newS = mod(best * this.step + along, this.length);
    let lat = dx * nx[best] + dy * ny[best];
    for (let iter = 0; iter < 4; iter++) {
      const u = mod(newS, this.length) / this.step;
      let i0 = Math.floor(u);
      if (i0 >= n) i0 = n - 1;
      const f = u - i0;
      const i1 = (i0 + 1) % n;
      const cx = px[i0] + (px[i1] - px[i0]) * f;
      const cy = py[i0] + (py[i1] - py[i0]) * f;
      let ttx = tx[i0] + (tx[i1] - tx[i0]) * f;
      let tty = ty[i0] + (ty[i1] - ty[i0]) * f;
      const tl = Math.hypot(ttx, tty) || 1;
      ttx /= tl;
      tty /= tl;
      const ddx = car.x - cx;
      const ddy = car.y - cy;
      const along2 = ddx * ttx + ddy * tty;
      lat = -ddx * tty + ddy * ttx;
      newS = mod(newS + along2, this.length);
      best = Math.round(mod(newS, this.length) / this.step) % n;
    }
    const prevS = Number.isFinite(car.s) ? car.s : newS;
    let wrap = null;
    if (detectWrap) {
      const delta = newS - prevS;
      if (delta < -this.length * 0.5) wrap = 'forward';
      else if (delta > this.length * 0.5) wrap = 'backward';
    }
    car.trackIdx = best;
    car.s = newS;
    car.prevS = newS;
    car.offset = lat;
    car.absOffset = Math.abs(lat);
    car.surface = this.surfaceInfo(best, lat);
    car.limitOffset = lat >= 0 ? this.limitR[best] : this.limitL[best];
    car.roadHalfWidth = this.halfWidth[best];
    return wrap;
  }

  /** Clamp a car at the barrier; returns a collision strength (0 if untouched). */
  enforceBarrier(car) {
    const i = car.trackIdx;
    const lat = car.offset;
    const side = lat >= 0 ? 1 : -1;
    const limit = side > 0 ? this.limitR[i] : this.limitL[i];
    if (Math.abs(lat) <= limit) return 0;
    const overshoot = Math.abs(lat) - limit;
    const nx = this.nx[i] * side;
    const ny = this.ny[i] * side;
    // move the car back onto the legal side of the wall
    car.x -= nx * overshoot;
    car.y -= ny * overshoot;
    const vn = car.vx * nx + car.vy * ny; // outward positive
    if (vn > 0) {
      car.vx -= nx * vn * 1.25;
      car.vy -= ny * vn * 1.25;
      car.vx *= 0.9;
      car.vy *= 0.9;
      car.wallHit = Math.min(1, Math.max(car.wallHit || 0, overshoot * 0.25 + vn * 0.04 + 0.2));
      return Math.max(0.2, vn * 0.05 + overshoot);
    }
    car.wallHit = Math.max(car.wallHit || 0, 0.15);
    return 0.15;
  }
}
