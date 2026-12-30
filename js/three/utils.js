// Small shared helpers for the Three.js presentation layer.
// Nothing here knows about the race rules; the simulation stays in js/race*,
// js/physics.js, js/track.js and js/ai.js.

import * as THREE from '../../vendor/three/three.module.js?rev=20261230b';

export function mulberry32(seed) {
  let a = seed >>> 0;
  return function next() {
    a |= 0;
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/**
 * Unindexed vertex-colour soup. Used for ribbons, kerbs, walls and markings:
 * every quad gets its own colour, so the low-poly colour blocks stay crisp.
 */
export class TriBuilder {
  constructor() {
    this.positions = [];
    this.colors = [];
  }

  vertex(p, color) {
    this.positions.push(p[0], p[1], p[2]);
    this.colors.push(color.r, color.g, color.b);
  }

  tri(a, b, c, color) {
    this.vertex(a, color);
    this.vertex(b, color);
    this.vertex(c, color);
  }

  quad(a, b, c, d, color) {
    this.tri(a, b, c, color);
    this.tri(a, c, d, color);
  }

  get empty() {
    return this.positions.length === 0;
  }

  geometry() {
    const geo = new THREE.BufferGeometry();
    geo.setAttribute('position', new THREE.Float32BufferAttribute(this.positions, 3));
    geo.setAttribute('color', new THREE.Float32BufferAttribute(this.colors, 3));
    geo.computeVertexNormals();
    geo.computeBoundingSphere();
    return geo;
  }

  mesh(material, name = '') {
    const mesh = new THREE.Mesh(this.geometry(), material);
    mesh.name = name;
    return mesh;
  }
}

export function canvasTexture(width, height, draw, { anisotropy = 4, srgb = true } = {}) {
  const canvas = document.createElement('canvas');
  canvas.width = width;
  canvas.height = height;
  const ctx = canvas.getContext('2d');
  draw(ctx, width, height);
  const tex = new THREE.CanvasTexture(canvas);
  if (srgb) tex.colorSpace = THREE.SRGBColorSpace;
  tex.anisotropy = anisotropy;
  tex.minFilter = THREE.LinearMipmapLinearFilter;
  tex.magFilter = THREE.LinearFilter;
  tex.generateMipmaps = true;
  tex.needsUpdate = true;
  return tex;
}

export function disposeTree(root) {
  if (!root) return;
  root.traverse((obj) => {
    if (obj.isMesh || obj.isSprite) {
      const mats = Array.isArray(obj.material) ? obj.material : [obj.material];
      for (const mat of mats) {
        if (!mat) continue;
        if (mat.map && mat.userData?.ownedMap !== false && mat.userData?.disposeMap !== false) {
          // Shared static textures live for the lifetime of the renderer.
          if (mat.userData?.ownedTexture) mat.map.dispose();
        }
        if (mat.userData?.owned) mat.dispose();
      }
    }
  });
}

export function makeGradientTexture(width, height, stops) {
  return canvasTexture(width, height, (ctx, w, h) => {
    const g = ctx.createLinearGradient(0, 0, 0, h);
    for (const [at, color] of stops) g.addColorStop(at, color);
    ctx.fillStyle = g;
    ctx.fillRect(0, 0, w, h);
  }, { srgb: true });
}

export const COLORS = Object.freeze({
  skyTop: '#78959d',
  skyMid: '#b8c7c4',
  skyHorizon: '#eadfca',
  fog: '#d8d6c6',
  grassDark: '#5e7257',
  grass: '#6f8260',
  grassLight: '#80906b',
  grassDry: '#8a8a6b',
  sand: '#b9a983',
  gravel: '#b69d77',
  water: '#6b999e',
  asphalt: '#2f3735',
  asphaltAlt: '#323b38',
  asphaltSide: '#1b2321',
  runoff: '#8c9389',
  kerbRed: '#c9523e',
  kerbCream: '#efe4ce',
  line: '#ebe4d5',
  lineDim: '#bdb9aa',
  barrier: '#b7b9ac',
  barrierAlt: '#a8ada2',
  rail: '#54625d',
  post: '#3d4844',
  pineDark: '#345043',
  pine: '#3f5e4f',
  pineLight: '#52735e',
  leafOlive: '#7d8c5c',
  trunk: '#5b493a',
  rock: '#878b7f',
  rockDark: '#6a716b',
  mountain: '#7f9591',
  mountainLight: '#97a6a0',
  mountainFar: '#a9b5ad',
  seatDark: '#34423b',
  seatMid: '#3d4e45',
  seatLight: '#485b50',
  concrete: '#a3a397',
  concreteAlt: '#949a8d',
  buildingDark: '#27312e',
  glass: '#1e2b2a',
  gold: '#e7bd70',
  lamp: '#ffe5af',
  white: '#f0e9db',
  black: '#121716',
  orange: '#ff5a1f',
  acid: '#d9ff57',
  red: '#e7483e',
});

export function color(hexOrColor) {
  return hexOrColor instanceof THREE.Color ? hexOrColor : new THREE.Color(hexOrColor);
}
