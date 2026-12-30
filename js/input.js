// Unified keyboard, multi-touch and basic gamepad input.

const DRIVE_KEYS = new Set([
  'KeyW', 'KeyS', 'KeyA', 'KeyD',
  'ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight',
  'Space', 'KeyR', 'ShiftLeft', 'ShiftRight',
]);

export class InputManager {
  constructor(options = {}) {
    this.onDrs = options.onDrs || (() => {});
    this.onRecover = options.onRecover || (() => {});
    this.onSlingshot = options.onSlingshot || (() => {});
    this.onAnyInput = options.onAnyInput || (() => {});
    this.keys = new Set();
    this.touchPointers = new Map();
    this.touchButtons = new Map();
    this.active = false;
    this.padPrev = { drs: false };
    this.padConnected = false;

    this._onKeyDown = this._onKeyDown.bind(this);
    this._onKeyUp = this._onKeyUp.bind(this);
    this._onBlur = this._onBlur.bind(this);
    this._onPointerDown = this._onPointerDown.bind(this);
    this._onPointerUp = this._onPointerUp.bind(this);
    window.addEventListener('keydown', this._onKeyDown);
    window.addEventListener('keyup', this._onKeyUp);
    window.addEventListener('blur', this._onBlur);
    document.addEventListener('visibilitychange', () => {
      if (document.hidden) this.clear();
    });
    this._setupTouch();
    if (navigator.maxTouchPoints > 0 || window.matchMedia?.('(pointer: coarse)').matches) {
      document.body.classList.add('touch-device');
    }
  }

  _setupTouch() {
    const ids = ['touchLeft', 'touchRight', 'touchThrottle', 'touchBrake', 'touchDrs'];
    for (const id of ids) {
      const el = document.getElementById(id);
      if (!el) continue;
      const action = el.dataset.action;
      this.touchButtons.set(action, el);
      el.addEventListener('pointerdown', this._onPointerDown, { passive: false });
      el.addEventListener('pointerup', this._onPointerUp, { passive: false });
      el.addEventListener('pointercancel', this._onPointerUp, { passive: false });
      el.addEventListener('lostpointercapture', this._onPointerUp, { passive: false });
      el.addEventListener('contextmenu', (e) => e.preventDefault());
    }
    window.addEventListener('touchstart', () => {
      if (!document.body.classList.contains('touch-device')) {
        document.body.classList.add('touch-device');
      }
    }, { passive: true, once: true });
  }

  setActive(active) {
    this.active = active;
    if (!active) this.clear();
  }

  _onPointerDown(e) {
    if (!this.active) return;
    e.preventDefault();
    const el = e.currentTarget;
    const action = el.dataset.action;
    this.onAnyInput();
    if (el.setPointerCapture && e.pointerId != null) {
      try { el.setPointerCapture(e.pointerId); } catch { /* ignore */ }
    }
    if (action === 'drs') {
      el.classList.add('is-down');
      this.onDrs();
      window.setTimeout(() => el.classList.remove('is-down'), 140);
      return;
    }
    this.touchPointers.set(e.pointerId, action);
    this._refreshTouchClasses();
  }

  _onPointerUp(e) {
    const action = e.currentTarget?.dataset?.action;
    if (action && action !== 'drs') {
      if (this.touchPointers.get(e.pointerId) === action) {
        this.touchPointers.delete(e.pointerId);
      } else {
        // Pointer capture can deliver the up event to the same button even if
        // the map was altered; remove any matching pointer entry.
        for (const [pid, act] of this.touchPointers) {
          if (act === action) this.touchPointers.delete(pid);
        }
      }
    }
    this._refreshTouchClasses();
  }

  _refreshTouchClasses() {
    const down = new Set(this.touchPointers.values());
    for (const [action, el] of this.touchButtons) {
      if (action === 'drs') continue;
      el.classList.toggle('is-down', down.has(action));
    }
  }

  _onKeyDown(e) {
    if (!DRIVE_KEYS.has(e.code)) return;
    const state = document.body.dataset.state;
    if (state === 'menu' || state === 'finished') return;
    if (state === 'paused') return;
    e.preventDefault();
    if (!this.active) return;
    this.onAnyInput();
    if (e.code === 'ShiftLeft' || e.code === 'ShiftRight') {
      if (!e.repeat) this.onSlingshot();
      return;
    }
    if (e.code === 'Space') {
      if (!e.repeat) this.onDrs();
      return;
    }
    if (e.code === 'KeyR') {
      if (!e.repeat) this.onRecover();
      return;
    }
    this.keys.add(e.code);
  }

  _onKeyUp(e) {
    if (DRIVE_KEYS.has(e.code)) {
      this.keys.delete(e.code);
    }
  }

  _onBlur() {
    this.clear();
  }

  clear() {
    this.keys.clear();
    this.touchPointers.clear();
    this._refreshTouchClasses();
  }

  _pollGamepad() {
    if (!navigator.getGamepads) return null;
    let pads;
    try { pads = navigator.getGamepads(); } catch { return null; }
    for (const pad of pads || []) {
      if (!pad || !pad.connected) continue;
      this.padConnected = true;
      const axis = pad.axes?.[0] ?? 0;
      const steer = Math.abs(axis) > 0.14 ? axis : 0;
      const throttle = pad.buttons?.[7]?.value || 0;
      const brake = pad.buttons?.[6]?.value || 0;
      const drs = !!pad.buttons?.[0]?.pressed;
      if (drs && !this.padPrev.drs && this.active) this.onDrs();
      this.padPrev.drs = drs;
      return { steer, throttle, brake };
    }
    this.padConnected = false;
    return null;
  }

  /** Analogue-ish input snapshot consumed by the fixed-step Race. */
  getPlayerInputs() {
    const k = this.keys;
    const t = new Set(this.touchPointers.values());
    let left = k.has('KeyA') || k.has('ArrowLeft') || t.has('left');
    let right = k.has('KeyD') || k.has('ArrowRight') || t.has('right');
    let throttle = k.has('KeyW') || k.has('ArrowUp') || t.has('throttle') ? 1 : 0;
    let brake = k.has('KeyS') || k.has('ArrowDown') || t.has('brake') ? 1 : 0;
    let steer = (right ? 1 : 0) - (left ? 1 : 0);
    const pad = this._pollGamepad();
    if (pad) {
      if (Math.abs(pad.steer) > Math.abs(steer)) steer = pad.steer;
      if (pad.throttle > throttle) throttle = pad.throttle;
      if (pad.brake > brake) brake = pad.brake;
    }
    return {
      steer: Math.max(-1, Math.min(1, steer)),
      throttle: Math.max(0, Math.min(1, throttle)),
      brake: Math.max(0, Math.min(1, brake)),
    };
  }

  /** Health check used by the debug/automation layer. */
  getTouchState() {
    return { pointers: [...this.touchPointers.values()], active: this.active, keys: [...this.keys] };
  }
}
