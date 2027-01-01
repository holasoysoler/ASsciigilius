//! Port of web/sim.js: the same RNG, mass balance, tip agents, stalks,
//! spores, debris physics and five natural growth patterns.
//! One tick = 100 ms.

use crate::audio::NOTE_SCALE;

pub const PI: f64 = std::f64::consts::PI;
pub const TAU: f64 = std::f64::consts::TAU;
pub const MAX_STALKS: usize = 5;
pub const MAX_PH: usize = 11;

const RHO_BIO: f64 = 1100.0;
const BIO_DT: f64 = 360.0;
const ROW_M: f64 = 0.0001;
const R_TIP: f64 = 0.0000015;
const R_STALK: f64 = 0.000005;
const R_PH: f64 = 0.000001;
const R_CONID: f64 = 0.0000025;
const M_TIP: f64 = 0.0000000000000006;
const M_STALK: f64 = 0.0000000000000055;
const M_PH: f64 = 0.00000000000000004;
const M_CHAIN: f64 = 0.000000000000000011;
const M_VES: f64 = 0.00000000002;
const R_VES0: f64 = 0.00002;
const POOL_REGEN: f64 = 0.000000000022;
pub const POOL_MAX: f64 = 0.00000008;
const POOL_INIT: f64 = 0.00000002;

#[inline]
fn clamp(v: f64, lo: f64, hi: f64) -> f64 { v.max(lo).min(hi) }
#[inline]
fn iround(v: f64) -> i64 { if v >= 0.0 { (v + 0.5).trunc() as i64 } else { (v - 0.5).trunc() as i64 } }
#[inline]
fn at(s: &str) -> u8 { s.as_bytes()[0] }
fn cube_encode(r: u64, g: u64, b: u64) -> u8 { (16 + 36 * r + 6 * g + b) as u8 }

pub fn tint(c: u8, d: i64) -> u8 {
    if c < 16 { return c; }
    let v = (c - 16) as u64;
    let r = clamp((v / 36) as f64 + d as f64, 0.0, 5.0) as u64;
    let g = clamp(((v / 6) % 6) as f64 + d as f64, 0.0, 5.0) as u64;
    let b = clamp((v % 6) as f64 + d as f64, 0.0, 5.0) as u64;
    cube_encode(r, g, b)
}

fn shade_color(c: u8, lum: f64) -> u8 {
    if c < 16 { return c; }
    let v = (c - 16) as u64;
    let k = 0.3 + 0.7 * clamp(lum, 0.0, 1.0);
    let r = clamp((v / 36) as f64 * k + 0.35, 0.0, 5.0) as u64;
    let g = clamp(((v / 6) % 6) as f64 * k + 0.35, 0.0, 5.0) as u64;
    let b = clamp((v % 6) as f64 * k + 0.35, 0.0, 5.0) as u64;
    cube_encode(r, g, b)
}

fn shade_ch(v: f64) -> u8 {
    if v > 0.84 { at("@") } else if v > 0.72 { at("#") } else if v > 0.60 { at("*") }
    else if v > 0.48 { at("+") } else if v > 0.36 { at("=") } else if v > 0.25 { at("-") }
    else if v > 0.14 { at(":") } else { at(".") }
}

pub fn note_of_color(c: u8) -> f64 {
    let v = if c < 16 { 0 } else { (c - 16) as u64 };
    let idx = (v / 36 * 5 + (v / 6) % 6 * 3 + v % 6 * 2) % 7;
    NOTE_SCALE[idx as usize]
}

#[derive(Clone, Copy)]
pub struct Rng { pub s: u64 }

impl Rng {
    pub fn u64(&mut self) -> u64 {
        self.s = self.s.wrapping_mul(6364136223846793005).wrapping_add(1442695040888963407);
        self.s
    }
    pub fn f(&mut self) -> f64 { (self.u64() >> 11) as f64 / 9007199254740992.0 }
    pub fn r(&mut self, lo: f64, hi: f64) -> f64 { lo + (hi - lo) * self.f() }
    pub fn frac(&mut self, n: u64) -> u64 { self.u64() % n }
    pub fn color(&mut self, pattern: usize) -> u8 {
        let p = PATTERNS[pattern];
        match p.nucleate {
            Nucleate::Crystal => cube_encode(1 + self.frac(2), 4 + self.frac(2), 4 + self.frac(2)),
            Nucleate::Fan => cube_encode(4 + self.frac(2), 1 + self.frac(2), 2 + self.frac(2)),
            Nucleate::Ring => cube_encode(3 + self.frac(3), 3 + self.frac(2), 1 + self.frac(2)),
            Nucleate::Mat => cube_encode(1 + self.frac(2), 4 + self.frac(2), 2 + self.frac(2)),
            Nucleate::Colony => {
                let a = 2 + self.frac(4);
                let b = 1 + self.frac(4);
                let c = 1 + self.frac(3);
                match self.frac(3) {
                    0 => cube_encode(a, b, c),
                    1 => cube_encode(b, a, c),
                    _ => cube_encode(c, b, a),
                }
            }
        }
    }
    pub fn mutate_color(&mut self, c: u8) -> u8 {
        if c < 16 { return c; }
        let v = (c - 16) as u64;
        let d0 = self.frac(3) as i64 - 1;
        let d1 = self.frac(3) as i64 - 1;
        let d2 = self.frac(3) as i64 - 1;
        let rr = clamp((v / 36) as f64 + d0 as f64, 0.0, 5.0) as u64;
        let gg = clamp(((v / 6) % 6) as f64 + d1 as f64, 0.0, 5.0) as u64;
        let bb = clamp((v % 6) as f64 + d2 as f64, 0.0, 5.0) as u64;
        if rr + gg + bb == 0 { cube_encode(1, 0, 0) } else { cube_encode(rr, gg, bb) }
    }
}

#[derive(Clone, Copy, PartialEq)]
pub enum Nucleate { Colony, Crystal, Fan, Ring, Mat }

#[derive(Clone, Copy)]
pub struct Pattern {
    pub name: &'static str,
    pub wander: f64,
    pub speed: f64,
    pub branch: (f64, f64),
    pub gen: u64,
    pub branch_in: (u64, u64),
    pub life: (f64, f64),
    pub pulse: (u64, u64),
    pub amt: u16,
    pub decay: u64,
    pub stalks: bool,
    pub nucleate: Nucleate,
    pub bias: f64,
    pub spacing: u64,
}

pub const PATTERNS: [Pattern; 5] = [
    Pattern { name: "Micelio", wander: 0.10, speed: 1.00,
        branch: (0.45, 0.85), gen: 2, branch_in: (18, 38), life: (70.0, 115.0),
        pulse: (3, 1), amt: 320, decay: 1, stalks: true, nucleate: Nucleate::Colony, bias: 0.0, spacing: 0 },
    Pattern { name: "Escarcha", wander: 0.004, speed: 0.45,
        branch: (1.02, 1.09), gen: 1, branch_in: (45, 65), life: (180.0, 240.0),
        pulse: (3, 1), amt: 320, decay: 1, stalks: false, nucleate: Nucleate::Crystal, bias: 0.0, spacing: 380 },
    Pattern { name: "Coral", wander: 0.02, speed: 0.55,
        branch: (0.30, 0.45), gen: 3, branch_in: (22, 36), life: (110.0, 150.0),
        pulse: (2, 1), amt: 320, decay: 1, stalks: false, nucleate: Nucleate::Fan, bias: -PI / 2.0, spacing: 220 },
    Pattern { name: "Anillos", wander: 0.008, speed: 0.70,
        branch: (0.0, 0.0), gen: 0, branch_in: (9999, 9999), life: (420.0, 520.0),
        pulse: (16, 4), amt: 380, decay: 3, stalks: false, nucleate: Nucleate::Ring, bias: 0.0, spacing: 0 },
    Pattern { name: "Biofilm", wander: 0.09, speed: 1.10,
        branch: (0.35, 0.65), gen: 3, branch_in: (10, 20), life: (60.0, 95.0),
        pulse: (1, 1), amt: 260, decay: 2, stalks: false, nucleate: Nucleate::Mat, bias: 0.0, spacing: 0 },
];

#[derive(Clone, Copy, Default)]
pub struct Tip {
    pub on: bool, pub x: f64, pub y: f64, pub ang: f64,
    pub life: u64, pub gen: u64, pub branch_in: u64, pub col: u8,
}

#[derive(Clone, Copy)]
pub struct Phialide {
    pub on: bool, pub ang: f64, pub len: u64, pub cur: f64,
    pub delay: u64, pub seed: u64, pub col: u8, pub grow: f64,
}
impl Default for Phialide {
    fn default() -> Self { Self { on: false, ang: 0.0, len: 0, cur: 0.0, delay: 0, seed: 0, col: 0, grow: 0.0 } }
}

#[derive(Clone, Copy)]
pub struct Stalk {
    pub on: bool, pub bx: f64, pub phase: f64, pub height: f64, pub grown: f64,
    pub age: u64, pub state: u64, pub t: u64, pub r: f64, pub r_m: f64,
    pub np: u64, pub hold: u64, pub col: u8, pub ph: [Phialide; MAX_PH],
}
impl Default for Stalk {
    fn default() -> Self {
        Self { on: false, bx: 0.0, phase: 0.0, height: 0.0, grown: 0.0, age: 0, state: 0,
               t: 0, r: 0.0, r_m: R_VES0, np: 0, hold: 0, col: 0, ph: [Phialide::default(); MAX_PH] }
    }
}

#[derive(Clone, Copy, Default)]
pub struct Spore {
    pub on: bool, pub x: f64, pub y: f64, pub vx: f64, pub vy: f64,
    pub age: u64, pub landed: bool, pub wait: u64, pub col: u8,
}

#[derive(Clone, Copy)]
pub struct Debris {
    pub on: bool, pub x: f64, pub y: f64, pub vx: f64, pub vy: f64,
    pub col: u8, pub ch: u8, pub life: u64, pub rest: bool,
}
impl Default for Debris {
    fn default() -> Self { Self { on: false, x: 0.0, y: 0.0, vx: 0.0, vy: 0.0, col: 0, ch: b'.', life: 0, rest: false } }
}

#[derive(Clone, Copy, Default)]
pub struct Stats { pub ink: f64, pub spread: f64, pub front: f64, pub tips: f64 }

#[inline]
fn radial(cx: f64, cy: f64, a: f64, d: f64) -> (f64, f64) {
    (cx + a.cos() * d * 2.0, cy + a.sin() * d)
}
#[inline]
fn row_speed(flux: f64, r: f64) -> f64 { flux / (RHO_BIO * PI * r * r) * BIO_DT / ROW_M }
#[inline]
fn conidium_mass() -> f64 { RHO_BIO * (4.0 / 3.0) * PI * R_CONID.powi(3) }
#[inline]
fn chain_per_tick() -> f64 { M_CHAIN * BIO_DT / conidium_mass() }

pub struct Sim {
    pub w: usize, pub h: usize, pub ground: usize, pub ncell: usize,
    pub max_tips: usize, pub max_spores: usize, pub max_debris: usize,
    pub tick_n: u64, pub pattern: usize, pub rng: Rng,
    pub ink: Vec<u16>, pub ink_col: Vec<u8>,
    pub frame: Vec<u8>, pub col: Vec<u8>, pub dots: Vec<u8>, pub soil: Vec<u8>,
    pub tips: Vec<Tip>, pub n_tips: usize,
    pub stalks: [Stalk; MAX_STALKS], pub spores: Vec<Spore>, pub debris: Vec<Debris>,
    pub debris_head: usize,
    pub impact_id: u64, pub impact_energy: f64,
    pub last_impact: (u64, f64, f64), // mass, x, y
    pub stats: Stats,
    pub next_colony: u64, pub next_stalk: u64,
    pub pool: f64, pub bio_m: f64, pub bio_mdot: f64, pub bio_gate: f64,
}

impl Sim {
    pub fn new(seed: u64, w: usize, h: usize, pattern: usize) -> Self {
        let pattern = pattern % PATTERNS.len();
        let ground = h.saturating_sub(6);
        let ncell = w * h;
        let max_tips = 140.max(ncell / 55);
        let max_spores = 70.max(ncell / 150);
        let max_debris = 600.max(ncell / 12);
        let s = Self {
            w, h, ground, ncell, max_tips, max_spores, max_debris,
            tick_n: 0, pattern, rng: Rng { s: seed | 1 },
            ink: vec![0; ncell], ink_col: vec![0; ncell],
            frame: vec![32; ncell], col: vec![0; ncell], dots: vec![0; ncell], soil: vec![32; ncell],
            tips: vec![Tip::default(); max_tips], n_tips: 0,
            stalks: [Stalk::default(); MAX_STALKS], spores: vec![Spore::default(); max_spores],
            debris: vec![Debris::default(); max_debris], debris_head: 0,
            impact_id: 0, impact_energy: 0.0, last_impact: (0, 0.5, 0.5), stats: Stats::default(),
            next_colony: 70, next_stalk: 24,
            pool: POOL_INIT, bio_m: 0.0, bio_mdot: 0.0, bio_gate: 1.0,
        };
        let mut s = s;
        if PATTERNS[pattern].stalks { s.build_soil(); }
        let cx = w as f64 / 2.0 + s.rng.r(-14.0, 14.0);
        s.nucleate(Some(cx), None);
        s
    }

    fn build_soil(&mut self) {
        for y in self.ground + 1..self.h {
            for x in 0..self.w {
                let r = self.rng.f();
                self.soil[y * self.w + x] = if r < 0.30 { at(".") }
                    else if r < 0.42 { at(",") }
                    else if r < 0.50 { at(":") }
                    else if r < 0.55 { at("`") }
                    else { 32 };
            }
        }
        for x in 0..self.w {
            if x % 3 == 0 { self.soil[self.ground * self.w + x] = at("_"); }
        }
    }

    #[inline]
    fn put_c(&mut self, x: i64, y: i64, ch: u8, c: u8) {
        if x < 0 || x >= self.w as i64 || y < 0 || y >= self.h as i64 { return; }
        let i = y as usize * self.w + x as usize;
        self.frame[i] = ch;
        self.col[i] = c;
        self.dots[i] = glyph_dots(ch);
    }

    #[inline]
    fn deposit(&mut self, x: f64, y: f64, amt: u16, c: u8) {
        let ix = iround(x);
        let iy = iround(y);
        if ix < 1 || ix >= self.w as i64 - 1 || iy < 1 || iy >= self.h as i64 - 1 { return; }
        let i = iy as usize * self.w + ix as usize;
        self.ink_col[i] = c;
        if self.ink[i] < amt { self.ink[i] = amt; }
    }

    fn add_tip(&mut self, x: f64, y: f64, ang: f64, life: f64, gen: u64, col: u8) {
        if self.n_tips >= self.max_tips { return; }
        let b = 16 + self.rng.frac(18);
        self.tips[self.n_tips] = Tip { on: true, x, y, ang, life: life as u64, gen, branch_in: b, col };
        self.n_tips += 1;
    }

    fn nucleate(&mut self, cx: Option<f64>, cy: Option<f64>) {
        let p = PATTERNS[self.pattern];
        let x = cx.unwrap_or_else(|| self.rng.r(12.0, self.w as f64 - 12.0));
        let col = self.rng.color(self.pattern);
        let life = self.rng.r(p.life.0, p.life.1);
        match p.nucleate {
            Nucleate::Crystal => {
                let base = self.rng.r(0.0, TAU / 6.0);
                let y = cy.unwrap_or_else(|| self.rng.r(8.0, self.h as f64 * 0.55));
                for k in 0..6 {
                    self.add_tip(x, y, base + k as f64 * TAU / 6.0, life, 0, col);
                }
            }
            Nucleate::Ring => {
                let y = cy.unwrap_or_else(|| self.rng.r(10.0, self.h as f64 - 10.0));
                self.add_tip(x, y, 0.0, life, 0, col);
                self.add_tip(x, y, PI, life, 0, col);
            }
            Nucleate::Fan => {
                let y = cy.unwrap_or((self.h - 2) as f64);
                for k in 0..3 {
                    let off = k as f64 - 1.0;
                    self.add_tip(x + off * 1.5, y, -PI / 2.0 + off * 0.25, life, 0, col);
                }
            }
            Nucleate::Mat => {
                let y = cy.unwrap_or((self.h - 2) as f64);
                for _ in 0..4 {
                    let tx = x + self.rng.r(-6.0, 6.0);
                    let ta = -PI / 2.0 + self.rng.r(-0.35, 0.35);
                    self.add_tip(tx, y, ta, life, 0, col);
                }
            }
            Nucleate::Colony => {
                let n = 2 + self.rng.frac(2);
                let base = self.rng.r(0.0, TAU);
                let y = cy.unwrap_or((self.ground - 1) as f64);
                for k in 0..n {
                    let off = (k as f64 - (n as f64 - 1.0) * 0.5) * 0.55;
                    let ta = base + off + self.rng.r(-0.18, 0.18);
                    self.add_tip(x, y, ta, life, 0, col);
                }
            }
        }
    }

    fn spawn_colony(&mut self, cx: f64, inherited: u8, cy: Option<f64>) {
        let n = 2 + self.rng.frac(2);
        let col = if inherited < 16 { self.rng.color(self.pattern) } else { inherited };
        let base = self.rng.r(0.0, TAU);
        let y0 = cy.unwrap_or((self.ground - 1) as f64);
        for k in 0..n {
            let off = (k as f64 - (n as f64 - 1.0) * 0.5) * 0.55;
            let a = base + off + self.rng.r(-0.18, 0.18);
            let life = self.rng.r(70.0, 115.0);
            self.add_tip(cx, y0, a, life, 0, col);
        }
    }

    fn compact_tips(&mut self) {
        let live = self.n_tips;
        let mut w = 0;
        for i in 0..live {
            if self.tips[i].on {
                if w != i { self.tips[w] = self.tips[i]; }
                w += 1;
            }
        }
        self.n_tips = w;
    }

    fn tick_biomass(&mut self) {
        let mut demand = self.tips.iter().take(self.n_tips).filter(|t| t.on).count() as f64 * M_TIP;
        for s in self.stalks.iter() {
            if !s.on { continue; }
            demand += match s.state {
                0 => M_STALK,
                1 => M_VES,
                2 => s.np as f64 * M_PH,
                3 => s.np as f64 * M_CHAIN,
                _ => 0.0,
            };
        }
        self.pool = (self.pool + POOL_REGEN * BIO_DT).min(POOL_MAX);
        let need = demand * BIO_DT;
        let gate = if need > 0.0 { clamp(self.pool / need, 0.05, 1.0) } else { 1.0 };
        self.bio_gate = gate;
        self.bio_mdot = demand * gate;
        self.bio_m += demand * gate * BIO_DT;
        self.pool = (self.pool - demand * gate * BIO_DT).max(0.0);
    }

    fn tick_tips(&mut self) {
        let p = PATTERNS[self.pattern];
        let mut i = 0;
        while i < self.n_tips {
            if self.tips[i].on {
                let a = self.tips[i].ang;
                let step = row_speed(M_TIP, R_TIP) * self.bio_gate * p.speed;
                let mut x = self.tips[i].x + a.cos() * step;
                let mut y = self.tips[i].y + a.sin() * step;
                let mut ang = a;
                if x < 1.5 { x = 1.5; ang = PI - ang; }
                else if x > self.w as f64 - 2.5 { x = self.w as f64 - 2.5; ang = PI - ang; }
                if y < 1.5 { y = 1.5; ang = -ang; }
                else if y > self.h as f64 - 2.5 { y = self.h as f64 - 2.5; ang = -ang; }
                self.tips[i].x = x;
                self.tips[i].y = y;
                ang += self.rng.r(-p.wander, p.wander);
                if p.bias != 0.0 { ang += (p.bias - ang) * 0.035; }
                self.tips[i].ang = ang;
                if (self.tick_n + i as u64) % p.pulse.0 < p.pulse.1 {
                    let col = self.tips[i].col;
                    self.deposit(x, y, p.amt, col);
                }
                self.tips[i].life -= 1;
                if self.tips[i].life == 0 { self.tips[i].on = false; }

                if self.tips[i].branch_in > 0 {
                    self.tips[i].branch_in -= 1;
                } else if self.tips[i].gen < p.gen && self.n_tips < self.max_tips && self.tips[i].life > 12 {
                    let side = if self.rng.frac(2) == 0 { 1.0 } else { -1.0 };
                    let ba = ang + side * self.rng.r(p.branch.0, p.branch.1);
                    let life = self.rng.r(p.life.0 * 0.6, p.life.1 * 0.6);
                    let col = self.tips[i].col;
                    let gen = self.tips[i].gen + 1;
                    self.add_tip(x, y, ba, life, gen, col);
                    self.tips[i].branch_in = self.rng.r(p.branch_in.0 as f64, p.branch_in.1 as f64) as u64;
                }
            }
            i += 1;
        }
    }

    fn free_stalk(&self) -> Option<usize> { (0..MAX_STALKS).find(|&i| !self.stalks[i].on) }
    fn free_spore(&self) -> Option<usize> { (0..self.max_spores).find(|&i| !self.spores[i].on) }
    fn center(&self, s: &Stalk) -> (f64, f64) {
        let top_y = self.ground as f64 - s.grown;
        let sway = (s.age as f64 * 0.045 + s.phase).sin() * 1.3;
        (s.bx + sway, top_y - s.r * 0.55)
    }

    fn try_spawn_stalk(&mut self) {
        let slot = match self.free_stalk() { Some(s) => s, None => return };
        let mut tries = 0;
        let mut found = None;
        while tries < 28 && found.is_none() {
            let cx = self.rng.r(20.0, self.w as f64 - 20.0);
            let ix = iround(cx) as usize;
            let mut has = false;
            let mut found_col = 0;
            for dy in 0..3 {
                let yy = (self.ground as i64 - 1 + dy) as usize;
                if yy < self.h {
                    let i = yy * self.w + ix;
                    if self.ink[i] > 120 { has = true; found_col = self.ink_col[i]; }
                }
            }
            if has { found = Some((cx, found_col)); }
            tries += 1;
        }
        let (fx, found_col) = match found {
            Some(v) => v,
            None => { self.next_stalk = self.tick_n + 12; return; }
        };
        let col = if found_col < 16 { self.rng.color(self.pattern) } else { self.rng.mutate_color(found_col) };
        self.stalks[slot] = Stalk {
            on: true, bx: fx, phase: self.rng.r(0.0, TAU), height: self.rng.r(13.0, 19.0),
            grown: 0.0, age: 0, state: 0, t: 0, r: 0.0, r_m: R_VES0, np: 0, hold: 0,
            col, ph: [Phialide::default(); MAX_PH],
        };
    }

    fn release_spore(&mut self, si: usize, k: usize) -> bool {
        let slot = match self.free_spore() { Some(s) => s, None => return false };
        let s = self.stalks[si];
        let ph = s.ph[k];
        let c = self.center(&s);
        let d0 = s.r * 0.82 + 1.25;
        let d = d0 + (ph.cur - 0.5) * 1.22;
        let (px, py) = radial(c.0, c.1, ph.ang, d);
        let speed = self.rng.r(0.18, 0.42);
        let wind = self.rng.r(-0.05, 0.05);
        let vy0 = ph.ang.sin() * speed - 0.04;
        self.spores[slot] = Spore {
            on: true, x: px, y: py, vx: ph.ang.cos() * speed * 2.0 + wind, vy: vy0,
            age: 0, landed: false, wait: 0, col: tint(ph.col, 1),
        };
        true
    }

    fn tick_stalks(&mut self) {
        for si in 0..MAX_STALKS {
            if !self.stalks[si].on { continue; }
            self.stalks[si].age += 1;
            match self.stalks[si].state {
                0 => {
                    self.stalks[si].grown += row_speed(M_STALK, R_STALK) * self.bio_gate;
                    if self.stalks[si].grown >= self.stalks[si].height {
                        self.stalks[si].grown = self.stalks[si].height;
                        self.stalks[si].state = 1;
                        self.stalks[si].t = 0;
                    }
                }
                1 => {
                    self.stalks[si].t += 1;
                    let r3 = self.stalks[si].r_m.powi(3);
                    let add = 3.0 * M_VES * BIO_DT * self.bio_gate / (4.0 * PI * RHO_BIO);
                    self.stalks[si].r_m = (r3 + add).cbrt();
                    self.stalks[si].r = self.stalks[si].r_m / ROW_M;
                    if self.stalks[si].t >= 20 {
                        self.stalks[si].state = 2;
                        self.stalks[si].t = 0;
                        let np = (6 + self.rng.frac(5)) as usize;
                        self.stalks[si].np = np as u64;
                        for k in 0..np {
                            let a = -PI + 0.28 + (PI - 0.56) * ((k as f64 + 0.5) / np as f64)
                                + self.rng.r(-0.06, 0.06);
                            let phcol = self.rng.mutate_color(self.stalks[si].col);
                            self.stalks[si].ph[k] = Phialide {
                                on: true, ang: a, len: 4 + self.rng.frac(4), cur: 0.0,
                                delay: 8 + self.rng.frac(10), seed: self.rng.u64(), col: phcol, grow: 0.0,
                            };
                        }
                    }
                }
                2 => {
                    self.stalks[si].t += 1;
                    let mut all = true;
                    let inc = row_speed(M_PH, R_PH) * self.bio_gate;
                    for k in 0..self.stalks[si].np as usize {
                        self.stalks[si].ph[k].grow = (self.stalks[si].ph[k].grow + inc).min(1.25);
                        if self.stalks[si].ph[k].grow < 1.25 { all = false; }
                    }
                    if all { self.stalks[si].state = 3; self.stalks[si].t = 0; }
                }
                3 => {
                    self.stalks[si].t += 1;
                    let mut all_full = true;
                    for k in 0..self.stalks[si].np as usize {
                        let ph = &mut self.stalks[si].ph[k];
                        if self.stalks[si].t > ph.delay && ph.cur < ph.len as f64 {
                            ph.cur = (ph.cur + chain_per_tick() * self.bio_gate).min(ph.len as f64);
                        }
                        if ph.cur < ph.len as f64 { all_full = false; }
                    }
                    if all_full {
                        self.stalks[si].hold += 1;
                        if self.stalks[si].hold >= 70 { self.stalks[si].state = 4; self.stalks[si].t = 0; }
                    }
                }
                4 => {
                    self.stalks[si].t += 1;
                    let mut any = false;
                    for k in 0..self.stalks[si].np as usize {
                        let cur = self.stalks[si].ph[k].cur;
                        if cur > 0.0 {
                            any = true;
                            if (self.stalks[si].t + k as u64 * 3) % 9 < 2
                                && self.release_spore(si, k)
                            {
                                self.stalks[si].ph[k].cur = cur - 0.5;
                            }
                        }
                    }
                    if !any { self.stalks[si].state = 5; self.stalks[si].t = 0; }
                }
                _ => {
                    self.stalks[si].t += 1;
                    if self.stalks[si].t > 10 { self.stalks[si].on = false; }
                }
            }
        }
    }

    fn tick_spores(&mut self) {
        for i in 0..self.max_spores {
            if !self.spores[i].on { continue; }
            if self.spores[i].landed {
                if self.spores[i].wait > 0 {
                    self.spores[i].wait -= 1;
                } else {
                    if self.n_tips < (self.max_tips as f64 * 0.7) as usize {
                        let lx = self.spores[i].x;
                        let ly = self.spores[i].y;
                        let lc = self.rng.mutate_color(self.spores[i].col);
                        self.pool = (self.pool + conidium_mass()).min(POOL_MAX);
                        self.spawn_colony(lx, lc, Some(ly));
                    }
                    self.spores[i].on = false;
                }
                continue;
            }
            let sp = self.spores[i];
            let nvx = sp.vx * 0.99 + (self.tick_n as f64 * 0.021 + sp.age as f64 * 0.37).sin() * 0.012;
            let nvy = sp.vy + 0.0035;
            let nx = sp.x + nvx;
            let ny = sp.y + nvy;
            self.spores[i].vx = nvx;
            self.spores[i].vy = nvy;
            self.spores[i].age += 1;
            if nx < 1.0 || nx > self.w as f64 - 1.0 || ny < 1.0 || sp.age > 420 {
                self.spores[i].on = false;
            } else if ny >= self.ground as f64 - 0.6 && nvy > 0.0 {
                self.spores[i].x = nx;
                self.spores[i].y = (self.ground - 1) as f64;
                self.spores[i].vx = 0.0;
                self.spores[i].vy = 0.0;
                self.spores[i].landed = true;
                self.spores[i].wait = 3;
            } else {
                self.spores[i].x = nx;
                self.spores[i].y = ny;
                let ci = clamp(ny, 1.0, self.h as f64 - 2.0) as usize * self.w
                    + clamp(nx, 1.0, self.w as f64 - 2.0) as usize;
                if sp.age > 50 && self.ink[ci] > 50 {
                    self.spores[i].vx = 0.0;
                    self.spores[i].vy = 0.0;
                    self.spores[i].landed = true;
                    self.spores[i].wait = 3;
                }
            }
        }
    }

    fn spawn_debris(&mut self, x: f64, y: f64, vel: (f64, f64), col: u8, ch: u8, life: u64) {
        let i = self.debris_head;
        self.debris[i] = Debris { on: true, x, y, vx: vel.0, vy: vel.1, col, ch, life, rest: false };
        self.debris_head = (i + 1) % self.max_debris;
    }

    fn tick_debris(&mut self) {
        let has_soil = PATTERNS[self.pattern].stalks;
        let floor = self.ground as f64 - 0.5;
        for i in 0..self.max_debris {
            if !self.debris[i].on { continue; }
            if self.debris[i].life <= 1 {
                if self.debris[i].rest && self.debris[i].col > 0 {
                    let (x, y, c) = (self.debris[i].x, self.debris[i].y, self.debris[i].col);
                    self.deposit(x, y, 18, c);
                }
                self.debris[i].on = false;
                continue;
            }
            self.debris[i].life -= 1;
            if self.debris[i].rest { continue; }
            let vx = self.debris[i].vx * 0.96;
            let vy = self.debris[i].vy * 0.93 + 0.14;
            let x = (self.debris[i].x + vx).clamp(1.0, self.w as f64 - 2.0);
            let vx = if x != self.debris[i].x + vx { vx.abs() * 0.4 * (if vx < 0.0 { 1.0 } else { -1.0 }) } else { vx };
            let mut y = self.debris[i].y + vy;
            self.debris[i].vx = vx;
            self.debris[i].vy = vy;
            self.debris[i].x = x;
            if has_soil && y >= floor {
                y = floor;
                self.debris[i].y = y;
                if vy.abs() > 0.25 {
                    self.debris[i].vy = -vy.abs() * 0.35;
                    self.debris[i].vx *= 0.75;
                } else {
                    self.debris[i].vy = 0.0;
                    self.debris[i].vx *= 0.6;
                    self.debris[i].rest = true;
                }
            } else if !has_soil && y > self.h as f64 + 2.0 {
                self.debris[i].on = false;
            } else {
                self.debris[i].y = y;
            }
        }
    }

    pub fn tick(&mut self) {
        self.tick_n += 1;
        self.impact_energy *= 0.88;
        let p = PATTERNS[self.pattern];
        if self.tick_n.is_multiple_of(p.decay) {
            let cx = self.w as f64 * 0.5;
            let cy = self.h as f64 * 0.5;
            let mut ink_count: u64 = 0;
            let mut max_r2 = 0.0_f64;
            let mut top = self.h as u64;
            for i in 0..self.ncell {
                let v = self.ink[i];
                if v > 0 {
                    self.ink[i] = v - 1;
                    ink_count += 1;
                    let x = (i % self.w) as f64;
                    let y = (i / self.w) as f64;
                    let dx = (x - cx) * 0.6;
                    let dy = y - cy;
                    let r2 = dx * dx + dy * dy;
                    if r2 > max_r2 { max_r2 = r2; }
                    if (y as u64) < top { top = y as u64; }
                }
            }
            let live = self.tips.iter().take(self.n_tips).filter(|t| t.on).count() as u64;
            self.stats = Stats {
                ink: ink_count as f64 / self.ncell as f64,
                spread: max_r2.sqrt() / self.h as f64,
                front: 1.0 - top as f64 / self.h as f64,
                tips: live as f64 / self.max_tips as f64,
            };
        }
        self.tick_biomass();
        self.tick_tips();

        let live_tips = self.tips.iter().take(self.n_tips).filter(|t| t.on).count();
        if live_tips == 0 { self.compact_tips(); self.nucleate(None, None); }

        if self.tick_n >= self.next_colony {
            if self.n_tips < (self.max_tips as f64 * 0.55) as usize { self.nucleate(None, None); }
            let spacing = if p.spacing > 0 { p.spacing + self.rng.frac(180) }
                else { (150 + self.rng.frac(90)).max(40) * 100 / self.w as u64 };
            self.next_colony = self.tick_n + spacing.max(40);
        }

        if p.stalks {
            self.tick_stalks();
            if self.tick_n >= self.next_stalk {
                self.next_stalk = self.tick_n + 110 + self.rng.frac(90);
                self.try_spawn_stalk();
            }
            self.tick_spores();
        }
        self.tick_debris();

        if self.n_tips > (self.max_tips as f64 * 0.7) as usize { self.compact_tips(); }
    }

    /// Organic destruction: ragged feathered erosion into flying debris,
    /// impulse on tips/stalks/spores, and acoustic impact energy.
    pub fn impact(&mut self, gx: f64, gy: f64) -> u64 {
        let phase = self.tick_n as f64 * 0.7;
        let base_r = (self.w.min(self.h) as f64 * 0.11).max(5.5);
        let pad = (base_r + 15.0).ceil() as usize;
        let x0 = (gx - pad as f64).max(0.0) as usize;
        let x1 = (gx + pad as f64).ceil().min((self.w - 1) as f64) as usize;
        let y0 = (gy - pad as f64).max(0.0) as usize;
        let y1 = (gy + pad as f64).ceil().min((self.h - 1) as f64) as usize;
        let mut erased: u64 = 0;
        self.impact_id += 1;

        for y in y0..=y1 {
            for x in x0..=x1 {
                let dx = (x as f64 - gx) * 0.6;
                let dy = y as f64 - gy;
                let r = (dx * dx + dy * dy).sqrt();
                let th = dy.atan2(dx);
                let lobe = 2.4 * (th * 3.0 + phase).sin()
                    + 1.6 * (th * 5.0 - phase * 1.7).sin()
                    + 1.1 * (th * 9.0 + phase * 0.8).sin()
                    + 0.7 * (th * 15.0 - phase * 2.3).sin();
                let edge = base_r + lobe + self.rng.r(-1.4, 1.4);
                if r < edge + 3.0 {
                    let i = y * self.w + x;
                    let mass = self.ink[i];
                    if mass > 0 {
                        let toughness = (mass as f64).min(320.0) / 320.0;
                        let frac = clamp((edge + 3.0 - r) / 4.5 * (1.25 - 0.45 * toughness), 0.0, 1.0);
                        let removed = (mass as f64 * frac + 0.5) as u16;
                        if removed > 0 {
                            let d = r + 0.01;
                            let push = (1.0 - r / (base_r + 2.5)) * 1.9 + 0.35;
                            let speed = push * (0.8 + toughness * 0.6);
                            let ch = if removed > 200 { at("*") } else if removed > 80 { at("+") } else { at("o") };
                            let spawn = self.rng.f() < 0.5 * frac;
                            if spawn {
                                let col = tint(self.ink_col[i], 1);
                                let dx0 = x as f64 + self.rng.r(-0.3, 0.3);
                                let dy0 = y as f64 + self.rng.r(-0.3, 0.3);
                                let vx = (dx / d) * speed * 1.4 + self.rng.r(-0.25, 0.25);
                                let vy = (dy / d) * speed - 0.5 - self.rng.f() * 0.5;
                                let life = 40 + self.rng.frac(30);
                                self.spawn_debris(dx0, dy0, (vx, vy), col, ch, life);
                            }
                            self.ink[i] = mass - removed;
                            if removed == mass { self.ink_col[i] = 0; }
                            erased += removed as u64;
                        }
                    }
                }
            }
        }

        for i in 0..self.n_tips {
            let t = &mut self.tips[i];
            if !t.on { continue; }
            let dx = (t.x - gx) * 0.6;
            let dy = t.y - gy;
            let r = (dx * dx + dy * dy).sqrt();
            let th = dy.atan2(dx);
            let rad = base_r + 1.5 + 1.5 * (th * 3.0 + phase).sin();
            if r < rad {
                t.on = false;
            } else if r < rad + base_r {
                let f = (1.0 - (r - rad) / base_r) * 1.6;
                t.ang = th + self.rng.r(-0.35, 0.35);
                t.x += t.ang.cos() * f;
                t.y += t.ang.sin() * f;
            }
        }

        for si in 0..MAX_STALKS {
            let s = &self.stalks[si];
            if !s.on { continue; }
            let top_y = self.ground as f64 - s.grown;
            let sway = (s.age as f64 * 0.045 + s.phase).sin() * 1.3;
            let yy = top_y.max(gy).min(self.ground as f64);
            let sx = s.bx + sway * ((self.ground as f64 - yy) / s.height.max(1.0));
            let sd = (((sx - gx) * 0.6).powi(2) + (yy - gy).powi(2)).sqrt();
            let hd = (((s.bx + sway - gx) * 0.6).powi(2) + (top_y - s.r - gy).powi(2)).sqrt();
            if sd < base_r + 1.0 || hd < base_r + s.r {
                let c = self.center(s);
                for k in 0..s.np as usize {
                    let ph = s.ph[k];
                    let n = ph.cur as usize;
                    if n == 0 { continue; }
                    let slot = match self.free_spore() { Some(v) => v, None => break };
                    let d = s.r * 0.82 + 1.25 + (n - 1) as f64 * 1.22;
                    let (px, py) = radial(c.0, c.1, ph.ang, d);
                    let ox = (px - gx) * 0.6;
                    let oy = py - gy;
                    let od = (ox * ox + oy * oy).sqrt() + 0.01;
                    self.spores[slot] = Spore {
                        on: true, x: px, y: py,
                        vx: (ox / od) * 1.0 + self.rng.r(-0.12, 0.12),
                        vy: (oy / od) * 0.6 - 0.15,
                        age: 0, landed: false, wait: 0, col: tint(ph.col, 1),
                    };
                }
                self.stalks[si].on = false;
            }
        }

        for i in 0..self.max_spores {
            let sp = &mut self.spores[i];
            if !sp.on { continue; }
            let dx = (sp.x - gx) * 0.6;
            let dy = sp.y - gy;
            let r = (dx * dx + dy * dy).sqrt();
            if r < base_r * 2.5 {
                let d = r + 0.01;
                let force = (1.0 - r / (base_r * 2.5)) * 1.8;
                sp.vx += (dx / d) * force;
                sp.vy += (dy / d) * force - 0.15;
                if sp.landed { sp.landed = false; sp.wait = 0; }
            }
        }
        self.last_impact = (erased, gx / self.w as f64, gy / self.h as f64);
        self.impact_energy = (self.impact_energy + erased as f64 / 45000.0).min(1.0);
        erased
    }

    fn draw_line(&mut self, a: (f64, f64), b: (f64, f64), c: u8) {
        let dx = b.0 - a.0;
        let dy = b.1 - a.1;
        let n = (dx.abs().max(dy.abs()) * 2.0).ceil().max(1.0) as usize;
        let ch = if dx.abs() < 0.35 * dy.abs() { at("|") }
            else if dx * dy < 0.0 { at("/") } else { at("\\") };
        for i in 0..=n {
            let t = i as f64 / n as f64;
            self.put_c(iround(a.0 + dx * t), iround(a.1 + dy * t), ch, c);
        }
    }

    fn draw_ball(&mut self, cx: f64, cy: f64, rx: f64, ry: f64, c: u8) {
        if rx < 0.3 || ry < 0.3 { return; }
        let x0 = iround(cx - rx);
        let x1 = iround(cx + rx);
        let y0 = iround(cy - ry);
        let y1 = iround(cy + ry);
        for yy in y0..=y1 {
            for xx in x0..=x1 {
                let dx = (xx as f64 - cx) / rx;
                let dy = (yy as f64 - cy) / ry;
                let d2 = dx * dx + dy * dy;
                if d2 <= 1.0 {
                    let nz = (1.0 - d2).max(0.0).sqrt();
                    let lum = clamp(0.42 + 0.58 * (-0.55 * dx - 0.75 * dy + 0.36 * nz), 0.0, 1.0);
                    self.put_c(xx, yy, shade_ch(lum), shade_color(c, lum));
                }
            }
        }
    }

    fn draw_stalk(&mut self, si: usize) {
        let s = self.stalks[si];
        let top_y = self.ground as f64 - s.grown;
        let sway_top = (s.age as f64 * 0.045 + s.phase).sin() * 1.3;
        let sc = if s.state == 0 { tint(s.col, -1) } else if s.state >= 3 { tint(s.col, 1) } else { s.col };
        let top_iy = iround(top_y);
        let mut yy = self.ground as i64;
        while yy >= top_iy {
            let frac = if s.height > 0.01 { (self.ground as f64 - yy as f64) / s.height } else { 0.0 };
            let fx = s.bx + sway_top * clamp(frac, 0.0, 1.0);
            self.put_c(iround(fx), yy, at("|"), sc);
            yy -= 1;
        }
        self.put_c(iround(s.bx) - 1, self.ground as i64, at("/"), tint(sc, -1));
        self.put_c(iround(s.bx), self.ground as i64, at("#"), sc);

        if s.state >= 1 && s.r > 0.2 {
            let c = self.center(&s);
            self.draw_ball(c.0, c.1, s.r * 2.05, s.r * 0.96, sc);
        }
        if s.state >= 2 {
            let c = self.center(&s);
            for k in 0..s.np as usize {
                let ph = s.ph[k];
                if !ph.on { continue; }
                let d0 = s.r * 0.82;
                let grow = if s.state == 2 { ph.grow / 1.25 } else { 1.0 };
                let o = radial(c.0, c.1, ph.ang, d0 * 0.9);
                let t1 = radial(c.0, c.1, ph.ang, d0 + 1.25 * grow);
                self.draw_line(o, t1, tint(ph.col, -1));
                if s.state < 3 { continue; }
                let n = ph.cur.trunc() as usize;
                for j in 0..n {
                    let d = d0 + 1.25 + (j as f64 + 0.35) * 1.22;
                    let (px, py) = radial(c.0, c.1, ph.ang, d);
                    let mut g = if j == 0 && ph.cur.fract() < 0.55 { at("o") }
                        else if j + 1 == n { at("@") }
                        else if j % 3 == 0 { at("0") } else { at("O") };
                    let mut cc = if j == 0 || j + 1 == n { tint(ph.col, 1) }
                        else if j % 3 == 0 { tint(ph.col, -1) } else { ph.col };
                    if s.state == 3 {
                        let pulse = (s.t / 5 + ph.seed % 7) % (n as u64 + 3);
                        if pulse == j as u64 { g = at("*"); cc = tint(ph.col, 2); }
                    }
                    self.put_c(iround(px), iround(py), g, cc);
                }
            }
        }
    }

    pub fn draw(&mut self) {
        let p = PATTERNS[self.pattern];
        if p.stalks {
            for i in 0..self.ncell {
                let s = self.soil[i];
                self.frame[i] = s;
                self.dots[i] = glyph_dots(s);
                self.col[i] = 0;
            }
        } else {
            self.frame.fill(32);
            self.dots.fill(0);
            self.col.fill(0);
        }
        for i in 0..self.ncell {
            let v = self.ink[i];
            if v > 0 {
                self.frame[i] = if v > 280 { at("=") } else if v > 200 { at("-") }
                    else if v > 120 { at(":") } else if v > 50 { at(".") } else { at("`") };
                self.dots[i] = if v > 280 { 0xff } else if v > 200 { 0xe7 }
                    else if v > 120 { 0x99 } else if v > 50 { 0x55 } else { 0x11 };
                self.col[i] = self.ink_col[i];
            }
        }
        if p.stalks {
            for si in 0..MAX_STALKS {
                if self.stalks[si].on { self.draw_stalk(si); }
            }
        }
        for i in 0..self.max_spores {
            let sp = self.spores[i];
            if !sp.on { continue; }
            if sp.landed {
                let swell = 1.0 + (sp.age % 20) as f64 * 0.02;
                self.draw_ball(sp.x, sp.y, 2.2 * swell, 1.1 * swell, sp.col);
            } else {
                let g = if sp.age < 12 { at("o") } else if sp.age < 50 { at("O") } else { at("@") };
                let dc = if sp.age < 50 { sp.col } else { tint(sp.col, -1) };
                self.put_c(iround(sp.x), iround(sp.y), g, dc);
            }
        }
        for i in 0..self.max_debris {
            let d = self.debris[i];
            if !d.on { continue; }
            let dc = if d.life < 12 { tint(d.col, -2) } else { d.col };
            self.put_c(iround(d.x), iround(d.y), d.ch, dc);
        }
    }
}

/// ttymap-style 2x4 braille dot mask (U+2800 | mask) for an ASCII glyph.
pub fn glyph_dots(ch: u8) -> u8 {
    match ch {
        b' ' => 0,
        b'@' | b'#' | b'*' | b'%' => 0xff,
        b'=' => 0x66,
        b'-' | b'_' => 0x3c,
        b'|' => 0x44,
        b'/' => 0x90,
        b'\\' => 0x24,
        b'+' => 0x76,
        b'o' | b'O' | b'0' | b'8' => 0x77,
        b':' => 0x22,
        b',' | b'`' => 0x02,
        b'.' => 0x01,
        _ => 0x11,
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn same_seed_reproduces_world() {
        let mut a = Sim::new(42, 100, 40, 0);
        let mut b = Sim::new(42, 100, 40, 0);
        for _ in 0..250 { a.tick(); b.tick(); }
        a.draw(); b.draw();
        assert_eq!(a.ink, b.ink);
        assert_eq!(a.frame, b.frame);
        assert_eq!(a.n_tips, b.n_tips);
    }

    #[test]
    fn impact_erodes_biomass_into_debris() {
        let mut s = Sim::new(42, 100, 40, 0);
        for _ in 0..300 { s.tick(); }
        let before: u32 = s.ink.iter().map(|&v| v as u32).sum();
        let erased = s.impact(50.0, 20.0);
        let after: u32 = s.ink.iter().map(|&v| v as u32).sum();
        assert!(erased > 0, "dense colony should lose biomass");
        assert_eq!(before - after, erased as u32);
        assert!(s.debris.iter().any(|d| d.on));
        assert!(s.impact_energy > 0.0);
        assert_eq!(s.impact_id, 1);
    }

    #[test]
    fn patterns_produce_distinct_worlds() {
        let mut inks = Vec::new();
        for p in 0..PATTERNS.len() {
            let mut s = Sim::new(42, 100, 40, p);
            for _ in 0..300 { s.tick(); }
            inks.push(s.ink.iter().map(|&v| v as u32).sum::<u32>());
        }
        let unique: std::collections::HashSet<u32> = inks.iter().copied().collect();
        assert!(unique.len() >= 4, "patterns should differ: {inks:?}");
    }
}

