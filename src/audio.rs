//! Generative synth port of web/audio-worklet.js. Generates one 0.1 s
//! (4410 samples) s16le PCM block per simulation tick, streamed to paplay.

use crate::sim::{note_of_color, Sim};
use std::sync::LazyLock;
use std::time::{SystemTime, UNIX_EPOCH};

pub const SR: usize = 44100;
pub const NSAMP: usize = 4410;
pub const TAU: f64 = std::f64::consts::TAU;
pub const NOTE_SCALE: [f64; 7] = [130.81, 146.83, 164.81, 196.0, 220.0, 261.63, 293.66];

const SIN_N: usize = 4096;
fn sin_lut(ph: f64) -> f64 {
    let mut i = ((ph * (SIN_N as f64 / TAU)) as i64) % SIN_N as i64;
    if i < 0 { i += SIN_N as i64; }
    SIN_TABLE[i as usize]
}
static SIN_TABLE: LazyLock<[f64; SIN_N]> = LazyLock::new(|| {
    let mut t = [0.0; SIN_N];
    let mut i = 0;
    while i < SIN_N {
        t[i] = (i as f64 / SIN_N as f64 * TAU).sin();
        i += 1;
    }
    t
});

#[derive(Clone, Copy)]
struct Event { start: f64, dur: f64, f: f64, amp: f64, noise: bool }

pub struct Synth {
    t: f64,
    events: Vec<Event>,
    ph_drone: f64,
    ph_fifth: f64,
    ph_v: [f64; 5],
    impact_id: u64,
}

impl Synth {
    pub fn new() -> Self {
        Self {
            t: 0.0, events: Vec::with_capacity(64), ph_drone: 0.0, ph_fifth: 0.0,
            ph_v: [0.0; 5], impact_id: 0,
        }
    }

    fn on_tick(&mut self, sim: &Sim) {
        let p = sim.pattern;
        let gate = sim.bio_gate;
        let st = sim.stats;

        if sim.impact_id != 0 && sim.impact_id != self.impact_id {
            self.impact_id = sim.impact_id;
            let (mass, ix, _) = sim.last_impact;
            let impact = match p {
                1 => (920.0, 0.055, 1800.0),
                2 => (55.0, 0.10, 3200.0),
                3 => (240.0, 0.06, 1200.0),
                4 => (95.0, 0.09, 2200.0),
                _ => (72.0, 0.085, 2600.0),
            };
            let scale = (mass as f64 / 30000.0).clamp(0.12, 2.2);
            self.events.push(Event {
                start: self.t + 0.002,
                dur: impact.2 / SR as f64,
                f: impact.0 * (0.8 + 0.4 * ix),
                amp: impact.1 * scale,
                noise: true,
            });
        }
        if p == 3 && sim.tick_n % 16 == 0 {
            let col = if sim.n_tips > 0 { sim.tips[0].col } else { 0 };
            self.events.push(Event { start: self.t + 0.01, dur: 3200.0 / SR as f64,
                f: note_of_color(col) * 2.0, amp: 0.045 * gate, noise: false });
        }
        for i in 0..sim.n_tips {
            let t = &sim.tips[i];
            if !t.on { continue; }
            let note = note_of_color(t.col);
            let h = (i as u64 * 29 + sim.tick_n * 13) % 97;
            let off = ((i as u64 * 631 + sim.tick_n * 137) % 4200) as f64 / SR as f64;
            match p {
                0 if h < 3 => self.events.push(Event { start: self.t + off, dur: 900.0 / SR as f64,
                    f: note * 4.0, amp: 0.018 * gate, noise: false }),
                1 if (i as u64 * 29 + sim.tick_n * 13) % 113 < 2 => self.events.push(Event {
                    start: self.t + off, dur: 2400.0 / SR as f64,
                    f: note * 8.0, amp: 0.014 * gate, noise: false }),
                2 if (i as u64 * 29 + sim.tick_n * 13) % 101 < 2 => self.events.push(Event {
                    start: self.t + off, dur: 1800.0 / SR as f64,
                    f: note * 2.0, amp: 0.020 * gate, noise: false }),
                4 if (i as u64 * 29 + sim.tick_n * 13) % 53 < 3 => self.events.push(Event {
                    start: self.t + off, dur: 500.0 / SR as f64,
                    f: note, amp: 0.012 * gate, noise: false }),
                _ => {}
            }
        }
        if p == 0 {
            for si in 0..crate::sim::MAX_STALKS {
                let s = &sim.stalks[si];
                if s.on && s.state == 3 && s.np > 0 {
                    let k = ((sim.tick_n + si as u64 * 3) % s.np) as usize;
                    let off = 1500 + ((sim.tick_n * 173 + si as u64 * 311) % 2400);
                    self.events.push(Event {
                        start: self.t + off as f64 / SR as f64,
                        dur: 1600.0 / SR as f64,
                        f: note_of_color(s.ph[k].col) * 2.0,
                        amp: 0.035 * gate, noise: false,
                    });
                }
            }
        }
        if self.events.len() > 64 { self.events.drain(0..self.events.len() - 64); }
        let _ = st;
    }

    pub fn render(&mut self, sim: &Sim, out: &mut Vec<u8>) {
        self.on_tick(sim);
        out.clear();
        out.reserve(NSAMP * 2);
        let p = sim.pattern;
        let st = sim.stats;
        let gate = sim.bio_gate;
        let shock = sim.impact_energy;
        let pool_frac = (sim.pool / crate::sim::POOL_MAX).clamp(0.0, 1.0);
        let air = if p == 0 {
            sim.spores.iter().filter(|s| s.on && !s.landed).count() as f64
        } else { 0.0 };

        let f_drone = match p {
            1 => 110.0 + 70.0 * st.spread,
            2 => 48.0 + 28.0 * st.front,
            3 => 62.0 + 35.0 * (((sim.tick_n >> 4) % 7) as f64 / 7.0),
            4 => 42.0 + 20.0 * st.tips,
            _ => 55.0 + 44.0 * pool_frac,
        };
        let a_drone = (0.05 + 0.06 * pool_frac) * (0.55 + 0.45 * gate) * (1.0 - 0.65 * shock);
        let noise_amt = (if p == 4 { st.ink * 25.0 } else { air }) + shock * 12.0;
        let dt = 1.0 / SR as f64;
        let mut mix = [0.0_f64; NSAMP];

        for sample in &mut mix {
            self.t += dt;
            let t = self.t;
            let trem = if gate < 0.999 { 1.0 - (1.0 - gate) * 0.5 * (1.0 + sin_lut(TAU * 3.0 * t)) } else { 1.0 };
            let base = sin_lut(self.ph_drone) * 0.75 + sin_lut(self.ph_fifth) * 0.25;
            self.ph_drone += TAU * f_drone * dt;
            self.ph_fifth += TAU * f_drone * 1.5 * dt;
            if self.ph_drone > TAU * 1024.0 { self.ph_drone -= TAU * 1024.0; }
            if self.ph_fifth > TAU * 1024.0 { self.ph_fifth -= TAU * 1024.0; }
            let noise = sin_lut(t * 1847.0) * sin_lut(t * 2953.0) * 0.004 * noise_amt;
            let mut v = base * a_drone * trem + noise * gate;
            if p == 1 {
                let sh = 0.008 + 0.010 * st.spread;
                v += (sin_lut(TAU * f_drone * 8.0 * t) + 0.6 * sin_lut(TAU * f_drone * 8.03 * t)) * sh * gate;
            } else if p == 2 {
                v += sin_lut(TAU * f_drone * 1.5 * t) * 0.022 * (0.5 + 0.5 * sin_lut(TAU * 0.13 * t)) * gate;
            } else if p == 3 {
                let band = if sim.tick_n % 16 < 4 { 1.0 } else { 0.35 };
                v += sin_lut(TAU * f_drone * 3.0 * t) * 0.028 * band * gate;
            }
            let mut voice = 0.0;
            if p == 0 {
                for si in 0..crate::sim::MAX_STALKS {
                    let s = &sim.stalks[si];
                    if !s.on || s.state < 1 || s.state >= 5 { continue; }
                    let note = note_of_color(s.col);
                    let stage = if s.state == 1 { 0.55 + 0.45 * (s.r / 3.1).clamp(0.0, 1.0) }
                        else if s.state == 3 { 1.5 } else { 1.0 };
                    let amp = 0.035 * gate * (if s.state == 4 { 0.6 } else { 1.0 }) * (1.0 - 0.5 * shock);
                    let ph = self.ph_v[si];
                    let harm = sin_lut(ph) + 0.35 * sin_lut(ph * 2.0)
                        + if s.state == 3 { 0.2 * sin_lut(ph * 3.0) } else { 0.0 };
                    voice += harm * amp;
                    self.ph_v[si] = ph + TAU * note * stage * dt;
                    if self.ph_v[si] > TAU * 1024.0 { self.ph_v[si] -= TAU * 1024.0; }
                }
            }
            *sample = (v + voice) * (1.0 - 0.12 * shock);
        }

        let block_start = self.t - NSAMP as f64 * dt;
        let mut keep: Vec<Event> = Vec::with_capacity(self.events.len());
        for ev in self.events.drain(..) {
            if ev.start + ev.dur < block_start { continue; }
            let s0 = ((ev.start - block_start) * SR as f64).ceil().max(0.0) as usize;
            let s1 = ((ev.start + ev.dur - block_start) * SR as f64).ceil().min(NSAMP as f64) as usize;
            let start_off = ev.start - block_start;
            for (j, sample) in mix.iter_mut().enumerate().skip(s0).take(s1 - s0) {
                let tt = j as f64 / SR as f64;
                let local = tt - start_off;
                let env = 1.0 - local / ev.dur;
                let wave = if ev.noise {
                    sin_lut(TAU * ev.f * tt) * 0.5 + sin_lut(TAU * ev.f * 2.7 * tt) * 0.3
                        + sin_lut(TAU * ev.f * 5.3 * tt) * 0.2
                } else { sin_lut(TAU * ev.f * tt) };
                *sample += wave * ev.amp * env * env;
            }
            if ev.start + ev.dur >= self.t { keep.push(ev); }
        }
        self.events = keep;

        for v in mix.iter() {
            let s = (v.clamp(-0.95, 0.95) * 32767.0) as i16;
            out.extend_from_slice(&s.to_le_bytes());
        }
    }
}

/// Elapsed wall-clock seed in nanoseconds.
pub fn now_seed() -> u64 {
    SystemTime::now().duration_since(UNIX_EPOCH).unwrap_or_default().as_nanos() as u64
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::sim::Sim;

    #[test]
    fn audio_is_non_silent_and_pattern_distinct() {
        let render = |p: usize| {
            let mut s = Sim::new(42, 100, 40, p);
            let mut synth = Synth::new();
            let mut block = Vec::new();
            let mut pcm = Vec::new();
            for _ in 0..4 { s.tick(); synth.render(&s, &mut block); pcm.extend_from_slice(&block); }
            pcm
        };
        let a = render(0);
        let b = render(2);
        assert_eq!(a.len(), 4 * NSAMP * 2);
        assert!(a.iter().any(|&v| v != 0), "audio should be non-silent");
        assert_ne!(a, b, "different patterns should sound different");
    }
}
