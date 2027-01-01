// Port of aspergillus_ascii/main.blood to JavaScript. Same constants, same
// RNG, same tick order, same glyphs and colours. One tick = 100 ms.

export const W = 100;
export const H = 40;
export const NCELL = W * H;
export const GROUND = 34;
export const MAX_TIPS = 140;
export const MAX_STALKS = 5;
export const MAX_SPORES = 70;

const PI = 3.141592653589793;
const TAU = Math.PI * 2;

// mass balance m_dot = rho * A * v applied to the fungus
export const RHO_BIO = 1100.0;
export const BIO_DT = 360.0;
const ROW_M = 0.0001;
const R_TIP = 0.0000015;
const R_STALK = 0.000005;
const R_PH = 0.000001;
const R_CONID = 0.0000025;
const M_TIP = 0.0000000000000006;
const M_STALK = 0.0000000000000055;
const M_PH = 0.00000000000000004;
const M_CHAIN = 0.000000000000000011;
const M_VES = 0.00000000002;
const R_VES0 = 0.00002;
const POOL_REGEN = 0.000000000022;
export const POOL_MAX = 0.00000008;
const POOL_INIT = 0.00000002;
const CUBE = [0, 95, 135, 175, 215, 255];

const clamp = (v, lo, hi) => (v < lo ? lo : v > hi ? hi : v);
const at = (s) => s.charCodeAt(0);
const iround = (v) => (v >= 0 ? Math.trunc(v + 0.5) : Math.trunc(v - 0.5));
const easeOut = (p) => {
  const c = clamp(p, 0, 1);
  return 1 - (1 - c) * (1 - c) * (1 - c);
};

export function cubeHex(c) {
  if (c < 16) return null;
  const v = c - 16;
  const r = CUBE[Math.floor(v / 36)];
  const g = CUBE[Math.floor(v / 6) % 6];
  const b = CUBE[v % 6];
  return '#' + [r, g, b].map((n) => n.toString(16).padStart(2, '0')).join('');
}

function cubeEncode(r, g, b) {
  return (16 + 36 * r + 6 * g + b) & 255;
}

export function tint(c, d) {
  if (c < 16) return c;
  const v = c - 16;
  const r = clamp(Math.floor(v / 36) + d, 0, 5);
  const g = clamp(Math.floor(v / 6) % 6 + d, 0, 5);
  const b = clamp(v % 6 + d, 0, 5);
  return cubeEncode(r, g, b);
}

function shadeColor(c, lum) {
  if (c < 16) return c;
  const v = c - 16;
  const k = 0.3 + 0.7 * clamp(lum, 0, 1);
  const r = clamp(Math.floor(Math.floor(v / 36) * k + 0.35), 0, 5);
  const g = clamp(Math.floor((Math.floor(v / 6) % 6) * k + 0.35), 0, 5);
  const b = clamp(Math.floor((v % 6) * k + 0.35), 0, 5);
  return cubeEncode(r, g, b);
}

function shadeCh(v) {
  if (v > 0.84) return at('@');
  if (v > 0.72) return at('#');
  if (v > 0.60) return at('*');
  if (v > 0.48) return at('+');
  if (v > 0.36) return at('=');
  if (v > 0.25) return at('-');
  if (v > 0.14) return at(':');
  return at('.');
}

function radial(cx, cy, a, d) {
  return { x: cx + Math.cos(a) * d * 2.0, y: cy + Math.sin(a) * d };
}

function rowSpeed(flux, r) {
  return (flux / (RHO_BIO * PI * r * r)) * BIO_DT / ROW_M;
}
function conidiumMass() {
  return RHO_BIO * (4 / 3) * PI * R_CONID * R_CONID * R_CONID;
}
function chainPerTick() {
  return (M_CHAIN * BIO_DT) / conidiumMass();
}

const zeroTip = () => ({ on: false, x: 0, y: 0, ang: 0, life: 0, gen: 0, branch_in: 0, col: 0 });
const zeroPh = () => ({ on: false, ang: 0, len: 0, cur: 0, delay: 0, seed: 0n, col: 0, grow: 0 });
const zeroStalk = () => ({
  on: false, bx: 0, phase: 0, height: 0, grown: 0, age: 0, state: 0, t: 0,
  r: 0, r_m: 0, np: 0, hold: 0, col: 0, ph: Array.from({ length: 11 }, zeroPh),
});
const zeroSpore = () => ({ on: false, x: 0, y: 0, vx: 0, vy: 0, age: 0, landed: false, wait: 0, col: 0 });
const zeroDebris = () => ({ on: false, x: 0, y: 0, vx: 0, vy: 0, col: 0, ch: 46, life: 0, rest: false });

// ttymap-style 2x4 braille dot mask for an ASCII glyph (U+2800 | mask).
export function glyph_dots(ch) {
  if (ch === 32) return 0;
  if (ch === 64 || ch === 35 || ch === 42 || ch === 37) return 0xff;
  if (ch === 61) return 0x66;
  if (ch === 45 || ch === 95) return 0x3c;
  if (ch === 124) return 0x44;
  if (ch === 47) return 0x90;
  if (ch === 92) return 0x24;
  if (ch === 43) return 0x76;
  if (ch === 111 || ch === 79 || ch === 48 || ch === 56) return 0x77;
  if (ch === 58) return 0x22;
  if (ch === 44 || ch === 96) return 0x02;
  if (ch === 46) return 0x01;
  return 0x11;
}

export const PATTERNS = [
  // Same ink field + tip agents + physical debris, different growth rules.
  { name: 'Micelio',  icon: '  .  \n /|\\ \n  |  ', wander: 0.10, speed: 1.00, branch: [0.45, 0.85], gen: 2, branchIn: [18, 38], life: [70, 115],   pulse: [3, 1],  amt: 320, decay: 1, stalks: true,  nucleate: 'colony' },
  { name: 'Escarcha', icon: '\\ | /\n -*- \n /|\\ ', wander: 0.004, speed: 0.45, branch: [1.02, 1.09], gen: 1, branchIn: [45, 65], life: [180, 240], pulse: [3, 1],  amt: 320, decay: 1, stalks: false, nucleate: 'crystal', bias: 0 },
  { name: 'Coral',    icon: '  Y  \n /|\\ \n/   \\', wander: 0.02, speed: 0.55, branch: [0.30, 0.45], gen: 3, branchIn: [22, 36], life: [110, 150], pulse: [2, 1],  amt: 320, decay: 1, stalks: false, nucleate: 'fan', bias: -PI / 2 },
  { name: 'Anillos',  icon: ' .-. \n( o )\n `\'-', wander: 0.008, speed: 0.70, branch: [0, 0],          gen: 0, branchIn: [9999, 9999], life: [420, 520], pulse: [16, 4], amt: 380, decay: 3, stalks: false, nucleate: 'ring' },
  { name: 'Biofilm',  icon: '~^~^\n~~~~~\n~~~~~', wander: 0.09, speed: 1.10, branch: [0.35, 0.65], gen: 3, branchIn: [10, 20], life: [60, 95],   pulse: [1, 1],  amt: 260, decay: 2, stalks: false, nucleate: 'mat' },
];

export class Sim {
  constructor(seed, width = 100, height = 40, pattern = 0) {
    this.s = (seed & 0xffffffffffffffffn) | 1n;
    this.pattern = clamp(pattern | 0, 0, PATTERNS.length - 1);
    this.cfg = PATTERNS[this.pattern];
    this.W = Math.max(60, Math.floor(width));
    this.H = Math.max(40, Math.floor(height));
    this.GROUND = this.H - 6;
    this.ncell = this.W * this.H;
    const area = this.W * this.H;
    this.maxTips = Math.max(MAX_TIPS, Math.floor(area / 55));
    this.maxSpores = Math.max(MAX_SPORES, Math.floor(area / 150));
    this.tick_n = 0;
    this.ink = new Uint16Array(this.ncell);
    this.ink_col = new Uint8Array(this.ncell);
    this.frame = new Uint8Array(this.ncell).fill(32);
    this.dots = new Uint8Array(this.ncell);
    this.col = new Uint8Array(this.ncell);
    this.soil = new Uint8Array(this.ncell).fill(32);
    this.tips = Array.from({ length: this.maxTips }, zeroTip);
    this.n_tips = 0;
    this.stalks = Array.from({ length: MAX_STALKS }, zeroStalk);
    this.spores = Array.from({ length: this.maxSpores }, zeroSpore);
    this.maxDebris = Math.max(600, Math.floor(area / 12));
    this.debris = Array.from({ length: this.maxDebris }, zeroDebris);
    this.debrisHead = 0;
    this.impactId = 0;
    this.impactEnergy = 0;
    this.lastImpact = { mass: 0, x: 0.5, y: 0.5 };
    this.next_colony = 70;
    this.next_stalk = 24;
    this.pool = POOL_INIT;
    this.bio_m = 0;
    this.bio_mdot = 0;
    this.bio_gate = 1;

    if (this.cfg.stalks) this.buildSoil();
    this.nucleate(this.W / 2 + this.rngR(-14, 14));
  }

  nucleate(cx = null, cy = null) {
    const cfg = this.cfg;
    const x = cx === null ? this.rngR(12, this.W - 12) : cx;
    const col = this.rngColor();
    const life = this.rngR(cfg.life[0], cfg.life[1]);
    if (cfg.nucleate === 'crystal') {
      const base = this.rngR(0, TAU / 6);
      const y = cy === null ? this.rngR(8, this.H * 0.55) : cy;
      for (let k = 0; k < 6; k++) this.addTip(x, y, base + k * TAU / 6, life, 0, col);
    } else if (cfg.nucleate === 'ring') {
      const y = cy === null ? this.rngR(10, this.H - 10) : cy;
      for (let k = 0; k < 2; k++) this.addTip(x, y, k * PI, life, 0, col);
    } else if (cfg.nucleate === 'fan') {
      const y = cy === null ? this.H - 2 : cy;
      for (let k = 0; k < 3; k++) this.addTip(x + (k - 1) * 1.5, y, -PI / 2 + (k - 1) * 0.25, life, 0, col);
    } else if (cfg.nucleate === 'mat') {
      for (let k = 0; k < 4; k++) this.addTip(x + this.rngR(-6, 6), this.H - 2, -PI / 2 + this.rngR(-0.35, 0.35), life, 0, col);
    } else {
      this.spawnColony(x, 0, cy);
    }
  }

  // ---- RNG: 64-bit LCG with wrapping arithmetic, identical to Blood ----
  u64() {
    this.s = (this.s * 6364136223846793005n + 1442695040888963407n) & 0xffffffffffffffffn;
    return this.s;
  }
  rngF() {
    return Number(this.u64() >> 11n) / 9007199254740992;
  }
  rngR(lo, hi) {
    return lo + (hi - lo) * this.rngF();
  }
  rngFrac(n) {
    return Number(this.u64() % BigInt(n));
  }
  rngColor() {
    if (this.pattern === 1) return cubeEncode(1 + this.rngFrac(2), 4 + this.rngFrac(2), 4 + this.rngFrac(2));
    if (this.pattern === 2) return cubeEncode(4 + this.rngFrac(2), 1 + this.rngFrac(2), 2 + this.rngFrac(2));
    if (this.pattern === 3) return cubeEncode(3 + this.rngFrac(3), 3 + this.rngFrac(2), 1 + this.rngFrac(2));
    if (this.pattern === 4) return cubeEncode(1 + this.rngFrac(2), 4 + this.rngFrac(2), 2 + this.rngFrac(2));
    const a = 2 + this.rngFrac(4);
    const b = 1 + this.rngFrac(4);
    const c = 1 + this.rngFrac(3);
    const h = this.rngFrac(3);
    if (h === 0) return cubeEncode(a, b, c);
    if (h === 1) return cubeEncode(b, a, c);
    return cubeEncode(c, b, a);
  }
  mutateColor(c) {
    if (c < 16) return c;
    const v = c - 16;
    const d0 = BigInt(this.rngFrac(3)) - 1n;
    const d1 = BigInt(this.rngFrac(3)) - 1n;
    const d2 = BigInt(this.rngFrac(3)) - 1n;
    const rr = clamp(Math.floor(v / 36) + Number(d0), 0, 5);
    const gg = clamp(Math.floor(v / 6) % 6 + Number(d1), 0, 5);
    const bb = clamp((v % 6) + Number(d2), 0, 5);
    if (rr + gg + bb === 0) return cubeEncode(1, 0, 0);
    return cubeEncode(rr, gg, bb);
  }

  buildSoil() {
    for (let y = this.GROUND + 1; y < this.H; y++) {
      for (let x = 0; x < this.W; x++) {
        const i = y * this.W + x;
        const r = this.rngF();
        this.soil[i] = r < 0.30 ? at('.') : r < 0.42 ? at(',') : r < 0.50 ? at(':') : r < 0.55 ? at('`') : 32;
      }
    }
    for (let x = 0; x < this.W; x++) if (x % 3 === 0) this.soil[this.GROUND * this.W + x] = at('_');
  }

  put(x, y, ch) {
    this.putC(x, y, ch, 0);
  }
  putC(x, y, ch, c) {
    if (x < 0 || x >= this.W || y < 0 || y >= this.H) return;
    const i = y * this.W + x;
    this.frame[i] = ch;
    this.dots[i] = glyph_dots(ch);
    this.col[i] = c;
  }
  spawnDebris(x, y, vx, vy, col, ch, life) {
    const d = this.debris[this.debrisHead];
    this.debrisHead = (this.debrisHead + 1) % this.maxDebris;
    d.on = true; d.x = x; d.y = y; d.vx = vx; d.vy = vy;
    d.col = col; d.ch = ch; d.life = life; d.rest = false;
  }

  deposit(x, y, amt, c) {
    const ix = iround(x);
    const iy = iround(y);
    if (ix < 1 || ix >= this.W - 1 || iy < 1 || iy >= this.H - 1) return;
    const i = iy * this.W + ix;
    this.ink_col[i] = c;
    if (this.ink[i] < amt) this.ink[i] = amt;
  }
  addTip(x, y, ang, life, gen, col) {
    if (this.n_tips >= this.maxTips) return;
    const i = this.n_tips;
    const b = 16 + this.rngFrac(18);
    this.tips[i] = { on: true, x, y, ang, life, gen, branch_in: b, col };
    this.n_tips++;
  }
  spawnColony(cx, inherited, cy = null) {
    const n = 2 + this.rngFrac(2);
    const col = inherited < 16 ? this.rngColor() : inherited;
    const base = this.rngR(0, TAU);
    const y0 = cy === null ? this.GROUND - 1 : cy;
    for (let k = 0; k < n; k++) {
      const off = (k - (n - 1) * 0.5) * 0.55;
      const a = base + off + this.rngR(-0.18, 0.18);
      this.addTip(cx, y0, a, 70 + this.rngFrac(45), 0, col);
    }
  }
  compactTips() {
    const live = this.n_tips;
    let w = 0;
    for (let i = 0; i < live; i++) {
      if (this.tips[i].on) {
        if (w !== i) this.tips[w] = { ...this.tips[i] };
        w++;
      }
    }
    this.n_tips = w;
  }

  tickBiomass() {
    let demand = 0;
    for (let i = 0; i < this.n_tips; i++) if (this.tips[i].on) demand += M_TIP;
    for (let si = 0; si < MAX_STALKS; si++) {
      const s = this.stalks[si];
      if (!s.on) continue;
      if (s.state === 0) demand += M_STALK;
      else if (s.state === 1) demand += M_VES;
      else if (s.state === 2) demand += s.np * M_PH;
      else if (s.state === 3) demand += s.np * M_CHAIN;
    }
    this.pool = Math.min(this.pool + POOL_REGEN * BIO_DT, POOL_MAX);
    const need = demand * BIO_DT;
    const gate = need > 0 ? clamp(this.pool / need, 0.05, 1.0) : 1.0;
    this.bio_gate = gate;
    this.bio_mdot = demand * gate;
    this.bio_m += demand * gate * BIO_DT;
    this.pool = Math.max(this.pool - demand * gate * BIO_DT, 0);
  }

  tickTips() {
    const cfg = this.cfg;
    let i = 0;
    while (i < this.n_tips) {
      const t = this.tips[i];
      if (t.on) {
        const a = t.ang;
        const step = rowSpeed(M_TIP, R_TIP) * this.bio_gate * cfg.speed;
        let nx = t.x + Math.cos(a) * step;
        let ny = t.y + Math.sin(a) * step;
        // no growth band: hyphae roam the whole canvas and bounce off the frame
        if (nx < 1.5) { nx = 1.5; t.ang = PI - t.ang; }
        else if (nx > this.W - 2.5) { nx = this.W - 2.5; t.ang = PI - t.ang; }
        if (ny < 1.5) { ny = 1.5; t.ang = -t.ang; }
        else if (ny > this.H - 2.5) { ny = this.H - 2.5; t.ang = -t.ang; }
        t.x = nx;
        t.y = ny;
        t.ang += this.rngR(-cfg.wander, cfg.wander);
        if (cfg.bias) t.ang += (cfg.bias - t.ang) * 0.035;
        if ((this.tick_n + i) % cfg.pulse[0] < cfg.pulse[1]) this.deposit(nx, ny, cfg.amt, t.col);

        t.life -= 1;
        if (t.life === 0) t.on = false;

        if (t.branch_in > 0) {
          t.branch_in -= 1;
        } else if (t.gen < cfg.gen && this.n_tips < this.maxTips && t.life > 12) {
          const side = this.rngFrac(2) === 0 ? 1.0 : -1.0;
          const ba = t.ang + side * this.rngR(cfg.branch[0], cfg.branch[1]);
          this.addTip(nx, ny, ba, this.rngR(cfg.life[0] * 0.6, cfg.life[1] * 0.6), t.gen + 1, t.col);
          t.branch_in = this.rngR(cfg.branchIn[0], cfg.branchIn[1]);
        }
      }
      i++;
    }
  }

  freeStalk() {
    for (let i = 0; i < MAX_STALKS; i++) if (!this.stalks[i].on) return i;
    return -1;
  }
  freeSpore() {
    for (let i = 0; i < this.maxSpores; i++) if (!this.spores[i].on) return i;
    return -1;
  }

  trySpawnStalk() {
    const slot = this.freeStalk();
    if (slot < 0) return;
    let tries = 0;
    let found = false;
    let fx = 0;
    let foundCol = 0;
    while (tries < 28 && !found) {
      const cx = this.rngR(20, this.W - 20);
      const ix = iround(cx);
      const gy = this.GROUND;
      let has = false;
      for (let dy = 0; dy < 3; dy++) {
        const yy = gy - 1 + dy;
        if (yy >= 0) {
          const i = yy * this.W + ix;
          if (this.ink[i] > 120) { has = true; foundCol = this.ink_col[i]; }
        }
      }
      if (has) { found = true; fx = cx; }
      tries++;
    }
    if (!found) {
      this.next_stalk = this.tick_n + 12;
      return;
    }
    const height = this.rngR(13, 19);
    const phase = this.rngR(0, TAU);
    const col = foundCol < 16 ? this.rngColor() : this.mutateColor(foundCol);
    this.stalks[slot] = {
      on: true, bx: fx, phase, height, grown: 0, age: 0, state: 0, t: 0,
      r: 0, r_m: R_VES0, np: 0, hold: 0, col, ph: Array.from({ length: 11 }, zeroPh),
    };
  }

  center(st) {
    const topY = this.GROUND - st.grown;
    const sway = Math.sin(st.age * 0.045 + st.phase) * 1.3;
    return { x: st.bx + sway, y: topY - st.r * 0.55 };
  }

  releaseSpore(si, k) {
    const slot = this.freeSpore();
    if (slot < 0) return false;
    const s = this.stalks[si];
    const ph = s.ph[k];
    const c = this.center(s);
    const d0 = s.r * 0.82 + 1.25;
    const d = d0 + (ph.cur - 0.5) * 1.22;
    const p = radial(c.x, c.y, ph.ang, d);
    const speed = this.rngR(0.18, 0.42);
    const wind = this.rngR(-0.05, 0.05);
    const vy0 = Math.sin(ph.ang) * speed - 0.04;
    this.spores[slot] = {
      on: true, x: p.x, y: p.y,
      vx: Math.cos(ph.ang) * speed * 2.0 + wind, vy: vy0,
      age: 0, landed: false, wait: 0, col: tint(s.ph[k].col, 1),
    };
    return true;
  }

  tickStalks() {
    for (let si = 0; si < MAX_STALKS; si++) {
      const s = this.stalks[si];
      if (!s.on) continue;
      s.age += 1;
      if (s.state === 0) {
        s.grown += rowSpeed(M_STALK, R_STALK) * this.bio_gate;
        if (s.grown >= s.height) {
          s.grown = s.height;
          s.state = 1;
          s.t = 0;
        }
      } else if (s.state === 1) {
        s.t += 1;
        const r3 = s.r_m * s.r_m * s.r_m;
        const add = (3.0 * M_VES * BIO_DT * this.bio_gate) / (4.0 * PI * RHO_BIO);
        s.r_m = Math.cbrt(r3 + add);
        s.r = s.r_m / ROW_M;
        if (s.t >= 20) {
          s.state = 2;
          s.t = 0;
          const np = 6 + this.rngFrac(5);
          s.np = np;
          for (let k = 0; k < np; k++) {
            const a = -PI + 0.28 + (PI - 0.56) * ((k + 0.5) / np) + this.rngR(-0.06, 0.06);
            const phcol = this.mutateColor(s.col);
            s.ph[k] = {
              on: true, ang: a, len: 4 + this.rngFrac(4), cur: 0,
              delay: 8 + this.rngFrac(10), seed: this.u64(), col: phcol, grow: 0,
            };
          }
        }
      } else if (s.state === 2) {
        s.t += 1;
        let all = true;
        const inc = rowSpeed(M_PH, R_PH) * this.bio_gate;
        for (let k = 0; k < s.np; k++) {
          s.ph[k].grow = Math.min(s.ph[k].grow + inc, 1.25);
          if (s.ph[k].grow < 1.25) all = false;
        }
        if (all) {
          s.state = 3;
          s.t = 0;
        }
      } else if (s.state === 3) {
        s.t += 1;
        let allFull = true;
        for (let k = 0; k < s.np; k++) {
          const ph = s.ph[k];
          if (s.t > ph.delay && ph.cur < ph.len) {
            ph.cur = Math.min(ph.cur + chainPerTick() * this.bio_gate, ph.len);
          }
          if (ph.cur < ph.len) allFull = false;
        }
        if (allFull) {
          s.hold += 1;
          if (s.hold >= 70) {
            s.state = 4;
            s.t = 0;
          }
        }
      } else if (s.state === 4) {
        s.t += 1;
        let any = false;
        for (let k = 0; k < s.np; k++) {
          const ph = s.ph[k];
          if (ph.cur > 0) {
            any = true;
            if ((s.t + k * 3) % 9 < 2) {
              if (this.releaseSpore(si, k)) ph.cur = ph.cur - 0.5;
            }
          }
        }
        if (!any) {
          s.state = 5;
          s.t = 0;
        }
      } else if (s.state === 5) {
        s.t += 1;
        if (s.t > 10) s.on = false;
      }
    }
  }

  tickSpores() {
    for (let i = 0; i < this.maxSpores; i++) {
      const sp = this.spores[i];
      if (!sp.on) continue;
      if (sp.landed) {
        if (sp.wait > 0) {
          sp.wait -= 1;
        } else {
          if (this.n_tips < Math.floor(this.maxTips * 0.7)) {
            const lx = sp.x;
            const ly = sp.y;
            const lc = this.mutateColor(sp.col);
            this.pool = Math.min(this.pool + conidiumMass(), POOL_MAX);
            this.spawnColony(lx, lc, ly);
          }
          sp.on = false;
        }
        continue;
      }
      const nvx = sp.vx * 0.99 + Math.sin(this.tick_n * 0.021 + sp.age * 0.37) * 0.012;
      const nvy = sp.vy + 0.0035;
      const nx = sp.x + nvx;
      const ny = sp.y + nvy;
      sp.vx = nvx;
      sp.vy = nvy;
      sp.age += 1;
        if (nx < 1 || nx > this.W - 1 || ny < 1 || sp.age > 420) {
          sp.on = false;
        } else if (ny >= this.GROUND - 0.6 && nvy > 0) {
          sp.x = nx;
          sp.y = this.GROUND - 1;
          sp.vx = 0;
          sp.vy = 0;
          sp.landed = true;
          sp.wait = 3;
        } else {
          sp.x = nx;
          sp.y = ny;
          // a dry spore that settles on existing mycelium germinates right there
          const ci = Math.max(1, Math.min(this.H - 2, Math.round(ny))) * this.W
            + Math.max(1, Math.min(this.W - 2, Math.round(nx)));
          if (sp.age > 50 && this.ink[ci] > 50) {
            sp.vx = 0;
            sp.vy = 0;
            sp.landed = true;
            sp.wait = 3;
          }
        }
    }
  }

  tick() {
    this.tick_n += 1;
    this.impactEnergy *= 0.88;
    if (this.tick_n % this.cfg.decay === 0) {
      let inkCount = 0, maxR2 = 0, top = this.H;
      const cx = this.W * 0.5, cy = this.H * 0.5;
      for (let i = 0; i < this.ncell; i++) {
        if (this.ink[i] > 0) {
          this.ink[i] -= 1;
          inkCount++;
          const x = i % this.W, y = (i / this.W) | 0;
          const dx = (x - cx) * 0.6, dy = y - cy;
          const r2 = dx * dx + dy * dy;
          if (r2 > maxR2) maxR2 = r2;
          if (y < top) top = y;
        }
      }
      let live = 0, gen = 0, drift = 0;
      for (let i = 0; i < this.n_tips; i++) {
        const t = this.tips[i];
        if (t.on) { live++; gen += t.gen; drift += Math.cos(t.ang); }
      }
      // Physical descriptors shared with the generative synth: the same
      // ink field and tip agents drive both the image and the sound.
      this.stats = {
        ink: inkCount / this.ncell,
        spread: Math.sqrt(maxR2) / this.H,
        front: 1 - top / this.H,
        tips: live / this.maxTips,
        gen: gen / Math.max(1, live),
        drift: drift / Math.max(1, live),
      };
    }
    this.tickBiomass();
    this.tickTips();

    // Never leave an empty screen waiting for the next nucleation timer.
    let liveTips = 0;
    for (let i = 0; i < this.n_tips; i++) if (this.tips[i].on) liveTips++;
    if (liveTips === 0) {
      this.compactTips();
      this.nucleate();
    }

    if (this.tick_n >= this.next_colony) {
      if (this.n_tips < Math.floor(this.maxTips * 0.55)) this.nucleate();
      const spacing = this.pattern === 1 ? 380 + this.rngFrac(180)
        : this.pattern === 2 ? 220 + this.rngFrac(120)
        : Math.max(40, Math.floor((150 + this.rngFrac(90)) * 100 / this.W));
      this.next_colony = this.tick_n + spacing;
    }

    if (this.cfg.stalks) {
      this.tickStalks();
      if (this.tick_n >= this.next_stalk) {
        this.next_stalk = this.tick_n + 110 + this.rngFrac(90);
        this.trySpawnStalk();
      }
      this.tickSpores();
    }
    this.tickDebris();

    if (this.n_tips > Math.floor(this.maxTips * 0.7)) this.compactTips();
  }

  tickDebris() {
    const hasSoil = this.cfg.stalks;
    const floor = this.GROUND - 0.5;
    for (let i = 0; i < this.maxDebris; i++) {
      const d = this.debris[i];
      if (!d.on) continue;
      d.life -= 1;
      if (d.life <= 0) {
        if (d.rest && d.col > 0) this.deposit(d.x, d.y, 18, d.col);
        d.on = false;
        continue;
      }
      if (d.rest) continue;
      d.vx *= 0.96;
      d.vy = d.vy * 0.93 + 0.14;
      d.x += d.vx;
      d.y += d.vy;
      if (d.x < 1) { d.x = 1; d.vx = Math.abs(d.vx) * 0.4; }
      else if (d.x > this.W - 2) { d.x = this.W - 2; d.vx = -Math.abs(d.vx) * 0.4; }
      if (hasSoil && d.y >= floor) {
        d.y = floor;
        if (Math.abs(d.vy) > 0.25) {
          d.vy = -Math.abs(d.vy) * 0.35;
          d.vx *= 0.75;
        } else {
          d.vy = 0; d.vx *= 0.6; d.rest = true;
        }
      } else if (!hasSoil && d.y > this.H + 2) {
        d.on = false;
      }
    }
  }

  // ------------------------- drawing -------------------------
  drawLine(a, b, c) {
    const dx = b.x - a.x;
    const dy = b.y - a.y;
    const steps = Math.max(Math.abs(dx), Math.abs(dy)) * 2.0;
    const n = Math.max(Math.ceil(steps), 1);
    const ch = Math.abs(dx) < 0.35 * Math.abs(dy) ? at('|') : dx * dy < 0 ? at('/') : at('\\');
    for (let i = 0; i <= n; i++) {
      const t = i / n;
      this.putC(iround(a.x + dx * t), iround(a.y + dy * t), ch, c);
    }
  }

  drawBall(cx, cy, rx, ry, c) {
    if (rx < 0.3 || ry < 0.3) return;
    const x0 = iround(cx - rx);
    const x1 = iround(cx + rx);
    const y0 = iround(cy - ry);
    const y1 = iround(cy + ry);
    for (let yy = y0; yy <= y1; yy++) {
      for (let xx = x0; xx <= x1; xx++) {
        const dx = (xx - cx) / rx;
        const dy = (yy - cy) / ry;
        const d2 = dx * dx + dy * dy;
        if (d2 <= 1.0) {
          const nz = Math.sqrt(Math.max(1.0 - d2, 0));
          const lum = clamp(0.42 + 0.58 * (-0.55 * dx - 0.75 * dy + 0.36 * nz), 0, 1);
          this.putC(xx, yy, shadeCh(lum), shadeColor(c, lum));
        }
      }
    }
  }

  drawText(x, y, s) {
    for (let i = 0; i < s.length; i++) this.put(x + i, y, s.charCodeAt(i) & 255);
  }

  drawStalk(si) {
    const s = this.stalks[si];
    const topY = this.GROUND - s.grown;
    const swayTop = Math.sin(s.age * 0.045 + s.phase) * 1.3;
    const sc = s.state === 0 ? tint(s.col, -1) : s.state >= 3 ? tint(s.col, 1) : s.col;

    const topIy = iround(topY);
    for (let yy = this.GROUND; yy >= topIy; yy--) {
      const frac = s.height > 0.01 ? (this.GROUND - yy) / s.height : 0;
      const fx = s.bx + swayTop * clamp(frac, 0, 1);
      this.putC(iround(fx), yy, at('|'), sc);
    }
    this.putC(iround(s.bx) - 1, this.GROUND, at('/'), tint(sc, -1));
    this.putC(iround(s.bx), this.GROUND, at('#'), sc);

    if (s.state >= 1 && s.r > 0.2) {
      const c = this.center(s);
      this.drawBall(c.x, c.y, s.r * 2.05, s.r * 0.96, sc);
    }

    if (s.state >= 2) {
      const c = this.center(s);
      for (let k = 0; k < s.np; k++) {
        const ph = s.ph[k];
        if (!ph.on) continue;
        const d0 = s.r * 0.82;
        const grow = s.state === 2 ? ph.grow / 1.25 : 1.0;
        const o = radial(c.x, c.y, ph.ang, d0 * 0.9);
        const t1 = radial(c.x, c.y, ph.ang, d0 + 1.25 * grow);
        this.drawLine(o, t1, tint(ph.col, -1));

        if (s.state < 3) continue;
        const cur = ph.cur;
        const n = Math.trunc(cur);
        for (let j = 0; j < n; j++) {
          const d = d0 + 1.25 + (j + 0.35) * 1.22;
          const p = radial(c.x, c.y, ph.ang, d);
          let g = j === 0 && cur - Math.trunc(cur) < 0.55 ? at('o')
            : j + 1 === n ? at('@')
            : j % 3 === 0 ? at('0') : at('O');
          let cc = j === 0 || j + 1 === n ? tint(ph.col, 1)
            : j % 3 === 0 ? tint(ph.col, -1) : ph.col;
          if (s.state === 3) {
            const pulse = (Math.trunc(s.t / 5) + Number(ph.seed % 7n)) % (n + 3);
            if (pulse === j) { g = at('*'); cc = tint(ph.col, 2); }
          }
          this.putC(iround(p.x), iround(p.y), g, cc);
        }
      }
    }
  }

  // Organic destruction around a click: erases mycelium in a lobed radius,
  // kills tips, breaks stalks (releasing their conidia as pushed spores) and
  // shoves nearby spores outward.
  impact(gx, gy) {
    const W = this.W;
    const H = this.H;
    const phase = this.tick_n * 0.7;
    const baseR = Math.max(5.5, Math.min(this.W, this.H) * 0.11);
    const pad = Math.ceil(baseR + 15);
    let erased = 0;
    this.impactId++;

    const x0 = Math.max(0, Math.floor(gx - pad));
    const x1 = Math.min(W - 1, Math.ceil(gx + pad));
    const y0 = Math.max(0, Math.floor(gy - pad));
    const y1 = Math.min(H - 1, Math.ceil(gy + pad));
    for (let y = y0; y <= y1; y++) {
      for (let x = x0; x <= x1; x++) {
        const dx = (x - gx) * 0.6;
        const dy = y - gy;
        const r = Math.sqrt(dx * dx + dy * dy);
        const th = Math.atan2(dy, dx);
        // Ragged tear: incommensurate harmonics + cell-level jitter break the circle.
        const lobe = 2.4 * Math.sin(th * 3 + phase)
          + 1.6 * Math.sin(th * 5 - phase * 1.7)
          + 1.1 * Math.sin(th * 9 + phase * 0.8)
          + 0.7 * Math.sin(th * 15 - phase * 2.3);
        const edge = baseR + lobe + this.rngR(-1.4, 1.4);
        if (r < edge + 3) {
          const i = y * W + x;
          const mass = this.ink[i];
          if (mass > 0) {
            // Feather the rim: thin strands tear further out, dense clumps resist.
            const toughness = Math.min(mass, 320) / 320;
            const frac = clamp((edge + 3 - r) / 4.5 * (1.25 - 0.45 * toughness), 0, 1);
            const removed = Math.round(mass * frac);
            if (removed > 0) {
              // Eject the biomass as flying fragments instead of deleting it.
              const d = r + 0.01;
              const push = (1 - r / (baseR + 2.5)) * 1.9 + 0.35;
              const speed = push * (0.8 + toughness * 0.6);
              const ch = removed > 200 ? at('*') : removed > 80 ? at('+') : at('o');
              if (this.rngF() < 0.5 * frac) {
                this.spawnDebris(
                  x + this.rngR(-0.3, 0.3), y + this.rngR(-0.3, 0.3),
                  (dx / d) * speed * 1.4 + this.rngR(-0.25, 0.25),
                  (dy / d) * speed - 0.5 - this.rngF() * 0.5,
                  tint(this.ink_col[i], 1), ch, 40 + this.rngFrac(30)
                );
              }
              this.ink[i] = mass - removed;
              if (removed === mass) this.ink_col[i] = 0;
              erased += removed;
            }
          }
        }
      }
    }

    // tips inside the blast die; tips at the rim are pushed outward
    for (let i = 0; i < this.n_tips; i++) {
      const t = this.tips[i];
      if (!t.on) continue;
      const dx = (t.x - gx) * 0.6;
      const dy = t.y - gy;
      const r = Math.sqrt(dx * dx + dy * dy);
      const th = Math.atan2(dy, dx);
      const rad = baseR + 1.5 + 1.5 * Math.sin(th * 3 + phase);
      if (r < rad) {
        t.on = false;
      } else if (r < rad + baseR) {
        const f = (1 - (r - rad) / baseR) * 1.6;
        t.ang = th + this.rngR(-0.35, 0.35);
        t.x += Math.cos(t.ang) * f;
        t.y += Math.sin(t.ang) * f;
      }
    }

    // stalks touched by the click break apart; their conidia scatter outward
    for (let si = 0; si < MAX_STALKS; si++) {
      const s = this.stalks[si];
      if (!s.on) continue;
      const topY = this.GROUND - s.grown;
      const sway = Math.sin(s.age * 0.045 + s.phase) * 1.3;
      const yy = Math.max(topY, Math.min(this.GROUND, gy));
      const sx = s.bx + sway * ((this.GROUND - yy) / Math.max(1, s.height));
      const sd = Math.sqrt(((sx - gx) * 0.6) ** 2 + (yy - gy) ** 2);
      const hd = Math.sqrt(((s.bx + sway - gx) * 0.6) ** 2 + (topY - s.r - gy) ** 2);
      if (sd < baseR + 1 || hd < baseR + s.r) {
        const c = this.center(s);
        for (let k = 0; k < s.np; k++) {
          const ph = s.ph[k];
          const n = Math.floor(ph.cur);
          if (n <= 0) continue;
          const slot = this.freeSpore();
          if (slot < 0) break;
          const d = s.r * 0.82 + 1.25 + (n - 1) * 1.22;
          const p = radial(c.x, c.y, ph.ang, d);
          const ox = (p.x - gx) * 0.6;
          const oy = p.y - gy;
          const od = Math.sqrt(ox * ox + oy * oy) + 0.01;
          this.spores[slot] = {
            on: true, x: p.x, y: p.y,
            vx: (ox / od) * 1.0 + this.rngR(-0.12, 0.12),
            vy: (oy / od) * 0.6 - 0.15,
            age: 0, landed: false, wait: 0, col: tint(ph.col, 1),
          };
        }
        s.on = false;
      }
    }

    // nearby spores get shoved away and wake up if they were resting
    for (let i = 0; i < this.maxSpores; i++) {
      const sp = this.spores[i];
      if (!sp.on) continue;
      const dx = (sp.x - gx) * 0.6;
      const dy = sp.y - gy;
      const r = Math.sqrt(dx * dx + dy * dy);
      if (r < baseR * 2.5) {
        const d = r + 0.01;
        const force = (1 - r / (baseR * 2.5)) * 1.8;
        sp.vx += (dx / d) * force;
        sp.vy += (dy / d) * force - 0.15;
        if (sp.landed) { sp.landed = false; sp.wait = 0; }
      }
    }
    this.lastImpact = { mass: erased, x: gx / W, y: gy / H };
    this.impactEnergy = Math.min(1, this.impactEnergy + erased / 45000);
    return erased;
  }

  draw() {
    if (this.cfg.stalks) {
      for (let i = 0; i < this.ncell; i++) {
        const s = this.soil[i];
        this.frame[i] = s;
        this.dots[i] = glyph_dots(s);
        this.col[i] = 0;
      }
    } else {
      this.frame.fill(32);
      this.dots.fill(0);
      this.col.fill(0);
    }
    for (let i = 0; i < this.ncell; i++) {
      const v = this.ink[i];
      if (v > 0) {
        this.frame[i] = v > 280 ? at('=') : v > 200 ? at('-') : v > 120 ? at(':') : v > 50 ? at('.') : at('`');
        this.dots[i] = v > 280 ? 0xff : v > 200 ? 0xe7 : v > 120 ? 0x99 : v > 50 ? 0x55 : 0x11;
        this.col[i] = this.ink_col[i];
      }
    }
    for (let si = 0; si < MAX_STALKS; si++) if (this.stalks[si].on) this.drawStalk(si);
    for (let i = 0; i < this.maxSpores; i++) {
      const sp = this.spores[i];
      if (!sp.on) continue;
      if (sp.landed) {
        const swell = 1.0 + ((sp.age % 20) * 0.02);
        this.drawBall(sp.x, sp.y, 2.2 * swell, 1.1 * swell, sp.col);
      } else {
        const g = sp.age < 12 ? at('o') : sp.age < 50 ? at('O') : at('@');
        const dc = sp.age < 50 ? sp.col : tint(sp.col, -1);
        this.putC(iround(sp.x), iround(sp.y), g, dc);
      }
    }
    for (let i = 0; i < this.maxDebris; i++) {
      const d = this.debris[i];
      if (!d.on) continue;
      this.putC(iround(d.x), iround(d.y), d.ch, d.life < 12 ? tint(d.col, -2) : d.col);
    }
  }
}
