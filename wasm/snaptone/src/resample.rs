//! Band-limited sample-rate conversion (Kaiser-windowed sinc, own implementation, no deps).
//!
//! Filter: cutoff at 0.955 × the lower Nyquist frequency, Kaiser window with β = 10.06
//! (≈100 dB stopband), transition ±0.045 × lower Nyquist. Passband flat (ripple < 0.001 dB) up to
//! 0.91 × lower Nyquist (≈20.07 kHz for 44.1 kHz), stopband ≥ ≈100 dB from the lower Nyquist on.
//! Linear phase and **zero latency**: each output sample is computed from a kernel centred on its
//! own time instant, so `y[m]` corresponds to time `m/to` exactly like `x[n]` to `n/from`.
//! Samples outside the input count as 0 (edges fade within ≈80 input samples).
//! Output length = round(len · to / from).

use std::f64::consts::PI;

const ROLLOFF: f64 = 0.955;
const TRANSITION: f64 = 0.045;
const ATTEN_DB: f64 = 100.0;
const MAX_TABLE_PHASES: u64 = 4096;

/// Sample rates the public numeric APIs accept: the NAM model rates plus the device rate (44.1 kHz).
/// Restricting them keeps buffer sizes and resampling ratios bounded on 32-bit targets (wasm32).
pub const SUPPORTED_SAMPLE_RATES: [u32; 3] = [44_100, 48_000, 96_000];

/// `true` if `sr` is one of [`SUPPORTED_SAMPLE_RATES`].
pub fn is_supported_rate(sr: u32) -> bool {
    SUPPORTED_SAMPLE_RATES.contains(&sr)
}

fn gcd(mut a: u64, mut b: u64) -> u64 {
    while b != 0 {
        (a, b) = (b, a % b);
    }
    a
}

/// Modified Bessel function of the first kind, order 0 (power series).
fn bessel_i0(x: f64) -> f64 {
    let (mut sum, mut term, mut k) = (1.0, 1.0, 1.0);
    let q = x * x / 4.0;
    loop {
        term *= q / (k * k);
        sum += term;
        if term < 1e-17 * sum {
            return sum;
        }
        k += 1.0;
    }
}

struct Kernel {
    fc: f64,   // cutoff in cycles per input sample
    half: i64, // taps per side
    beta: f64,
    i0_beta: f64,
}

impl Kernel {
    fn new(from: u32, to: u32) -> Kernel {
        let nyq = 0.5 * from.min(to) as f64 / from as f64; // lower Nyquist, cycles per input sample
        let fc = ROLLOFF * nyq;
        let dw = 2.0 * PI * 2.0 * TRANSITION * nyq; // full transition width, rad per input sample
        let len = (ATTEN_DB - 8.0) / (2.285 * dw);
        let half = (len / 2.0).ceil() as i64 + 1;
        let beta = 0.1102 * (ATTEN_DB - 8.7);
        Kernel {
            fc,
            half,
            beta,
            i0_beta: bessel_i0(beta),
        }
    }

    /// h(τ), τ in input samples.
    fn at(&self, tau: f64) -> f64 {
        let t = tau / self.half as f64;
        if t.abs() >= 1.0 {
            return 0.0;
        }
        let x = 2.0 * self.fc * tau;
        let sinc = if x == 0.0 {
            1.0
        } else {
            (PI * x).sin() / (PI * x)
        };
        2.0 * self.fc * sinc * bessel_i0(self.beta * (1.0 - t * t).sqrt()) / self.i0_beta
    }

    /// Weights for taps d = −half+1 … half at fractional position `frac`.
    fn weights(&self, frac: f64, out: &mut [f64]) {
        for (j, w) in out.iter_mut().enumerate() {
            let d = j as i64 - self.half + 1;
            *w = self.at(frac - d as f64);
        }
    }
}

/// Resample mono `x` from `from` Hz to `to` Hz (see module docs for passband and latency).
///
/// # Panics
/// If `from` or `to` is not in [`SUPPORTED_SAMPLE_RATES`]; callers validate rates from files first
/// (e.g. [`crate::bench::nam_header`] rejects other model rates).
pub fn resample(x: &[f32], from: u32, to: u32) -> Vec<f32> {
    assert!(
        is_supported_rate(from) && is_supported_rate(to),
        "unsupported sample rate {from} -> {to} (supported: {SUPPORTED_SAMPLE_RATES:?})"
    );
    if from == to {
        return x.to_vec();
    }
    let g = gcd(from as u64, to as u64);
    let (l, m) = (to as u64 / g, from as u64 / g); // output n ↔ input position n·m/l
    let out_len = ((x.len() as u64 * to as u64 + from as u64 / 2) / from as u64) as usize;
    let k = Kernel::new(from, to);
    let taps = (2 * k.half) as usize;
    let table: Option<Vec<f64>> = (l <= MAX_TABLE_PHASES).then(|| {
        let mut t = vec![0.0; l as usize * taps];
        for ph in 0..l as usize {
            k.weights(ph as f64 / l as f64, &mut t[ph * taps..(ph + 1) * taps]);
        }
        t
    });
    let mut scratch = vec![0.0; taps];
    let n_in = x.len() as i64;
    (0..out_len as u64)
        .map(|n| {
            let pos = n * m;
            let base = (pos / l) as i64;
            let ph = (pos % l) as usize;
            let w: &[f64] = match &table {
                Some(t) => &t[ph * taps..(ph + 1) * taps],
                None => {
                    k.weights(ph as f64 / l as f64, &mut scratch);
                    &scratch
                }
            };
            let first = base - k.half + 1;
            let mut acc = 0.0f64;
            for (j, &wj) in w.iter().enumerate() {
                let idx = first + j as i64;
                if idx >= 0 && idx < n_in {
                    acc += wj * x[idx as usize] as f64;
                }
            }
            acc as f32
        })
        .collect()
}
