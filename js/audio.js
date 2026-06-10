// ============================================================================
// Voxelfable — audio.js
// Fully procedural sound design via WebAudio — no audio files. Positional
// 3D audio (distance attenuation + stereo panning relative to view yaw),
// per-material footsteps/digging, combat & creature sounds, ambient biome
// loops (wind, rain), thunder, and underwater muffling.
// ============================================================================

export class AudioSys {
  constructor() {
    this.ctx = null;
    this.volume = 0.8;
    this.listener = { x: 0, y: 0, z: 0, yaw: 0 };
    this.birdTimer = 4;
    this.cricketTimer = 3;
  }

  /** Must be called from a user gesture (pointer lock click). */
  init() {
    if (this.ctx) return;
    const ctx = new (window.AudioContext || window.webkitAudioContext)();
    this.ctx = ctx;
    this.muffle = ctx.createBiquadFilter();
    this.muffle.type = 'lowpass';
    this.muffle.frequency.value = 20000;
    this.master = ctx.createGain();
    this.master.gain.value = this.volume;
    this.master.connect(this.muffle).connect(ctx.destination);

    // shared noise buffer
    const len = ctx.sampleRate * 2;
    this.noiseBuf = ctx.createBuffer(1, len, ctx.sampleRate);
    const d = this.noiseBuf.getChannelData(0);
    for (let i = 0; i < len; i++) d[i] = Math.random() * 2 - 1;

    // ambient loops: wind + rain
    this.windGain = this.#loop(400, 'lowpass');
    this.rainGain = this.#loop(2400, 'bandpass');
  }

  #loop(freq, type) {
    const src = this.ctx.createBufferSource();
    src.buffer = this.noiseBuf; src.loop = true;
    const filt = this.ctx.createBiquadFilter();
    filt.type = type; filt.frequency.value = freq;
    const gain = this.ctx.createGain();
    gain.gain.value = 0;
    src.connect(filt).connect(gain).connect(this.master);
    src.start();
    return gain;
  }

  resume() { if (this.ctx && this.ctx.state === 'suspended') this.ctx.resume(); }
  setVolume(v) { this.volume = v; if (this.master) this.master.gain.value = v; }

  setListener(pos, yaw, underwater) {
    this.listener = { x: pos.x, y: pos.y, z: pos.z, yaw };
    if (this.muffle) {
      const target = underwater ? 600 : 20000;
      this.muffle.frequency.setTargetAtTime(target, this.ctx.currentTime, 0.1);
    }
  }

  /** Returns [volumeScale, pan] for a world position; null if inaudible. */
  #spatial(pos) {
    if (!pos) return [1, 0];
    const dx = pos.x - this.listener.x, dy = pos.y - this.listener.y, dz = pos.z - this.listener.z;
    const dist = Math.sqrt(dx * dx + dy * dy + dz * dz);
    if (dist > 36) return null;
    const vol = Math.max(0.04, 1 - dist / 36);
    // pan: project onto the listener's right vector
    const sin = Math.sin(this.listener.yaw), cos = Math.cos(this.listener.yaw);
    const rightX = cos, rightZ = -sin;
    const pan = dist > 0.5 ? Math.max(-1, Math.min(1, (dx * rightX + dz * rightZ) / dist)) : 0;
    return [vol, pan];
  }

  #out(vol, pan, when = 0) {
    const g = this.ctx.createGain();
    g.gain.value = vol;
    const p = this.ctx.createStereoPanner();
    p.pan.value = pan;
    g.connect(p).connect(this.master);
    return g;
  }

  /** Short tone with optional pitch slide. */
  #tone(freq, dur, { type = 'sine', vol = 0.3, slide = null, pan = 0, when = 0 } = {}) {
    const t = this.ctx.currentTime + when;
    const o = this.ctx.createOscillator();
    o.type = type; o.frequency.setValueAtTime(freq, t);
    if (slide) o.frequency.exponentialRampToValueAtTime(Math.max(20, slide), t + dur);
    const g = this.#out(0, pan);
    g.gain.setValueAtTime(vol, t);
    g.gain.exponentialRampToValueAtTime(0.001, t + dur);
    o.connect(g);
    o.start(t); o.stop(t + dur + 0.05);
  }

  /** Filtered noise burst. */
  #noise(dur, freq, { type = 'bandpass', vol = 0.3, pan = 0, when = 0, q = 1, slide = null } = {}) {
    const t = this.ctx.currentTime + when;
    const src = this.ctx.createBufferSource();
    src.buffer = this.noiseBuf;
    src.playbackRate.value = 0.8 + Math.random() * 0.4;
    const f = this.ctx.createBiquadFilter();
    f.type = type; f.frequency.setValueAtTime(freq, t); f.Q.value = q;
    if (slide) f.frequency.exponentialRampToValueAtTime(Math.max(20, slide), t + dur);
    const g = this.#out(0, pan);
    g.gain.setValueAtTime(vol, t);
    g.gain.exponentialRampToValueAtTime(0.001, t + dur);
    src.connect(f).connect(g);
    src.start(t, Math.random()); src.stop(t + dur + 0.05);
  }

  /** Footstep / dig sound per block material. */
  step(material, pos = null, vol = 0.25) {
    if (!this.ctx) return;
    const s = this.#spatial(pos);
    if (!s) return;
    const [sv, pan] = s;
    const freqs = { grass: 900, wood: 500, stone: 1400, sand: 2200, snow: 2600 };
    this.#noise(0.09, freqs[material] || 1200, { vol: vol * sv, pan, type: material === 'wood' ? 'lowpass' : 'bandpass' });
    if (material === 'stone') this.#noise(0.05, 3000, { vol: 0.1 * sv, pan });
  }

  play(name, pos = null, opt = {}) {
    if (!this.ctx) return;
    const s = this.#spatial(pos);
    if (!s) return;
    const [v, pan] = s;
    switch (name) {
      case 'break': this.#noise(0.18, 1100, { vol: 0.4 * v, pan, slide: 300 }); break;
      case 'place': this.#noise(0.1, 800, { vol: 0.35 * v, pan }); this.#tone(180, 0.08, { vol: 0.12 * v, pan, type: 'triangle' }); break;
      case 'hit': this.#tone(220, 0.12, { vol: 0.3 * v, pan, type: 'triangle', slide: 120 }); this.#noise(0.06, 900, { vol: 0.2 * v, pan }); break;
      case 'crit': this.#tone(720, 0.15, { vol: 0.3 * v, pan, type: 'square', slide: 1100 }); break;
      case 'playerHurt': this.#tone(160, 0.25, { vol: 0.4 * v, pan, type: 'sawtooth', slide: 70 }); break;
      case 'eat': for (let i = 0; i < 3; i++) this.#noise(0.07, 700 + Math.random() * 400, { vol: 0.3, when: i * 0.15 }); break;
      case 'drink': for (let i = 0; i < 3; i++) this.#tone(300 + i * 80, 0.1, { vol: 0.2, when: i * 0.16, type: 'sine', slide: 500 }); break;
      case 'pickup': this.#tone(520, 0.09, { vol: 0.22, type: 'square', slide: 1040 }); break;
      case 'bow': this.#noise(0.25, 600, { vol: 0.3 * v, pan, slide: 2400 }); break;
      case 'arrowHit': this.#noise(0.05, 2500, { vol: 0.25 * v, pan }); break;
      case 'explosion':
        this.#noise(1.1, 350, { type: 'lowpass', vol: 0.9 * v, pan, slide: 60 });
        this.#tone(70, 0.9, { vol: 0.5 * v, pan, type: 'sine', slide: 30 });
        break;
      case 'zombie': this.#tone(140, 0.7, { vol: 0.25 * v, pan, type: 'sawtooth', slide: 90 }); break;
      case 'skeleton': for (let i = 0; i < 4; i++) this.#noise(0.04, 1800, { vol: 0.2 * v, pan, when: i * 0.09 }); break;
      case 'spider': this.#noise(0.4, 4200, { vol: 0.18 * v, pan, q: 3 }); break;
      case 'creeper': this.#noise(0.5, 3000, { vol: 0.15 * v, pan, type: 'highpass' }); break;
      case 'fuse': this.#noise(1.2, 5000, { vol: 0.35 * v, pan, type: 'highpass' }); break;
      case 'golem': this.#tone(80, 0.6, { vol: 0.35 * v, pan, type: 'sawtooth', slide: 50 }); break;
      case 'bossRoar':
        this.#tone(95, 1.4, { vol: 0.6, type: 'sawtooth', slide: 45 });
        this.#noise(1.2, 300, { type: 'lowpass', vol: 0.4 });
        break;
      case 'slam': this.#tone(60, 0.4, { vol: 0.5 * v, pan, type: 'sine', slide: 35 }); this.#noise(0.3, 500, { type: 'lowpass', vol: 0.4 * v, pan }); break;
      case 'mobDeath': this.#tone(300, 0.4, { vol: 0.25 * v, pan, type: 'triangle', slide: 80 }); break;
      case 'splash': this.#noise(0.3, 1200, { vol: 0.35 * v, pan, slide: 500 }); break;
      case 'bite': this.#tone(400, 0.1, { vol: 0.35, type: 'sine', slide: 200 }); this.#noise(0.12, 900, { vol: 0.3, when: 0.05 }); break;
      case 'thunder': {
        const delay = opt.delay || 0;
        this.#noise(2.5, 180, { type: 'lowpass', vol: 0.7, when: delay, slide: 50 });
        this.#noise(0.4, 900, { type: 'lowpass', vol: 0.5, when: delay });
        break;
      }
      case 'door': this.#noise(0.15, 400, { type: 'lowpass', vol: 0.3 * v, pan }); this.#tone(140, 0.12, { vol: 0.15 * v, pan, type: 'square' }); break;
      case 'craft': this.#noise(0.08, 600, { type: 'lowpass', vol: 0.3 }); this.#noise(0.08, 800, { type: 'lowpass', vol: 0.3, when: 0.1 }); break;
      case 'levelup': for (let i = 0; i < 4; i++) this.#tone(440 * Math.pow(1.25, i), 0.18, { vol: 0.2, when: i * 0.1, type: 'triangle' }); break;
      case 'sleep': this.#tone(360, 0.6, { vol: 0.2, type: 'sine', slide: 180 }); break;
      case 'chirp': {
        const base = 2200 + Math.random() * 1500;
        for (let i = 0; i < 2 + Math.random() * 3; i++) this.#tone(base + Math.random() * 600, 0.08, { vol: 0.07 * v, pan, type: 'sine', slide: base + 800, when: i * 0.12 });
        break;
      }
      case 'cricket': for (let i = 0; i < 5; i++) this.#tone(4200, 0.03, { vol: 0.04, when: i * 0.07, type: 'square' }); break;
    }
  }

  /** Called each frame: ambient mix follows weather/time/biome. */
  updateAmbience(dt, env, windSpeed) {
    if (!this.ctx) return;
    const t = this.ctx.currentTime;
    this.windGain.gain.setTargetAtTime(0.02 + windSpeed * 0.012, t, 0.5);
    this.rainGain.gain.setTargetAtTime(env.wet * (env.snowing ? 0.02 : 0.16), t, 0.8);

    if (env.day > 0.5 && env.wet < 0.4) {
      this.birdTimer -= dt;
      if (this.birdTimer <= 0) {
        this.birdTimer = 3 + Math.random() * 9;
        const a = Math.random() * 6.28;
        this.play('chirp', { x: this.listener.x + Math.cos(a) * 14, y: this.listener.y + 6, z: this.listener.z + Math.sin(a) * 14 });
      }
    }
    if (env.day < 0.2) {
      this.cricketTimer -= dt;
      if (this.cricketTimer <= 0) {
        this.cricketTimer = 2 + Math.random() * 6;
        this.play('cricket');
      }
    }
  }
}
