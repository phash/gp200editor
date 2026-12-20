//! Minimal f64 radix-2 complex FFT and FFT-based helpers (pure Rust, no deps).

use std::f64::consts::PI;

/// Radix-2 complex FFT plan of size n (power of two), twiddles precomputed once.
pub(crate) struct Fft {
    n: usize,
    /// Twiddles e^{−2πik/len} of every stage, stage with half-size h at offset h − 1 (k < h),
    /// real and imaginary parts in separate tables so the butterfly loop runs on contiguous slices.
    twr: Vec<f64>,
    twi: Vec<f64>,
    /// Index pairs (i, j), i < j, swapped by the bit-reversal permutation.
    swaps: Vec<(u32, u32)>,
}

impl Fft {
    pub(crate) fn new(n: usize) -> Fft {
        assert!(n.is_power_of_two());
        let mut twr = Vec::with_capacity(n);
        let mut twi = Vec::with_capacity(n);
        let mut half = 1;
        while half < n {
            for k in 0..half {
                let a = -PI * k as f64 / half as f64;
                twr.push(a.cos());
                twi.push(a.sin());
            }
            half <<= 1;
        }
        let mut swaps = Vec::new();
        let mut j = 0usize;
        for i in 1..n {
            let mut bit = n >> 1;
            while j & bit != 0 {
                j ^= bit;
                bit >>= 1;
            }
            j |= bit;
            if i < j {
                swaps.push((i as u32, j as u32));
            }
        }
        Fft { n, twr, twi, swaps }
    }

    pub(crate) fn len(&self) -> usize {
        self.n
    }

    /// In-place transform on split real/imag arrays. `inverse` uses conjugate twiddles and applies 1/n.
    pub(crate) fn run(&self, re: &mut [f64], im: &mut [f64], inverse: bool) {
        let n = self.n;
        assert!(re.len() == n && im.len() == n);
        for &(i, j) in &self.swaps {
            re.swap(i as usize, j as usize);
            im.swap(i as usize, j as usize);
        }
        let sign = if inverse { -1.0 } else { 1.0 };
        let mut half = 1;
        if n >= 4 {
            // First two stages at once (twiddles 1 and ∓i).
            for (r, i) in re
                .as_chunks_mut::<4>()
                .0
                .iter_mut()
                .zip(im.as_chunks_mut::<4>().0)
            {
                let (r0, i0) = (r[0] + r[1], i[0] + i[1]);
                let (r1, i1) = (r[0] - r[1], i[0] - i[1]);
                let (r2, i2) = (r[2] + r[3], i[2] + i[3]);
                // (r[2] − r[3]) · (∓i)
                let (r3, i3) = (sign * (i[2] - i[3]), -sign * (r[2] - r[3]));
                r[0] = r0 + r2;
                i[0] = i0 + i2;
                r[2] = r0 - r2;
                i[2] = i0 - i2;
                r[1] = r1 + r3;
                i[1] = i1 + i3;
                r[3] = r1 - r3;
                i[3] = i1 - i3;
            }
            half = 4;
        }
        // Two radix-2 stages (half sizes h and 2h) fused per pass over the data.
        while 4 * half <= n {
            let h = half;
            let (t1r, t1i) = (&self.twr[h - 1..2 * h - 1], &self.twi[h - 1..2 * h - 1]);
            let (t2r, t2i) = (
                &self.twr[2 * h - 1..4 * h - 1],
                &self.twi[2 * h - 1..4 * h - 1],
            );
            for (gr, gi) in re.chunks_exact_mut(4 * h).zip(im.chunks_exact_mut(4 * h)) {
                let (r01, r23) = gr.split_at_mut(2 * h);
                let (i01, i23) = gi.split_at_mut(2 * h);
                let (r0, r1) = r01.split_at_mut(h);
                let (r2, r3) = r23.split_at_mut(h);
                let (i0, i1) = i01.split_at_mut(h);
                let (i2, i3) = i23.split_at_mut(h);
                for k in 0..h {
                    // stage h: (0,1) and (2,3) with w_h^k
                    let (wr, wi) = (t1r[k], sign * t1i[k]);
                    let xr = r1[k] * wr - i1[k] * wi;
                    let xi = r1[k] * wi + i1[k] * wr;
                    let (a0r, a0i, a1r, a1i) = (r0[k] + xr, i0[k] + xi, r0[k] - xr, i0[k] - xi);
                    let yr = r3[k] * wr - i3[k] * wi;
                    let yi = r3[k] * wi + i3[k] * wr;
                    let (a2r, a2i, a3r, a3i) = (r2[k] + yr, i2[k] + yi, r2[k] - yr, i2[k] - yi);
                    // stage 2h: (0,2) with w_2h^k, (1,3) with w_2h^(k+h)
                    let (ur, ui) = (t2r[k], sign * t2i[k]);
                    let xr = a2r * ur - a2i * ui;
                    let xi = a2r * ui + a2i * ur;
                    r0[k] = a0r + xr;
                    i0[k] = a0i + xi;
                    r2[k] = a0r - xr;
                    i2[k] = a0i - xi;
                    let (vr, vi) = (t2r[k + h], sign * t2i[k + h]);
                    let yr = a3r * vr - a3i * vi;
                    let yi = a3r * vi + a3i * vr;
                    r1[k] = a1r + yr;
                    i1[k] = a1i + yi;
                    r3[k] = a1r - yr;
                    i3[k] = a1i - yi;
                }
            }
            half <<= 2;
        }
        if half < n {
            let (twr, twi) = (
                &self.twr[half - 1..2 * half - 1],
                &self.twi[half - 1..2 * half - 1],
            );
            let (ar, br) = re.split_at_mut(half);
            let (ai, bi) = im.split_at_mut(half);
            for k in 0..half {
                let (wr, wi) = (twr[k], sign * twi[k]);
                let xr = br[k] * wr - bi[k] * wi;
                let xi = br[k] * wi + bi[k] * wr;
                br[k] = ar[k] - xr;
                bi[k] = ai[k] - xi;
                ar[k] += xr;
                ai[k] += xi;
            }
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
    ///
    /// `h` is real, so two input blocks share one complex transform (block j in the real part,
    /// block j+1 in the imaginary part) and come back separated in the real and imaginary output.
    pub(crate) fn apply(&self, x: &[f64]) -> Vec<f64> {
        let mut y = vec![0.0; x.len()];
        if self.empty || x.is_empty() {
            return y;
        }
        let n = 2 * self.block;
        let mut br = vec![0.0; n];
        let mut bi = vec![0.0; n];
        for s0 in (0..x.len()).step_by(2 * self.block) {
            let s1 = s0 + self.block;
            br.iter_mut().for_each(|v| *v = 0.0);
            bi.iter_mut().for_each(|v| *v = 0.0);
            let e0 = s1.min(x.len());
            br[..e0 - s0].copy_from_slice(&x[s0..e0]);
            if s1 < x.len() {
                let e1 = (s1 + self.block).min(x.len());
                bi[..e1 - s1].copy_from_slice(&x[s1..e1]);
            }
            self.plan.run(&mut br, &mut bi, false);
            for k in 0..n {
                let (a, b) = (br[k], bi[k]);
                br[k] = a * self.hr[k] - b * self.hi[k];
                bi[k] = a * self.hi[k] + b * self.hr[k];
            }
            self.plan.run(&mut br, &mut bi, true);
            for (d, &v) in y[s0..].iter_mut().zip(&br) {
                *d += v;
            }
            if s1 < x.len() {
                for (d, &v) in y[s1..].iter_mut().zip(&bi) {
                    *d += v;
                }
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
/// Block-wise: each block of `a` and the matching (longer) segment of `b` share one complex
/// transform (`a` real, `b` imaginary, separated by conjugate symmetry); the cross-spectra of
/// all blocks are summed and transformed back once.
pub(crate) fn xcorr(a: &[f64], b: &[f64], max_lag: usize) -> Vec<f64> {
    Xcorr::new(max_lag).run(a, b)
}

/// [`xcorr`] with a fixed maximum lag; the transform plan is built once and reused.
pub(crate) struct Xcorr {
    m: usize,
    block: usize,
    plan: Fft,
}

impl Xcorr {
    pub(crate) fn new(max_lag: usize) -> Xcorr {
        let m = max_lag;
        let block = (2 * m + 1).next_power_of_two().max(1024);
        let plan = Fft::new((block + 2 * m + 1).next_power_of_two());
        Xcorr { m, block, plan }
    }

    pub(crate) fn run(&self, a: &[f64], b: &[f64]) -> Vec<f64> {
        let (m, block) = (self.m, self.block);
        let mut r = vec![0.0; 2 * m + 1];
        if a.is_empty() || b.is_empty() {
            return r;
        }
        let n = self.plan.len();
        let mut xr = vec![0.0; n];
        let mut xi = vec![0.0; n];
        let mut pr = vec![0.0; n];
        let mut pi = vec![0.0; n];
        for start in (0..a.len()).step_by(block) {
            let end = (start + block).min(a.len());
            // real part: a[start..end] at position 0;
            // imaginary part: b[start − m .. end + m] at position 0 (index j ↔ b[start − m + j])
            xr.iter_mut().for_each(|v| *v = 0.0);
            xi.iter_mut().for_each(|v| *v = 0.0);
            xr[..end - start].copy_from_slice(&a[start..end]);
            let seg_len = end - start + 2 * m;
            for (j, v) in xi[..seg_len].iter_mut().enumerate() {
                let idx = start as isize - m as isize + j as isize;
                if idx >= 0 && (idx as usize) < b.len() {
                    *v = b[idx as usize];
                }
            }
            self.plan.run(&mut xr, &mut xi, false);
            // FA[k] = (X[k] + conj X[−k])/2, FB[k] = (X[k] − conj X[−k])/(2i);
            // c[s] = Σ_n A[n]·B[n+s]  ⇔  IFFT(conj(FA)·FB)
            for k in 0..n {
                let j = (n - k) % n;
                let (ar, ai) = (0.5 * (xr[k] + xr[j]), 0.5 * (xi[k] - xi[j]));
                let (br, bi) = (0.5 * (xi[k] + xi[j]), -0.5 * (xr[k] - xr[j]));
                pr[k] += ar * br + ai * bi;
                pi[k] += ar * bi - ai * br;
            }
        }
        self.plan.run(&mut pr, &mut pi, true);
        // L = s − m for s in 0..=2m (no wrap: s ≤ 2m and block + 2m < n)
        r.copy_from_slice(&pr[..2 * m + 1]);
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
