//! ttymap-inspired terminal renderer:
//!   - ASCII cells, or 2x4 braille subpixels (8 dots/cell, one ANSI colour/cell)
//!   - dot-resolution perspective projection with depth test (tilt into 3D)
//!
//! Braille dot bit = (py % 4) * 2 + (px % 2), packed as U+2800 | mask.

use crate::sim::{Sim, PATTERNS};

#[derive(Clone, Copy, PartialEq, Debug)]
pub enum Mode { Ascii, Braille, Tilt3d }

const BG: &str = "\x1b[39m";

#[inline]
fn push_color(out: &mut String, c: u8, cur: &mut u8) {
    if c == *cur { return; }
    if c == 0 { out.push_str(BG); }
    else {
        out.push_str("\x1b[38;5;");
        out.push_str(&c.to_string());
        out.push('m');
    }
    *cur = c;
}

/// Dot-resolution perspective projection using biomass as elevation.
/// Produces a braille dot mask + one xterm-256 colour per cell.
fn project_tilt(sim: &Sim) -> (Vec<u8>, Vec<u8>) {
    let dw = sim.w * 2;
    let dh = sim.h * 4;
    let mut depth = vec![f64::INFINITY; dw * dh];
    let mut dots = vec![0_u8; sim.ncell];
    let mut col = vec![0_u8; sim.ncell];
    let theta = 0.85_f64; // ~49 deg tilt
    let (ct, st) = (theta.cos(), theta.sin());
    let cam_d = dh as f64 * 2.2;
    let f = dh as f64 * 1.15;
    let cx = dw as f64 * 0.5;
    let cy = dh as f64 * 0.5;

    // Stalk elevation contributes a bright vertical column of height dots.
    let mut stalk_z = vec![0.0_f64; sim.ncell];
    if PATTERNS[sim.pattern].stalks {
        for s in sim.stalks.iter().filter(|s| s.on) {
            let bx = (s.bx * 2.0) as i64;
            let top = ((sim.ground as f64 - s.grown) * 4.0) as i64;
            for py in top..=(sim.ground as i64 * 4) {
                for px in (bx - 1)..=(bx + 1) {
                    if px >= 0 && px < dw as i64 && py >= 0 && py < dh as i64 {
                        let i = py as usize / 4 * sim.w + px as usize / 2;
                        stalk_z[i] = stalk_z[i].max(10.0 + s.grown * 2.0);
                    }
                }
            }
        }
    }

    for py in 0..dh {
        for px in 0..dw {
            let ci = (py / 4) * sim.w + (px / 2);
            let c = sim.col[ci];
            if c == 0 { continue; }
            let mask = sim.dots[ci];
            if mask == 0 { continue; }
            // Only draw lit dots from the cell's glyph mask.
            let bit = (py % 4) * 2 + (px % 2);
            if mask & (1 << bit) == 0 { continue; }
            let z = (sim.ink[ci] as f64 / 320.0) * 14.0 + stalk_z[ci];
            let x = px as f64 - cx;
            let y = py as f64 - cy;
            let yr = y * ct - z * st;
            let zr = y * st + z * ct;
            let scale = f / (cam_d + zr);
            let sx = (x * scale + cx).round() as i64;
            let sy = (yr * scale + cy).round() as i64;
            if sx < 0 || sx >= dw as i64 || sy < 0 || sy >= dh as i64 { continue; }
            let di = sy as usize * dw + sx as usize;
            if zr >= depth[di] { continue; }
            depth[di] = zr;
            let oi = sy as usize / 4 * sim.w + sx as usize / 2;
            let obit = (sy as usize % 4) * 2 + (sx as usize % 2);
            dots[oi] |= 1 << obit;
            col[oi] = c;
        }
    }
    (dots, col)
}

/// Render one frame as ANSI text with cursor-home. `header` is drawn as plain
/// ASCII on the first two rows (readable in all modes).
pub fn render(sim: &Sim, mode: Mode, header: &[String]) -> String {
    let mut out = String::with_capacity(sim.ncell * 5);
    out.push_str("\x1b[H");
    let mut cur: u8 = 0;
    let (dots, tilt_col) = if mode == Mode::Tilt3d { project_tilt(sim) } else { (Vec::new(), Vec::new()) };
    for y in 0..sim.h {
        for x in 0..sim.w {
            let i = y * sim.w + x;
            if y < header.len() {
                let ch = header[y].as_bytes().get(x).copied().unwrap_or(b' ');
                push_color(&mut out, 0, &mut cur);
                out.push(ch as char);
                continue;
            }
            let c = if mode == Mode::Tilt3d { tilt_col[i] } else { sim.col[i] };
            push_color(&mut out, c, &mut cur);
            match mode {
                Mode::Ascii => out.push(sim.frame[i] as char),
                Mode::Braille => {
                    let mask = sim.dots[i];
                    if mask == 0 { out.push(' '); }
                    else { out.push(char::from_u32(0x2800 | mask as u32).unwrap_or(' ')); }
                }
                Mode::Tilt3d => {
                    let mask = dots[i];
                    if mask == 0 { out.push(' '); }
                    else { out.push(char::from_u32(0x2800 | mask as u32).unwrap_or(' ')); }
                }
            }
        }
        if y + 1 < sim.h { out.push('\n'); }
    }
    out.push_str("\x1b[0m");
    out
}
