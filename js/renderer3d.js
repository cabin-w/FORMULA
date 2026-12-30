// Three.js presentation for FORMULA.
//
// The existing Race / Track / physics / AI modules remain untouched and
// authoritative. This module only reads their state: it turns every simulated
// (x, y, heading) into a 3D car pose, lights, tyre tilt and a chase camera.
// The old 2D renderer is kept as the (still original) menu illustration and
// HUD minimap painter.

import * as THREE from '../vendor/three/three.module.js';
import { CIRCUIT, clamp } from './config.js?rev=20261230b';
import { Renderer as Renderer2D } from './renderer.js?rev=20261230b';
import { ChaseCamera } from './three/camera.js?rev=20261230b';
import { RaceCarView } from './three/cars.js?rev=20261230b';
import { buildWorld } from './three/world.js?rev=20261230b';
import { buildOvalWorld } from './three/oval-world.js?rev=20261230b';
import { CyberCityBuilder } from './three/cyber-city.js?rev=20261230b';
import { COLORS, canvasTexture } from './three/utils.js?rev=20261230b';

const PARTICLE_MAX = 150;

class ThreeRenderer {
  constructor(canvas, track, settings, options = {}) {
    this.canvas = canvas;
    this.track = track;
    this.settings = settings;
    this.time = 0;
    this.width = 1;
    this.height = 1;
    this.lastPlayerPos = null;
    this.lastPlayerScreen = null;
    this.carRace = null;
    this.carViews = new Map();
    this.labelTextures = new Map();

    this.renderer = new THREE.WebGLRenderer({
      canvas,
      antialias: true,
      alpha: false,
      powerPreference: 'high-performance',
      stencil: false,
    });
    this.renderer.outputColorSpace = THREE.SRGBColorSpace;
    this.renderer.toneMapping = THREE.ACESFilmicToneMapping;
    this.renderer.toneMappingExposure = 1.06;
    this.renderer.setClearColor(COLORS.fog, 1);
    this.renderer.shadowMap.enabled = true;
    this.renderer.shadowMap.type = THREE.PCFSoftShadowMap;
    this.pixelRatioCap = 1.75;

    this.scene = new THREE.Scene();
    this.worldKind = options.mode || 'formula';
    this.scene.name = this.worldKind === 'oval' ? 'oval-3d-scene' : 'formula-3d-scene';
    // Both championships run under the same neon night sky now.
    this.scene.fog = new THREE.Fog(0x0a0718, 130, 2100);
    this.renderer.setClearColor(0x05040f, 1);
    this.renderer.toneMappingExposure = 1.12;

    this.camera = new THREE.PerspectiveCamera(56, 1, 0.2, 2600);
    this.camera.name = 'chase-camera';

    this._buildSky();
    this._buildLights();

    const builder = options.worldBuilder || (this.worldKind === 'oval' ? buildOvalWorld : buildWorld);
    this.world = builder(track);
    this.scene.add(this.world.group);
    if (this.worldKind === 'formula') this._buildFormulaCity();
    this._buildParticles();

    this.chase = new ChaseCamera(this.camera);
    this.chase.ovalFraming = this.worldKind === 'oval';
    this.rearCamera = this.worldKind === 'oval' ? new THREE.PerspectiveCamera(50, 2.6, 0.15, 1900) : null;
    if (this.rearCamera) this.rearCamera.name = 'reversible-chase-camera';
    this.rearViewDrawn = false;
    this.mainInfo = null;
    this.resize();
  }

  _buildSky() {
    if (this.worldKind === 'oval' || this.worldKind === 'formula') {
      const night = canvasTexture(1024, 512, (ctx, w, h) => {
        const g = ctx.createLinearGradient(0, 0, 0, h);
        g.addColorStop(0, '#03030c');
        g.addColorStop(0.32, '#07071c');
        g.addColorStop(0.58, '#14102f');
        g.addColorStop(0.8, '#321744');
        g.addColorStop(0.92, '#732746');
        g.addColorStop(1, '#c55b43');
        ctx.fillStyle = g; ctx.fillRect(0, 0, w, h);
        let seed = 90731;
        const rnd = () => { seed = (seed * 16807) % 2147483647; return (seed - 1) / 2147483646; };
        for (let i = 0; i < 560; i++) {
          const x = rnd() * w; const y = rnd() * h * 0.66;
          const r = 0.45 + rnd() * 1.25;
          ctx.fillStyle = ['#f4f1ff', '#b6d9ff', '#ffd8e7', '#95a0ff'][i % 4];
          ctx.globalAlpha = 0.28 + rnd() * 0.68;
          ctx.beginPath(); ctx.arc(x, y, r, 0, Math.PI * 2); ctx.fill();
        }
        ctx.globalAlpha = 1;
        // A huge artificial moon with a thin oracle-like ring.
        const mx = w * 0.75; const my = h * 0.225; const mr = 45;
        const halo = ctx.createRadialGradient(mx, my, mr * 0.7, mx, my, mr * 3.2);
        halo.addColorStop(0, 'rgba(191,165,255,0.42)');
        halo.addColorStop(0.42, 'rgba(107,102,255,0.16)');
        halo.addColorStop(1, 'rgba(40,30,90,0)');
        ctx.fillStyle = halo; ctx.beginPath(); ctx.arc(mx, my, mr * 3.2, 0, Math.PI * 2); ctx.fill();
        ctx.fillStyle = '#cbb9f4'; ctx.beginPath(); ctx.arc(mx, my, mr, 0, Math.PI * 2); ctx.fill();
        ctx.fillStyle = '#f5e9ff'; ctx.beginPath(); ctx.arc(mx - 9, my - 8, mr * 0.79, 0, Math.PI * 2); ctx.fill();
        ctx.strokeStyle = 'rgba(176,220,255,0.78)'; ctx.lineWidth = 2.2;
        ctx.beginPath(); ctx.arc(mx, my, mr + 12, 0.15, Math.PI * 1.62); ctx.stroke();
        ctx.strokeStyle = 'rgba(255,111,164,0.7)'; ctx.lineWidth = 1.2;
        ctx.beginPath(); ctx.arc(mx, my, mr + 21, -1.05, Math.PI * 1.15); ctx.stroke();
      });
      night.wrapS = THREE.RepeatWrapping;
      const geo = new THREE.SphereGeometry(1700, 32, 16);
      const mat = new THREE.MeshBasicMaterial({
        map: night, side: THREE.BackSide, fog: false, depthWrite: false, toneMapped: false,
      });
      this.sky = new THREE.Mesh(geo, mat);
      this.sky.name = 'sky-dome';
      this.sky.frustumCulled = false;
      this.sky.renderOrder = -10;
      this.scene.add(this.sky);
      return;
    }
    const tex = canvasTexture(8, 512, (ctx, w, h) => {
      const g = ctx.createLinearGradient(0, 0, 0, h);
      // Upside-down gradient is intentional: SphereGeometry maps v=0 at the
      // bottom of the view, so the warm horizon lives at canvas y = h.
      g.addColorStop(0, '#6d8993');
      g.addColorStop(0.32, '#8ea5a8');
      g.addColorStop(0.62, '#c4cfc8');
      g.addColorStop(0.82, '#e4d9c4');
      g.addColorStop(1, '#eadfca');
      ctx.fillStyle = g;
      ctx.fillRect(0, 0, w, h);
    });
    tex.wrapS = THREE.RepeatWrapping;
    const geo = new THREE.SphereGeometry(1700, 32, 16);
    const mat = new THREE.MeshBasicMaterial({
      map: tex, side: THREE.BackSide, fog: false, depthWrite: false, toneMapped: false,
    });
    this.sky = new THREE.Mesh(geo, mat);
    this.sky.name = 'sky-dome';
    this.sky.frustumCulled = false;
    this.sky.renderOrder = -10;
    this.scene.add(this.sky);
  }

  _buildFormulaCity() {
    const t = this.track;
    let minX = Infinity; let maxX = -Infinity; let minZ = Infinity; let maxZ = -Infinity;
    for (let i = 0; i < t.n; i++) {
      minX = Math.min(minX, t.px[i]); maxX = Math.max(maxX, t.px[i]);
      minZ = Math.min(minZ, t.py[i]); maxZ = Math.max(maxZ, t.py[i]);
    }
    const center = { x: (minX + maxX) / 2, y: (minZ + maxZ) / 2 };
    // The country circuit becomes the base layer of a neon metropolis. The old
    // woods, lake and mountains stay in the scene graph (tests still inspect the
    // terrain mesh) but are hidden beneath the new city ground.
    for (const name of ['terrain', 'outer-ground', 'lake-shore', 'lake-water', 'tree-trunks',
      'pines-low', 'pines-high', 'round-trees', 'bushes', 'mountains']) {
      const obj = this.world.group.getObjectByName(name);
      if (obj) obj.visible = false;
    }
    const city = new CyberCityBuilder({
      track: t, center,
      halfX: (maxX - minX) / 2, halfZ: (maxZ - minZ) / 2,
      seed: 99317, clearance: 44, groundY: -0.058,
      temple: { x: 486, z: 344, scale: 0.84 },
      name: 'formula-cyber-city', traffic: 30,
    }).build();
    this.world.group.add(city.group);
    this.world.city = city;
    this.world.updateScenery = (dt) => city.update(dt);
  }

  _buildLights() {
    const urban = this.worldKind === 'oval' || this.worldKind === 'formula';
    this.hemi = new THREE.HemisphereLight(urban ? 0x90a6ff : 0xe5eee9, urban ? 0x37265a : 0x586a59, urban ? 1.6 : 1.18);
    this.scene.add(this.hemi);
    this.sun = new THREE.DirectionalLight(urban ? 0xa9d1ff : 0xfff0da, urban ? 2.35 : 2.35);
    this.sun.position.set(-42, 72, 36);
    this.sun.castShadow = true;
    this.sun.shadow.mapSize.set(1024, 1024);
    this.sun.shadow.camera.near = 1;
    this.sun.shadow.camera.far = 240;
    this.sun.shadow.camera.left = -36;
    this.sun.shadow.camera.right = 36;
    this.sun.shadow.camera.top = 38;
    this.sun.shadow.camera.bottom = -30;
    this.sun.shadow.bias = -0.0004;
    this.sun.shadow.normalBias = 0.035;
    this.sun.shadow.camera.updateProjectionMatrix();
    this.scene.add(this.sun);
    this.scene.add(this.sun.target);
    // A soft bounce from the opposite horizon keeps shadowed bodywork readable.
    this.fill = new THREE.DirectionalLight(urban ? 0xff5b91 : 0x9fc2c9, urban ? 1.05 : 0.34);
    this.fill.position.set(50, 22, -40);
    this.scene.add(this.fill);
    this.scene.add(this.fill.target);
  }

  _buildParticles() {
    this.particles = [];
    this.pPositions = new Float32Array(PARTICLE_MAX * 3);
    this.pColors = new Float32Array(PARTICLE_MAX * 3);
    for (let i = 0; i < PARTICLE_MAX; i++) this.pPositions[i * 3 + 1] = -500;
    const geo = new THREE.BufferGeometry();
    geo.setAttribute('position', new THREE.BufferAttribute(this.pPositions, 3));
    geo.setAttribute('color', new THREE.BufferAttribute(this.pColors, 3));
    const mat = new THREE.PointsMaterial({
      size: 0.62, vertexColors: true, transparent: true, opacity: 0.58,
      depthWrite: false, sizeAttenuation: true, fog: true,
    });
    this.points = new THREE.Points(geo, mat);
    this.points.name = 'trackside-particles';
    this.points.frustumCulled = false;
    this.scene.add(this.points);
  }

  _setSize() {
    const w = Math.max(320, window.innerWidth || 1280);
    const h = Math.max(240, window.innerHeight || 720);
    this.width = w;
    this.height = h;
    const dpr = Math.min(this.pixelRatioCap, window.devicePixelRatio || 1);
    this.renderer.setPixelRatio(dpr);
    this.renderer.setSize(w, h, false);
    this.camera.aspect = w / h;
    this.camera.updateProjectionMatrix();
  }

  resize() {
    this._setSize();
  }

  _disposeCars() {
    for (const view of this.carViews.values()) {
      this.scene.remove(view.root);
      view.tagMat?.dispose();
      view.dispose();
    }
    for (const tex of this.labelTextures.values()) tex.dispose();
    this.labelTextures.clear();
    this.carViews = new Map();
    this.carRace = null;
  }

  _tagTexture(car) {
    const key = car.code;
    if (this.labelTextures.has(key)) return this.labelTextures.get(key);
    const isPlayer = car.isPlayer;
    const tex = canvasTexture(256, 72, (ctx, w, h) => {
      ctx.clearRect(0, 0, w, h);
      ctx.fillStyle = isPlayer ? '#ff5a1f' : 'rgba(10,14,12,0.86)';
      ctx.beginPath();
      ctx.roundRect(6, 8, w - 12, h - 16, 12);
      ctx.fill();
      if (!isPlayer) {
        ctx.fillStyle = car.color;
        ctx.fillRect(16, 22, 7, h - 44);
        ctx.fillStyle = '#f2eadb';
        ctx.font = '700 38px "Barlow Condensed", "Arial Narrow", sans-serif';
        ctx.textBaseline = 'middle';
        ctx.fillText(isPlayer ? 'YOU' : car.code, 36, h / 2 + 2);
      } else {
        ctx.fillStyle = '#131715';
        ctx.font = '800 38px "Barlow Condensed", "Arial Narrow", sans-serif';
        ctx.textBaseline = 'middle';
        ctx.fillText('YOU', 32, h / 2 + 2);
      }
    }, { anisotropy: 4 });
    this.labelTextures.set(key, tex);
    return tex;
  }

  _makeTag(car) {
    const tex = this._tagTexture(car);
    const mat = new THREE.SpriteMaterial({
      map: tex, transparent: true, depthTest: true, depthWrite: false, toneMapped: false,
    });
    const sprite = new THREE.Sprite(mat);
    sprite.position.set(0, 1.38, 0);
    sprite.scale.set(car.isPlayer ? 1.02 : 0.86, car.isPlayer ? 0.29 : 0.24, 1);
    sprite.center.set(0.5, 0.5);
    sprite.userData.ownMat = true;
    sprite.userData.disposeMap = false;
    return sprite;
  }

  _syncCars(race) {
    if (this.carRace === race) return;
    this._disposeCars();
    this.carRace = race;
    for (const car of race.cars) {
      const view = new RaceCarView(car);
      const tag = this._makeTag(car);
      view.root.add(tag);
      view.tag = tag;
      view.tagMat = tag.material;
      this.carViews.set(car.id, view);
      this.scene.add(view.root);
    }
  }

  onRaceStart() {
    this._disposeCars();
    this.particles.length = 0;
    for (let i = 0; i < PARTICLE_MAX; i++) this.pPositions[i * 3 + 1] = -500;
    this.points.geometry.attributes.position.needsUpdate = true;
    this.points.geometry.attributes.color.needsUpdate = true;
    this.chase.inited = false;
    this.chase.kick = 0;
    this.chase.rumble = 0;
    this.time = 0;
    this.lastPlayerPos = null;
    this.rearViewDrawn = false;
    this.mainInfo = null;
  }

  _spawnParticle(x, y, z, vx, vy, vz, life, size, hex) {
    if (this.particles.length >= PARTICLE_MAX) this.particles.shift();
    const col = new THREE.Color(hex);
    this.particles.push({ x, y, z, vx, vy, vz, life, maxLife: life, color: col });
    void size;
  }

  _updateParticles(dt, state) {
    if (dt > 0) {
      for (let i = this.particles.length - 1; i >= 0; i--) {
        const p = this.particles[i];
        p.life -= dt;
        if (p.life <= 0) { this.particles.splice(i, 1); continue; }
        p.x += p.vx * dt; p.y += p.vy * dt; p.z += p.vz * dt;
        p.vx *= Math.pow(0.3, dt); p.vz *= Math.pow(0.3, dt); p.vy = p.vy * Math.pow(0.5, dt) + 0.5 * dt;
      }
      // Lightweight dust / tyre smoke from loose surfaces and lock-ups.
      const race = state.race;
      if (race && (state.mode === 'racing' || state.mode === 'countdown')) {
        for (const car of race.cars) {
          const speed = car.speed || 0;
          if (speed < 5) continue;
          const ca = Math.cos(car.angle); const sa = Math.sin(car.angle);
          const wheel = (lx, side) => ({
            x: car.x + ca * lx - sa * side * 0.88,
            z: car.y + sa * lx + ca * side * 0.88,
          });
          const surface = car.surface?.type || 'track';
          const dustRate = (surface === 'gravel' || surface === 'grass' || (surface === 'runoff' && speed > 20))
            ? dt * (8 + speed * 0.2) : 0;
          if (dustRate > 0 && Math.random() < dustRate) {
            const w = wheel(-1.7, Math.random() < 0.5 ? -1 : 1);
            const c = surface === 'gravel' ? '#b69d77' : surface === 'grass' ? '#7b8867' : '#92988b';
            this._spawnParticle(w.x, 0.25, w.z,
              -ca * (1.4 + Math.random() * 1.8) + (Math.random() - 0.5) * 1.4,
              0.65 + Math.random() * 0.7,
              -sa * (1.4 + Math.random() * 1.8) + (Math.random() - 0.5) * 1.4,
              0.65 + Math.random() * 0.5, 1, c);
          }
          if ((car.lockupVisual || 0) > 0.2 && speed > 12 && Math.random() < dt * 22) {
            const w = wheel(1.55, Math.random() < 0.5 ? -1 : 1);
            this._spawnParticle(w.x, 0.22, w.z, -ca * 1.2, 0.55, -sa * 1.2, 0.55, 1, '#d6d7cf');
          }
          if ((car.wheelspinVisual || 0) > 0.28 && speed < 30 && Math.random() < dt * 22) {
            const w = wheel(-1.7, Math.random() < 0.5 ? -1 : 1);
            this._spawnParticle(w.x, 0.22, w.z, -ca * 1.0, 0.6, -sa * 1.0, 0.55, 1, '#d0d2ca');
          }
        }
      }
    }
    // Back to front packing into the Points buffer.
    for (let i = 0; i < PARTICLE_MAX; i++) {
      const p = this.particles[i];
      if (!p) {
        this.pPositions[i * 3] = 0; this.pPositions[i * 3 + 1] = -500; this.pPositions[i * 3 + 2] = 0;
        this.pColors[i * 3] = 0; this.pColors[i * 3 + 1] = 0; this.pColors[i * 3 + 2] = 0;
      } else {
        this.pPositions[i * 3] = p.x; this.pPositions[i * 3 + 1] = p.y; this.pPositions[i * 3 + 2] = p.z;
        const fade = clamp(p.life / p.maxLife, 0, 1);
        this.pColors[i * 3] = p.color.r * fade; this.pColors[i * 3 + 1] = p.color.g * fade; this.pColors[i * 3 + 2] = p.color.b * fade;
      }
    }
    this.points.geometry.attributes.position.needsUpdate = true;
    this.points.geometry.attributes.color.needsUpdate = true;
  }

  handleEvent(ev) {
    if (ev.type === 'collision') {
      const strength = ev.strength || 0.3;
      if (ev.involvesPlayer) this.chase.addKick(clamp(0.12 + strength * 0.45, 0.1, 0.55));
      if (Number.isFinite(ev.x) && Number.isFinite(ev.y)) {
        for (let i = 0; i < 4; i++) {
          this._spawnParticle(ev.x, 0.35, ev.y,
            (Math.random() - 0.5) * 3, 0.8 + Math.random(), (Math.random() - 0.5) * 3,
            0.45 + Math.random() * 0.2, 1, '#cdd0c5');
        }
      }
    } else if (ev.type === 'wall-hit') {
      this.chase.addKick(clamp(0.14 + (ev.strength || 0.3) * 0.45, 0.12, 0.58));
      if (this.lastPlayerPos) {
        this._spawnParticle(this.lastPlayerPos.x, 0.45, this.lastPlayerPos.y, 0, 0.8, 0, 0.55, 1, '#d4d4ca');
      }
    } else if (ev.type === 'recover') {
      if (this.lastPlayerPos) {
        for (let i = 0; i < 3; i++) {
          this._spawnParticle(this.lastPlayerPos.x, 0.3, this.lastPlayerPos.y,
            (Math.random() - 0.5) * 2, 0.6, (Math.random() - 0.5) * 2, 0.7, 1, '#dad6c9');
        }
      }
    }
  }

  _project(x, y, z) {
    const v = new THREE.Vector3(x, y, z).project(this.camera);
    return {
      x: (v.x * 0.5 + 0.5) * this.width,
      y: (-v.y * 0.5 + 0.5) * this.height,
      ndcX: v.x, ndcY: v.y, ndcZ: v.z,
    };
  }

  /** Read-only debug view used by the 3D browser checks. */
  getDebugState() {
    const race = this.carRace;
    if (!race) return null;
    const p = race.player;
    const v = this.carViews.get(p.id);
    const heading = p.angle;
    const cos = Math.cos(heading); const sin = Math.sin(heading);
    const py = Number.isFinite(p.renderY) ? p.renderY : 0.012;
    const center = this._project(p.x, py + 0.35, p.y);
    const nose = this._project(p.x + cos * 1.2, py + 0.35, p.y + sin * 1.2);
    const tail = this._project(p.x - cos * 1.2, py + 0.35, p.y - sin * 1.2);
    const dh = Math.hypot(this.camera.position.x - p.x, this.camera.position.z - p.y);
    return {
      time: this.time,
      width: this.width, height: this.height,
      carScreen: center, noseScreen: nose, tailScreen: tail,
      cameraPosition: { x: this.camera.position.x, y: this.camera.position.y, z: this.camera.position.z },
      cameraDistance: dh,
      cameraYaw: this.chase.yaw, carYaw: heading,
      yawLag: Math.atan2(Math.sin(this.chase.yaw - heading), Math.cos(this.chase.yaw - heading)),
      fov: this.chase.fov,
      root: v ? { x: v.root.position.x, y: v.root.position.y, z: v.root.position.z, ry: v.root.rotation.y } : null,
      carX: p.x, carY: p.y, carSpeed: p.speed,
      worldKind: this.worldKind,
      trackName: this.track.name,
      surfaceY: Number.isFinite(p.renderY) ? p.renderY : 0.012,
      bankRoll: p.bankRoll || 0,
      rootTiltX: v ? v.tilt.rotation.x : null,
      rearViewDrawn: !!this.rearViewDrawn,
      rearCameraPosition: this.rearCamera ? {
        x: this.rearCamera.position.x, y: this.rearCamera.position.y, z: this.rearCamera.position.z,
      } : null,
      count: { cars: this.carViews.size, worldObjects: this.world.group.children.length },
      info: this.mainInfo || { calls: this.renderer.info.render.calls, triangles: this.renderer.info.render.triangles },
    };
  }

  render(state, dt = 1 / 60) {
    const race = state.race;
    if (!race) return;
    this._syncCars(race);
    const mode = state.mode;
    const paused = mode === 'paused';
    const simDt = (mode === 'racing' || mode === 'countdown') ? dt : 0;
    if (dt > 0) this.time += dt;

    if (!paused) this.chase.update(dt, race.player, this.settings, mode, this.time);
    else if (!this.chase.inited) this.chase.update(0, race.player, this.settings, mode, this.time);

    const player = race.player;
    for (const view of this.carViews.values()) {
      const car = view.car;
      view.update(car, simDt);
      const dist = Math.hypot(car.x - player.x, car.y - player.y);
      if (view.tag) {
        view.tag.visible = car.isPlayer || dist < 24;
        view.tag.position.set(0, 1.38, 0);
      }
    }
    if (this.world.racingLine) this.world.racingLine.visible = this.settings?.racingLine !== false;
    if (this.world.updateGantryLights) this.world.updateGantryLights(state);
    if (this.world.updateScenery) this.world.updateScenery(simDt, state);

    // The sun's shadow orthographic box follows the player so its 1024 px map
    // is spent close to the action rather than on the entire 2.35 km circuit.
    const baseY = Number.isFinite(player.renderY) ? player.renderY : 0;
    this.sun.position.set(player.x - 42, baseY + 72, player.y + 36);
    this.sun.target.position.set(player.x, baseY, player.y);
    this.sun.target.updateMatrixWorld();
    this.fill.position.set(player.x + 55, baseY + 30, player.y - 40);
    this.fill.target.position.set(player.x, baseY, player.y);
    this.fill.target.updateMatrixWorld();
    this.sky.position.copy(this.camera.position);
    this.sky.position.y = 0;

    this._updateParticles(paused ? 0 : dt, state);
    this.renderer.render(this.scene, this.camera);
    this.lastPlayerPos = { x: player.x, y: player.y };
    const projected = this._project(player.x, baseY + 0.35, player.y);
    this.lastPlayerScreen = projected;
    if (this.rearCamera) this._renderRearMirror(race);
  }

  /** Draw a real rear-facing camera pass into the HUD mirror rectangle. */
  _renderRearMirror(race) {
    const el = typeof document !== 'undefined' ? document.getElementById('rearMirror') : null;
    if (!el || !race) { this.rearViewDrawn = false; return false; }
    const rect = el.getBoundingClientRect();
    if (rect.width < 24 || rect.height < 16 || rect.bottom <= 0 || rect.top >= this.height) {
      this.rearViewDrawn = false; return false;
    }
    const gl = this.renderer; const player = race.player;
    const baseY = Number.isFinite(player.renderY) ? player.renderY : 0.012;
    const fx = Math.cos(player.angle); const fz = Math.sin(player.angle);
    // Preserve the main-pass statistics: the NORMAL renderer info is reset by
    // the second render() call and would otherwise describe only the mirror.
    this.mainInfo = { calls: gl.info.render.calls, triangles: gl.info.render.triangles };
    const rc = this.rearCamera;
    rc.position.set(player.x - fx * 0.7, baseY + 3.0, player.y - fz * 0.7);
    rc.lookAt(player.x - fx * 34, baseY + 1.05, player.y - fz * 34);
    rc.aspect = rect.width / rect.height;
    rc.fov = 50;
    rc.updateProjectionMatrix();
    const view = this.carViews.get(player.id);
    const wasVisible = view ? view.root.visible : true;
    if (view) view.root.visible = false; // do not show the back of our own car
    const x = rect.left; const y = window.innerHeight - rect.bottom;
    gl.setScissorTest(true);
    gl.setViewport(x, y, rect.width, rect.height);
    gl.setScissor(x, y, rect.width, rect.height);
    gl.render(this.scene, rc);
    gl.setScissorTest(false);
    gl.setViewport(0, 0, this.width, this.height);
    gl.setScissor(0, 0, this.width, this.height);
    if (view) view.root.visible = wasVisible;
    this.rearViewDrawn = true;
    return true;
  }
}

// Wrapper that keeps the original app-facing renderer API. The formula world
// runs on the original #threeCanvas; the oval world gets its own lazily created
// ThreeRenderer + canvas, so neither world can overwrite the other's state.
// The legacy 2D renderer stays the formula menu illustration and formula HUD
// minimap painter.
export class Renderer {
  constructor(canvas, threeCanvas, track, settings, minimapCanvas = null, ovalCanvas = null) {
    this.canvas2d = canvas;
    this.canvas3d = threeCanvas;
    this.ovalCanvas = ovalCanvas || document.getElementById('ovalCanvas');
    this.minimapCanvas = minimapCanvas;
    this._settings = settings;
    this.formulaTrack = track;
    this.ovalTrack = null;
    this.mode = 'formula';
    this.legacy = new Renderer2D(canvas, track, settings, minimapCanvas);
    this.three = new ThreeRenderer(threeCanvas, track, settings);
    this.oval = null;
    this.canvas3d.hidden = true;
    if (this.ovalCanvas) this.ovalCanvas.hidden = true;
  }

  get settings() { return this._settings; }
  set settings(value) {
    this._settings = value;
    this.legacy.settings = value;
    this.three.settings = value;
    if (this.oval) this.oval.settings = value;
  }

  get camera() {
    return this.mode === 'oval' && this.oval ? this.oval.camera : this.three.camera;
  }

  _ensureOvalRenderer() {
    if (!this.oval) {
      if (!this.ovalCanvas) throw new Error('Missing Oval Racing 3D canvas');
      this.oval = new ThreeRenderer(this.ovalCanvas, this.ovalTrack, this._settings, {
        mode: 'oval', worldBuilder: buildOvalWorld,
      });
      this.ovalCanvas.hidden = true;
    }
    return this.oval;
  }

  setMode(mode, ovalTrack = null) {
    if (mode === 'oval') {
      if (ovalTrack) this.ovalTrack = ovalTrack;
      this._ensureOvalRenderer();
      this.mode = 'oval';
    } else {
      this.mode = 'formula';
    }
  }

  onRaceStart(race) {
    if (race.mode === 'oval') {
      this.setMode('oval', race.track);
      this.oval.onRaceStart(race);
    } else {
      this.setMode('formula');
      this.legacy.onRaceStart(race);
      this.three.onRaceStart(race);
    }
  }

  handleEvent(ev) {
    if (this.mode === 'oval' && this.oval) this.oval.handleEvent(ev);
    else this.three.handleEvent(ev);
  }

  resize() {
    this.legacy.resize();
    this.three.resize();
    if (this.oval) this.oval.resize();
  }

  _drawOvalMinimap(race) {
    const c = this.minimapCanvas;
    const t = race?.track;
    if (!c || !t || t.mode !== 'oval') return;
    const ctx = c.getContext('2d');
    const w = c.clientWidth; const h = c.clientHeight;
    if (!ctx || w < 4 || h < 4) return;
    const dpr = Math.min(2, window.devicePixelRatio || 1);
    if (c.width !== Math.round(w * dpr) || c.height !== Math.round(h * dpr)) {
      c.width = Math.round(w * dpr); c.height = Math.round(h * dpr);
    }
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    ctx.clearRect(0, 0, w, h);
    const b = t.bounds; const padX = 8; const padY = 6;
    const scale = Math.min((w - padX * 2) / b.width, (h - padY * 2) / b.height);
    const ox = (w - b.width * scale) * 0.5 - b.minX * scale;
    const oy = (h - b.height * scale) * 0.5 - b.minY * scale;
    const path = (step = 3) => {
      ctx.beginPath();
      let first = true;
      for (let i = 0; i < t.n; i += step) {
        const x = t.px[i] * scale + ox; const y = t.py[i] * scale + oy;
        if (first) { ctx.moveTo(x, y); first = false; } else ctx.lineTo(x, y);
      }
      ctx.closePath();
    };
    ctx.lineJoin = 'round'; ctx.lineCap = 'round';
    path(); ctx.strokeStyle = 'rgba(5,9,8,0.88)'; ctx.lineWidth = 8.5; ctx.stroke();
    path(); ctx.strokeStyle = '#e9e1ca'; ctx.lineWidth = 4.8; ctx.stroke();
    path(); ctx.strokeStyle = '#2d3d38'; ctx.lineWidth = 2.1; ctx.stroke();
    // Highlight the banked arcs.
    ctx.strokeStyle = 'rgba(255,107,46,0.9)'; ctx.lineWidth = 1.25;
    let open = false;
    for (let i = 0; i <= t.n; i += 3) {
      const j = i % t.n;
      const banked = t.bankNorm[j] > 0.22;
      const x = t.px[j] * scale + ox; const y = t.py[j] * scale + oy;
      if (banked && !open) { ctx.beginPath(); ctx.moveTo(x, y); open = true; }
      else if (banked && open) ctx.lineTo(x, y);
      else if (!banked && open) { ctx.stroke(); open = false; }
    }
    if (open) ctx.stroke();
    // Start / finish tick.
    const a = t.pointAt(0, -t.halfWidth); const bb = t.pointAt(0, t.halfWidth);
    ctx.beginPath(); ctx.moveTo(a.x * scale + ox, a.y * scale + oy); ctx.lineTo(bb.x * scale + ox, bb.y * scale + oy);
    ctx.strokeStyle = '#ff6b2e'; ctx.lineWidth = 1.8; ctx.stroke();
    // Cars: backmarkers first, player last with a direction tick.
    const order = [...race.cars].sort((p, q) => Number(p.isPlayer) - Number(q.isPlayer));
    for (const car of order) {
      const x = car.x * scale + ox; const y = car.y * scale + oy;
      ctx.beginPath(); ctx.arc(x, y, car.isPlayer ? 4.0 : 2.7, 0, Math.PI * 2);
      ctx.fillStyle = car.color; ctx.fill();
      ctx.lineWidth = car.isPlayer ? 1.7 : 1.1;
      ctx.strokeStyle = car.isPlayer ? '#f4ecd8' : 'rgba(8,11,10,0.9)'; ctx.stroke();
      if (car.isPlayer) {
        ctx.beginPath(); ctx.moveTo(x, y); ctx.lineTo(x + Math.cos(car.angle) * 7.5, y + Math.sin(car.angle) * 7.5);
        ctx.strokeStyle = '#f4ecd8'; ctx.lineWidth = 1.4; ctx.stroke();
      }
    }
  }

  render(state, dt = 1 / 60) {
    const inRace = state.mode !== 'menu' && !!state.race;
    if (!inRace) {
      const ovalMenu = this.mode === 'oval';
      this.canvas2d.hidden = ovalMenu;
      this.canvas3d.hidden = true;
      if (this.ovalCanvas) this.ovalCanvas.hidden = true;
      if (!ovalMenu) this.legacy.render(state, dt);
      return;
    }
    const useOval = state.race.mode === 'oval' || this.mode === 'oval';
    this.canvas2d.hidden = true;
    this.canvas3d.hidden = useOval;
    if (this.ovalCanvas) this.ovalCanvas.hidden = !useOval;
    if (useOval) {
      if (!this.oval) this.setMode('oval', state.race.track);
      this.oval.render(state, dt);
      this._drawOvalMinimap(state.race);
    } else {
      this.three.render(state, dt);
      this.legacy.time = this.three.time;
      this.legacy.drawMinimap(state.race, state.mode);
    }
  }

  drawMinimap(race, mode) {
    if (race && race.mode === 'oval') this._drawOvalMinimap(race);
    else this.legacy.drawMinimap(race, mode);
  }
}

void CIRCUIT;
