//! Deterministic synthetic guitar DI for ESR measurements (not part of any fit).
//!
//! Karplus-Strong strings (standard tuning) playing a fixed, seeded score of strummed chords,
//! palm-muted power chords, single-note lines and ringing chords; 20 s, peak ≤ −12 dBFS.
//! The signal is synthesised at 48 kHz and resampled for other rates, so every rate carries the
//! same musical content: `test_di(sr)` = `resample(test_di(48000), 48000, sr)`, padded/cut to 20·sr
//! samples and — only if resampling overshoots −12 dBFS — scaled down, so equality holds up to a
//! scale factor (exactly 1 for 44 100 Hz).

use crate::resample::{is_supported_rate, resample, SUPPORTED_SAMPLE_RATES};

const BASE_SR: u32 = 48_000;
const SECONDS: usize = 20;
const PEAK: f32 = 0.245; // −12.2 dBFS at the base rate; headroom for resampling overshoot
const PEAK_MAX: f32 = 0.2512; // −12 dBFS
const SEED: u64 = 0x5EED_6A20_0D15_0001;

/// Open-string MIDI notes E2 A2 D3 G3 B3 E4.
const STRINGS: [i32; 6] = [40, 45, 50, 55, 59, 64];

/// Chord shapes as frets per string (−1 = not played).
const CHORDS: [[i32; 6]; 8] = [
    [0, 2, 2, 1, 0, 0],    // E
    [-1, 0, 2, 2, 2, 0],   // A
    [-1, -1, 0, 2, 3, 2],  // D
    [3, 2, 0, 0, 0, 3],    // G
    [0, 2, 2, 0, 0, 0],    // Em
    [-1, 3, 2, 0, 1, 0],   // C
    [0, 2, 2, -1, -1, -1], // E5
    [-1, 0, 2, 2, -1, -1], // A5
];

/// E minor pentatonic, (string, fret).
const PENTA: [(usize, i32); 12] = [
    (0, 0),
    (0, 3),
    (1, 0),
    (1, 2),
    (2, 0),
    (2, 2),
    (3, 0),
    (3, 2),
    (4, 0),
    (4, 3),
    (5, 0),
    (5, 3),
];

struct Rng(u64);

impl Rng {
    fn next(&mut self) -> u64 {
        // xorshift64*
        self.0 ^= self.0 >> 12;
        self.0 ^= self.0 << 25;
        self.0 ^= self.0 >> 27;
        self.0.wrapping_mul(0x2545_F491_4F6C_DD1D)
    }
    /// Uniform in [0, 1).
    fn unit(&mut self) -> f64 {
        (self.next() >> 11) as f64 / (1u64 << 53) as f64
    }
    fn below(&mut self, n: usize) -> usize {
        (self.unit() * n as f64) as usize
    }
}

struct Pluck {
    at: usize,
    string: usize,
    fret: i32,
    vel: f64,
    muted: bool,
}

struct Voice {
    buf: Vec<f64>,
    pos: usize,
    decay: f64,
}

impl Voice {
    fn tick(&mut self) -> f64 {
        let n = self.buf.len();
        let y = self.buf[self.pos];
        let next = self.buf[(self.pos + 1) % n];
        self.buf[self.pos] = self.decay * 0.5 * (y + next);
        self.pos = (self.pos + 1) % n;
        y
    }
}

fn score(rng: &mut Rng, sr: usize) -> Vec<Pluck> {
    let mut ev = Vec::new();
    let sec = |s: f64| (s * sr as f64) as usize;
    let strum = |ev: &mut Vec<Pluck>,
                 rng: &mut Rng,
                 t: f64,
                 chord: &[i32; 6],
                 down: bool,
                 vel: f64,
                 muted: bool| {
        let order: Vec<usize> = if down {
            (0..6).collect()
        } else {
            (0..6).rev().collect()
        };
        let mut dt = 0.0;
        for s in order {
            if chord[s] >= 0 {
                let v = vel * (0.8 + 0.2 * rng.unit());
                ev.push(Pluck {
                    at: sec(t + dt),
                    string: s,
                    fret: chord[s],
                    vel: v,
                    muted,
                });
                dt += 0.008 + 0.012 * rng.unit();
            }
        }
    };
    // 8 sections of 2.5 s
    for section in 0..8 {
        let t0 = 0.05 + 2.5 * section as f64;
        match section % 4 {
            0 => {
                // strummed chords, down/up eighths
                for i in 0..5 {
                    let chord = &CHORDS[rng.below(6)];
                    strum(&mut ev, rng, t0 + 0.5 * i as f64, chord, true, 0.9, false);
                    strum(
                        &mut ev,
                        rng,
                        t0 + 0.5 * i as f64 + 0.25,
                        chord,
                        false,
                        0.5,
                        false,
                    );
                }
            }
            1 => {
                // single-note line
                for i in 0..12 {
                    let (s, f) = PENTA[rng.below(PENTA.len())];
                    let vel = 0.4 + 0.6 * rng.unit();
                    ev.push(Pluck {
                        at: sec(t0 + 0.2 * i as f64),
                        string: s,
                        fret: f + 12 * (rng.below(3) == 0) as i32,
                        vel,
                        muted: false,
                    });
                }
            }
            2 => {
                // palm-muted power chords
                for i in 0..10 {
                    let chord = &CHORDS[6 + rng.below(2)];
                    let vel = 0.6 + 0.4 * rng.unit();
                    strum(&mut ev, rng, t0 + 0.25 * i as f64, chord, true, vel, true);
                }
            }
            _ => {
                // one ringing chord, then a quiet single note
                let chord = &CHORDS[rng.below(6)];
                strum(&mut ev, rng, t0, chord, true, 1.0, false);
                let (s, f) = PENTA[rng.below(PENTA.len())];
                ev.push(Pluck {
                    at: sec(t0 + 1.6),
                    string: s,
                    fret: f,
                    vel: 0.25,
                    muted: false,
                });
            }
        }
    }
    ev.sort_by_key(|p| p.at);
    ev
}

fn synth_base() -> Vec<f32> {
    let sr = BASE_SR as usize;
    let n = SECONDS * sr;
    let mut rng = Rng(SEED);
    let events = score(&mut rng, sr);
    let mut voices: Vec<Option<Voice>> = (0..6).map(|_| None).collect();
    let mut out = vec![0.0f64; n];
    let mut next = 0;
    for (i, o) in out.iter_mut().enumerate() {
        while next < events.len() && events[next].at <= i {
            let e = &events[next];
            let midi = STRINGS[e.string] + e.fret;
            let f = 440.0 * 2f64.powf((midi - 69) as f64 / 12.0);
            let len = ((sr as f64 / f).round() as usize).max(2);
            // excitation: noise through a one-pole lowpass (softer = darker), zero mean
            let a = if e.muted { 0.15 } else { 0.35 + 0.5 * e.vel };
            let mut lp = 0.0;
            let mut buf: Vec<f64> = (0..len)
                .map(|_| {
                    lp += a * ((rng.unit() * 2.0 - 1.0) - lp);
                    lp
                })
                .collect();
            let mean = buf.iter().sum::<f64>() / len as f64;
            buf.iter_mut().for_each(|v| *v = (*v - mean) * e.vel);
            let decay = if e.muted { 0.985 } else { 0.9985 };
            voices[e.string] = Some(Voice { buf, pos: 0, decay });
            next += 1;
        }
        *o = voices.iter_mut().flatten().map(|v| v.tick()).sum();
    }
    // DC blocker (≈ 10 Hz)
    let r = 1.0 - 2.0 * std::f64::consts::PI * 10.0 / sr as f64;
    let (mut x1, mut y1) = (0.0, 0.0);
    for v in out.iter_mut() {
        let y = *v - x1 + r * y1;
        x1 = *v;
        y1 = y;
        *v = y;
    }
    let peak = out.iter().fold(0.0f64, |m, v| m.max(v.abs()));
    let s = PEAK as f64 / peak;
    out.iter().map(|v| (v * s) as f32).collect()
}

/// Deterministic guitar-like DI at `sr` Hz: 20 s (`20·sr` samples), peak ≤ 0.2512 (−12 dBFS).
/// Same content as the 48 kHz version up to a scale factor (see module docs).
///
/// # Panics
/// If `sr` is not in [`SUPPORTED_SAMPLE_RATES`].
pub fn test_di(sr: u32) -> Vec<f32> {
    assert!(
        is_supported_rate(sr),
        "unsupported sample rate {sr} (supported: {SUPPORTED_SAMPLE_RATES:?})"
    );
    let base = synth_base();
    if sr == BASE_SR {
        return base;
    }
    let mut y = resample(&base, BASE_SR, sr);
    y.resize(SECONDS * sr as usize, 0.0);
    let peak = y.iter().fold(0.0f32, |m, v| m.max(v.abs()));
    if peak > PEAK_MAX {
        // only for unusual rates where resampling overshoots past the headroom
        let s = PEAK_MAX / peak * 0.9999;
        y.iter_mut().for_each(|v| *v *= s);
    }
    y
}
