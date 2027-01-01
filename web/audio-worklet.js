// Persistent WebAudio synth. One AudioWorkletNode for the whole session:
// no per-tick buffers or nodes, so the audio thread never accumulates memory
// and cannot drift out of sync with the animation.

const SR = sampleRate;
const TAU = Math.PI * 2;
const SIN_N = 4096;
const SIN = new Float32Array(SIN_N);
for (let i = 0; i < SIN_N; i++) SIN[i] = Math.sin((i / SIN_N) * TAU);
const sin = (ph) => {
  let i = Math.floor((ph * (SIN_N / TAU)) % SIN_N);
  if (i < 0) i += SIN_N;
  return SIN[i];
};

function noteOfColor(c) {
  const v = c < 16 ? 0 : c - 16;
  const r = Math.floor(v / 36);
  const g = Math.floor(v / 6) % 6;
  const b = v % 6;
  const idx = (r * 5 + g * 3 + b * 2) % 7;
  return [130.81, 146.83, 164.81, 196.0, 220.0, 261.63, 293.66][idx];
}

class AspSynth extends AudioWorkletProcessor {
  constructor() {
    super();
    this.st = null;
    this.t = 0;
    this.events = [];
    this.phDrone = 0;
    this.phFifth = 0;
    this.phV = new Float64Array(5);
    this.impactId = 0;
    this.port.onmessage = (e) => {
      const prev = this.st && this.st.tick;
      this.st = e.data;
      if (!prev || e.data.tick !== prev || (e.data.impactId && e.data.impactId !== this.impactId)) this.onTick();
      if (this.events.length > 64) this.events.splice(0, this.events.length - 64);
    };
  }

  onTick() {
    const st = this.st;
    if (!st) return;
    const gate = st.gate;
    const p = st.pattern | 0;
    const s = st.stats || {};
    if (st.impactId && st.impactId !== this.impactId) {
      this.impactId = st.impactId;
      const impact = [
        { f: 72, amp: 0.085, dur: 2600 },    // micelio: tierra húmeda
        { f: 920, amp: 0.055, dur: 1800 },   // escarcha: cristal
        { f: 55, amp: 0.10, dur: 3200 },     // coral: golpe sordo
        { f: 240, amp: 0.06, dur: 1200 },    // anillos: piedra seca
        { f: 95, amp: 0.09, dur: 2200 },     // biofilm: chasquido húmedo
      ][p];
      const mass = (st.impact && st.impact.mass) || 0;
      const scale = Math.min(2.2, Math.max(0.12, mass / 30000));
      const x = st.impact ? st.impact.x : 0.5;
      this.events.push({
        start: this.t + 0.002,
        dur: impact.dur / SR,
        f: impact.f * (0.8 + 0.4 * x),
        amp: impact.amp * scale,
        noise: true,
      });
    }
    if (p === 3 && st.tick % 16 === 0) {
      // One bell per deposition band: the same 16-tick pulse that draws the rings.
      const col = st.tips.length ? st.tips[0][1] : 0;
      this.events.push({ start: this.t + 0.01, dur: 3200 / SR, f: noteOfColor(col) * 2, amp: 0.045 * gate });
    }
    for (let i = 0; i < st.tips.length; i++) {
      const idx = st.tips[i][0];
      const col = st.tips[i][1];
      const note = noteOfColor(col);
      if (p === 0 && (idx * 29 + st.tick * 13) % 97 < 3) {
        const off = (idx * 631 + st.tick * 137) % 4200;
        this.events.push({ start: this.t + off / SR, dur: 900 / SR, f: note * 4, amp: 0.018 * gate });
      } else if (p === 1 && (idx * 29 + st.tick * 13) % 113 < 2) {
        const off = (idx * 631 + st.tick * 137) % 4200;
        this.events.push({ start: this.t + off / SR, dur: 2400 / SR, f: note * 8, amp: 0.014 * gate });
      } else if (p === 2 && (idx * 29 + st.tick * 13) % 101 < 2) {
        const off = (idx * 421 + st.tick * 97) % 4200;
        this.events.push({ start: this.t + off / SR, dur: 1800 / SR, f: note * 2, amp: 0.020 * gate });
      } else if (p === 4 && (idx * 29 + st.tick * 13) % 53 < 3) {
        const off = (idx * 211 + st.tick * 73) % 4200;
        this.events.push({ start: this.t + off / SR, dur: 500 / SR, f: note, amp: 0.012 * gate });
      }
    }
    if (p === 0) {
      for (let si = 0; si < 5; si++) {
        const s2 = st.stalks[si];
        if (s2.on && s2.state === 3 && s2.np > 0) {
          const k = (st.tick + si * 3) % s2.np;
          const col = s2.ph[k];
          const off = 1500 + ((st.tick * 173 + si * 311) % 2400);
          this.events.push({ start: this.t + off / SR, dur: 1600 / SR, f: noteOfColor(col) * 2, amp: 0.035 * gate });
        }
      }
    }
  }

  process(inputs, outputs) {
    const out = outputs[0][0];
    const n = out.length;
    const st = this.st;
    if (!st) { out.fill(0); return true; }

    const gate = st.gate;
    const p = st.pattern | 0;
    const s = st.stats || {};
    const dt = 1 / SR;
    const fDrone = p === 1 ? 110 + 70 * (s.spread || 0)
      : p === 2 ? 48 + 28 * (s.front || 0)
      : p === 3 ? 62 + 35 * (((st.tick >> 4) % 7) / 7)
      : p === 4 ? 42 + 20 * (s.tips || 0)
      : 55 + 44 * st.poolFrac;
    const shock = st.impactEnergy || 0;
    const aDrone = (0.05 + 0.06 * st.poolFrac) * (0.55 + 0.45 * gate) * (1 - 0.65 * shock);
    const noiseAmt = (p === 4 ? (s.ink || 0) * 25 : st.air) + shock * 12;
    const fV = [0, 0, 0, 0, 0];
    const aV = [0, 0, 0, 0, 0];
    for (let si = 0; si < 5; si++) {
      const s = st.stalks[si];
      if (s.on && s.state >= 1 && s.state < 5) {
        const note = noteOfColor(s.col);
        const stage = s.state === 1 ? 0.55 + 0.45 * Math.min(Math.max(s.r / 3.1, 0), 1)
          : s.state === 3 ? 1.5 : 1.0;
        fV[si] = note * stage;
        aV[si] = 0.035 * gate * (s.state === 4 ? 0.6 : 1.0) * (1 - 0.5 * shock);
      }
    }

    for (let i = 0; i < n; i++) {
      this.t += dt;
      const t = this.t;
      const trem = gate < 0.999 ? 1 - (1 - gate) * 0.5 * (1 + sin(TAU * 3 * t)) : 1;
      let v = (sin(this.phDrone) * 0.75 + sin(this.phFifth) * 0.25) * aDrone * trem;
      this.phDrone += TAU * fDrone * dt;
      this.phFifth += TAU * fDrone * 1.5 * dt;
      if (this.phDrone > TAU * 1024) this.phDrone -= TAU * 1024;
      if (this.phFifth > TAU * 1024) this.phFifth -= TAU * 1024;
      v += sin(t * 1847) * sin(t * 2953) * 0.004 * noiseAmt * gate;
      v *= 1 - 0.12 * shock;
      if (p === 1) {
        // Brittle inharmonic shimmer follows the crystal spread.
        const sh = 0.008 + 0.010 * (s.spread || 0);
        v += (sin(TAU * fDrone * 8 * t) + 0.6 * sin(TAU * fDrone * 8.03 * t)) * sh * gate;
      } else if (p === 2) {
        // Slow warm swell as the coral fans rise.
        v += sin(TAU * fDrone * 1.5 * t) * 0.022 * (0.5 + 0.5 * sin(TAU * 0.13 * t)) * gate;
      } else if (p === 3) {
        // Banded pulse synced to the 16-tick mineral deposition.
        const band = (st.tick % 16) < 4 ? 1 : 0.35;
        v += sin(TAU * fDrone * 3 * t) * 0.028 * band * gate;
      }
      for (let si = 0; si < 5; si++) {
        if (aV[si] > 0) {
          const ph = this.phV[si];
          const harm = sin(ph) + 0.35 * sin(ph * 2)
            + (st.stalks[si].state === 3 ? 0.2 * sin(ph * 3) : 0);
          v += harm * aV[si];
          this.phV[si] = ph + TAU * fV[si] * dt;
          if (this.phV[si] > TAU * 1024) this.phV[si] -= TAU * 1024;
        }
      }
      out[i] = v > 0.95 ? 0.95 : v < -0.95 ? -0.95 : v;
    }

    // short events (hyphal grains and phialide plucks)
    if (this.events.length) {
      const blockStart = this.t - n * dt;
      const remaining = [];
      for (let e = 0; e < this.events.length; e++) {
        const ev = this.events[e];
        if (ev.start + ev.dur < blockStart) continue;
        const s0 = Math.max(0, Math.ceil((ev.start - blockStart) * SR));
        const s1 = Math.min(n, Math.ceil((ev.start + ev.dur - blockStart) * SR));
        for (let i = s0; i < s1; i++) {
          const tt = blockStart + i * dt - ev.start;
          const env = 1 - tt / ev.dur;
          const wave = ev.noise
            ? sin(TAU * ev.f * tt) * 0.5 + sin(TAU * ev.f * 2.7 * tt) * 0.3 + sin(TAU * ev.f * 5.3 * tt) * 0.2
            : sin(TAU * ev.f * tt);
          let v = out[i] + wave * ev.amp * env * env;
          out[i] = v > 0.95 ? 0.95 : v < -0.95 ? -0.95 : v;
        }
        if (ev.start + ev.dur >= this.t) remaining.push(ev);
      }
      this.events = remaining;
    }
    return true;
  }
}

registerProcessor('asp-synth', AspSynth);
