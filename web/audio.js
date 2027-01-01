// Same sonification as render_audio() in main.blood, played through WebAudio.
// One tick produces 4410 samples (0.1 s) of mono float audio scheduled in order.

import { POOL_MAX, BIO_DT } from './sim.js';

const SR = 44100;
const NSAMP = 4410;
const TAU = Math.PI * 2;

function noteOfColor(c) {
  const v = c < 16 ? 0 : c - 16;
  const r = Math.floor(v / 36);
  const g = Math.floor(v / 6) % 6;
  const b = v % 6;
  const idx = (r * 5 + g * 3 + b * 2) % 7;
  const scale = [130.81, 146.83, 164.81, 196.0, 220.0, 261.63, 293.66];
  return scale[idx];
}

function addTone(mix, start, n, f, amp, t0) {
  for (let k = 0; k < n; k++) {
    const i = start + k;
    if (i >= NSAMP) break;
    const t = t0 + i / 44100;
    const env = 1 - k / n;
    mix[i] += Math.sin(TAU * f * t) * amp * env * env;
  }
}

export class AudioEngine {
  constructor() {
    this.ctx = null;
    this.master = null;
    this.active = false;
    this.muted = false;
    this.nextTime = 0;
  }

  async enable() {
    if (!this.ctx) {
      const AC = window.AudioContext || window.webkitAudioContext;
      this.ctx = new AC();
      this.master = this.ctx.createGain();
      this.master.gain.value = 0.9;
      this.master.connect(this.ctx.destination);
    }
    await this.ctx.resume();
    this.active = true;
    this.nextTime = this.ctx.currentTime + 0.05;
  }

  setMuted(m) {
    this.muted = m;
    if (this.master) {
      this.master.gain.setTargetAtTime(m ? 0 : 0.9, this.ctx.currentTime, 0.02);
    }
  }

  suspend() {
    if (this.ctx && this.ctx.state === 'running') this.ctx.suspend();
  }
  resume() {
    if (this.ctx && this.ctx.state === 'suspended') this.ctx.resume();
  }

  scheduleTick(sim) {
    if (!this.active || !this.ctx) return;
    const now = this.ctx.currentTime;
    if (this.nextTime < now) this.nextTime = now + 0.03;
    // never let a stalled main thread queue audio far into the future
    if (this.nextTime > now + 0.4) this.nextTime = now + 0.03;

    const mix = new Float32Array(NSAMP);
    const t0 = sim.tick_n * 0.1;
    const dt = 1 / 44100;
    const poolFrac = Math.min(Math.max(sim.pool / POOL_MAX, 0), 1);
    const gate = sim.bio_gate;
    let air = 0;
    for (let i = 0; i < sim.spores.length; i++) if (sim.spores[i].on && !sim.spores[i].landed) air++;

    const fDrone = 55 + 44 * poolFrac;
    const aDrone = (0.05 + 0.06 * poolFrac) * (0.55 + 0.45 * gate);
    for (let i = 0; i < NSAMP; i++) {
      const t = t0 + i * dt;
      const trem = gate < 0.999 ? 1 - (1 - gate) * 0.5 * (1 + Math.sin(TAU * 3 * t)) : 1;
      const base = Math.sin(TAU * fDrone * t) * 0.75 + Math.sin(TAU * fDrone * 1.5 * t) * 0.25;
      const noise = Math.sin(t * 1847) * Math.sin(t * 2953) * 0.004 * air;
      mix[i] = base * aDrone * trem + noise * gate;
    }

    for (let si = 0; si < 5; si++) {
      const s = sim.stalks[si];
      if (!s.on || s.state < 1 || s.state >= 5) continue;
      const note = noteOfColor(s.col);
      const stage = s.state === 1 ? 0.55 + 0.45 * Math.min(Math.max(s.r / 3.1, 0), 1)
        : s.state === 3 ? 1.5 : 1.0;
      const amp = 0.035 * gate * (s.state === 4 ? 0.6 : 1.0);
      const f = note * stage;
      for (let i = 0; i < NSAMP; i++) {
        const t = t0 + i * dt;
        const ph = TAU * f * t;
        const v = Math.sin(ph) + 0.35 * Math.sin(ph * 2) + (s.state === 3 ? 0.2 * Math.sin(ph * 3) : 0);
        mix[i] += v * amp;
      }
    }

    for (let i = 0; i < sim.n_tips; i++) {
      const tip = sim.tips[i];
      if (!tip.on) continue;
      if ((i * 29 + sim.tick_n * 13) % 97 < 3) {
        const off = (i * 631 + sim.tick_n * 137) % 4200;
        const f = noteOfColor(tip.col) * 4;
        addTone(mix, off, 900, f, 0.018 * gate, t0);
      }
    }

    for (let si = 0; si < 5; si++) {
      const s = sim.stalks[si];
      if (s.on && s.state === 3 && s.np > 0) {
        const k = (sim.tick_n + si * 3) % s.np;
        const ph = s.ph[k];
        const off = 1500 + ((sim.tick_n * 173 + si * 311) % 2400);
        addTone(mix, off, 1600, noteOfColor(ph.col) * 2, 0.035 * gate, t0);
      }
    }

    const buf = this.ctx.createBuffer(1, NSAMP, SR);
    const data = buf.getChannelData(0);
    for (let i = 0; i < NSAMP; i++) data[i] = Math.max(-0.95, Math.min(0.95, mix[i]));
    const src = this.ctx.createBufferSource();
    src.buffer = buf;
    src.connect(this.master);
    src.onended = () => { try { src.disconnect(); } catch (e) {} };
    src.start(this.nextTime);
    this.nextTime += 0.1;
  }
}
