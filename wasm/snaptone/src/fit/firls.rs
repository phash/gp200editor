//! Least-squares FIR (IR B): minimise Σ‖y − h∗z‖² over several segments.
//!
//! Normal equations (Wiener–Hopf) with the autocorrelation of `z` and the cross-correlation
//! z→y, both via FFT, solved as a symmetric Toeplitz system (autocorrelation method of linear
//! prediction, Makhoul, "Linear prediction: a tutorial", Proc. IEEE 63(4), 1975).

use super::linalg::levinson_solve;
use crate::fft::{FirConvolver, Xcorr};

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
    fir_ls_from(segs, taps, ridge, None, MAX_PASSES)
}

/// [`fir_ls`] with the refinement started from `h0` (`None`: from zero, `taps` long otherwise)
/// and at most `passes` passes (≥ 1). Gives no convergence signal: with few passes the result is
/// an approximation of the least-squares FIR (used inside the optimiser, where every candidate is
/// judged by its actual residual); the exported IR B comes from [`fir_ls`].
pub(crate) fn fir_ls_from(
    segs: &[Segment],
    taps: usize,
    ridge: f64,
    h0: Option<&[f64]>,
    passes: usize,
) -> Option<Vec<f64>> {
    if taps == 0 || taps > MAX_TAPS || segs.is_empty() || !ridge.is_finite() || ridge < 0.0 {
        return None;
    }
    if h0.is_some_and(|h| h.len() != taps || !h.iter().all(|v| v.is_finite())) {
        return None;
    }
    let lag = taps - 1;
    let xc = Xcorr::new(lag);
    let mut r = vec![0.0; taps];
    for s in segs {
        if s.z.len() != s.y.len() || s.skip < lag || s.skip >= s.z.len() {
            return None;
        }
        // Autocorrelation of the samples that enter the residual: z[skip−lag..].
        let zw = &s.z[s.skip - lag..];
        let ac = xc.run(zw, zw);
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
    let mut h = h0.map_or_else(|| vec![0.0; taps], <[f64]>::to_vec);
    for pass in 0..passes.max(1) {
        let mut g = vec![0.0; taps];
        let conv_h = (pass > 0 || h0.is_some()).then(|| FirConvolver::new(&h));
        for s in segs {
            let conv = conv_h.as_ref().map(|c| c.apply(s.z));
            let e: Vec<f64> = (0..s.z.len())
                .map(|n| match &conv {
                    _ if n < s.skip => 0.0,
                    Some(c) => s.y[n] - c[n],
                    None => s.y[n],
                })
                .collect();
            let cc = xc.run(s.z, &e);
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
