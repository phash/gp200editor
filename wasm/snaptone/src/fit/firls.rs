//! Least-squares FIR (IR B): minimise Σ‖y − h∗z‖² over several segments.
//!
//! Normal equations (Wiener–Hopf) with the autocorrelation of `z` and the cross-correlation
//! z→y, both via FFT, solved as a symmetric Toeplitz system (autocorrelation method of linear
//! prediction, Makhoul, "Linear prediction: a tutorial", Proc. IEEE 63(4), 1975).

use super::linalg::levinson_solve;
use crate::fft::{convolve, xcorr};

/// Upper bound on the filter length (guards allocation sizes from untrusted input).
const MAX_TAPS: usize = 1 << 16;

/// Refinement passes (first pass is the plain Toeplitz solution) and relative stop tolerance.
const MAX_PASSES: usize = 8;
const REFINE_TOL: f64 = 1e-9;

/// One stimulus/response pair. The residual counts for indices `skip..z.len()`;
/// `skip ≥ taps − 1` so the full filter history exists.
#[doc(hidden)]
pub struct Segment<'a> {
    pub z: &'a [f64],
    pub y: &'a [f64],
    pub skip: usize,
}

/// Least-squares FIR of `taps` coefficients with `y ≈ h∗z`, diagonal loading `(1 + ridge)·r[0]`.
/// `None` for invalid segments (length mismatch, `skip < taps − 1`, too short), silent input,
/// non-finite data or a system that is not positive definite.
#[doc(hidden)]
pub fn fir_ls(segs: &[Segment], taps: usize, ridge: f64) -> Option<Vec<f64>> {
    if taps == 0 || taps > MAX_TAPS || segs.is_empty() || !ridge.is_finite() || ridge < 0.0 {
        return None;
    }
    let lag = taps - 1;
    let mut r = vec![0.0; taps];
    for s in segs {
        if s.z.len() != s.y.len() || s.skip < lag || s.skip >= s.z.len() {
            return None;
        }
        // Autocorrelation of the samples that enter the residual: z[skip−lag..].
        let zw = &s.z[s.skip - lag..];
        let ac = xcorr(zw, zw, lag);
        for k in 0..taps {
            r[k] += ac[lag + k];
        }
    }
    if r[0] <= 0.0 || !r[0].is_finite() {
        return None;
    }
    let load = ridge * r[0];
    r[0] += load;
    // The Toeplitz matrix ignores the edge terms of the true (covariance) normal equations,
    // so refine: h += T⁻¹·(Xᵀ(y − X·h) − load·h), converging to the exact ridge solution.
    let mut h = vec![0.0; taps];
    for pass in 0..MAX_PASSES {
        let mut g = vec![0.0; taps];
        for s in segs {
            let conv = if pass == 0 {
                None
            } else {
                Some(convolve(s.z, &h))
            };
            let e: Vec<f64> = (0..s.z.len())
                .map(|n| match &conv {
                    _ if n < s.skip => 0.0,
                    Some(c) => s.y[n] - c[n],
                    None => s.y[n],
                })
                .collect();
            let cc = xcorr(s.z, &e, lag);
            for k in 0..taps {
                g[k] += cc[lag + k];
            }
        }
        for (gk, hk) in g.iter_mut().zip(&h) {
            *gk -= load * hk;
        }
        let step = levinson_solve(&r, &g)?;
        let (mut dmax, mut hmax) = (0.0f64, 0.0f64);
        for (hk, dk) in h.iter_mut().zip(&step) {
            *hk += dk;
            dmax = dmax.max(dk.abs());
            hmax = hmax.max(hk.abs());
        }
        if dmax <= REFINE_TOL * hmax {
            break;
        }
    }
    h.iter().all(|v| v.is_finite()).then_some(h)
}
