// Tiny procedural Web Audio engine. No assets, no network, no dependencies.

export class SoundManager {
  constructor(settings = {}) {
    this.enabled = settings.sound !== false;
    this.ctx = null;
    this.master = null;
    this.engine = null;
    this.noiseBuffer = null;
    this.engineActive = false;
    this.paused = false;
    this.lastUpdate = 0;
  }

  _buildNoise() {
    const ctx = this.ctx;
    const length = Math.floor(ctx.sampleRate * 1.5);
    const buffer = ctx.createBuffer(1, length, ctx.sampleRate);
    const data = buffer.getChannelData(0);
    let last = 0;
    for (let i = 0; i < length; i++) {
      const white = Math.random() * 2 - 1;
      last = last * 0.55 + white * 0.45;
      data[i] = last;
    }
    this.noiseBuffer = buffer;
  }

  _ensure() {
    if (this.ctx) {
      if (this.ctx.state === 'suspended') this.ctx.resume().catch(() => {});
      return true;
    }
    const AC = window.AudioContext || window.webkitAudioContext;
    if (!AC) return false;
    try {
      this.ctx = new AC();
      this.master = this.ctx.createGain();
      this.master.gain.value = this.enabled ? 0.55 : 0;
      const comp = this.ctx.createDynamicsCompressor();
      comp.threshold.value = -18;
      comp.knee.value = 18;
      comp.ratio.value = 5;
      comp.attack.value = 0.008;
      comp.release.value = 0.18;
      this.master.connect(comp);
      comp.connect(this.ctx.destination);
      this._buildNoise();
      this._buildEngine();
      return true;
    } catch {
      this.ctx = null;
      return false;
    }
  }

  _buildEngine() {
    const ctx = this.ctx;
    const engineGain = ctx.createGain();
    engineGain.gain.value = 0;
    const filter = ctx.createBiquadFilter();
    filter.type = 'lowpass';
    filter.frequency.value = 800;
    filter.Q.value = 1.1;
    const saw = ctx.createOscillator();
    saw.type = 'sawtooth';
    saw.frequency.value = 95;
    const square = ctx.createOscillator();
    square.type = 'square';
    square.frequency.value = 47.5;
    const whine = ctx.createOscillator();
    whine.type = 'triangle';
    whine.frequency.value = 380;
    const sawGain = ctx.createGain();
    sawGain.gain.value = 0.42;
    const sqGain = ctx.createGain();
    sqGain.gain.value = 0.22;
    const whineGain = ctx.createGain();
    whineGain.gain.value = 0.11;
    saw.connect(sawGain).connect(filter);
    square.connect(sqGain).connect(filter);
    whine.connect(whineGain).connect(filter);
    filter.connect(engineGain).connect(this.master);

    saw.start();
    square.start();
    whine.start();
    // Wind noise was intentionally removed: only the engine synthesizer
    // remains in the continuous mix.
    this.engine = { saw, square, whine, filter, engineGain };
  }

  setEnabled(enabled) {
    this.enabled = !!enabled;
    if (this.master && this.ctx) {
      this.master.gain.setTargetAtTime(this.enabled ? 0.55 : 0, this.ctx.currentTime, 0.03);
    }
  }

  startEngine() {
    if (!this.enabled) return;
    if (!this._ensure()) return;
    if (this.ctx.state === 'suspended') this.ctx.resume().catch(() => {});
    this.engineActive = true;
    this.paused = false;
  }

  stopEngine() {
    this.engineActive = false;
    if (this.engine && this.ctx) {
      const t = this.ctx.currentTime;
      this.engine.engineGain.gain.setTargetAtTime(0, t, 0.08);
    }
  }

  setPaused(paused) {
    this.paused = paused;
    if (paused) {
      if (this.engine && this.ctx) {
        const t = this.ctx.currentTime;
        this.engine.engineGain.gain.setTargetAtTime(0.004, t, 0.05);
      }
    }
  }

  /** Called every rendered frame while a session exists. */
  update(player, active) {
    if (!this.ctx || !this.engine || !this.enabled) return;
    const t = this.ctx.currentTime;
    if (t - this.lastUpdate < 0.03) return;
    this.lastUpdate = t;
    const on = active && this.engineActive && !this.paused;
    const rpm = player ? player.rpm : 0.18;
    const gear = player ? player.gear : 1;
    const throttle = player ? player.throttle : 0;
    const base = 58 + rpm * 255 + gear * 11 + (throttle > 0.3 ? 12 : 0);
    this.engine.saw.frequency.setTargetAtTime(base, t, 0.035);
    this.engine.square.frequency.setTargetAtTime(base * 0.501, t, 0.035);
    this.engine.whine.frequency.setTargetAtTime(base * 3.05 + 80, t, 0.05);
    this.engine.filter.frequency.setTargetAtTime(520 + rpm * 1500 + throttle * 420, t, 0.05);
    const engineVol = on ? 0.028 + 0.042 * rpm + 0.016 * throttle : 0;
    this.engine.engineGain.gain.setTargetAtTime(engineVol, t, 0.06);
  }

  _tone({ freq = 660, endFreq = null, dur = 0.12, type = 'sine', gain = 0.09, when = 0, attack = 0.008 }) {
    const ctx = this.ctx;
    const t0 = ctx.currentTime + when;
    const osc = ctx.createOscillator();
    const g = ctx.createGain();
    osc.type = type;
    osc.frequency.setValueAtTime(freq, t0);
    if (endFreq != null) osc.frequency.exponentialRampToValueAtTime(Math.max(20, endFreq), t0 + dur);
    g.gain.setValueAtTime(0.0001, t0);
    g.gain.exponentialRampToValueAtTime(Math.max(0.0002, gain), t0 + attack);
    g.gain.exponentialRampToValueAtTime(0.0001, t0 + dur);
    osc.connect(g).connect(this.master);
    osc.start(t0);
    osc.stop(t0 + dur + 0.03);
  }

  _noise({ dur = 0.25, gain = 0.08, freq = 1000, endFreq = null, q = 0.9, type = 'bandpass', when = 0 }) {
    const ctx = this.ctx;
    const t0 = ctx.currentTime + when;
    const src = ctx.createBufferSource();
    src.buffer = this.noiseBuffer;
    src.loop = true;
    const f = ctx.createBiquadFilter();
    f.type = type;
    f.frequency.setValueAtTime(freq, t0);
    if (endFreq != null) f.frequency.exponentialRampToValueAtTime(Math.max(40, endFreq), t0 + dur);
    f.Q.value = q;
    const g = ctx.createGain();
    g.gain.setValueAtTime(0.0001, t0);
    g.gain.exponentialRampToValueAtTime(Math.max(0.0002, gain), t0 + 0.012);
    g.gain.exponentialRampToValueAtTime(0.0001, t0 + dur);
    src.connect(f).connect(g).connect(this.master);
    src.start(t0);
    src.stop(t0 + dur + 0.05);
  }

  /** Event stings. Safe to call when sound is disabled or no context exists yet. */
  play(name, detail = {}) {
    if (!this.enabled) return;
    if (!this.ctx) {
      if (name === 'menu') return;
      if (!this._ensure()) return;
    }
    if (this.ctx.state === 'suspended') this.ctx.resume().catch(() => {});
    switch (name) {
      case 'light':
        this._tone({ freq: 660, dur: 0.085, type: 'square', gain: 0.055 });
        this._tone({ freq: 330, dur: 0.085, type: 'sine', gain: 0.035 });
        break;
      case 'go':
        this._tone({ freq: 1040, dur: 0.34, type: 'sine', gain: 0.11 });
        this._tone({ freq: 1560, dur: 0.4, type: 'sine', gain: 0.075, when: 0.05 });
        this._noise({ dur: 0.55, gain: 0.07, freq: 500, endFreq: 2400, q: 0.7 });
        break;
      case 'lap':
        this._tone({ freq: 880, dur: 0.13, gain: 0.075, type: 'triangle' });
        this._tone({ freq: 1320, dur: 0.21, gain: 0.075, type: 'triangle', when: 0.11 });
        break;
      case 'fastest':
        this._tone({ freq: 988, dur: 0.12, gain: 0.06, type: 'triangle' });
        this._tone({ freq: 1319, dur: 0.12, gain: 0.06, type: 'triangle', when: 0.1 });
        this._tone({ freq: 1760, dur: 0.3, gain: 0.075, type: 'triangle', when: 0.2 });
        break;
      case 'final-lap':
        this._tone({ freq: 523, dur: 0.14, gain: 0.065, type: 'square' });
        this._tone({ freq: 784, dur: 0.24, gain: 0.065, type: 'square', when: 0.15 });
        break;
      case 'drs-open':
        this._noise({ dur: 0.4, gain: 0.1, freq: 380, endFreq: 2800, q: 1.1 });
        this._tone({ freq: 620, endFreq: 1480, dur: 0.26, gain: 0.055, type: 'sawtooth' });
        break;
      case 'drs-ready':
        this._tone({ freq: 1175, dur: 0.1, gain: 0.055, type: 'sine' });
        this._tone({ freq: 1568, dur: 0.16, gain: 0.055, type: 'sine', when: 0.09 });
        break;
      case 'overtake':
        this._tone({ freq: 659, endFreq: 988, dur: 0.16, gain: 0.07, type: 'triangle' });
        this._tone({ freq: 1319, dur: 0.18, gain: 0.05, type: 'sine', when: 0.12 });
        break;
      case 'lost':
        this._tone({ freq: 440, endFreq: 294, dur: 0.2, gain: 0.055, type: 'triangle' });
        break;
      case 'collision': {
        const g = Math.min(0.18, 0.04 + (detail.strength || 0.3) * 0.13);
        this._noise({ dur: 0.16, gain: g, freq: 180, endFreq: 90, q: 0.55, type: 'lowpass' });
        this._tone({ freq: 82, endFreq: 46, dur: 0.17, gain: g * 0.8, type: 'sine' });
        break;
      }
      case 'wall':
        this._noise({ dur: 0.24, gain: 0.13, freq: 260, endFreq: 100, q: 0.5, type: 'lowpass' });
        break;
      case 'recover':
        this._tone({ freq: 380, endFreq: 760, dur: 0.26, gain: 0.055, type: 'sine' });
        break;
      case 'finish':
        [523.25, 659.25, 783.99, 1046.5, 1318.5].forEach((f, i) => {
          this._tone({ freq: f, dur: i === 4 ? 0.65 : 0.22, gain: 0.085, type: 'triangle', when: i * 0.13 });
        });
        this._noise({ dur: 0.9, gain: 0.035, freq: 600, endFreq: 3000, when: 0.3, q: 0.6 });
        break;
      case 'ui':
        this._tone({ freq: 720, dur: 0.045, gain: 0.03, type: 'sine' });
        break;
      case 'error':
        this._tone({ freq: 190, dur: 0.1, gain: 0.04, type: 'square' });
        break;
      default:
        break;
    }
  }
}
