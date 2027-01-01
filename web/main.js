import { Sim, cubeHex } from './sim.js';
import { AudioEngine } from './audio.js';

const screen = document.getElementById('screen');
const soundBtn = document.getElementById('soundBtn');
const soundIcon = document.getElementById('soundIcon');

const params = new URLSearchParams(location.search);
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
window.__asp = { sim, audio };

const esc = (s) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');

// Turn the 100x40 frame into one <pre> with one <span> per colour run.
function render() {
  const { frame, col } = sim;
  const rows = [];
  for (let y = 0; y < sim.H; y++) {
    let out = '';
    let cur = -1;
    let chunk = '';
    const W = sim.W;
    for (let x = 0; x < W; x++) {
      const i = y * W + x;
      const c = col[i];
      if (c !== cur) {
        if (chunk) {
          out += cur === 0 ? esc(chunk) : `<span style="color:${cubeHex(cur) || 'inherit'}">${esc(chunk)}</span>`;
          chunk = '';
        }
        cur = c;
      }
      chunk += String.fromCharCode(frame[i]);
    }
    if (chunk) {
      out += cur === 0 ? esc(chunk) : `<span style="color:${cubeHex(cur) || 'inherit'}">${esc(chunk)}</span>`;
    }
    rows.push(out);
  }
  screen.innerHTML = rows.join('\n');
}

function fit() {
  // both axes follow the viewport: the grid fills the whole screen
  const fs = Math.max(6, Math.min(11, Math.floor(window.innerHeight / 70)));
  screen.style.setProperty('--fs', fs + 'px');
  const cols = Math.max(100, Math.floor(window.innerWidth / (fs * 0.601)));
  const rows = Math.max(40, Math.floor(window.innerHeight / fs));
  if (!sim || sim.W !== cols || sim.H !== rows) {
    sim = new Sim(seed, cols, rows);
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
  sim.tick();
  sim.draw();
  render();
  if (audioOn && audio.active) audio.scheduleTick(sim);
}

const ICON_ON = " .-.\n(   )))\n `-'";
const ICON_OFF = " .-.\n(   )))  X\n `-'";

function renderIcon() {
  soundIcon.textContent = audioOn ? ICON_ON : ICON_OFF;
  soundBtn.setAttribute('aria-label', audioOn ? 'Silenciar sonido' : 'Activar sonido');
}

function frame(now) {
  if (running) {
    acc += now - last;
    if (acc > 500) acc = 500;
    let guard = 0;
    while (acc >= 100 && guard < 5) {
      acc -= 100;
      step();
      guard++;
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
