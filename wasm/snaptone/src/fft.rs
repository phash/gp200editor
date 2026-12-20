//! Minimal f64 radix-2 complex FFT and FFT-based helpers (pure Rust, no deps).

use std::f64::consts::PI;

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

/// Causal FIR convolver with the spectrum of `h` computed once (overlap-add, block = next power of two ≥ len(h), min 64).
pub(crate) struct FirConvolver {
    block: usize,
    plan: Fft,
    hr: Vec<f64>,
    hi: Vec<f64>,
    empty: bool,
}

impl FirConvolver {
    pub(crate) fn new(h: &[f64]) -> FirConvolver {
        let block = h.len().next_power_of_two().max(64);
        let n = 2 * block;
        let mut hr = vec![0.0; n];
        let mut hi = vec![0.0; n];
        hr[..h.len()].copy_from_slice(h);
        let plan = Fft::new(n);
        plan.run(&mut hr, &mut hi, false);
        FirConvolver {
            block,
            plan,
            hr,
            hi,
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
        let mut br = vec![0.0; n];
        let mut bi = vec![0.0; n];
        for start in (0..x.len()).step_by(self.block) {
            let end = (start + self.block).min(x.len());
            br.iter_mut().for_each(|v| *v = 0.0);
            bi.iter_mut().for_each(|v| *v = 0.0);
            br[..end - start].copy_from_slice(&x[start..end]);
            self.plan.run(&mut br, &mut bi, false);
            for k in 0..n {
                let (a, b) = (br[k], bi[k]);
                br[k] = a * self.hr[k] - b * self.hi[k];
                bi[k] = a * self.hi[k] + b * self.hr[k];
            }
            self.plan.run(&mut br, &mut bi, true);
            let lim = (x.len() - start).min(n);
            for k in 0..lim {
                y[start + k] += br[k];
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
pub(crate) fn xcorr(a: &[f64], b: &[f64], max_lag: usize) -> Vec<f64> {
    let m = max_lag;
    let mut r = vec![0.0; 2 * m + 1];
    if a.is_empty() || b.is_empty() {
        return r;
    }
    let block = 4096usize.max((2 * m).next_power_of_two());
    let n = (block + 2 * m + 1).next_power_of_two();
    let mut ar = vec![0.0; n];
    let mut ai = vec![0.0; n];
    let mut br = vec![0.0; n];
    let mut bi = vec![0.0; n];
    let plan = Fft::new(n);
    for start in (0..a.len()).step_by(block) {
        let end = (start + block).min(a.len());
        // A block: a[start..end] at position 0
        ar.iter_mut().for_each(|v| *v = 0.0);
        ai.iter_mut().for_each(|v| *v = 0.0);
        ar[..end - start].copy_from_slice(&a[start..end]);
        // B segment: b[start − m .. end + m] at position 0 (index j ↔ b[start − m + j])
        br.iter_mut().for_each(|v| *v = 0.0);
        bi.iter_mut().for_each(|v| *v = 0.0);
        let seg_len = end - start + 2 * m;
        for (j, v) in br[..seg_len].iter_mut().enumerate() {
            let idx = start as isize - m as isize + j as isize;
            if idx >= 0 && (idx as usize) < b.len() {
                *v = b[idx as usize];
            }
        }
        plan.run(&mut ar, &mut ai, false);
        plan.run(&mut br, &mut bi, false);
        // c[s] = Σ_n A[n]·B[n+s]  ⇔  IFFT(conj(FA)·FB)
        for k in 0..n {
            let (xr, xi) = (ar[k], -ai[k]);
            let (yr, yi) = (br[k], bi[k]);
            br[k] = xr * yr - xi * yi;
            bi[k] = xr * yi + xi * yr;
        }
        plan.run(&mut br, &mut bi, true);
        // L = s − m for s in 0..=2m (no wrap: s ≤ 2m and block + 2m < n)
        for (i, v) in r.iter_mut().enumerate() {
            *v += br[i];
        }
    }
    r
}
