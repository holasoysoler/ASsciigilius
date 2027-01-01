// Main-thread side of the persistent AudioWorklet synth. Each animation tick
// posts a tiny state snapshot instead of allocating an audio buffer.

import { POOL_MAX } from './sim.js?v=12';

export class AudioEngine {
  constructor() {
    this.ctx = null;
    this.master = null;
    this.node = null;
    this.active = false;
    this.muted = false;
    this.nextTime = 0;
    this.ready = false;
  }

  async enable() {
    if (!this.ctx) {
      const AC = window.AudioContext || window.webkitAudioContext;
      this.ctx = new AC();
      this.master = this.ctx.createGain();
      this.master.gain.value = 0.9;
      this.master.connect(this.ctx.destination);
      try {
        await this.ctx.audioWorklet.addModule(new URL('./audio-worklet.js?v=12', import.meta.url));
        this.node = new AudioWorkletNode(this.ctx, 'asp-synth', {
          numberOfInputs: 0,
          numberOfOutputs: 1,
          outputChannelCount: [1],
        });
        this.node.connect(this.master);
        this.active = true;
        this.ready = true;
      } catch (err) {
        console.warn('audio worklet unavailable', err);
      }
    }
    await this.ctx.resume();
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
    if (!this.active || !this.node) return;
    const stalks = [];
    for (let si = 0; si < 5; si++) {
      const s = sim.stalks[si];
      const ph = [];
      for (let k = 0; k < s.np && k < 11; k++) ph.push(s.ph[k] ? s.ph[k].col : 0);
      stalks.push({ on: s.on, state: s.state, r: s.r, col: s.col, np: s.np, ph });
    }
    const tips = [];
    for (let i = 0; i < sim.n_tips; i++) {
      const t = sim.tips[i];
      if (t.on) tips.push([i, t.col]);
    }
    let air = 0;
    for (let i = 0; i < sim.spores.length; i++) {
      if (sim.spores[i].on && !sim.spores[i].landed) air++;
    }
    this.node.port.postMessage({
      tick: sim.tick_n,
      pattern: sim.pattern,
      stats: sim.stats,
      impactId: sim.impactId,
      impact: sim.lastImpact,
      impactEnergy: sim.impactEnergy,
      poolFrac: Math.min(Math.max(sim.pool / POOL_MAX, 0), 1),
      gate: sim.bio_gate,
      air,
      stalks,
      tips,
    });
  }
}
