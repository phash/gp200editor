//! Minimum-phase FIR from target band gains (real-cepstrum method).
//!
//! The IR is *constructed* from target band gains: a log-magnitude curve is built on a
//! frequency grid and turned into a minimum-phase impulse response by cepstral folding.
//! It never smooths an existing IR (design-around rule 3: no low-pass of a measured
//! magnitude recombined with the original phase).
//!
//! Method: Oppenheim & Schafer, *Discrete-Time Signal Processing*, 3rd ed., Prentice Hall 2010,
//! section 13.5 (homomorphic deconvolution / minimum-phase reconstruction from the real cepstrum).

use super::param::BAND_HZ;
use crate::fft::Fft;

/// Grid size of the design (FFT length) and device rate.
const GRID: usize = 1024;
const FS: f64 = 44_100.0;
/// Taper length (half-Hann fall-off over the last taps).
const TAPER: usize = 16;

/// Target log-magnitude (dB) at frequency `f`: piecewise linear in log-frequency between
/// `BAND_HZ`, flat outside the outermost band centres.
fn target_db(gains_db: &[f64], f: f64) -> f64 {
    let n = BAND_HZ.len();
    if f <= BAND_HZ[0] {
        return gains_db[0];
    }
    if f >= BAND_HZ[n - 1] {
        return gains_db[n - 1];
    }
    let i = BAND_HZ.partition_point(|&b| b <= f) - 1;
    let t = (f / BAND_HZ[i]).ln() / (BAND_HZ[i + 1] / BAND_HZ[i]).ln();
    gains_db[i] * (1.0 - t) + gains_db[i + 1] * t
}

/// Minimum-phase FIR of `len` taps (1..=GRID/2) whose magnitude follows `gains_db`
/// (11 values at `BAND_HZ`), 44.1 kHz grid. The last `TAPER` taps (fewer if `len` is small)
/// are faded with a half-Hann window.
#[doc(hidden)]
pub fn minphase_fir(gains_db: &[f64], len: usize) -> Vec<f64> {
    assert_eq!(gains_db.len(), BAND_HZ.len());
    assert!((1..=GRID / 2).contains(&len));
    let fft = Fft::new(GRID);
    let ln10_20 = std::f64::consts::LN_10 / 20.0;

    // Real, even log-magnitude on the full circle.
    let mut re = vec![0.0; GRID];
    let mut im = vec![0.0; GRID];
    for k in 0..=GRID / 2 {
        let v = target_db(gains_db, k as f64 * FS / GRID as f64) * ln10_20;
        re[k] = v;
        re[(GRID - k) % GRID] = v;
    }
    // Real cepstrum, folded to the causal (minimum-phase) cepstrum.
    fft.run(&mut re, &mut im, true);
    re[1..GRID / 2].iter_mut().for_each(|v| *v *= 2.0);
    for v in re.iter_mut().skip(GRID / 2 + 1) {
        *v = 0.0;
    }
    im.iter_mut().for_each(|v| *v = 0.0);
    // exp of the complex log spectrum, back to time.
    fft.run(&mut re, &mut im, false);
    for k in 0..GRID {
        let (m, ph) = (re[k].exp(), im[k]);
        re[k] = m * ph.cos();
        im[k] = m * ph.sin();
    }
    fft.run(&mut re, &mut im, true);

    let mut h: Vec<f64> = re[..len].to_vec();
    let t = TAPER.min(len);
    for j in 0..t {
        // 1 → 0 over the last t taps (never exactly 0 at the first tapered tap).
        let w = 0.5 * (1.0 + (std::f64::consts::PI * (j + 1) as f64 / (t + 1) as f64).cos());
        h[len - t + j] *= w;
    }
    h
}
