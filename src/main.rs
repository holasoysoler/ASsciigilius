mod audio;
mod render;
mod sim;

use audio::Synth;
use crossterm::event::{self, DisableMouseCapture, EnableMouseCapture, Event, KeyCode, MouseButton, MouseEventKind};
use crossterm::terminal::{disable_raw_mode, enable_raw_mode, size};
use crossterm::execute;
use render::{Mode, render};
use sim::{Sim, PATTERNS};
use std::io::{self, Write};
use std::process::{Command, Stdio};
use std::thread;
use std::time::Duration;

struct Cli {
    pattern: usize,
    braille: bool,
    tilt3d: bool,
    seed: Option<u64>,
    frames: u64,
    fast: bool,
    mute: bool,
    click: Option<(f64, f64)>,
    click_tick: u64,
}

fn parse_args() -> Cli {
    let args: Vec<String> = std::env::args().collect();
    let mut c = Cli { pattern: 0, braille: false, tilt3d: false, seed: None, frames: 0,
        fast: false, mute: false, click: None, click_tick: 100 };
    let mut i = 1;
    while i < args.len() {
        match args[i].as_str() {
            "--pattern" if i + 1 < args.len() => { i += 1; c.pattern = args[i].parse().unwrap_or(0) % PATTERNS.len(); }
            "--seed" if i + 1 < args.len() => { i += 1; c.seed = args[i].parse().ok(); }
            "--frames" if i + 1 < args.len() => { i += 1; c.frames = args[i].parse().unwrap_or(0); }
            "--click-tick" if i + 1 < args.len() => { i += 1; c.click_tick = args[i].parse().unwrap_or(100); }
            "--click" if i + 1 < args.len() => {
                i += 1;
                let mut p = args[i].split(',');
                if let (Some(x), Some(y)) = (p.next(), p.next()) {
                    c.click = Some((x.parse().unwrap_or(-1.0), y.parse().unwrap_or(0.0)));
                }
            }
            "--braille" => c.braille = true,
            "--3d" => c.tilt3d = true,
            "--fast" => c.fast = true,
            "--mute" => c.mute = true,
            _ => {}
        }
        i += 1;
    }
    c
}

fn header(sim: &Sim, mode: Mode) -> Vec<String> {
    let secs = sim.tick_n / 10;
    vec![
        format!(" ASsciigilius :: {} :: {:?} :: t={}s", PATTERNS[sim.pattern].name, mode, secs),
        format!(" Biomass m_dot = rho*A*v = {:.2} pg/s  pool = {:.2} ng  p=next  b=braille  3=tilt  m=mute  q=quit",
            sim.bio_mdot * 1e15, sim.pool * 1e12),
    ]
}

fn main() -> io::Result<()> {
    let cli = parse_args();
    let capture = cli.frames > 0;
    let (w, h) = if capture { (100, 40) } else {
        let (cw, ch) = size()?;
        (cw.max(60) as usize, ch.max(24) as usize)
    };
    let seed = cli.seed.unwrap_or_else(audio::now_seed);
    let mut pattern = cli.pattern;
    let mut mode = if cli.tilt3d { Mode::Tilt3d } else if cli.braille { Mode::Braille } else { Mode::Ascii };
    let mut sim = Sim::new(seed, w, h, pattern);
    let mut synth = Synth::new();
    let mut pcm: Vec<u8> = Vec::with_capacity(audio::NSAMP * 2);

    let sound = !cli.mute && !cli.fast;
    let mut child = if sound {
        Some(Command::new("paplay")
            .args(["--raw", "--rate=44100", "--format=s16le", "--channels=1", "--latency-msec=100"])
            .stdin(Stdio::piped()).spawn()?)
    } else { None };

    if !capture {
        enable_raw_mode()?;
        execute!(io::stdout(), EnableMouseCapture)?;
    }

    let mut rendered = 0_u64;
    loop {
        sim.tick();
        if let Some((cx, cy)) = cli.click {
            if cx >= 0.0 && sim.tick_n == cli.click_tick { sim.impact(cx, cy); }
        }
        sim.draw();
        let frame = render(&sim, mode, &header(&sim, mode));
        let mut out = io::stdout().lock();
        out.write_all(frame.as_bytes())?;
        out.flush()?;
        drop(out);

        if sound {
            synth.render(&sim, &mut pcm);
            if let Some(ref mut c) = child {
                if let Some(stdin) = &mut c.stdin { stdin.write_all(&pcm)?; }
            }
        }
        rendered += 1;
        if capture {
            if rendered >= cli.frames { break; }
            continue;
        }

        thread::sleep(Duration::from_millis(100));
        while event::poll(Duration::from_millis(0))? {
            match event::read()? {
                Event::Key(k) => match k.code {
                    KeyCode::Char('q') => {
                        if let Some(ref mut c) = child { let _ = c.kill(); }
                        execute!(io::stdout(), DisableMouseCapture)?;
                        disable_raw_mode()?;
                        return Ok(());
                    }
                    KeyCode::Char('p') => {
                        pattern = (pattern + 1) % PATTERNS.len();
                        let (cw, ch) = size()?;
                        sim = Sim::new(seed, cw.max(60) as usize, ch.max(24) as usize, pattern);
                    }
                    KeyCode::Char('b') => mode = match mode {
                        Mode::Braille => Mode::Ascii,
                        Mode::Tilt3d => Mode::Ascii,
                        Mode::Ascii => Mode::Braille,
                    },
                    KeyCode::Char('3') => mode = if mode == Mode::Tilt3d { Mode::Ascii } else { Mode::Tilt3d },
                    _ => {}
                },
                Event::Mouse(m) if m.kind == MouseEventKind::Down(MouseButton::Left) => {
                    sim.impact(m.column as f64, m.row as f64);
                    sim.draw();
                    let frame = render(&sim, mode, &header(&sim, mode));
                    let mut out = io::stdout().lock();
                    out.write_all(frame.as_bytes())?;
                    out.flush()?;
                }
                Event::Resize(cw, ch) => {
                    sim = Sim::new(seed, cw.max(60) as usize, ch.max(24) as usize, pattern);
                }
                _ => {}
            }
        }
    }

    if let Some(ref mut c) = child { let _ = c.kill(); }
    Ok(())
}
