import { Sim, cubeHex, PATTERNS } from './sim.js?v=10';
import { AudioEngine } from './audio.js?v=10';

const canvas = document.getElementById('screen');
const ctx = canvas.getContext('2d', { alpha: false });
const soundBtn = document.getElementById('soundBtn');
const soundIcon = document.getElementById('soundIcon');
const patternBtn = document.getElementById('patternBtn');
const patternIcon = document.getElementById('patternIcon');
const modeBtn = document.getElementById('modeBtn');

const FONT_FAMILY = '"DejaVu Sans Mono", "JetBrains Mono", "SF Mono", ui-monospace, Menlo, Consolas, monospace';
const BG = '#07090b';
const INK = '#8a8f7c';

const params = new URLSearchParams(location.search);
let patternIndex = Math.max(0, Math.min(PATTERNS.length - 1, parseInt(params.get('pattern') || '0', 10) || 0));
let braille = params.get('braille') === '1';
let seed;
const seedParam = params.get('seed');
if (seedParam && /^\d+$/.test(seedParam)) {
  seed = BigInt(seedParam);
} else {
  const a = BigInt(Date.now());
  const b = BigInt(Math.floor(Math.random() * 0xffffffff));
  seed = (a * 0x9e3779b97f4a7c15n + b) & 0xffffffffffffffffn;
}

let sim = null;
const audio = new AudioEngine();
const perf = { renderMs: 0, tickMs: 0, drawMs: 0, frames: 0, lastErased: 0 };
window.__asp = { sim, audio, perf, get pattern() { return PATTERNS[patternIndex].name; }, get braille() { return braille; } };

const hexCache = new Array(256).fill(null);
function colorOf(c) {
  if (c === 0) return INK;
  let h = hexCache[c];
  if (!h) { h = cubeHex(c) || INK; hexCache[c] = h; }
  return h;
}

let fs = 10;
let charW = 6;
const BRAILLE_CHAR = new Array(256);
BRAILLE_CHAR[0] = ' ';
for (let m = 1; m < 256; m++) BRAILLE_CHAR[m] = String.fromCharCode(0x2800 | m);

function renderModeIcon() {
  modeBtn.textContent = braille ? '▣' : '▦';
  modeBtn.title = braille ? 'Vista: Braille (clic para ASCII)' : 'Vista: ASCII (clic para Braille)';
}

modeBtn.addEventListener('click', () => {
  braille = !braille;
  renderModeIcon();
  render();
});

// Draw the grid straight onto a canvas: one fillText per colour run. This
// keeps memory flat over hours (no per-frame DOM nodes to allocate and GC).
function render() {
  if (!sim) return;
  const t0 = performance.now();
  const W = sim.W;
  const H = sim.H;
  const glyphs = braille ? sim.dots : sim.frame;
  const { col } = sim;
  ctx.fillStyle = BG;
  ctx.fillRect(0, 0, W * charW, H * fs);
  ctx.font = `${fs}px ${FONT_FAMILY}`;
  ctx.textBaseline = 'top';
  for (let y = 0; y < H; y++) {
    const base = y * W;
    let x = 0;
    while (x < W) {
      const c = col[base + x];
      const x0 = x;
      while (x < W && col[base + x] === c) x++;
      const slice = glyphs.subarray(base + x0, base + x);
      const run = braille
        ? Array.from(slice, (m) => BRAILLE_CHAR[m]).join('')
        : String.fromCharCode.apply(null, slice);
      ctx.fillStyle = colorOf(c);
      ctx.fillText(run, x0 * charW, y * fs);
    }
  }
  perf.renderMs = perf.renderMs * 0.8 + (performance.now() - t0) * 0.2;
}

function fit(force = false) {
  // both axes follow the viewport: the grid fills the whole screen
  fs = Math.max(6, Math.min(11, Math.floor(window.innerHeight / 70)));
  ctx.font = `${fs}px ${FONT_FAMILY}`;
  charW = ctx.measureText('M').width || fs * 0.601;
  const cols = Math.max(100, Math.floor(window.innerWidth / charW));
  const rows = Math.max(40, Math.floor(window.innerHeight / fs));

  // ~6k fillText calls per frame on a full screen; DPR=2 quadruples pixel
  // work and stalls the main thread, which also starves the audio worklet.
  const dpr = 1;
  canvas.style.width = Math.round(cols * charW) + 'px';
  canvas.style.height = Math.round(rows * fs) + 'px';
  canvas.width = Math.max(1, Math.round(cols * charW * dpr));
  canvas.height = Math.max(1, Math.round(rows * fs * dpr));
  ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
  ctx.font = `${fs}px ${FONT_FAMILY}`;
  ctx.textBaseline = 'top';

  if (force || !sim || sim.W !== cols || sim.H !== rows) {
    sim = new Sim(seed, cols, rows, patternIndex);
    window.__asp.sim = sim;
  }
  return cols;
}

let resizeTimer = 0;
window.addEventListener('resize', () => {
  clearTimeout(resizeTimer);
  resizeTimer = setTimeout(() => {
    fit();
    sim.draw();
    render();
  }, 150);
});
fit();

let running = true;
let audioOn = false;
let wantSound = true;
let acc = 0;
let last = performance.now();

function step() {
  let t0 = performance.now();
  sim.tick();
  perf.tickMs = perf.tickMs * 0.8 + (performance.now() - t0) * 0.2;
  t0 = performance.now();
  sim.draw();
  perf.drawMs = perf.drawMs * 0.8 + (performance.now() - t0) * 0.2;
  render();
  perf.frames++;
  if (audioOn && audio.active) audio.scheduleTick(sim);
}

function renderPatternIcon() {
  const p = PATTERNS[patternIndex];
  patternIcon.textContent = p.icon;
  patternBtn.title = 'Patrón: ' + p.name;
  patternBtn.setAttribute('aria-label', 'Cambiar patrón (' + p.name + ')');
}

patternBtn.addEventListener('click', () => {
  patternIndex = (patternIndex + 1) % PATTERNS.length;
  fit(true);
  sim.draw();
  render();
  renderPatternIcon();
});

const ICON_ON = " .-.\n(   )))\n `-'";
const ICON_OFF = " .-.\n(   )))  X\n `-'";

function renderIcon() {
  soundIcon.textContent = audioOn ? ICON_ON : ICON_OFF;
  soundBtn.setAttribute('aria-label', audioOn ? 'Silenciar sonido' : 'Activar sonido');
}

// Left click on the culture: organic bite out of the colony + outward push.
// Bound to #stage so clicks in the viewport margins around the canvas work too.
document.getElementById('stage').addEventListener('pointerdown', (e) => {
  if (!sim || (e.pointerType === 'mouse' && e.button !== 0)) return;
  const rect = canvas.getBoundingClientRect();
  const gx = ((e.clientX - rect.left) / rect.width) * sim.W;
  const gy = ((e.clientY - rect.top) / rect.height) * sim.H;
  if (gx < 0 || gy < 0 || gx > sim.W || gy > sim.H) return;
  const erased = sim.impact(gx, gy);
  sim.draw();
  render();
  perf.lastErased = erased;
  if (audioOn && audio.active) audio.scheduleTick(sim);
});

function frame(now) {
  if (running) {
    // One step per frame: never burst up to 5 catch-up renders, which
    // starved the main thread and flooded the worklet with snapshots.
    acc += Math.min(now - last, 100);
    if (acc >= 100) {
      acc -= 100;
      step();
    }
  }
  last = now;
  requestAnimationFrame(frame);
}

document.addEventListener('visibilitychange', () => {
  if (document.hidden) {
    running = false;
    audio.suspend();
  } else {
    running = true;
    last = performance.now();
    acc = 0;
    audio.resume();
    if (audioOn && audio.ctx) audio.nextTime = audio.ctx.currentTime + 0.05;
  }
});

soundBtn.addEventListener('click', async () => {
  if (!audio.ctx) {
    await audio.enable();
    wantSound = true;
    audioOn = true;
    audio.setMuted(false);
    audio.nextTime = audio.ctx.currentTime + 0.05;
  } else if (wantSound && audio.ctx.state === 'suspended') {
    await audio.ctx.resume();
    audioOn = true;
    audio.setMuted(false);
    audio.nextTime = audio.ctx.currentTime + 0.05;
  } else {
    wantSound = !wantSound;
    audioOn = wantSound;
    audio.setMuted(!wantSound);
    if (wantSound) {
      await audio.ctx.resume();
      audio.nextTime = audio.ctx.currentTime + 0.05;
    }
  }
  renderIcon();
});

// Sound is requested on load. If the browser's autoplay policy holds the
// context suspended, the first click or key press anywhere unlocks it.
function unlockAudio(e) {
  if (e && e.target && e.target.closest && e.target.closest('#soundBtn')) return;
  if (!wantSound || !audio.ctx || audio.ctx.state !== 'suspended') return;
  audio.ctx.resume().then(() => {
    audioOn = true;
    audio.setMuted(false);
    audio.nextTime = audio.ctx.currentTime + 0.05;
    renderIcon();
  });
}
window.addEventListener('pointerdown', unlockAudio);
window.addEventListener('keydown', unlockAudio);

function boot() {
  renderPatternIcon();
  renderModeIcon();
  // Draw and animate immediately; audio must never block the visual loop.
  sim.draw();
  render();
  requestAnimationFrame(frame);

  // Request sound on load. If the browser keeps the context suspended until a
  // gesture, enable() resolves later and unlockAudio() flips it on.
  audio.setMuted(false);
  audio.enable().then(() => {
    if (audio.ctx && audio.ctx.state === 'running') {
      audioOn = true;
      wantSound = true;
      audio.setMuted(false);
      audio.nextTime = audio.ctx.currentTime + 0.05;
    }
    renderIcon();
  }).catch((err) => {
    console.warn('audio unavailable', err);
    renderIcon();
  });
  renderIcon();
}

boot();
