// Canvas renderer: procedural circuit art, cars, particles, camera and minimap.

import {
  CIRCUIT,
  COLORS,
  DRIVERS,
  PHYS,
  clamp,
  lerp,
  mod,
  smoothstep,
  wrapAngle,
} from './config.js?rev=20261230b';

// Chase-camera rotation: a damped angular spring follows the car's heading.
// The camera is intentionally NOT pinned to the exact heading; steering input
// is low-pass filtered and the view eases behind it. The lag is capped so the
// car still reads as "nose-up" and never tips far away from the top.
const CAM_ROT_OMEGA = 6.4;
const CAM_ROT_ZETA = 0.82;
const CAM_ROT_MAX_LAG = 0.17; // radians (~9.7 degrees)

function mulberry32(seed) {
  let a = seed >>> 0;
  return () => {
    a |= 0;
    a = (a + 0x6D2B79F5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function roundRect(ctx, x, y, w, h, r) {
  const rr = Math.min(r, Math.abs(w) * 0.5, Math.abs(h) * 0.5);
  ctx.beginPath();
  ctx.moveTo(x + rr, y);
  ctx.lineTo(x + w - rr, y);
  ctx.quadraticCurveTo(x + w, y, x + w, y + rr);
  ctx.lineTo(x + w, y + h - rr);
  ctx.quadraticCurveTo(x + w, y + h, x + w - rr, y + h);
  ctx.lineTo(x + rr, y + h);
  ctx.quadraticCurveTo(x, y + h, x, y + h - rr);
  ctx.lineTo(x, y + rr);
  ctx.quadraticCurveTo(x, y, x + rr, y);
  ctx.closePath();
}

function bandPath(pointsA, pointsB) {
  const p = new Path2D();
  if (!pointsA.length || !pointsB.length) return p;
  p.moveTo(pointsA[0][0], pointsA[0][1]);
  for (let i = 1; i < pointsA.length; i++) p.lineTo(pointsA[i][0], pointsA[i][1]);
  for (let i = pointsB.length - 1; i >= 0; i--) p.lineTo(pointsB[i][0], pointsB[i][1]);
  p.closePath();
  return p;
}

function strokeLoop(points) {
  const p = new Path2D();
  if (!points.length) return p;
  p.moveTo(points[0][0], points[0][1]);
  for (let i = 1; i < points.length; i++) p.lineTo(points[i][0], points[i][1]);
  p.closePath();
  return p;
}

function addQuad(path, a, b, c, d) {
  path.moveTo(a[0], a[1]);
  path.lineTo(b[0], b[1]);
  path.lineTo(c[0], c[1]);
  path.lineTo(d[0], d[1]);
  path.closePath();
}

export class Renderer {
  constructor(canvas, track, settings, minimapCanvas = null) {
    this.canvas = canvas;
    this.ctx = canvas.getContext('2d', { alpha: false });
    this.track = track;
    this.settings = settings;
    this.minimap = minimapCanvas;
    this.mctx = minimapCanvas ? minimapCanvas.getContext('2d') : null;
    this.width = 1;
    this.height = 1;
    this.dpr = 1;
    this.miniDpr = 1;
    this.time = 0;
    this.camera = {
      x: track.cx, y: track.cy, zoom: 0.8, rot: 0,
      anchorFrac: 0.62, rotVel: 0, init: false, shake: 0, kick: 0,
    };
    this.view = { minX: 0, minY: 0, maxX: 0, maxY: 0 };
    this.particles = [];
    this.skids = [];
    this.confetti = [];
    this.lastPlayerPos = null;
    this.rng = mulberry32(7741);
    this.weatherPhase = 0;
    this._buildStatic();
    this.resize();
  }

  resize() {
    const w = Math.max(320, window.innerWidth || 1280);
    const h = Math.max(240, window.innerHeight || 720);
    const dpr = Math.min(2, window.devicePixelRatio || 1);
    this.width = w;
    this.height = h;
    this.dpr = dpr;
    this.canvas.width = Math.round(w * dpr);
    this.canvas.height = Math.round(h * dpr);
    this.canvas.style.width = `${w}px`;
    this.canvas.style.height = `${h}px`;
    this.camera.init = false;
  }

  onRaceStart() {
    this.particles.length = 0;
    this.skids.length = 0;
    this.confetti.length = 0;
    this.camera.init = false;
    this.camera.kick = 0;
    this.camera.shake = 0;
  }

  // ---------------------------------------------------------------------------
  // Static geometry & scenery pre-computation
  // ---------------------------------------------------------------------------

  _offsets(fn) {
    const t = this.track;
    const arr = new Array(t.n);
    for (let i = 0; i < t.n; i++) {
      const o = fn(i);
      arr[i] = [t.px[i] + t.nx[i] * o, t.py[i] + t.ny[i] * o];
    }
    return arr;
  }

  _buildStatic() {
    const t = this.track;
    const n = t.n;
    // asphalt and runoff bands
    this.roadPath = bandPath(t.edgeRight, t.edgeLeft);
    this.runoffLInner = this._offsets((i) => -(t.halfWidth[i] + t.kerbWidth[i]));
    this.runoffRInner = this._offsets((i) => (t.halfWidth[i] + t.kerbWidth[i]));
    this.runoffLPath = bandPath(this.runoffLInner, t.runoffOuterLeft);
    this.runoffRPath = bandPath(t.runoffOuterRight, this.runoffRInner);
    this.edgeLineLPath = strokeLoop(this._offsets((i) => -(t.halfWidth[i] - 0.3)));
    this.edgeLineRPath = strokeLoop(this._offsets((i) => (t.halfWidth[i] - 0.3)));
    this.wallLPath = strokeLoop(t.wallLeftPts);
    this.wallRPath = strokeLoop(t.wallRightPts);
    this.racingPath = strokeLoop(t.linePoints);
    this.centerLinePath = strokeLoop(Array.from({ length: n }, (_, i) => [t.px[i], t.py[i]]));

    // Gravel traps (segments flagged per side)
    this.gravelLPath = new Path2D();
    this.gravelRPath = new Path2D();
    for (let i = 0; i < n; i++) {
      const j = (i + 1) % n;
      if (t.gravelL[i]) {
        addQuad(this.gravelLPath,
          [t.px[i] - t.nx[i] * (t.halfWidth[i] + t.kerbWidth[i]), t.py[i] - t.ny[i] * (t.halfWidth[i] + t.kerbWidth[i])],
          [t.px[j] - t.nx[j] * (t.halfWidth[j] + t.kerbWidth[j]), t.py[j] - t.ny[j] * (t.halfWidth[j] + t.kerbWidth[j])],
          t.runoffOuterLeft[j], t.runoffOuterLeft[i]);
      }
      if (t.gravelR[i]) {
        addQuad(this.gravelRPath,
          [t.px[i] + t.nx[i] * (t.halfWidth[i] + t.kerbWidth[i]), t.py[i] + t.ny[i] * (t.halfWidth[i] + t.kerbWidth[i])],
          [t.px[j] + t.nx[j] * (t.halfWidth[j] + t.kerbWidth[j]), t.py[j] + t.ny[j] * (t.halfWidth[j] + t.kerbWidth[j])],
          t.runoffOuterRight[j], t.runoffOuterRight[i]);
      }
    }

    // Kerbs: alternating 2 m red / cream blocks on both sides
    this.kerbRed = new Path2D();
    this.kerbCream = new Path2D();
    for (let i = 0; i < n; i++) {
      if (t.kerbWidth[i] <= 0) continue;
      const j = (i + 1) % n;
      const target = (Math.floor(i / 1) % 2 === 0) ? this.kerbRed : this.kerbCream;
      for (const side of [-1, 1]) {
        if (t.kerbWidth[j] <= 0 && side === 1) {
          // still draw full quad from i to j (triangular edge acceptable)
        }
        const inI = t.halfWidth[i] + 0.02;
        const outI = t.halfWidth[i] + Math.max(0.02, t.kerbWidth[i]);
        const inJ = t.halfWidth[j] + 0.02;
        const outJ = t.halfWidth[j] + Math.max(0.02, t.kerbWidth[j]);
        addQuad(target,
          [t.px[i] + t.nx[i] * inI * side, t.py[i] + t.ny[i] * inI * side],
          [t.px[j] + t.nx[j] * inJ * side, t.py[j] + t.ny[j] * inJ * side],
          [t.px[j] + t.nx[j] * outJ * side, t.py[j] + t.ny[j] * outJ * side],
          [t.px[i] + t.nx[i] * outI * side, t.py[i] + t.ny[i] * outI * side]);
      }
    }

    // Start/finish chequered strip
    this.startDark = new Path2D();
    this.startLight = new Path2D();
    const cols = 16;
    const hw0 = t.halfWidth[0] - 0.35;
    for (let c = 0; c < cols; c++) {
      const o0 = -hw0 + (2 * hw0) * (c / cols);
      const o1 = -hw0 + (2 * hw0) * ((c + 1) / cols);
      for (let r = 0; r < 2; r++) {
        const s0 = -0.9 + r * 0.9;
        const s1 = s0 + 0.9;
        const a = t.pointAt(s0, o0);
        const b = t.pointAt(s0, o1);
        const cc = t.pointAt(s1, o1);
        const d = t.pointAt(s1, o0);
        addQuad((c + r) % 2 === 0 ? this.startLight : this.startDark,
          [a.x, a.y], [b.x, b.y], [cc.x, cc.y], [d.x, d.y]);
      }
    }

    // Racing line brake guide (orange segments where the profile is slowing)
    this.brakeGuide = new Path2D();
    const profile = t.baseSpeedProfile;
    const step = t.step;
    for (let i = 0; i < n; i++) {
      const j = (i + 5) % n;
      if (profile[j] < profile[i] - 1.8) {
        const a = t.linePoints[i];
        const b = t.linePoints[(i + 1) % n];
        this.brakeGuide.moveTo(a[0], a[1]);
        this.brakeGuide.lineTo(b[0], b[1]);
      }
    }

    // Lake
    this.lake = { cx: 486, cy: 344, rx: 154, ry: 61, rot: -0.07 };
    this.lakePath = this._buildLakePath();

    // Start grid markings
    this.gridSlots = [];
    for (let i = 0; i < DRIVERS.length; i++) {
      const row = Math.floor(i / 2);
      const col = i % 2;
      const s = t.length - 9.5 - row * 8.8 - (col === 1 ? 2.6 : 0);
      const offset = col === 1 ? 2.15 : -2.15;
      this.gridSlots.push({ s, offset, num: i + 1 });
    }

    // Scenery zones (used to keep trees off grandstands/garages)
    this.sceneryZones = [];
    this.stands = [];
    this._buildStands();
    this._buildPits();
    this._buildMarkers();
    this._buildTreesAndPatches();
  }

  _buildLakePath() {
    const { cx, cy, rx, ry, rot } = this.lake;
    const p = new Path2D();
    const lobes = [1, 0.96, 1.05, 0.93, 1.02, 0.89, 1.03, 0.95, 1.07, 0.94, 0.98, 1.03];
    const pts = [];
    for (let k = 0; k < 20; k++) {
      const a = (k / 20) * Math.PI * 2;
      const rr = lobes[k % lobes.length];
      const lx = Math.cos(a) * rx * rr;
      const ly = Math.sin(a) * ry * rr;
      pts.push([
        cx + lx * Math.cos(rot) - ly * Math.sin(rot),
        cy + lx * Math.sin(rot) + ly * Math.cos(rot),
      ]);
    }
    p.moveTo(pts[0][0], pts[0][1]);
    for (let k = 1; k < pts.length; k++) {
      const a = pts[(k - 1) % pts.length];
      const b = pts[k];
      const mx = (a[0] + b[0]) * 0.5;
      const my = (a[1] + b[1]) * 0.5;
      if (k === pts.length - 1) p.quadraticCurveTo(a[0], a[1], mx, my);
      else p.quadraticCurveTo(a[0], a[1], b[0], b[1]);
    }
    p.closePath();
    this.lakeOutline = pts;
    return p;
  }

  _buildStands() {
    const t = this.track;
    const step = t.step;
    const idxAt = (s) => Math.floor(mod(s, t.length) / step) % t.n;
    const make = (spec) => {
      const { s0, s1, side, depth = 9.2, rows = 5, bay = 6.2, seed = 1, accent = '#FF5A1F' } = spec;
      const rng = mulberry32(seed);
      const quads = [];
      const dots = [];
      const bays = Math.max(1, Math.round((s1 - s0) / bay));
      const rowsCols = ['#293A33', '#30423A', '#2B3D35'];
      const crowd = ['#F2E9D8', '#F2E9D8', '#E2DCCD', '#C8C2B5', '#FF5A1F', '#FFD34E', '#5EDDD1', '#E63B2E', '#7D5CFF', '#F068A5', '#A8DF38'];
      const wallArr = side > 0 ? t.wallOffsetR : t.wallOffsetL;
      for (let b = 0; b < bays; b++) {
        const sa = s0 + ((s1 - s0) * b) / bays;
        const sb = s0 + ((s1 - s0) * (b + 1)) / bays;
        for (let r = 0; r < rows; r++) {
          const iA = idxAt((sa + sb) * 0.5);
          const pad = 2.1 + (r * depth) / rows;
          const nextPad = 2.1 + ((r + 1) * depth) / rows;
          const oA0 = side * (wallArr[iA] + pad);
          const oA1 = side * (wallArr[iA] + nextPad);
          const r0 = t.pointAt(sa, oA0), r1 = t.pointAt(sa, oA1);
          const r2 = t.pointAt(sb, oA1), r3 = t.pointAt(sb, oA0);
          quads.push({ pts: [[r0.x, r0.y], [r1.x, r1.y], [r2.x, r2.y], [r3.x, r3.y]], color: rowsCols[(r + b) % rowsCols.length] });
          // seat-edge shadow line
          const nDots = Math.max(1, Math.round((sb - sa) / 2.7));
          for (let d = 0; d < nDots; d++) {
            if (rng() < 0.26) continue;
            const ss = sa + ((d + 0.3 + rng() * 0.4) / nDots) * (sb - sa);
            const oo = side * (wallArr[iA] + pad + ((r + 0.5) / rows) * (nextPad - pad));
            const pp = t.pointAt(ss, oo);
            dots.push({ x: pp.x, y: pp.y, r: 0.22 + rng() * 0.11, color: crowd[Math.floor(rng() * crowd.length)] });
          }
        }
        // bright fascia on the front edge, every bay
        const iA = idxAt((sa + sb) * 0.5);
        const front = 1.85;
        const f0 = t.pointAt(sa + 0.15, side * (wallArr[iA] + front));
        const f1 = t.pointAt(sb - 0.15, side * (wallArr[iA] + front));
        quads.push({
          pts: [
            [f0.x, f0.y],
            [t.pointAt(sa + 0.15, side * (wallArr[iA] + front + 0.6)).x, t.pointAt(sa + 0.15, side * (wallArr[iA] + front + 0.6)).y],
            [t.pointAt(sb - 0.15, side * (wallArr[iA] + front + 0.6)).x, t.pointAt(sb - 0.15, side * (wallArr[iA] + front + 0.6)).y],
            [f1.x, f1.y],
          ],
          color: b % 2 === 0 ? accent : '#141B18',
        });
      }
      const first = t.pointAt(s0, side * (wallArr[idxAt(s0)] + 2.1));
      const last = t.pointAt(s1, side * (wallArr[idxAt(s1)] + 2.1));
      this.sceneryZones.push({ side, s0: Math.min(s0, s1) - 2, s1: Math.max(s0, s1) + 2, min: 0, max: 15 });
      return {
        spec, quads, dots,
        bounds: {
          minX: Math.min(first.x, last.x) - 60, maxX: Math.max(first.x, last.x) + 60,
          minY: Math.min(first.y, last.y) - 60, maxY: Math.max(first.y, last.y) + 60,
        },
      };
    };
    this.stands.push(make({ s0: 58, s1: 590, side: -1, depth: 8.8, rows: 5, accent: '#FF5A1F', seed: 11 }));
    this.stands.push(make({ s0: 706, s1: 868, side: -1, depth: 7.8, rows: 4, accent: '#F2E9D8', seed: 21 }));
    this.stands.push(make({ s0: 1128, s1: 1206, side: -1, depth: 6.4, rows: 4, accent: '#5EDDD1', seed: 31 }));
    this.stands.push(make({ s0: 1392, s1: 1516, side: -1, depth: 6.4, rows: 4, accent: '#FFD34E', seed: 41 }));
  }

  _buildPits() {
    const t = this.track;
    const step = t.step;
    const idxAt = (s) => Math.floor(mod(s, t.length) / step) % t.n;
    const wallR = (s) => t.wallOffsetR[idxAt(s)];
    const strip = (s0, s1, offA, offB, ds = 6) => {
      const a = [];
      const b = [];
      const steps = Math.max(2, Math.ceil((s1 - s0) / ds));
      for (let k = 0; k <= steps; k++) {
        const s = s0 + ((s1 - s0) * k) / steps;
        const oa = offA(s);
        const ob = offB(s);
        a.push(t.pointAt(s, oa));
        b.push(t.pointAt(s, ob));
      }
      return { path: bandPath(a.map((p) => [p.x, p.y]), b.map((p) => [p.x, p.y])), a, b };
    };
    // Pit lane proper
    const lane = strip(46, 636, (s) => wallR(s) + 2.2, (s) => wallR(s) + 7.2, 8);
    this.pitLanePath = lane.path;
    this.pitLaneLines = [
      strokeLoop(lane.a.map((p) => [p.x, p.y])),
      strokeLoop(lane.b.map((p) => [p.x, p.y])),
    ];
    // Teams' garages: 16 bays in 8 colours
    this.garages = [];
    const g0 = 92;
    const g1 = 580;
    const bays = 16;
    for (let b = 0; b < bays; b++) {
      const sa = g0 + ((g1 - g0) * b) / bays;
      const sb = g0 + ((g1 - g0) * (b + 1)) / bays;
      const team = DRIVERS[b % DRIVERS.length];
      const q = [];
      const qa = [];
      const ptsArr = [];
      for (const [ss, oo] of [
        [sa + 0.25, wallR(sa) + 9.2], [sa + 0.25, wallR(sa) + 17.6],
        [sb - 0.25, wallR(sb) + 17.6], [sb - 0.25, wallR(sb) + 9.2],
      ]) {
        const p = t.pointAt(ss, oo);
        q.push([p.x, p.y]);
      }
      for (const [ss, oo] of [
        [sa + 2.4, wallR(sa) + 10.6], [sa + 2.4, wallR(sa) + 13.1],
        [sb - 2.4, wallR(sb) + 13.1], [sb - 2.4, wallR(sb) + 10.6],
      ]) {
        const p = t.pointAt(ss, oo);
        qa.push([p.x, p.y]);
      }
      const centre = t.pointAt((sa + sb) / 2, wallR(sa) + 13.4);
      this.garages.push({ pts: q, accent: qa, color: team.color, color2: team.color2, dark: team.dark, code: team.code, sx: centre.x, sy: centre.y, angle: centre.heading });
    }
    // Paddock apron and team trucks behind the garages
    const pad = strip(76, 632, (s) => wallR(s) + 19.2, (s) => wallR(s) + 33, 10);
    this.paddockPath = pad.path;
    this.trucks = [];
    for (let k = 0; k < 12; k++) {
      const s = 104 + k * 41;
      const team = DRIVERS[k % DRIVERS.length];
      const p = t.pointAt(s, wallR(s) + 25.5);
      this.trucks.push({ x: p.x, y: p.y, angle: p.heading, color: team.dark, color2: team.color, len: 10.5, wid: 3.3 });
    }
    this.sceneryZones.push({ side: 1, s0: 28, s1: 650, min: 0, max: 38 });
  }

  _buildMarkers() {
    const t = this.track;
    const step = t.step;
    const idxAt = (s) => Math.floor(mod(s, t.length) / step) % t.n;
    this.markers = [];
    for (const c of t.corners) {
      const i = idxAt(c.sApex);
      const wall = c.outside > 0 ? t.wallOffsetR[i] : t.wallOffsetL[i];
      const sp = t.pointAt(c.sApex, c.outside * (wall - 2.55));
      this.markers.push({ type: 'corner', x: sp.x, y: sp.y, angle: sp.heading, num: String(c.num).padStart(2, '0'), name: c.name });
      const dists = c.heavy ? [150, 100, 50] : [100, 50];
      for (const d of dists) {
        const s = mod(c.sEntry - d, t.length);
        const ii = idxAt(s);
        const w = c.outside > 0 ? t.wallOffsetR[ii] : t.wallOffsetL[ii];
        const p = t.pointAt(s, c.outside * (w - 2.45));
        this.markers.push({ type: 'brake', x: p.x, y: p.y, angle: p.heading, text: String(d), side: c.outside });
      }
    }
    // DRS detection board
    {
      const s = CIRCUIT.drsDetectS - 24;
      const p = t.pointAt(s, -(t.wallOffsetL[idxAt(s)] - 2.6));
      this.markers.push({ type: 'drs', x: p.x, y: p.y, angle: p.heading, text: 'DRS' });
    }
    this.markerBounds = this.markers.reduce((b, m) => ({
      minX: Math.min(b.minX, m.x - 16), maxX: Math.max(b.maxX, m.x + 16),
      minY: Math.min(b.minY, m.y - 16), maxY: Math.max(b.maxY, m.y + 16),
    }), { minX: Infinity, maxX: -Infinity, minY: Infinity, maxY: -Infinity });
  }

  _buildTreesAndPatches() {
    const t = this.track;
    const rng = mulberry32(90210);
    const distToTrack = (x, y) => {
      let best = Infinity;
      let bi = 0;
      for (let i = 0; i < t.n; i += 2) {
        const dx = x - t.px[i], dy = y - t.py[i];
        const d = dx * dx + dy * dy;
        if (d < best) { best = d; bi = i; }
      }
      // refine around nearest
      for (let i = bi - 1; i <= bi + 1; i++) {
        const ii = (i + t.n) % t.n;
        const dx = x - t.px[ii], dy = y - t.py[ii];
        const d = dx * dx + dy * dy;
        if (d < best) { best = d; bi = ii; }
      }
      const dx = x - t.px[bi], dy = y - t.py[bi];
      const along = dx * t.tx[bi] + dy * t.ty[bi];
      const lat = dx * t.nx[bi] + dy * t.ny[bi];
      return { d: Math.hypot(dx, dy), s: mod(bi * t.step + along, t.length), side: lat >= 0 ? 1 : -1, latAbs: Math.abs(lat), bi };
    };
    const blockedByZone = (s, side, latAbs) => this.sceneryZones.some((z) =>
      z.side === side && s >= z.s0 && s <= z.s1 && latAbs >= z.min && latAbs <= z.max + 4);
    const lakeReject = (x, y) => {
      const dx = x - this.lake.cx, dy = y - this.lake.cy;
      return (dx * dx) / ((this.lake.rx + 18) ** 2) + (dy * dy) / ((this.lake.ry + 16) ** 2) < 1;
    };
    const trees = [];
    let attempts = 0;
    while (trees.length < 150 && attempts < 2400) {
      attempts++;
      const x = -90 + rng() * 1170;
      const y = -80 + rng() * 920;
      if (x > 60 && x < 930 && y > 115 && y < 635 && rng() < 0.72) {
        // avoid too many trees inside the central park; keep perimeter lush
      }
      if (lakeReject(x, y)) continue;
      const tt = distToTrack(x, y);
      const wall = tt.bi >= 0 ? (tt.side > 0 ? t.wallOffsetR[tt.bi] : t.wallOffsetL[tt.bi]) : 14;
      if (tt.latAbs < wall + 5.0) continue;
      if (blockedByZone(tt.s, tt.side, tt.latAbs)) continue;
      if (trees.some((tr) => Math.hypot(tr.x - x, tr.y - y) < 8.5)) continue;
      const r = 3.0 + rng() * 2.8;
      const blobs = [];
      for (let b = 0; b < 3; b++) {
        blobs.push({
          dx: (rng() - 0.5) * r * 0.8, dy: (rng() - 0.5) * r * 0.8,
          r: r * (0.55 + rng() * 0.3), tone: rng(),
        });
      }
      trees.push({ x, y, r, blobs, tint: rng() });
    }
    this.trees = trees;
    // grass tufts & lighter patches
    const patches = [];
    for (let k = 0; k < 24; k++) {
      patches.push({ x: rng() * 1000, y: rng() * 760, rx: 35 + rng() * 65, ry: 16 + rng() * 32, rot: rng() * Math.PI, a: 0.025 + rng() * 0.035 });
    }
    this.grassPatches = patches;
    const tufts = [];
    attempts = 0;
    while (tufts.length < 190 && attempts < 2000) {
      attempts++;
      const x = -40 + rng() * 1080, y = -30 + rng() * 820;
      if (lakeReject(x, y)) continue;
      const tt = distToTrack(x, y);
      const wall = tt.side > 0 ? t.wallOffsetR[tt.bi] : t.wallOffsetL[tt.bi];
      if (tt.latAbs < wall + 4.5) continue;
      if (blockedByZone(tt.s, tt.side, tt.latAbs)) continue;
      tufts.push({ x, y, a: rng() * Math.PI, l: 1.0 + rng() * 1.6, tone: rng() });
    }
    this.tufts = tufts;
    this.farFields = [
      { x: 0, y: 0, w: 1000, h: 760 },
    ];
  }

  // ---------------------------------------------------------------------------
  // Camera & views
  // ---------------------------------------------------------------------------

  _updateMenuCamera() {
    const w = this.width, h = this.height;
    const mobile = w < 900;
    const b = this.track.bounds;
    const worldW = b.width + 190;
    const worldH = b.height + 120;
    let cxPx, cyPx, availW, availH;
    if (!mobile) {
      cxPx = w * 0.635; cyPx = h * 0.505;
      availW = w * 0.62; availH = h * 0.80;
    } else {
      cxPx = w * 0.5; cyPx = Math.max(190, h * 0.295);
      availW = w * 0.95; availH = h * 0.36;
    }
    let zoom = Math.min(availW / worldW, availH / worldH);
    zoom = clamp(zoom, 0.25, 1.25);
    const zoomWave = 1 + 0.012 * Math.sin(this.time * 0.22);
    this.camera.zoom = zoom * zoomWave;
    this.camera.x = this.track.cx + Math.sin(this.time * 0.17) * 9;
    this.camera.y = this.track.cy + Math.cos(this.time * 0.13) * 4;
    // world point placed at (cxPx, cyPx) on screen
    this.menuScreen = { cx: cxPx, cy: cyPx };
    this._screenAnchor = { x: cxPx, y: cyPx };
    this.camera.init = true;
  }

  _updateCamera(dt, state) {
    const player = state.race?.player;
    if (!player) return;
    const w = this.width, h = this.height;
    const narrow = w < 560;
    const short = h < 520 && !narrow;
    const speedF = clamp(player.speed / 82, 0, 1);
    // With the world rotating under a header-locked camera, the vertical
    // axis carries all of the forward visibility. Zoom limits are therefore
    // based on viewport height and on keeping enough road visible ahead at
    // 300+ km/h, including on short landscape phone screens.
    let zoomLow, zoomHigh;
    if (narrow) {
      zoomLow = clamp(Math.min(h / 92, w / 84), 3.6, 7.3);
      zoomHigh = clamp(Math.min(h / 135, w / 112), 3.0, 5.4);
    } else if (short) {
      zoomLow = clamp(Math.min(h / 80, w / 125), 3.0, 7.2);
      zoomHigh = clamp(Math.min(h / 130, w / 175), 2.5, 5.2);
    } else {
      zoomLow = clamp(Math.min(h / 92, w / 135), 3.3, 7.2);
      zoomHigh = clamp(Math.min(h / 140, w / 190), 2.6, 5.25);
    }
    let zoomTarget = lerp(zoomLow, zoomHigh, smoothstep(0.08, 0.95, speedF));
    // The car stays in the lower-middle of the screen. At speed it eases a
    // couple of percent lower, giving a subtle look-ahead view without ever
    // pushing the nose away from the top of the screen.
    let anchorTarget = 0.62 + 0.022 * smoothstep(0.18, 0.95, speedF);
    if (state.mode === 'countdown') {
      zoomTarget = zoomLow * 0.94;
      anchorTarget = 0.62;
    } else if (state.mode === 'finished') {
      zoomTarget = zoomLow * 0.88;
      anchorTarget = 0.62;
    }
    const c = this.camera;
    const targetRot = -Math.PI * 0.5 - player.angle;
    if (!c.init) {
      c.zoom = zoomTarget;
      c.anchorFrac = anchorTarget;
      c.rot = targetRot;
      c.rotVel = 0;
      c.init = true;
      c.shake = 0;
      c.kick = 0;
    } else if (dt > 0) {
      const kz = 1 - Math.exp(-dt * 2.3);
      const ka = 1 - Math.exp(-dt * 2.8);
      c.zoom += (zoomTarget - c.zoom) * kz;
      c.anchorFrac += (anchorTarget - c.anchorFrac) * ka;
      // Damped angular spring: the camera accelerates toward the target
      // car-up heading, carries inertia through the corner and settles after
      // the car straightens. The lag is clamped to ~9.7° so the nose never
      // tips far from screen-up, while still visibly easing behind steering.
      const subSteps = Math.min(8, Math.max(1, Math.ceil(dt / 0.008)));
      const h = dt / subSteps;
      for (let i = 0; i < subSteps; i++) {
        const err = wrapAngle(targetRot - c.rot);
        const accel = CAM_ROT_OMEGA * CAM_ROT_OMEGA * err
          - 2 * CAM_ROT_ZETA * CAM_ROT_OMEGA * c.rotVel;
        c.rotVel += accel * h;
        c.rot += c.rotVel * h;
        const lag = wrapAngle(player.angle + c.rot + Math.PI * 0.5);
        if (Math.abs(lag) > CAM_ROT_MAX_LAG) {
          c.rot -= lag - Math.sign(lag) * CAM_ROT_MAX_LAG;
          c.rotVel *= 0.45;
        }
      }
    }
    // The camera centre tracks the car itself; rotation is what lags. The
    // car stays anchored lower-middle while the world swings around it.
    c.x = player.x;
    c.y = player.y;
    // subtle road / kerb / impact shake
    let rumble = 0;
    if (this.settings.cameraShake && state.mode === 'racing') {
      const surface = player.surface || {};
      rumble = (surface.rumble || 0) * clamp(player.speed / 35, 0, 1) * 0.085;
      rumble += clamp(player.wheelspinVisual || 0, 0, 1) * 0.04;
    }
    if (dt > 0) {
      c.shake += (rumble - c.shake) * Math.min(1, dt * 12);
      c.kick *= Math.exp(-dt * 7.5);
      if (c.kick < 0.002) c.kick = 0;
    }
    c.time = this.time;
  }

  _setViewBounds(cam) {
    // Culling bounds must contain the four screen corners after rotation.
    const c = Math.cos(cam.rot);
    const s = Math.sin(cam.rot);
    const z = cam.zoom;
    const corners = [
      [0, 0], [this.width, 0], [this.width, this.height], [0, this.height],
    ];
    let minX = Infinity, maxX = -Infinity, minY = Infinity, maxY = -Infinity;
    for (const [sx, sy] of corners) {
      const lx = (sx - cam.anchorX) / z;
      const ly = (sy - cam.anchorY) / z;
      const wx = cam.x + c * lx + s * ly;
      const wy = cam.y - s * lx + c * ly;
      if (wx < minX) minX = wx;
      if (wx > maxX) maxX = wx;
      if (wy < minY) minY = wy;
      if (wy > maxY) maxY = wy;
    }
    const pad = 6;
    this.view.minX = minX - pad;
    this.view.maxX = maxX + pad;
    this.view.minY = minY - pad;
    this.view.maxY = maxY + pad;
  }

  /** Project a world point into screen pixels for the active rotated camera. */
  _worldToScreen(wx, wy, cam) {
    const dx = wx - cam.x;
    const dy = wy - cam.y;
    const c = Math.cos(cam.rot);
    const s = Math.sin(cam.rot);
    return {
      x: cam.anchorX + (dx * c - dy * s) * cam.zoom,
      y: cam.anchorY + (dx * s + dy * c) * cam.zoom,
    };
  }

  _inView(x, y, margin = 0) {
    return x >= this.view.minX - margin && x <= this.view.maxX + margin
      && y >= this.view.minY - margin && y <= this.view.maxY + margin;
  }

  _viewIntersects(minX, minY, maxX, maxY) {
    return maxX >= this.view.minX && minX <= this.view.maxX && maxY >= this.view.minY && minY <= this.view.maxY;
  }

  // ---------------------------------------------------------------------------
  // World drawing
  // ---------------------------------------------------------------------------

  _drawTerrain(ctx, time) {
    const v = this.view;
    // Base grass, gradient wash
    const grad = ctx.createLinearGradient(v.minX, v.minY, v.maxX, v.maxY);
    grad.addColorStop(0, '#1B2E25');
    grad.addColorStop(0.45, '#1D3228');
    grad.addColorStop(1, '#17281F');
    ctx.fillStyle = grad;
    ctx.fillRect(v.minX - 40, v.minY - 40, v.maxX - v.minX + 80, v.maxY - v.minY + 80);

    // soft mown stripes
    ctx.save();
    ctx.beginPath();
    ctx.rect(v.minX, v.minY, v.maxX - v.minX, v.maxY - v.minY);
    ctx.clip();
    ctx.translate(500, 380);
    ctx.rotate(-0.22);
    ctx.fillStyle = 'rgba(255,255,255,0.018)';
    for (let k = -16; k <= 16; k += 2) ctx.fillRect(k * 46, -1000, 46, 2000);
    ctx.restore();

    for (const p of this.grassPatches) {
      if (!this._inView(p.x, p.y, 90)) continue;
      ctx.save();
      ctx.translate(p.x, p.y);
      ctx.rotate(p.rot);
      ctx.fillStyle = `rgba(167, 190, 126, ${p.a})`;
      ctx.beginPath();
      ctx.ellipse(0, 0, p.rx, p.ry, 0, 0, Math.PI * 2);
      ctx.fill();
      ctx.restore();
    }

    // Lake basin + sand rim
    if (this._inView(this.lake.cx, this.lake.cy, 220)) {
      ctx.save();
      ctx.fillStyle = '#C5B28A';
      ctx.fill(this.lakePath);
      ctx.lineWidth = 5.2;
      ctx.strokeStyle = '#B7A37B';
      ctx.stroke(this.lakePath);
      ctx.fillStyle = '#194750';
      ctx.fill(this.lakePath);
      // clipped ripples & reflections
      ctx.clip(this.lakePath);
      const g2 = ctx.createLinearGradient(this.lake.cx - 150, this.lake.cy - 70, this.lake.cx + 130, this.lake.cy + 70);
      g2.addColorStop(0, 'rgba(83, 177, 180, 0.34)');
      g2.addColorStop(0.45, 'rgba(23, 73, 82, 0)');
      g2.addColorStop(1, 'rgba(6, 26, 32, 0.38)');
      ctx.fillStyle = g2;
      ctx.fillRect(this.lake.cx - 200, this.lake.cy - 100, 400, 200);
      ctx.lineWidth = 0.7;
      for (let k = 0; k < 5; k++) {
        const yy = this.lake.cy - 38 + k * 19 + Math.sin(time * 0.25 + k) * 1.3;
        ctx.strokeStyle = `rgba(188, 229, 220, ${0.12 + 0.05 * Math.sin(time * 0.6 + k)})`;
        ctx.beginPath();
        ctx.ellipse(this.lake.cx + 25 - k * 12, yy, 110 - k * 10, 6 + k * 1.2, 0.05, 0, Math.PI * 2);
        ctx.stroke();
      }
      // little sail boat
      ctx.save();
      ctx.translate(this.lake.cx - 42 + Math.sin(time * 0.36) * 10, this.lake.cy - 4);
      ctx.rotate(0.35);
      ctx.fillStyle = '#F3EDDF';
      ctx.beginPath();
      ctx.moveTo(-4.6, 0); ctx.lineTo(4.6, 0); ctx.lineTo(2.2, 2.2); ctx.lineTo(-3.2, 2.2); ctx.closePath(); ctx.fill();
      ctx.fillStyle = '#FF5A1F';
      ctx.beginPath(); ctx.moveTo(0, -1); ctx.lineTo(0, -8); ctx.lineTo(4.5, -2); ctx.closePath(); ctx.fill();
      ctx.restore();
      ctx.restore();
      // wooden jetty
      ctx.save();
      ctx.translate(this.lake.cx + 135, this.lake.cy + 38);
      ctx.rotate(-0.15);
      ctx.fillStyle = '#9C8965';
      ctx.fillRect(0, -1.3, 34, 2.6);
      ctx.fillStyle = 'rgba(20,26,22,0.3)';
      for (let x = 2; x < 34; x += 4) ctx.fillRect(x, -1.3, 0.5, 2.6);
      ctx.restore();
    }

    // Ground typography in the infield
    ctx.save();
    ctx.translate(478, 247);
    ctx.rotate(-0.035);
    ctx.scale(1.24, 0.84);
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.font = 'italic 900 60px "Barlow Condensed", "Arial Narrow", sans-serif';
    ctx.fillStyle = 'rgba(243, 237, 223, 0.18)';
    ctx.fillText('AURORA', 0, 0);
    ctx.lineWidth = 0.45;
    ctx.strokeStyle = 'rgba(243, 237, 223, 0.12)';
    ctx.strokeText('AURORA', 0, 0);
    ctx.font = '600 7px "JetBrains Mono", monospace';
    ctx.fillStyle = 'rgba(243, 237, 223, 0.34)';
    ctx.fillText('C I R C U I T   ·   2 . 3 5  K M', 0, 37);
    ctx.restore();

    // Outer poster-like lettering
    ctx.save();
    ctx.translate(485, 715);
    ctx.rotate(-0.02);
    ctx.scale(1.55, 0.85);
    ctx.textAlign = 'center';
    ctx.font = 'italic 900 54px "Barlow Condensed", "Arial Narrow", sans-serif';
    ctx.fillStyle = 'rgba(243, 237, 223, 0.07)';
    ctx.fillText('READ THE AIR. OWN THE APEX.', 0, 0);
    ctx.restore();

    // Tufts
    ctx.lineWidth = 0.32;
    for (const tf of this.tufts) {
      if (!this._inView(tf.x, tf.y, 3)) continue;
      ctx.strokeStyle = tf.tone > 0.5 ? 'rgba(101, 135, 92, 0.34)' : 'rgba(188, 199, 143, 0.22)';
      ctx.beginPath();
      ctx.moveTo(tf.x, tf.y);
      ctx.lineTo(tf.x + Math.cos(tf.a) * tf.l, tf.y + Math.sin(tf.a) * tf.l);
      ctx.stroke();
    }
  }

  _drawPitComplex(ctx) {
    // paddock apron
    ctx.fillStyle = '#222E29';
    const padOk = this._viewIntersects(100, 120, 760, 250);
    if (padOk) {
      ctx.fill(this.paddockPath);
      ctx.fillStyle = '#34453D';
      ctx.fill(this.pitLanePath);
      ctx.save();
      ctx.strokeStyle = 'rgba(242, 236, 222, 0.58)';
      ctx.lineWidth = 0.28;
      for (const line of this.pitLaneLines) ctx.stroke(line);
      ctx.restore();
      // Dashed centre line through the pit lane
      ctx.save();
      ctx.strokeStyle = 'rgba(243,237,223,0.28)';
      ctx.lineWidth = 0.18;
      ctx.setLineDash([2.2, 2.6]);
      ctx.beginPath();
      const t = this.track;
      for (let s = 88; s <= 682; s += 6) {
        const ii = Math.floor(mod(s, t.length) / t.step) % t.n;
        const p = t.pointAt(s, t.wallOffsetR[ii] + 4.7);
        if (s === 88) ctx.moveTo(p.x, p.y); else ctx.lineTo(p.x, p.y);
      }
      ctx.stroke();
      ctx.restore();
      // trucks
      for (const tr of this.trucks) {
        if (!this._inView(tr.x, tr.y, 20)) continue;
        ctx.save();
        ctx.translate(tr.x, tr.y);
        ctx.rotate(tr.angle);
        ctx.fillStyle = 'rgba(0,0,0,0.28)';
        roundRect(ctx, -tr.len * 0.5 + 0.7, -tr.wid * 0.5 + 1.0, tr.len, tr.wid, 0.8);
        ctx.fill();
        ctx.fillStyle = tr.color;
        roundRect(ctx, -tr.len * 0.5, -tr.wid * 0.5, tr.len, tr.wid, 0.7);
        ctx.fill();
        ctx.fillStyle = tr.color2;
        ctx.fillRect(-tr.len * 0.5 + 1.4, -0.35, tr.len * 0.48, 0.7);
        ctx.fillStyle = 'rgba(243,237,223,0.7)';
        ctx.fillRect(tr.len * 0.5 - 2.6, -tr.wid * 0.5 + 0.35, 2.0, tr.wid - 0.7);
        ctx.restore();
      }
      // garages
      for (const g of this.garages) {
        if (!this._inView(g.sx, g.sy, 28)) continue;
        ctx.save();
        ctx.fillStyle = 'rgba(0,0,0,0.32)';
        ctx.beginPath();
        ctx.moveTo(g.pts[0][0] + 0.6, g.pts[0][1] + 0.9);
        for (let i = 1; i < g.pts.length; i++) ctx.lineTo(g.pts[i][0] + 0.6, g.pts[i][1] + 0.9);
        ctx.closePath(); ctx.fill();
        ctx.fillStyle = g.dark;
        ctx.beginPath(); ctx.moveTo(g.pts[0][0], g.pts[0][1]);
        for (let i = 1; i < g.pts.length; i++) ctx.lineTo(g.pts[i][0], g.pts[i][1]);
        ctx.closePath(); ctx.fill();
        ctx.fillStyle = g.color;
        ctx.beginPath();
        const cx = g.pts.reduce((a, p) => a + p[0], 0) / 4;
        const cy = g.pts.reduce((a, p) => a + p[1], 0) / 4;
        for (let i = 0; i < 4; i++) {
          const x = lerp(g.pts[i][0], cx, 0.16), y = lerp(g.pts[i][1], cy, 0.16);
          if (i === 0) ctx.moveTo(x, y); else ctx.lineTo(x, y);
        }
        ctx.closePath(); ctx.fill();
        ctx.fillStyle = g.color2;
        ctx.beginPath(); ctx.moveTo(g.accent[0][0], g.accent[0][1]);
        for (let i = 1; i < g.accent.length; i++) ctx.lineTo(g.accent[i][0], g.accent[i][1]);
        ctx.closePath(); ctx.fill();
        ctx.strokeStyle = 'rgba(10,14,13,0.65)';
        ctx.lineWidth = 0.28;
        ctx.beginPath(); ctx.moveTo(g.pts[0][0], g.pts[0][1]);
        for (let i = 1; i < g.pts.length; i++) ctx.lineTo(g.pts[i][0], g.pts[i][1]);
        ctx.closePath(); ctx.stroke();
        // tiny roof vents
        ctx.fillStyle = 'rgba(12,16,15,0.35)';
        ctx.beginPath(); ctx.arc(lerp(g.sx, cx, 0.15), lerp(g.sy, cy, 0.15), 0.7, 0, Math.PI * 2); ctx.fill();
        ctx.restore();
      }
    }
  }

  _drawStands(ctx) {
    for (const st of this.stands) {
      if (!this._viewIntersects(st.bounds.minX, st.bounds.minY, st.bounds.maxX, st.bounds.maxY)) continue;
      for (const q of st.quads) {
        if (!this._inView((q.pts[0][0] + q.pts[2][0]) * 0.5, (q.pts[0][1] + q.pts[2][1]) * 0.5, 16)) continue;
        ctx.fillStyle = q.color;
        ctx.beginPath();
        ctx.moveTo(q.pts[0][0], q.pts[0][1]);
        for (let i = 1; i < q.pts.length; i++) ctx.lineTo(q.pts[i][0], q.pts[i][1]);
        ctx.closePath();
        ctx.fill();
      }
      for (const d of st.dots) {
        if (!this._inView(d.x, d.y, 2)) continue;
        ctx.fillStyle = d.color;
        ctx.beginPath();
        ctx.arc(d.x, d.y, d.r, 0, Math.PI * 2);
        ctx.fill();
      }
    }
  }

  _drawTrack(ctx, time, state) {
    const t = this.track;
    // runoff apron
    ctx.fillStyle = '#364640';
    ctx.fill(this.runoffLPath);
    ctx.fill(this.runoffRPath);
    // subtle outer contour
    ctx.save();
    ctx.strokeStyle = 'rgba(243,237,223,0.16)';
    ctx.lineWidth = 0.22;
    ctx.stroke(this.wallLPath);
    ctx.stroke(this.wallRPath);
    ctx.restore();
    // gravel traps
    ctx.fillStyle = COLORS.gravel;
    ctx.fill(this.gravelLPath);
    ctx.fill(this.gravelRPath);
    ctx.save();
    ctx.strokeStyle = 'rgba(92, 72, 43, 0.28)';
    ctx.lineWidth = 0.27;
    ctx.setLineDash([0.9, 2.2]);
    ctx.stroke(this.gravelLPath);
    ctx.stroke(this.gravelRPath);
    ctx.restore();

    // asphalt
    ctx.fillStyle = '#242B2A';
    ctx.fill(this.roadPath);
    // soft road crown highlight
    ctx.save();
    ctx.strokeStyle = 'rgba(255,255,255,0.035)';
    ctx.lineWidth = 3.4;
    ctx.stroke(this.centerLinePath);
    ctx.restore();
    // rubbered-in groove
    ctx.save();
    ctx.strokeStyle = 'rgba(6,9,9,0.13)';
    ctx.lineWidth = 2.7;
    ctx.stroke(this.racingPath);
    ctx.restore();

    // kerbs, then white track-limit lines
    ctx.fillStyle = '#E94332';
    ctx.fill(this.kerbRed);
    ctx.fillStyle = '#EFE9DC';
    ctx.fill(this.kerbCream);
    ctx.save();
    ctx.strokeStyle = '#E9E3D6';
    ctx.lineWidth = 0.25;
    ctx.stroke(this.edgeLineLPath);
    ctx.stroke(this.edgeLineRPath);
    ctx.restore();

    // start/finish checker
    ctx.fillStyle = '#ECE6D8';
    ctx.fill(this.startLight);
    ctx.fillStyle = '#131817';
    ctx.fill(this.startDark);

    // grid boxes
    ctx.save();
    ctx.strokeStyle = 'rgba(243,237,223,0.48)';
    ctx.lineWidth = 0.12;
    for (const g of this.gridSlots) {
      if (!this._inView(t.pointAt(g.s, g.offset).x, t.pointAt(g.s, g.offset).y, 12)) continue;
      const p = t.pointAt(g.s, g.offset);
      ctx.save();
      ctx.translate(p.x, p.y);
      ctx.rotate(p.heading);
      ctx.beginPath();
      ctx.moveTo(-1.8, -1.25); ctx.lineTo(-1.8, -0.85);
      ctx.moveTo(-1.8, 1.25); ctx.lineTo(-1.8, 0.85);
      ctx.moveTo(-1.8, -1.05); ctx.lineTo(1.1, -1.05);
      ctx.moveTo(-1.8, 0.9); ctx.lineTo(1.1, 0.9);
      ctx.moveTo(1.1, -1.05); ctx.lineTo(1.25, -0.9);
      ctx.moveTo(1.1, 0.9); ctx.lineTo(1.25, 0.74);
      ctx.stroke();
      ctx.fillStyle = 'rgba(243,237,223,0.42)';
      ctx.font = '700 1.1px "Barlow Condensed", sans-serif';
      ctx.textAlign = 'center';
      ctx.fillText(String(g.num), -0.2, 0.45);
      ctx.restore();
    }
    ctx.restore();

    // DRS zone & detection graphics
    this._drawAcrossLine(ctx, CIRCUIT.drsDetectS, '#D9FF57', 0.32, 0.86);
    this._drawAcrossLine(ctx, CIRCUIT.drsStartS + 26, 'rgba(217,255,87,0.42)', 0.18, 0.55);
    this._drawAcrossLine(ctx, CIRCUIT.drsEndS, 'rgba(217,255,87,0.42)', 0.18, 0.55);
    ctx.save();
    ctx.fillStyle = 'rgba(243,237,223,0.16)';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.font = 'italic 900 4.2px "Barlow Condensed", sans-serif';
    for (const s of [135, 310]) {
      const p = t.pointAt(s, 0);
      if (!this._inView(p.x, p.y, 14)) continue;
      ctx.save();
      ctx.translate(p.x, p.y);
      ctx.rotate(p.heading);
      ctx.scale(1.9, 0.9);
      ctx.fillText('DRS', 0, 0);
      ctx.restore();
    }
    ctx.fillStyle = 'rgba(217,255,87,0.28)';
    ctx.font = '700 1.2px "JetBrains Mono", monospace';
    for (const [s, txt] of [[CIRCUIT.drsDetectS + 8, 'DETECTION'], [CIRCUIT.drsStartS + 32, 'DRS ZONE'], [CIRCUIT.drsEndS + 10, 'END']]) {
      const p = t.pointAt(s, -t.halfWidthAt(s) + 1.1);
      if (!this._inView(p.x, p.y, 10)) continue;
      ctx.save(); ctx.translate(p.x, p.y); ctx.rotate(p.heading); ctx.textAlign = 'left'; ctx.fillText(txt, 0, 0); ctx.restore();
    }
    ctx.restore();

    // pit complex and grandstands (drawn under barriers)
    this._drawPitComplex(ctx);
    this._drawStands(ctx);

    // guard rails
    ctx.save();
    ctx.lineCap = 'round';
    ctx.strokeStyle = 'rgba(6,9,9,0.55)';
    ctx.lineWidth = 1.6;
    ctx.stroke(this.wallLPath);
    ctx.stroke(this.wallRPath);
    ctx.strokeStyle = '#D9D4C7';
    ctx.lineWidth = 0.72;
    ctx.stroke(this.wallLPath);
    ctx.stroke(this.wallRPath);
    ctx.strokeStyle = '#EA4B39';
    ctx.setLineDash([4.4, 4.4]);
    ctx.stroke(this.wallLPath);
    ctx.stroke(this.wallRPath);
    ctx.restore();

    // optional racing assistance line
    if (this.settings.racingLine) {
      ctx.save();
      ctx.strokeStyle = 'rgba(150, 241, 233, 0.42)';
      ctx.lineWidth = 0.24;
      ctx.setLineDash([1.6, 1.5]);
      ctx.stroke(this.racingPath);
      ctx.setLineDash([]);
      ctx.strokeStyle = 'rgba(255, 129, 72, 0.72)';
      ctx.lineWidth = 0.36;
      ctx.stroke(this.brakeGuide);
      ctx.restore();
    }

    // organic tree crowns
    for (const tr of this.trees) {
      if (!this._inView(tr.x, tr.y, 18)) continue;
      ctx.save();
      ctx.translate(tr.x, tr.y);
      ctx.fillStyle = 'rgba(0,0,0,0.23)';
      ctx.beginPath(); ctx.ellipse(2.0, 2.8, tr.r * 1.08, tr.r * 0.94, 0, 0, Math.PI * 2); ctx.fill();
      for (const b of tr.blobs) {
        const col = b.tone > 0.58 ? '#274535' : b.tone > 0.25 ? '#203C2E' : '#1B3328';
        ctx.fillStyle = col;
        ctx.beginPath(); ctx.arc(b.dx, b.dy, b.r, 0, Math.PI * 2); ctx.fill();
      }
      ctx.fillStyle = 'rgba(115, 153, 104, 0.22)';
      ctx.beginPath(); ctx.arc(-tr.r * 0.28, -tr.r * 0.34, tr.r * 0.48, 0, Math.PI * 2); ctx.fill();
      ctx.restore();
    }

    // brake boards and corner plaques
    for (const m of this.markers) {
      if (!this._inView(m.x, m.y, 16)) continue;
      ctx.save();
      ctx.translate(m.x, m.y);
      ctx.rotate(m.angle);
      if (m.type === 'brake') {
        ctx.fillStyle = 'rgba(0,0,0,0.4)';
        roundRect(ctx, -2.55, -1.08 + 0.22, 5.1, 2.16, 0.25);
        ctx.fill();
        ctx.fillStyle = '#F3EDDF';
        roundRect(ctx, -2.5, -1.05, 5.0, 2.1, 0.25);
        ctx.fill();
        ctx.fillStyle = '#FF5A1F';
        roundRect(ctx, -2.5, -1.05, 1.25, 2.1, 0.25);
        ctx.fill();
        ctx.fillStyle = '#0D1110';
        ctx.font = '800 1.55px "Barlow Condensed", sans-serif';
        ctx.textAlign = 'center';
        ctx.textBaseline = 'middle';
        ctx.fillText(m.text, 0.35, 0.06);
      } else if (m.type === 'corner') {
        ctx.fillStyle = 'rgba(8,11,10,0.88)';
        roundRect(ctx, -3.2, -2.15, 6.4, 4.3, 0.5);
        ctx.fill();
        ctx.strokeStyle = 'rgba(243,237,223,0.22)';
        ctx.lineWidth = 0.14;
        ctx.stroke();
        ctx.fillStyle = '#FF5A1F';
        ctx.fillRect(-3.0, -2.0, 0.42, 4.0);
        ctx.fillStyle = '#F3EDDF';
        ctx.font = '800 2.9px "Barlow Condensed", sans-serif';
        ctx.textAlign = 'center';
        ctx.textBaseline = 'middle';
        ctx.fillText(m.num, 0, -0.2);
        ctx.fillStyle = 'rgba(243,237,223,0.62)';
        ctx.font = '600 0.78px "JetBrains Mono", monospace';
        ctx.fillText(m.name, 0, 1.45);
      } else if (m.type === 'drs') {
        ctx.fillStyle = 'rgba(8,11,10,0.92)';
        roundRect(ctx, -2.8, -1.1, 5.6, 2.2, 0.3);
        ctx.fill();
        ctx.fillStyle = '#D9FF57';
        roundRect(ctx, -2.8, -1.1, 1.3, 2.2, 0.3);
        ctx.fill();
        ctx.fillStyle = '#0D1110';
        ctx.font = '800 1.45px "Barlow Condensed", sans-serif';
        ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
        ctx.fillText('DRS', 0.65, 0.05);
      }
      ctx.restore();
    }
    void time;
    void state;
  }

  _drawAcrossLine(ctx, s, color, width, fraction = 1) {
    const t = this.track;
    const hw = t.halfWidthAt(s) * fraction;
    const a = t.pointAt(s, -hw);
    const b = t.pointAt(s, hw);
    ctx.save();
    ctx.strokeStyle = color;
    ctx.lineWidth = width;
    ctx.beginPath();
    ctx.moveTo(a.x, a.y);
    ctx.lineTo(b.x, b.y);
    ctx.stroke();
    ctx.restore();
  }

  _drawGantry(ctx, state) {
    const t = this.track;
    const p = t.pointAt(0, 0);
    if (!this._inView(p.x, p.y, 22)) return;
    const span = t.halfWidthAt(0) + 4.7;
    ctx.save();
    ctx.translate(p.x, p.y);
    ctx.rotate(p.heading);
    // drop shadow
    ctx.fillStyle = 'rgba(0,0,0,0.34)';
    ctx.fillRect(-1.15, -span + 1.1, 3.1, span * 2);
    // main truss
    ctx.fillStyle = '#0D1211';
    roundRect(ctx, -1.5, -span, 3.0, span * 2, 0.4);
    ctx.fill();
    ctx.strokeStyle = 'rgba(243,237,223,0.26)';
    ctx.lineWidth = 0.16;
    ctx.stroke();
    // hazard stripes at both ends
    ctx.fillStyle = '#FF5A1F';
    ctx.fillRect(-1.48, -span + 0.2, 2.96, 1.3);
    ctx.fillRect(-1.48, span - 1.5, 2.96, 1.3);
    // lettering along the bridge
    ctx.save();
    ctx.rotate(Math.PI / 2);
    ctx.fillStyle = '#F3EDDF';
    ctx.font = 'italic 900 1.72px "Barlow Condensed", sans-serif';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText('F O R M U L A', 0, 0);
    ctx.restore();
    // start lights: five small pairs on the bridge
    const lights = state.mode === 'countdown' ? (state.countdownLights || 0) : 0;
    for (let k = 0; k < 5; k++) {
      const ly = -6.4 + k * 3.2;
      for (const lx of [-0.7, 0.7]) {
        const on = lights > k && state.mode === 'countdown';
        ctx.fillStyle = on ? '#FF3B2D' : 'rgba(255,59,45,0.16)';
        if (on) {
          ctx.beginPath(); ctx.arc(lx, ly, 1.0, 0, Math.PI * 2); ctx.fillStyle = 'rgba(255,59,45,0.18)'; ctx.fill();
        }
        ctx.beginPath(); ctx.arc(lx, ly, 0.48, 0, Math.PI * 2);
        ctx.fillStyle = on ? '#FF4A39' : '#2D1715';
        ctx.fill();
      }
    }
    ctx.restore();
  }

  // ---------------------------------------------------------------------------
  // Cars
  // ---------------------------------------------------------------------------

  _drawCar(ctx, car, time) {
    const isPlayer = car.isPlayer;
    const col = car.color;
    const col2 = car.color2;
    const dark = car.dark;
    ctx.save();
    ctx.translate(car.x, car.y);
    ctx.rotate(car.angle);

    // Slipstream speed streaks around a car in the tow
    const slip = clamp(car.slipstream || 0, 0, 1);
    if (slip > 0.12) {
      ctx.save();
      ctx.strokeStyle = 'rgba(243, 237, 223, 0.6)';
      ctx.lineCap = 'round';
      for (let k = 0; k < 5; k++) {
        const phase = mod(time * 24 + k * 2.2 + (car.gridIndex || 0) * 0.9, 8.5);
        const alpha = Math.sin((phase / 8.5) * Math.PI) * slip * 0.45;
        ctx.globalAlpha = alpha;
        ctx.lineWidth = 0.075;
        const yy = (k % 2 === 0 ? 1 : -1) * (1.22 + (k % 3) * 0.18);
        ctx.beginPath();
        ctx.moveTo(-4.2 + phase, yy);
        ctx.lineTo(-1.9 + phase, yy);
        ctx.stroke();
      }
      ctx.restore();
    }

    // ground shadow (rotated with car; subtle)
    ctx.fillStyle = 'rgba(0, 0, 0, 0.32)';
    ctx.beginPath();
    ctx.ellipse(0.35, 0.55, 3.05, 1.16, 0, 0, Math.PI * 2);
    ctx.fill();

    // Player halo ring on the road
    if (isPlayer) {
      ctx.save();
      ctx.strokeStyle = 'rgba(255, 106, 44, 0.82)';
      ctx.lineWidth = 0.16;
      ctx.setLineDash([1.55, 0.8]);
      ctx.beginPath();
      ctx.ellipse(0, 0, 3.55, 2.25, 0, 0, Math.PI * 2);
      ctx.stroke();
      ctx.restore();
    }

    ctx.scale(1.15, 1.15);
    const isOpen = !!car.drsOpen;
    const brake = clamp(car.brake || 0, 0, 1);
    const r = 0.12;

    // --- Tyres ---
    ctx.fillStyle = '#0C0F10';
    for (const sy of [-1, 1]) {
      roundRect(ctx, -2.26, sy * 0.96 - (sy > 0 ? 0.44 : 0) + (sy > 0 ? 0 : 0), 1.08, 0.44, 0.14);
      ctx.fill();
    }
    // proper symmetric rear tyres (drawn explicitly)
    ctx.fillStyle = '#0B0E0F';
    roundRect(ctx, -2.27, -1.0, 1.1, 0.46, 0.14); ctx.fill();
    roundRect(ctx, -2.27, 0.54, 1.1, 0.46, 0.14); ctx.fill();
    ctx.strokeStyle = 'rgba(255,255,255,0.07)';
    ctx.lineWidth = 0.05;
    ctx.beginPath();
    ctx.moveTo(-2.15, -0.77); ctx.lineTo(-1.3, -0.77);
    ctx.moveTo(-2.15, 0.77); ctx.lineTo(-1.3, 0.77);
    ctx.stroke();

    // Front wheels steer visually
    for (const sy of [-1, 1]) {
      ctx.save();
      ctx.translate(1.55, sy * 0.93);
      ctx.rotate((car.steerVis || 0) * 0.38);
      ctx.fillStyle = '#0B0E0F';
      roundRect(ctx, -0.5, -0.23, 1.02, 0.46, 0.14);
      ctx.fill();
      ctx.strokeStyle = 'rgba(255,255,255,0.08)';
      ctx.lineWidth = 0.05;
      ctx.beginPath(); ctx.moveTo(-0.38, 0); ctx.lineTo(0.38, 0); ctx.stroke();
      ctx.restore();
    }

    // --- Floor & diffuser ---
    ctx.fillStyle = '#101416';
    ctx.beginPath();
    ctx.moveTo(-2.78, -0.5);
    ctx.lineTo(-2.18, -0.86);
    ctx.lineTo(1.12, -0.82);
    ctx.lineTo(1.62, -0.5);
    ctx.lineTo(1.62, 0.5);
    ctx.lineTo(1.12, 0.82);
    ctx.lineTo(-2.18, 0.86);
    ctx.lineTo(-2.78, 0.5);
    ctx.closePath();
    ctx.fill();
    ctx.strokeStyle = 'rgba(255,255,255,0.08)';
    ctx.lineWidth = 0.05;
    ctx.beginPath();
    for (let k = -0.35; k <= 0.35; k += 0.18) { ctx.moveTo(-2.72, k); ctx.lineTo(-2.34, k); }
    ctx.stroke();

    // --- Rear wing ---
    const wingY = 1.0;
    if (isOpen) {
      // Two separated elements with a bright active-aero accent
      ctx.fillStyle = dark;
      roundRect(ctx, -2.78, -1.08, 0.55, 0.16, 0.05); ctx.fill();
      roundRect(ctx, -2.78, 0.92, 0.55, 0.16, 0.05); ctx.fill();
      ctx.strokeStyle = '#D9FF57';
      ctx.lineWidth = 0.08;
      ctx.beginPath(); ctx.moveTo(-2.78, -0.84); ctx.lineTo(-2.78, 0.84); ctx.stroke();
      ctx.fillStyle = col;
      roundRect(ctx, -2.64, -0.92, 0.2, 1.84, 0.07); ctx.fill();
      roundRect(ctx, -2.38, -0.92, 0.19, 1.84, 0.07); ctx.fill();
      ctx.fillStyle = '#D9FF57';
      ctx.fillRect(-2.665, -0.66, 0.05, 1.32);
      ctx.fillStyle = 'rgba(217,255,87,0.24)';
      roundRect(ctx, -2.88, -0.9, 0.16, 1.8, 0.1); ctx.fill();
    } else {
      ctx.fillStyle = dark;
      roundRect(ctx, -2.81, -1.08, 0.58, 0.16, 0.05); ctx.fill();
      roundRect(ctx, -2.81, 0.92, 0.58, 0.16, 0.05); ctx.fill();
      ctx.fillStyle = col;
      roundRect(ctx, -2.7, -0.95, 0.38, 1.9, 0.1);
      ctx.fill();
      ctx.fillStyle = col2;
      ctx.fillRect(-2.69, -0.17, 0.36, 0.34);
      ctx.strokeStyle = 'rgba(255,255,255,0.2)';
      ctx.lineWidth = 0.045;
      ctx.stroke();
    }
    ctx.fillStyle = col2;
    ctx.fillRect(-2.78, -1.07, 0.1, 0.25);
    ctx.fillRect(-2.78, 0.82, 0.1, 0.25);

    // --- Sidepods ---
    for (const sy of [-1, 1]) {
      ctx.fillStyle = col;
      ctx.beginPath();
      ctx.moveTo(-1.45, sy * 0.25);
      ctx.quadraticCurveTo(-0.88, sy * 0.42, -0.25, sy * 0.83);
      ctx.quadraticCurveTo(0.35, sy * 0.85, 0.95, sy * 0.38);
      ctx.lineTo(0.92, sy * 0.16);
      ctx.quadraticCurveTo(0.12, sy * 0.35, -0.52, sy * 0.38);
      ctx.quadraticCurveTo(-1.02, sy * 0.35, -1.45, sy * 0.25);
      ctx.closePath();
      ctx.fill();
      ctx.strokeStyle = 'rgba(255,255,255,0.18)';
      ctx.lineWidth = 0.045;
      ctx.stroke();
      // livery accent along the pod
      ctx.strokeStyle = col2;
      ctx.lineWidth = 0.11;
      ctx.beginPath();
      ctx.moveTo(-1.17, sy * 0.46);
      ctx.quadraticCurveTo(-0.42, sy * 0.64, 0.12, sy * 0.69);
      ctx.quadraticCurveTo(0.6, sy * 0.62, 0.86, sy * 0.42);
      ctx.stroke();
      // radiator inlet
      ctx.fillStyle = dark;
      ctx.beginPath();
      ctx.ellipse(0.66, sy * 0.49, 0.16, 0.2, -0.28 * sy, 0, Math.PI * 2);
      ctx.fill();
    }

    // --- Engine cover / spine ---
    ctx.fillStyle = col;
    ctx.beginPath();
    ctx.moveTo(-2.22, 0);
    ctx.quadraticCurveTo(-1.66, -0.42, -0.95, -0.36);
    ctx.lineTo(0.15, -0.31);
    ctx.quadraticCurveTo(0.55, -0.27, 0.95, -0.16);
    ctx.lineTo(1.25, -0.095);
    ctx.lineTo(1.25, 0.095);
    ctx.lineTo(0.95, 0.16);
    ctx.quadraticCurveTo(0.55, 0.27, 0.15, 0.31);
    ctx.lineTo(-0.95, 0.36);
    ctx.quadraticCurveTo(-1.66, 0.42, -2.22, 0);
    ctx.closePath();
    ctx.fill();
    ctx.strokeStyle = 'rgba(255,255,255,0.14)';
    ctx.lineWidth = 0.04;
    ctx.stroke();
    ctx.fillStyle = col2;
    ctx.beginPath();
    ctx.moveTo(-2.06, -0.07);
    ctx.lineTo(-1.2, -0.16);
    ctx.lineTo(0.16, -0.11);
    ctx.lineTo(0.56, -0.05);
    ctx.lineTo(0.56, 0.05);
    ctx.lineTo(0.16, 0.11);
    ctx.lineTo(-1.2, 0.16);
    ctx.lineTo(-2.06, 0.07);
    ctx.closePath();
    ctx.fill();

    // --- Nose cone ---
    ctx.fillStyle = col;
    ctx.beginPath();
    ctx.moveTo(0.86, -0.28);
    ctx.quadraticCurveTo(1.7, -0.17, 2.78, -0.055);
    ctx.lineTo(2.82, 0);
    ctx.lineTo(2.78, 0.055);
    ctx.quadraticCurveTo(1.7, 0.17, 0.86, 0.28);
    ctx.closePath();
    ctx.fill();
    ctx.strokeStyle = 'rgba(255,255,255,0.2)';
    ctx.lineWidth = 0.04;
    ctx.stroke();
    ctx.fillStyle = col2;
    ctx.beginPath();
    ctx.moveTo(2.22, -0.09); ctx.lineTo(2.8, -0.05); ctx.lineTo(2.8, 0.05); ctx.lineTo(2.22, 0.09); ctx.closePath(); ctx.fill();

    // --- Cockpit & halo ---
    ctx.fillStyle = '#0D1112';
    ctx.beginPath();
    ctx.ellipse(0.28, 0, 0.55, 0.31, 0, 0, Math.PI * 2);
    ctx.fill();
    ctx.strokeStyle = '#262D2D';
    ctx.lineWidth = 0.12;
    ctx.beginPath();
    ctx.arc(0.28, 0, 0.43, -Math.PI * 0.95, -Math.PI * 0.05);
    ctx.stroke();
    ctx.strokeStyle = 'rgba(255,255,255,0.14)';
    ctx.lineWidth = 0.035;
    ctx.stroke();
    // driver helmet
    ctx.fillStyle = col2;
    ctx.beginPath();
    ctx.arc(0.22, 0, 0.185, 0, Math.PI * 2);
    ctx.fill();
    ctx.fillStyle = 'rgba(10,14,15,0.82)';
    ctx.beginPath();
    ctx.ellipse(0.31, 0, 0.105, 0.155, 0.05, 0, Math.PI * 2);
    ctx.fill();

    // --- Front wing ---
    ctx.fillStyle = dark;
    roundRect(ctx, 2.5, -1.07, 0.54, 0.16, 0.06); ctx.fill();
    roundRect(ctx, 2.5, 0.91, 0.54, 0.16, 0.06); ctx.fill();
    ctx.fillStyle = col;
    roundRect(ctx, 2.56, -0.96, 0.38, 1.92, 0.11);
    ctx.fill();
    ctx.fillStyle = col2;
    ctx.fillRect(2.6, -0.96, 0.12, 0.2);
    ctx.fillRect(2.6, 0.76, 0.12, 0.2);
    ctx.strokeStyle = 'rgba(0,0,0,0.28)';
    ctx.lineWidth = 0.045;
    ctx.beginPath();
    ctx.moveTo(2.73, -0.97); ctx.lineTo(2.73, 0.97);
    ctx.stroke();
    ctx.strokeStyle = 'rgba(255,255,255,0.22)';
    ctx.lineWidth = 0.035;
    ctx.beginPath();
    ctx.moveTo(2.94, -0.94); ctx.lineTo(2.94, 0.94);
    ctx.stroke();

    // --- Brake lights ---
    if (brake > 0.12) {
      const a = clamp((brake - 0.12) / 0.5, 0, 1);
      ctx.fillStyle = `rgba(255, 56, 34, ${0.28 + a * 0.55})`;
      ctx.beginPath(); ctx.arc(-2.82, -0.34, 0.26 + a * 0.1, 0, Math.PI * 2); ctx.fill();
      ctx.beginPath(); ctx.arc(-2.82, 0.34, 0.26 + a * 0.1, 0, Math.PI * 2); ctx.fill();
      ctx.fillStyle = '#FFCCB7';
      ctx.beginPath(); ctx.arc(-2.82, -0.34, 0.08, 0, Math.PI * 2); ctx.fill();
      ctx.beginPath(); ctx.arc(-2.82, 0.34, 0.08, 0, Math.PI * 2); ctx.fill();
    }

    // front/rear tyre smoke is handled by particles, but mark extreme lockup visually
    if ((car.lockupVisual || 0) > 0.25) {
      ctx.fillStyle = 'rgba(215, 211, 198, 0.26)';
      ctx.beginPath(); ctx.arc(1.7, -0.92, 0.62, 0, Math.PI * 2); ctx.fill();
      ctx.beginPath(); ctx.arc(1.7, 0.92, 0.62, 0, Math.PI * 2); ctx.fill();
    }
    ctx.restore();
  }

  _drawSkids(ctx) {
    if (!this.skids.length) return;
    ctx.save();
    for (const sk of this.skids) {
      if (!this._inView(sk.x, sk.y, 2)) continue;
      ctx.globalAlpha = 0.36 * (sk.life / sk.maxLife);
      ctx.fillStyle = '#0A0D0D';
      ctx.save();
      ctx.translate(sk.x, sk.y);
      ctx.rotate(sk.angle);
      ctx.beginPath();
      ctx.ellipse(0, 0, 0.5, 0.16, 0, 0, Math.PI * 2);
      ctx.fill();
      ctx.restore();
    }
    ctx.restore();
  }

  _drawParticles(ctx) {
    if (!this.particles.length) return;
    ctx.save();
    for (const p of this.particles) {
      if (!this._inView(p.x, p.y, 8)) continue;
      const t = clamp(p.life / p.maxLife, 0, 1);
      if (p.type === 'spark') {
        ctx.globalAlpha = t;
        ctx.strokeStyle = '#FFD36A';
        ctx.lineWidth = 0.1 + p.size * 0.06;
        ctx.beginPath();
        ctx.moveTo(p.x, p.y);
        ctx.lineTo(p.x - p.vx * 0.055, p.y - p.vy * 0.055);
        ctx.stroke();
      } else if (p.type === 'confetti') {
        ctx.save();
        ctx.translate(p.x, p.y);
        ctx.rotate(p.rot);
        ctx.globalAlpha = t;
        ctx.fillStyle = p.color;
        ctx.fillRect(-p.size * 0.5, -p.size * 0.25, p.size, p.size * 0.5);
        ctx.restore();
      } else {
        ctx.globalAlpha = (p.type === 'smoke' ? 0.32 : 0.46) * t;
        ctx.fillStyle = p.color;
        ctx.beginPath();
        ctx.arc(p.x, p.y, p.size + (1 - t) * p.grow, 0, Math.PI * 2);
        ctx.fill();
      }
    }
    ctx.restore();
  }

  _spawnSmoke(x, y, vx, vy, color = '#C9CBC2', size = 0.45, life = 0.7, grow = 1.7, type = 'smoke') {
    if (this.particles.length > 420) return;
    this.particles.push({
      x, y, vx, vy, color, size, life, maxLife: life, grow, type,
    });
  }

  _spawnSparks(x, y, count, strength = 0.5) {
    for (let i = 0; i < count; i++) {
      const a = this.rng() * Math.PI * 2;
      const sp = 4 + this.rng() * 12 * (0.4 + strength);
      this.particles.push({
        x, y, vx: Math.cos(a) * sp, vy: Math.sin(a) * sp,
        size: 0.35 + this.rng() * 0.5, life: 0.25 + this.rng() * 0.3,
        maxLife: 0.55, color: '#FFD36A', grow: 0, type: 'spark',
      });
    }
  }

  _spawnConfetti(position) {
    if (position > 3) return;
    const colors = ['#FF5A1F', '#F3EDDF', '#D9FF57', '#5EDDD1', '#FFD34E', '#7D5CFF'];
    for (let i = 0; i < 110; i++) {
      this.confetti.push({
        x: Math.random() * this.width,
        y: -20 - Math.random() * 260,
        vx: (Math.random() - 0.5) * 70,
        vy: 110 + Math.random() * 150,
        rot: Math.random() * Math.PI * 2,
        vr: (Math.random() - 0.5) * 7,
        size: 5 + Math.random() * 7,
        color: colors[i % colors.length],
        life: 5 + Math.random() * 2,
        maxLife: 7,
        type: 'confetti',
        screen: true,
      });
    }
  }

  handleEvent(ev) {
    if (ev.type === 'collision') {
      const strength = ev.strength || 0.3;
      this._spawnSparks(ev.x, ev.y, Math.round(3 + strength * 7), strength);
      this._spawnSmoke(ev.x, ev.y, 0, -1, '#C9CBC2', 0.5, 0.55, 2.3);
      if (ev.involvesPlayer) {
        this.camera.kick = Math.max(this.camera.kick, Math.min(0.75, 0.12 + strength * 0.4));
      }
    } else if (ev.type === 'wall-hit' && this.lastPlayerPos) {
      this._spawnSparks(this.lastPlayerPos.x, this.lastPlayerPos.y, 5, ev.strength || 0.4);
      this.camera.kick = Math.max(this.camera.kick, Math.min(0.8, 0.16 + (ev.strength || 0.3) * 0.4));
    } else if (ev.type === 'finish') {
      this._spawnConfetti(ev.position || 1);
    } else if (ev.type === 'recover' && this.lastPlayerPos) {
      this._spawnSmoke(this.lastPlayerPos.x, this.lastPlayerPos.y, 0, 0, '#DDD8C8', 0.6, 0.8, 3.2);
    }
  }

  _updateEffects(dt, state) {
    // particles
    for (let i = this.particles.length - 1; i >= 0; i--) {
      const p = this.particles[i];
      p.life -= dt;
      if (p.life <= 0) {
        this.particles.splice(i, 1);
        continue;
      }
      if (!p.screen) {
        p.x += p.vx * dt;
        p.y += p.vy * dt;
        p.vx *= Math.pow(0.32, dt);
        p.vy *= Math.pow(0.32, dt);
      }
    }
    // skid fade
    for (let i = this.skids.length - 1; i >= 0; i--) {
      this.skids[i].life -= dt;
      if (this.skids[i].life <= 0) this.skids.splice(i, 1);
    }
    // confetti (screen space)
    for (let i = this.confetti.length - 1; i >= 0; i--) {
      const p = this.confetti[i];
      p.life -= dt;
      if (p.life <= 0) { this.confetti.splice(i, 1); continue; }
      p.x += p.vx * dt;
      p.y += p.vy * dt;
      p.vy += 130 * dt;
      p.rot += p.vr * dt;
    }
    const race = state.race;
    if (!race || (state.mode !== 'racing' && state.mode !== 'countdown')) return;
    for (const car of race.cars) {
      const speed = car.speed || 0;
      if (speed < 5) continue;
      const cosA = Math.cos(car.angle), sinA = Math.sin(car.angle);
      const rx = -sinA, ry = cosA;
      const wheel = (lx, side) => ({
        x: car.x + cosA * lx + rx * side * 0.94,
        y: car.y + sinA * lx + ry * side * 0.94,
      });
      const surface = car.surface?.type || 'track';
      // loose surface rooster tails
      if ((surface === 'gravel' || surface === 'grass' || (surface === 'runoff' && speed > 20)) && Math.random() < dt * (14 + speed * 0.45)) {
        const rear = wheel(-1.85, Math.random() < 0.5 ? -1 : 1);
        const c = surface === 'gravel' ? '#BEA47A' : surface === 'grass' ? '#829072' : '#8D9890';
        this._spawnSmoke(
          rear.x + (Math.random() - 0.5) * 0.6, rear.y + (Math.random() - 0.5) * 0.6,
          -cosA * (1.5 + Math.random() * 2) + (Math.random() - 0.5) * 1.6,
          -sinA * (1.5 + Math.random() * 2) + (Math.random() - 0.5) * 1.6,
          c, 0.35 + Math.random() * 0.35, 0.55 + Math.random() * 0.5, 1.8 + Math.random() * 1.4,
          surface === 'runoff' ? 'smoke' : 'dust',
        );
      }
      // lock-up smoke & skid marks
      if ((car.lockupVisual || 0) > 0.16 && speed > 12 && Math.random() < dt * 34) {
        for (const side of [-1, 1]) {
          const w = wheel(1.62, side);
          this._spawnSmoke(w.x, w.y, -cosA * 1.6 + (Math.random() - 0.5), -sinA * 1.6 + (Math.random() - 0.5), '#CECFC8', 0.35, 0.6, 1.9);
          if (this.skids.length < 260 && Math.random() < 0.7) {
            this.skids.push({ x: w.x, y: w.y, angle: car.angle, life: 2.8, maxLife: 2.8 });
          }
        }
      }
      // wheelspin smoke
      if ((car.wheelspinVisual || 0) > 0.25 && speed < 30 && Math.random() < dt * 28) {
        const w = wheel(-1.85, Math.random() < 0.5 ? -1 : 1);
        this._spawnSmoke(w.x, w.y, -cosA * 1.2 + (Math.random() - 0.5) * 1.1, -sinA * 1.2 + (Math.random() - 0.5) * 1.1, '#CDD0C8', 0.36, 0.65, 1.8);
        if (this.skids.length < 260) this.skids.push({ x: w.x, y: w.y, angle: car.angle, life: 1.8, maxLife: 1.8 });
      }
    }
  }

  _drawTag(ctx, car, x, y, isPlayer) {
    const text = car.code;
    const w = isPlayer ? 44 : 42;
    const h = isPlayer ? 19 : 18;
    ctx.save();
    ctx.font = '700 12px "Barlow Condensed", "Arial Narrow", sans-serif';
    ctx.textBaseline = 'middle';
    ctx.textAlign = 'left';
    if (isPlayer) {
      ctx.fillStyle = '#FF5A1F';
      roundRect(ctx, x, y, w, h, 4);
      ctx.fill();
      ctx.fillStyle = '#121513';
      ctx.fillText(text, x + 10, y + h / 2 + 0.5);
      const cx = x + w * 0.5;
      ctx.beginPath();
      ctx.moveTo(cx - 4, y + h); ctx.lineTo(cx + 4, y + h); ctx.lineTo(cx, y + h + 5); ctx.closePath();
      ctx.fill();
    } else {
      ctx.fillStyle = 'rgba(10, 13, 12, 0.82)';
      roundRect(ctx, x, y, w, h, 4);
      ctx.fill();
      ctx.fillStyle = car.color;
      roundRect(ctx, x + 5, y + 5, 3, h - 10, 1);
      ctx.fill();
      ctx.fillStyle = '#F3EDDF';
      ctx.fillText(text, x + 13, y + h / 2 + 0.5);
      if (car.drsOpen) {
        ctx.fillStyle = '#D9FF57';
        ctx.beginPath();
        ctx.arc(x + w - 7, y + h / 2, 2.5, 0, Math.PI * 2);
        ctx.fill();
      }
    }
    ctx.restore();
  }

  // ---------------------------------------------------------------------------
  // Main render
  // ---------------------------------------------------------------------------

  render(state, dt = 1 / 60) {
    const ctx = this.ctx;
    this.time += dt;
    const mode = state.mode;
    const race = state.race || null;
    let cam;
    if (mode === 'menu' || !race) {
      this._updateMenuCamera();
      cam = {
        x: this.camera.x, y: this.camera.y, zoom: this.camera.zoom, rot: 0,
        anchorX: this.menuScreen.cx, anchorY: this.menuScreen.cy,
      };
    } else {
      if (mode !== 'paused' && dt > 0) this._updateCamera(dt, state);
      else if (!this.camera.init) this._updateCamera(0, state);
      const c = this.camera;
      const sh = this.settings.cameraShake ? c.shake + c.kick : 0;
      const phase = this.time * 87;
      const shx = Math.sin(phase) * sh * 0.8 + Math.sin(phase * 1.7 + 1.3) * sh * 0.4;
      const shy = Math.cos(phase * 1.3) * sh * 0.8;
      cam = {
        x: c.x + shx,
        y: c.y + shy,
        zoom: c.zoom,
        rot: c.rot,
        anchorX: this.width * 0.5,
        anchorY: this.height * c.anchorFrac,
      };
    }
    this._setViewBounds(cam);
    this._updateEffects(mode === 'paused' ? 0 : dt, state);

    ctx.setTransform(this.dpr, 0, 0, this.dpr, 0, 0);
    ctx.clearRect(0, 0, this.width, this.height);
    ctx.fillStyle = '#16251D';
    ctx.fillRect(0, 0, this.width, this.height);
    // world transform
    ctx.save();
    ctx.translate(cam.anchorX, cam.anchorY);
    ctx.rotate(cam.rot);
    ctx.scale(cam.zoom, cam.zoom);
    ctx.translate(-cam.x, -cam.y);

    this._drawTerrain(ctx, this.time);
    this._drawTrack(ctx, this.time, state);
    if (race) {
      this._drawSkids(ctx);
      // AI cars first; player drawn last on top
      const sorted = [...race.cars].sort((a, b) => Number(a.isPlayer) - Number(b.isPlayer));
      for (const car of sorted) {
        if (!this._inView(car.x, car.y, 12)) continue;
        this._drawCar(ctx, car, this.time);
      }
      this._drawParticles(ctx);
      this._drawGantry(ctx, state);
      this.lastPlayerPos = { x: race.player.x, y: race.player.y };
    } else {
      // gentle pulsing marker at the start line in menu mode
      const p = this.track.pointAt(0, 0);
      ctx.save();
      ctx.strokeStyle = 'rgba(255,90,31,0.55)';
      ctx.lineWidth = 0.45;
      ctx.beginPath();
      ctx.arc(p.x, p.y, 6.5 + Math.sin(this.time * 2) * 1.3, 0, Math.PI * 2);
      ctx.stroke();
      ctx.fillStyle = '#FF5A1F';
      ctx.beginPath(); ctx.arc(p.x, p.y, 1.9, 0, Math.PI * 2); ctx.fill();
      ctx.restore();
      this.lastPlayerPos = null;
    }
    ctx.restore();

    // Screen-space tags: the player always gets the first (and therefore
    // unobstructed) slot; rivals shift upward a row if their label would
    // collide, or drop the label when the pack is too dense.
    if (race) {
      const items = [];
      for (const car of race.cars) {
        const sp = this._worldToScreen(car.x, car.y, cam);
        if (sp.x < -60 || sp.x > this.width + 60 || sp.y < -60 || sp.y > this.height + 60) continue;
        items.push({
          car, sx: sp.x, sy: sp.y,
          dist: Math.hypot(car.x - race.player.x, car.y - race.player.y),
        });
      }
      items.sort((a, b) => Number(b.car.isPlayer) - Number(a.car.isPlayer) || a.dist - b.dist);
      const placed = [];
      for (const item of items) {
        const car = item.car;
        const w = car.isPlayer ? 44 : 42;
        const h = car.isPlayer ? 19 : 18;
        const baseX = Math.round(item.sx - w / 2);
        const baseY = Math.round(item.sy - 3.35 * cam.zoom - h - 13);
        const step = h + 3;
        const tries = car.isPlayer
          ? [[baseX, baseY]]
          : [
            [baseX, baseY], [baseX, baseY - step], [baseX, baseY - step * 2],
          ];
        let chosen = null;
        for (const [tx, ty] of tries) {
          if (tx < -6 || tx + w > this.width + 6 || ty < 5 || ty + h > this.height - 2) continue;
          const rect = { x: tx - 3, y: ty - 2, w: w + 6, h: h + 4 };
          const overlaps = placed.some((p) => rect.x < p.x + p.w && rect.x + rect.w > p.x && rect.y < p.y + p.h && rect.y + rect.h > p.y);
          if (!overlaps) { chosen = [tx, ty]; break; }
        }
        if (!chosen) continue;
        placed.push({ x: chosen[0] - 3, y: chosen[1] - 2, w: w + 6, h: h + 4 });
        this._drawTag(ctx, car, chosen[0], chosen[1], car.isPlayer);
      }
    }

    // screen-space confetti (drawn above world, below UI overlays)
    if (this.confetti.length) {
      ctx.save();
      for (const p of this.confetti) {
        ctx.save();
        ctx.translate(p.x, p.y);
        ctx.rotate(p.rot);
        ctx.globalAlpha = clamp(p.life, 0, 1);
        ctx.fillStyle = p.color;
        ctx.fillRect(-p.size * 0.5, -p.size * 0.26, p.size, p.size * 0.52);
        ctx.restore();
      }
      ctx.restore();
    }

    // minimap
    if (race) this.drawMinimap(race, mode);
  }

  drawMinimap(race, mode) {
    const c = this.minimap;
    if (!c || !this.mctx) return;
    const w = c.clientWidth, h = c.clientHeight;
    if (w < 4 || h < 4) return;
    const dpr = Math.min(2, window.devicePixelRatio || 1);
    if (c.width !== Math.round(w * dpr) || c.height !== Math.round(h * dpr)) {
      c.width = Math.round(w * dpr);
      c.height = Math.round(h * dpr);
    }
    const m = this.mctx;
    const t = this.track;
    m.setTransform(dpr, 0, 0, dpr, 0, 0);
    m.clearRect(0, 0, w, h);
    const b = t.bounds;
    const padX = 7, padY = 7;
    const scale = Math.min((w - padX * 2) / b.width, (h - padY * 2) / b.height);
    const ox = (w - b.width * scale) * 0.5 - b.minX * scale;
    const oy = (h - b.height * scale) * 0.5 - b.minY * scale;
    const mapPath = (step = 3) => {
      m.beginPath();
      let first = true;
      for (let i = 0; i < t.n; i += step) {
        const x = t.px[i] * scale + ox, y = t.py[i] * scale + oy;
        if (first) { m.moveTo(x, y); first = false; } else m.lineTo(x, y);
      }
      m.closePath();
    };
    // road casing
    m.lineJoin = 'round';
    m.lineCap = 'round';
    mapPath(3);
    m.strokeStyle = 'rgba(6, 10, 9, 0.85)';
    m.lineWidth = 6.4;
    m.stroke();
    mapPath(3);
    m.strokeStyle = 'rgba(243, 237, 223, 0.88)';
    m.lineWidth = 3.2;
    m.stroke();
    mapPath(3);
    m.strokeStyle = 'rgba(19, 26, 23, 0.96)';
    m.lineWidth = 1.4;
    m.stroke();
    // DRS zone
    m.beginPath();
    let first = true;
    const i0 = Math.floor(CIRCUIT.drsStartS / t.step);
    const i1 = Math.floor(CIRCUIT.drsEndS / t.step);
    for (let i = i0; i <= i1; i += 2) {
      const x = t.px[i % t.n] * scale + ox, y = t.py[i % t.n] * scale + oy;
      if (first) { m.moveTo(x, y); first = false; } else m.lineTo(x, y);
    }
    m.strokeStyle = 'rgba(217, 255, 87, 0.95)';
    m.lineWidth = 1.25;
    m.stroke();
    // start line tick
    {
      const p = t.pointAt(0, 0);
      const a = t.pointAt(0, -t.halfWidthAt(0));
      const bb = t.pointAt(0, t.halfWidthAt(0));
      m.strokeStyle = '#FF5A1F';
      m.lineWidth = 1.5;
      m.beginPath();
      m.moveTo(a.x * scale + ox, a.y * scale + oy);
      m.lineTo(bb.x * scale + ox, bb.y * scale + oy);
      m.stroke();
      void p;
    }
    // cars, backmarkers first, player last
    const order = [...race.cars].sort((a, b) => Number(a.isPlayer) - Number(b.isPlayer));
    for (const car of order) {
      const x = car.x * scale + ox, y = car.y * scale + oy;
      m.beginPath();
      m.arc(x, y, car.isPlayer ? 3.8 : 2.6, 0, Math.PI * 2);
      m.fillStyle = car.color;
      m.fill();
      m.lineWidth = car.isPlayer ? 1.6 : 1.1;
      m.strokeStyle = car.isPlayer ? '#F3EDDF' : 'rgba(8,11,10,0.86)';
      m.stroke();
      if (car.isPlayer) {
        m.beginPath();
        m.moveTo(x, y);
        m.lineTo(x + Math.cos(car.angle) * 7, y + Math.sin(car.angle) * 7);
        m.strokeStyle = '#F3EDDF';
        m.lineWidth = 1.4;
        m.stroke();
      }
    }
    void race;
    void mode;
  }
}
