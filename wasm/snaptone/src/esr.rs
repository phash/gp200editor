//! Error-to-signal ratio with level matching (plan, Global Constraints):
//! `g = Σ(y·ŷ)/Σ(ŷ²)`, `ESR = Σ(y − g·ŷ)² / Σ(y²)`; `y` = reference (NAM), `ŷ` = simulator.

use crate::fft::xcorr;

/// ESR of `y_hat` against the reference `y` after optimal scalar level matching.
/// Compares the common prefix (min of both lengths). Silent reference → 0.
pub fn esr(y: &[f32], y_hat: &[f32]) -> f64 {
    let n = y.len().min(y_hat.len());
    let (mut syy, mut sxy, mut sxx) = (0.0f64, 0.0f64, 0.0f64);
    for i in 0..n {
        let (a, b) = (y[i] as f64, y_hat[i] as f64);
        syy += a * a;
        sxy += a * b;
        sxx += b * b;
    }
    if syy == 0.0 {
        return 0.0;
    }
    let g = if sxx > 0.0 { sxy / sxx } else { 0.0 };
    let mut e = 0.0f64;
    for i in 0..n {
        let d = y[i] as f64 - g * y_hat[i] as f64;
        e += d * d;
    }
    e / syy
}

/// Minimum ESR over integer lags −max_lag..=max_lag, returns `(esr, lag)`.
///
/// Lag convention: `lag` > 0 means `y_hat` is late, i.e. `y_hat[n + lag]` is compared with `y[n]`.
/// Each lag uses the overlapping part of both signals; lags whose overlap is silent in `y` are skipped. The best lag is chosen from an FFT
/// cross-correlation (closed form `1 − r²/(Σy²·Σŷ²)`), its ESR is then recomputed exactly.
pub fn esr_aligned(y: &[f32], y_hat: &[f32], max_lag: usize) -> (f64, isize) {
    let a: Vec<f64> = y.iter().map(|&v| v as f64).collect();
    let b: Vec<f64> = y_hat.iter().map(|&v| v as f64).collect();
    let r = xcorr(&a, &b, max_lag);
    let prefix = |v: &[f64]| {
        let mut p = Vec::with_capacity(v.len() + 1);
        p.push(0.0);
        let mut s = 0.0;
        for x in v {
            s += x * x;
            p.push(s);
        }
        p
    };
    let (pa, pb) = (prefix(&a), prefix(&b));
    let (na, nb) = (a.len() as isize, b.len() as isize);
    let mut best = (f64::INFINITY, 0isize);
    for (i, &rv) in r.iter().enumerate() {
        let lag = i as isize - max_lag as isize;
        let lo = 0.max(-lag);
        let hi = na.min(nb - lag);
        if hi <= lo {
            continue;
        }
        let syy = pa[hi as usize] - pa[lo as usize];
        let sxx = pb[(hi + lag) as usize] - pb[(lo + lag) as usize];
        if syy <= 0.0 {
            // silent reference in this overlap: ESR is meaningless there, such a lag must not win
            continue;
        }
        let e = if sxx <= 0.0 {
            1.0
        } else {
            1.0 - rv * rv / (syy * sxx)
        };
        // tie-break towards the smaller |lag|
        if e < best.0 || (e == best.0 && lag.abs() < best.1.abs()) {
            best = (e, lag);
        }
    }
    if best.0.is_infinite() {
        // reference silent at every lag: fall back to lag 0 (esr() returns 0 for a silent reference)
        let n = y.len().min(y_hat.len());
        return (esr(&y[..n], &y_hat[..n]), 0);
    }
    let lag = best.1;
    let lo = 0.max(-lag);
    let hi = na.min(nb - lag);
    if hi <= lo {
        return (1.0, 0);
    }
    let exact = esr(
        &y[lo as usize..hi as usize],
        &y_hat[(lo + lag) as usize..(hi + lag) as usize],
    );
    (exact, lag)
}
