//! f64 FFT helpers: a minimal radix-2 complex FFT (minimum-phase design) and real-input
//! convolution / cross-correlation on `realfft`.

use realfft::num_complex::Complex;
use realfft::{ComplexToReal, RealFftPlanner, RealToComplex};
use std::f64::consts::PI;
use std::sync::Arc;

/// Radix-2 complex FFT plan of size n (power of two), twiddles precomputed once.
pub(crate) struct Fft {
    n: usize,
    tw: Vec<(f64, f64)>, // e^{−2πik/n}, k < n/2
}

impl Fft {
    pub(crate) fn new(n: usize) -> Fft {
        assert!(n.is_power_of_two());
        let tw = (0..n / 2)
            .map(|k| {
                let a = -2.0 * PI * k as f64 / n as f64;
                (a.cos(), a.sin())
            })
            .collect();
        Fft { n, tw }
    }

    /// In-place transform on split real/imag arrays. `inverse` uses conjugate twiddles and applies 1/n.
    pub(crate) fn run(&self, re: &mut [f64], im: &mut [f64], inverse: bool) {
        let n = self.n;
        assert!(re.len() == n && im.len() == n);
        let mut j = 0usize;
        for i in 1..n {
            let mut bit = n >> 1;
            while j & bit != 0 {
                j ^= bit;
                bit >>= 1;
            }
            j |= bit;
            if i < j {
                re.swap(i, j);
                im.swap(i, j);
            }
        }
        let sign = if inverse { -1.0 } else { 1.0 };
        let mut len = 2;
        while len <= n {
            let half = len / 2;
            let stride = n / len;
            for start in (0..n).step_by(len) {
                for k in 0..half {
                    let (wr, wi0) = self.tw[k * stride];
                    let wi = sign * wi0;
                    let a = start + k;
                    let b = a + half;
                    let xr = re[b] * wr - im[b] * wi;
                    let xi = re[b] * wi + im[b] * wr;
                    re[b] = re[a] - xr;
                    im[b] = im[a] - xi;
                    re[a] += xr;
                    im[a] += xi;
                }
            }
            len <<= 1;
        }
        if inverse {
            let s = 1.0 / n as f64;
            re.iter_mut().for_each(|v| *v *= s);
            im.iter_mut().for_each(|v| *v *= s);
        }
    }
}

/// Real-input transform pair of length `n` (realfft): forward r2c and unnormalised inverse c2r.
pub(crate) struct RealPlan {
    pub(crate) n: usize,
    fwd: Arc<dyn RealToComplex<f64>>,
    inv: Arc<dyn ComplexToReal<f64>>,
}

impl RealPlan {
    pub(crate) fn new(n: usize) -> RealPlan {
        let mut planner = RealFftPlanner::<f64>::new();
        RealPlan {
            n,
            fwd: planner.plan_fft_forward(n),
            inv: planner.plan_fft_inverse(n),
        }
    }

    /// Spectrum (bins 0..=n/2) of `x` zero-padded to `n`; `buf` is scratch of length `n`.
    pub(crate) fn forward(&self, x: &[f64], buf: &mut [f64], out: &mut [Complex<f64>]) {
        buf.iter_mut().for_each(|v| *v = 0.0);
        buf[..x.len()].copy_from_slice(x);
        // Lengths match by construction; the call cannot fail.
        let _ = self.fwd.process(buf, out);
    }

    /// Real signal (scaled by 1/n) of the half spectrum `spec` (modified); `out` has length `n`.
    fn inverse(&self, spec: &mut [Complex<f64>], out: &mut [f64]) {
        // DC and Nyquist of a real signal's spectrum are real; drop rounding residue there.
        spec[0].im = 0.0;
        let last = spec.len() - 1;
        spec[last].im = 0.0;
        let _ = self.inv.process(spec, out);
        let s = 1.0 / self.n as f64;
        out.iter_mut().for_each(|v| *v *= s);
    }
}

/// Causal FIR convolver with the spectrum of `h` computed once (overlap-add, block = next power
/// of two ≥ len(h), min 64, transform length 2·block).
pub(crate) struct FirConvolver {
    block: usize,
    plan: RealPlan,
    h: Vec<Complex<f64>>,
    empty: bool,
}

impl FirConvolver {
    pub(crate) fn new(h: &[f64]) -> FirConvolver {
        let block = h.len().next_power_of_two().max(64);
        let plan = RealPlan::new(2 * block);
        let mut buf = vec![0.0; 2 * block];
        let mut spec = vec![Complex::new(0.0, 0.0); block + 1];
        plan.forward(h, &mut buf, &mut spec);
        FirConvolver {
            block,
            plan,
            h: spec,
            empty: h.is_empty(),
        }
    }

    /// y[n] = Σ_k h[k]·x[n−k], output length = x.len().
    pub(crate) fn apply(&self, x: &[f64]) -> Vec<f64> {
        let mut y = vec![0.0; x.len()];
        if self.empty || x.is_empty() {
            return y;
        }
        let n = 2 * self.block;
        let mut buf = vec![0.0; n];
        let mut spec = vec![Complex::new(0.0, 0.0); self.block + 1];
        for start in (0..x.len()).step_by(self.block) {
            let end = (start + self.block).min(x.len());
            self.plan.forward(&x[start..end], &mut buf, &mut spec);
            for (s, h) in spec.iter_mut().zip(&self.h) {
                *s *= h;
            }
            self.plan.inverse(&mut spec, &mut buf);
            for (d, &v) in y[start..].iter_mut().zip(&buf) {
                *d += v;
            }
        }
        y
    }
}

/// Causal linear convolution y[n] = Σ_k h[k]·x[n−k], output length = x.len() (overlap-add).
pub(crate) fn convolve(x: &[f64], h: &[f64]) -> Vec<f64> {
    FirConvolver::new(h).apply(x)
}

/// Cross-correlation r[L] = Σ_n a[n]·b[n+L] for L in −max_lag..=max_lag (out-of-range samples count as 0).
/// Returned vector index i corresponds to L = i − max_lag.
///
/// Block-wise: the cross-spectra of all blocks of `a` with the matching (longer) segments of `b`
/// are summed and transformed back once.
pub(crate) fn xcorr(a: &[f64], b: &[f64], max_lag: usize) -> Vec<f64> {
    Xcorr::new(max_lag).run(a, b)
}

/// [`xcorr`] with a fixed maximum lag; the transform plan is built once and reused.
pub(crate) struct Xcorr {
    m: usize,
    block: usize,
    plan: RealPlan,
}

impl Xcorr {
    pub(crate) fn new(max_lag: usize) -> Xcorr {
        let m = max_lag;
        let block = (2 * m + 1).next_power_of_two().max(1024);
        let plan = RealPlan::new((block + 2 * m + 1).next_power_of_two());
        Xcorr { m, block, plan }
    }

    pub(crate) fn run(&self, a: &[f64], b: &[f64]) -> Vec<f64> {
        let (m, block) = (self.m, self.block);
        let mut r = vec![0.0; 2 * m + 1];
        if a.is_empty() || b.is_empty() {
            return r;
        }
        let n = self.plan.n;
        let bins = n / 2 + 1;
        let mut buf = vec![0.0; n];
        let mut seg = vec![0.0; n];
        let mut fa = vec![Complex::new(0.0, 0.0); bins];
        let mut fb = vec![Complex::new(0.0, 0.0); bins];
        let mut acc = vec![Complex::new(0.0, 0.0); bins];
        for start in (0..a.len()).step_by(block) {
            let end = (start + block).min(a.len());
            // b[start − m .. end + m] at position 0 (index j ↔ b[start − m + j])
            seg.iter_mut().for_each(|v| *v = 0.0);
            let seg_len = end - start + 2 * m;
            for (j, v) in seg[..seg_len].iter_mut().enumerate() {
                let idx = start as isize - m as isize + j as isize;
                if idx >= 0 && (idx as usize) < b.len() {
                    *v = b[idx as usize];
                }
            }
            self.plan.forward(&a[start..end], &mut buf, &mut fa);
            self.plan.forward(&seg[..seg_len], &mut buf, &mut fb);
            // c[s] = Σ_n A[n]·B[n+s]  ⇔  IFFT(conj(FA)·FB)
            for ((c, x), y) in acc.iter_mut().zip(&fa).zip(&fb) {
                *c += x.conj() * y;
            }
        }
        self.plan.inverse(&mut acc, &mut buf);
        // L = s − m for s in 0..=2m (no wrap: s ≤ 2m and block + 2m < n)
        r.copy_from_slice(&buf[..2 * m + 1]);
        r
    }
}

#[cfg(test)]
mod tests {
    use super::{convolve, xcorr};

    fn signal(n: usize, seed: u64) -> Vec<f64> {
        let mut s = seed;
        (0..n)
            .map(|_| {
                s ^= s << 13;
                s ^= s >> 7;
                s ^= s << 17;
                (s >> 11) as f64 / (1u64 << 53) as f64 - 0.5
            })
            .collect()
    }

    #[test]
    fn convolve_matches_direct_sum() {
        for (n, taps) in [(1, 1), (100, 7), (1000, 64), (5000, 300), (9000, 1024)] {
            let x = signal(n, 3 + n as u64);
            let h = signal(taps, 11 + taps as u64);
            let y = convolve(&x, &h);
            for (i, v) in y.iter().enumerate() {
                let d: f64 = (0..taps.min(i + 1)).map(|k| h[k] * x[i - k]).sum();
                assert!((v - d).abs() < 1e-9, "n {n} taps {taps} i {i}: {v} vs {d}");
            }
        }
    }

    #[test]
    fn xcorr_matches_direct_sum() {
        for (na, nb, m) in [
            (1, 1, 0),
            (10, 30, 5),
            (5000, 4000, 100),
            (9000, 9000, 1023),
        ] {
            let a = signal(na, 5 + na as u64);
            let b = signal(nb, 7 + nb as u64);
            let r = xcorr(&a, &b, m);
            for (i, v) in r.iter().enumerate() {
                let l = i as isize - m as isize;
                let d: f64 = (0..na)
                    .filter_map(|k| {
                        let j = k as isize + l;
                        (j >= 0 && (j as usize) < nb).then(|| a[k] * b[j as usize])
                    })
                    .sum();
                assert!((v - d).abs() < 1e-9, "na {na} nb {nb} lag {l}: {v} vs {d}");
            }
        }
    }
}
