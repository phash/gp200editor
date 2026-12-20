//! Deterministic multi-level stimulus for the NAM → SnapTone fit.
//!
//! Own design, unrelated to the acceptance signal [`crate::testsignal::test_di`]. 8 s in total:
//! 0.1 s silence, three synchronized exponential sweeps (3.3 s with gaps), 17 additive-synthesis plucked
//! chord events (3.4 s), a low-passed noise staircase (1.1 s), 0.1 s silence. Everything lies
//! in 20 Hz–19 kHz and the global peak is ≤ 0.708 (−3 dBFS). It is synthesised at 48 kHz and
//! resampled for other rates like `test_di`.
//!
//! Sweep form: Novák, A., Simon, L., Kadlec, F., Lotton, P. (2010), "Nonlinear System
//! Identification Using Exponential Swept-Sine Signal", IEEE Trans. Instrumentation and
//! Measurement 59(8), 2220–2229, DOI 10.1109/TIM.2009.2031836 (synchronized sweep, following
//! Farina, A. (2000), "Simultaneous measurement of impulse response and distortion with a
//! swept-sine technique", AES 108th Convention, preprint 5093).

use super::FitError;
use crate::resample::{is_supported_rate, resample};

/// Stimulus duration in seconds.
pub const STIM_SECONDS: usize = 8;

const BASE_SR: u32 = 48_000;
const SEED: u64 = 0x05EE_DF17_0000_0002; // = 0x5EED_F17_0000_0002;
const PEAK_MAX: f32 = 0.708; // −3 dBFS
const SECTION_PEAK: f64 = 0.70; // headroom for resampler overshoot
const F_LO: f64 = 20.0;
const F_HI: f64 = 19_000.0;
const NOTE_F_MAX: f64 = 18_000.0;
/// Silence at the start of the stimulus in seconds.
pub(crate) const LEAD_SILENCE_S: f64 = 0.1;

/// Number of samples of `stimulus(sr)`: `8 · sr`.
pub fn stimulus_len(sr: u32) -> Result<usize, FitError> {
    if !is_supported_rate(sr) {
        return Err(FitError::UnsupportedRate(sr));
    }
    Ok(STIM_SECONDS * sr as usize)
}

/// The fixed stimulus at `sr` Hz (44 100 / 48 000 / 96 000), exactly `8 · sr` samples.
pub fn stimulus(sr: u32) -> Result<Vec<f32>, FitError> {
    let len = stimulus_len(sr)?;
    let base = synth_base();
    let mut y = resample(&base, BASE_SR, sr);
    y.resize(len, 0.0);
    let peak = y.iter().fold(0.0f32, |m, v| m.max(v.abs()));
    if peak > PEAK_MAX {
        let s = PEAK_MAX / peak * 0.9999;
        y.iter_mut().for_each(|v| *v *= s);
    }
    Ok(y)
}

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
    /// Uniform in [−1, 1).
    fn sym(&mut self) -> f64 {
        2.0 * self.unit() - 1.0
    }
    fn below(&mut self, n: usize) -> usize {
        (self.unit() * n as f64) as usize
    }
}

fn db(x: f64) -> f64 {
    10f64.powf(x / 20.0)
}

fn secs(s: f64) -> usize {
    (s * BASE_SR as f64).round() as usize
}

fn peak_of(x: &[f64]) -> f64 {
    x.iter().fold(0.0, |m, v| m.max(v.abs()))
}

fn scale_to_peak(x: &mut [f64], peak: f64) {
    let p = peak_of(x);
    if p > 0.0 {
        x.iter_mut().for_each(|v| *v *= peak / p);
    }
}

/// Raised-cosine fade in and out of `n` samples.
fn fade(x: &mut [f64], n: usize) {
    let len = x.len();
    for i in 0..n.min(len) {
        let w = 0.5 - 0.5 * (std::f64::consts::PI * i as f64 / n as f64).cos();
        x[i] *= w;
        x[len - 1 - i] *= w;
    }
}

fn synth_base() -> Vec<f32> {
    let mut rng = Rng(SEED);
    let mut out = vec![0.0f64; STIM_SECONDS * BASE_SR as usize];
    let mut at = secs(LEAD_SILENCE_S);
    let sw = sweeps();
    // the sweep section is 3.3 s: the silences between and after the sweeps share what is left
    let gap = (secs(3.3) - sw.iter().map(Vec::len).sum::<usize>()) / sw.len();
    for s in &sw {
        out[at..at + s.len()].copy_from_slice(s);
        at += s.len() + gap;
    }
    at = secs(LEAD_SILENCE_S) + secs(3.3);
    let chords = chords(&mut rng);
    out[at..at + chords.len()].copy_from_slice(&chords);
    at += chords.len();
    let noise = noise_staircase(&mut rng);
    out[at..at + noise.len()].copy_from_slice(&noise);
    out.iter().map(|&v| v as f32).collect()
}

/// Three synchronized exponential sweeps, ≈ 1.03 s each, 20 Hz → 19 kHz, at −30 / −18 / −6 dBFS peak.
fn sweeps() -> Vec<Vec<f64>> {
    // T = L·ln(f2/f1) so that each sweep really ends at F_HI (≈ 1.031 s)
    // Novák: L = round(T·f1 / ln(f2/f1)) / f1 makes the phase of the sweep start at a whole
    // number of cycles, so harmonic responses line up in time.
    let l = (1.0 * F_LO / (F_HI / F_LO).ln()).round() / F_LO;
    let n = secs(l * (F_HI / F_LO).ln());
    [-30.0, -18.0, -6.0]
        .iter()
        .map(|&lvl| {
            let mut s: Vec<f64> = (0..n)
                .map(|i| {
                    let t = i as f64 / BASE_SR as f64;
                    (2.0 * std::f64::consts::PI * F_LO * l * ((t / l).exp() - 1.0)).sin()
                })
                .collect();
            fade(&mut s, secs(0.05));
            scale_to_peak(&mut s, db(lvl));
            s
        })
        .collect()
}

/// Four cascaded one-pole low-passes (24 dB/oct): keeps the noise clear of the 20 kHz band edge.
fn lowpass4(state: &mut [f64; 4], a: f64, x: f64) -> f64 {
    let mut v = x;
    for s in state.iter_mut() {
        *s = a * *s + (1.0 - a) * v;
        v = *s;
    }
    v
}

fn midi_hz(m: i32) -> f64 {
    440.0 * 2f64.powf((m as f64 - 69.0) / 12.0)
}

/// 17 plucked events every 0.2 s (3.4 s).
fn chords(rng: &mut Rng) -> Vec<f64> {
    const LEVELS_DB: [f64; 6] = [-36.0, -24.0, -18.0, -12.0, -6.0, -3.0];
    let total = secs(3.4);
    let ring = secs(1.2);
    let mut out = vec![0.0; total];
    for e in 0..17 {
        let start = e * secs(0.2);
        let notes = 1 + rng.below(4);
        let mut ev = vec![0.0f64; ring];
        for _ in 0..notes {
            let f0 = midi_hz(40 + rng.below(37) as i32);
            let phase0 = 2.0 * std::f64::consts::PI * rng.unit();
            let mut k = 1;
            while f0 * k as f64 <= NOTE_F_MAX {
                let w = 2.0 * std::f64::consts::PI * f0 * k as f64 / BASE_SR as f64;
                let tau = 0.4 / (k as f64).sqrt() * BASE_SR as f64;
                let d = (-1.0 / tau).exp();
                // damped oscillator by complex recurrence: z[n+1] = d·e^{jw}·z[n], output Im z
                let (c, sn) = (d * w.cos(), d * w.sin());
                let ph = phase0 * k as f64;
                let a = 1.0 / k as f64;
                let (mut re, mut im) = (a * ph.cos(), a * ph.sin());
                // stop once the envelope is below −100 dB (ln 1e5 ≈ 11.5 time constants)
                let n_k = ((tau * 11.5).ceil() as usize).min(ring);
                for v in ev[..n_k].iter_mut() {
                    *v += im;
                    (re, im) = (re * c - im * sn, re * sn + im * c);
                }
                k += 1;
            }
        }
        // 2 ms attack
        let att = secs(0.002);
        for (i, v) in ev.iter_mut().enumerate().take(att) {
            *v *= i as f64 / att as f64;
        }
        // 5 ms of low-passed noise at the onset (four cascaded one-poles at 3 kHz)
        let a = (-2.0 * std::f64::consts::PI * 3000.0 / BASE_SR as f64).exp();
        let nlen = secs(0.005);
        let (mut bst, mut burst) = ([0.0; 4], vec![0.0; nlen]);
        for (i, b) in burst.iter_mut().enumerate() {
            let lp = lowpass4(&mut bst, a, rng.sym());
            let w = (std::f64::consts::PI * (i as f64 + 0.5) / nlen as f64).sin();
            *b = lp * w;
        }
        let tone_peak = peak_of(&ev);
        let bp = peak_of(&burst);
        if bp > 0.0 {
            for (v, b) in ev.iter_mut().zip(&burst) {
                *v += 0.3 * tone_peak / bp * b;
            }
        }
        scale_to_peak(&mut ev, db(LEVELS_DB[e % LEVELS_DB.len()]));
        for (i, v) in ev.iter().enumerate() {
            if start + i < total {
                out[start + i] += v;
            }
        }
    }
    // events ring into the section end: fade to avoid a click
    let n = secs(0.02);
    for i in 0..n {
        out[total - 1 - i] *= 0.5 - 0.5 * (std::f64::consts::PI * i as f64 / n as f64).cos();
    }
    if peak_of(&out) > SECTION_PEAK {
        scale_to_peak(&mut out, SECTION_PEAK);
    }
    out
}

/// Six 0.18 s steps of white noise low-passed at 2 kHz (four cascaded one-poles) at RMS −46 … −10 dBFS (1.08 s, padded to 1.1 s).
/// The step levels are exact before the segment is scaled to the peak bound; afterwards they are
/// relative (all steps shifted by the same factor).
fn noise_staircase(rng: &mut Rng) -> Vec<f64> {
    const RMS_DB: [f64; 6] = [-46.0, -36.0, -28.0, -22.0, -16.0, -10.0];
    let step = secs(0.18);
    let total = secs(1.1);
    let a = (-2.0 * std::f64::consts::PI * 2000.0 / BASE_SR as f64).exp();
    let hp = (-2.0 * std::f64::consts::PI * F_LO / BASE_SR as f64).exp();
    let mut out = vec![0.0; total];
    let (mut nst, mut x1, mut y1) = ([0.0; 4], 0.0, 0.0);
    // gain envelope: steps, smoothed with a 5 ms moving average to avoid broadband edges
    let mut env = vec![0.0; total];
    for (s, &lvl) in RMS_DB.iter().enumerate() {
        let mut seg: Vec<f64> = (0..step)
            .map(|_| {
                let lp = lowpass4(&mut nst, a, rng.sym());
                // DC blocker (one-pole high-pass at 20 Hz)
                let y = hp * (y1 + lp - x1);
                x1 = lp;
                y1 = y;
                y
            })
            .collect();
        let rms = (seg.iter().map(|v| v * v).sum::<f64>() / step as f64).sqrt();
        let g = db(lvl) / rms;
        seg.iter_mut().for_each(|v| *v *= g);
        let at = secs(0.01) + s * step;
        out[at..at + step].copy_from_slice(&seg);
        env[at..at + step].iter_mut().for_each(|e| *e = 1.0);
    }
    let w = secs(0.005);
    let mut smooth = vec![0.0; total];
    let mut acc = 0.0;
    for i in 0..total + w / 2 {
        if i < total {
            acc += env[i];
        }
        if i >= w {
            acc -= env[i - w];
        }
        if i >= w / 2 {
            smooth[i - w / 2] = acc / w as f64;
        }
    }
    for (o, s) in out.iter_mut().zip(&smooth) {
        *o *= s;
    }
    if peak_of(&out) > SECTION_PEAK {
        scale_to_peak(&mut out, SECTION_PEAK);
    }
    out
}
