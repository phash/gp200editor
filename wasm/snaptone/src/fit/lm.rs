//! Direct optimisation of θ: Levenberg–Marquardt on the chunk ESR with IR B eliminated.
//!
//! For a fixed θ, IR B is the least-squares FIR from the front output to the target, so the
//! objective is a function of θ alone (variable projection: Golub & Pereyra, "The
//! differentiation of pseudo-inverses and nonlinear least squares problems whose variables
//! separate", SIAM J. Numer. Anal. 10(2), 1973). Each iteration linearises the engine output
//! `h_B ∗ front(θ)` with IR B held fixed (Gauss–Newton Jacobian, see below),
//! solves the damped normal equations (Levenberg–Marquardt) and re-solves IR B for the
//! candidate; a candidate is accepted only if its chunk ESR is lower.
//!
//! Jacobian columns follow the chain stage by stage: a parameter's forward difference is formed
//! at the stage it acts on (BQ_pre, IR A, BQ_post; the curve parameters analytically at each 4×
//! point) and carried through the later stages, which are linear except for the static curve,
//! where the recorded slope is used (the BQ_pre and IR A columns share one lockstep pass through
//! the linearised oversampler). The normal
//! equations use the projected Jacobian (Kaufman's simplification of variable projection: the
//! part of each column that IR B could absorb is removed), approximated per frequency bin; without
//! it the steps in the filter parameters stay tiny, because IR B absorbs most of their effect.
//! Steps are clipped per component and θ is kept in a box where its maps are not flat.
//!
//! The objective is the broadband ESR over the counted samples of all chunks; nothing else
//! enters.
//!
//! Kaufman, L., "A variable projection method for solving separable nonlinear least squares
//! problems", BIT 15, 49–57, 1975. Levenberg, K., "A method for the solution of certain
//! non-linear problems in least squares", Quart. Appl. Math. 2, 164–168, 1944. Marquardt, D. W.,
//! "An algorithm for least-squares estimation of nonlinear parameters", J. SIAM 11(2), 431–441,
//! 1963.

use super::linalg::cholesky_solve;
use super::model::{bq_post, bq_pre, filter, front_trace, ir_a, LaneOversampler, Trace};
use super::param::{curve_scales, to_params, N_THETA};
use super::prep::Problem;
use super::{chunk_fit, RIDGE, WARMUP};
use crate::engine::EngineParams;
use crate::fft::{FirConvolver, RealPlan};
use realfft::num_complex::Complex;

/// Iteration limit, forward-difference step in θ, initial damping.
pub(crate) const MAX_ITERS: usize = 12;
pub(crate) const FD_STEP: f64 = 1e-4;
pub(crate) const LAMBDA0: f64 = 1e-2;
/// Rejected candidates per iteration before giving up, damping factors on accept / reject.
const MAX_REJECTS: usize = 4;
const LAMBDA_DOWN: f64 = 3.0;
const LAMBDA_UP: f64 = 4.0;
/// θ layout (see `param`): BQ_pre, IR A band gains (dB), curve (ln r₊, ln r₋, s), BQ_post.
const BQ_PRE: std::ops::Range<usize> = 0..4;
const BANDS: std::ops::Range<usize> = 4..14;
const CURVE: std::ops::Range<usize> = 14..17;
/// Columns that act before the curve (BQ_pre and bands, θ[0..14)).
const N_LIN: usize = 14;
/// Lanes of the lockstep oversampler for those columns (one per column).
const LANES: usize = N_LIN;
const _: () = assert!(BQ_PRE.start == 0 && BQ_PRE.end == BANDS.start && BANDS.end == N_LIN);
/// Largest change of one θ component per step (each component is clipped): band gains are in
/// dB, the other components are pre-squashing coordinates, where a few units already reach the
/// flat ends of the sigmoid / tanh maps.
const MAX_STEP_BAND_DB: f64 = 6.0;
const MAX_STEP: f64 = 2.0;
/// Box for θ: beyond it the zero/pole, gain and curve maps are flat (sigmoid / tanh ends), the
/// gradient vanishes and the damping no longer holds a component back. Sigmoid coordinates ±8
/// (radius up to 0.9997·0.9995, angles down to ≈ 7 Hz), band gains ±30 dB before the ±24 dB tanh,
/// ln r around the representable range, asymmetry ±2.
fn theta_box(i: usize) -> (f64, f64) {
    match i {
        _ if BANDS.contains(&i) => (-30.0, 30.0),
        14 | 15 => (-8.0, 10.0),
        16 => (-2.0, 2.0),
        _ => (-8.0, 8.0),
    }
}
/// Stop when two consecutive accepted steps each gain less than this (relative ESR).
const MIN_GAIN: f64 = 1e-3;

/// Levenberg–Marquardt on the chunk ESR over `chunks`, resumable: [`Lm::run`] continues
/// with the damping, IR B warm start and stop state of the previous call. θ never moves to a
/// higher chunk ESR than the start's.
pub(crate) struct Lm<'a> {
    prob: &'a Problem,
    chunks: &'a [(usize, usize)],
    pub(crate) theta: [f64; N_THETA],
    pub(crate) esr: f64,
    h: Vec<f64>,
    lambda: f64,
    small_gains: usize,
    stopped: bool,
}

impl<'a> Lm<'a> {
    /// `None` if `theta0` cannot be evaluated.
    pub(crate) fn new(
        prob: &'a Problem,
        chunks: &'a [(usize, usize)],
        theta0: [f64; N_THETA],
    ) -> Option<Lm<'a>> {
        let (esr, h) = chunk_fit(prob, chunks, &theta0, None)?;
        Some(Lm {
            prob,
            chunks,
            theta: theta0,
            esr,
            h,
            lambda: LAMBDA0,
            small_gains: 0,
            stopped: false,
        })
    }

    /// At most `max_iters` further iterations (none once stopped: no acceptable step, or two
    /// accepted steps in a row each gaining less than `MIN_GAIN`). Progress runs from `span.0`
    /// to `span.1` over `max_iters`.
    pub(crate) fn run(
        &mut self,
        max_iters: usize,
        span: (f32, f32),
        progress: &mut dyn FnMut(f32),
    ) {
        let (prob, chunks) = (self.prob, self.chunks);
        for it in 0..max_iters {
            if self.stopped {
                break;
            }
            let Some((jtj, jte)) = normal_equations(prob, chunks, &self.theta, &self.h) else {
                self.stopped = true;
                break;
            };
            let mut accepted = false;
            for _ in 0..=MAX_REJECTS {
                let cand = step(&jtj, &jte, self.lambda).and_then(|d| {
                    let t = boxed_add(&self.theta, &d);
                    let (e, hc) = chunk_fit(prob, chunks, &t, Some(&self.h))?;
                    (e < self.esr).then_some((t, e, hc))
                });
                if let Some((t, e, hc)) = cand {
                    self.small_gains = if (self.esr - e) / self.esr < MIN_GAIN {
                        self.small_gains + 1
                    } else {
                        0
                    };
                    (self.theta, self.esr, self.h) = (t, e, hc);
                    self.lambda /= LAMBDA_DOWN;
                    accepted = true;
                    break;
                }
                self.lambda *= LAMBDA_UP;
            }
            progress(span.0 + (span.1 - span.0) * (it + 1) as f32 / max_iters as f32);
            self.stopped = !accepted || self.small_gains >= 2;
        }
    }
}

/// `theta + d`, each component kept in `theta_box` (a component already outside it may move,
/// but not further out).
fn boxed_add(theta: &[f64; N_THETA], d: &[f64]) -> [f64; N_THETA] {
    let mut t = *theta;
    for (i, (t, d)) in t.iter_mut().zip(d).enumerate() {
        let (lo, hi) = theta_box(i);
        *t = (*t + d).clamp(lo.min(*t), hi.max(*t));
    }
    t
}

/// Solves `(JᵀJ + λ·diag(JᵀJ))·δ = Jᵀe`; each component of δ is then clipped to its step limit.
fn step(jtj: &[f64], jte: &[f64], lambda: f64) -> Option<Vec<f64>> {
    let n = N_THETA;
    let floor = 1e-12 * (0..n).map(|i| jtj[i * n + i]).fold(0.0, f64::max);
    let mut m = jtj.to_vec();
    for i in 0..n {
        m[i * n + i] += lambda * jtj[i * n + i].max(floor);
    }
    let mut d = cholesky_solve(&m, n, jte)?;
    for (i, v) in d.iter_mut().enumerate() {
        let lim = if BANDS.contains(&i) {
            MAX_STEP_BAND_DB
        } else {
            MAX_STEP
        };
        *v = v.clamp(-lim, lim);
    }
    Some(d)
}

/// `JᵀJ` (row-major) and `Jᵀe` over the counted samples of all chunks, with
/// `J[:, i] = h_B ∗ ∂front/∂θᵢ` and `e = y − h_B ∗ front(θ)`.
fn normal_equations(
    prob: &Problem,
    chunks: &[(usize, usize)],
    theta: &[f64; N_THETA],
    h_b: &[f64],
) -> Option<(Vec<f64>, Vec<f64>)> {
    let p = to_params(theta, &[]);
    let perturbed: Vec<EngineParams> = (0..N_THETA)
        .map(|i| {
            let mut t = *theta;
            t[i] += FD_STEP;
            to_params(&t, &[])
        })
        .collect();
    let conv_b = FirConvolver::new(h_b);
    let conv_a = FirConvolver::new(&ir_a(&p));
    // IR A band columns: the forward difference of IR A as a filter of its own.
    let ir_a0 = ir_a(&p);
    let conv_da: Vec<FirConvolver> = perturbed[BANDS]
        .iter()
        .map(|q| {
            let d: Vec<f64> = ir_a(q)
                .iter()
                .zip(&ir_a0)
                .map(|(a, b)| (a - b) / FD_STEP)
                .collect();
            FirConvolver::new(&d)
        })
        .collect();

    let n = N_THETA;
    let len_max = chunks.iter().map(|&(a, b)| b - a).max()?;
    let nf = (len_max + h_b.len()).next_power_of_two();
    let plan = RealPlan::new(nf);
    let mut buf = vec![0.0; nf];
    let mut zs = vec![Complex::new(0.0, 0.0); nf / 2 + 1];
    let mut js = zs.clone();
    let bins = nf / 2 + 1;
    // Per frequency bin, summed over chunks: S = Σ|Z|², A_i = Σ conj(Z)·J_i (J_i: spectrum of the
    // counted part of column i).
    let mut s_zz = vec![0.0; bins];
    let mut a_zj = vec![vec![Complex::new(0.0, 0.0); bins]; n];
    let mut jtj = vec![0.0; n * n];
    let mut jte = vec![0.0; n];
    for &(a, b) in chunks {
        let x = &prob.x[a..b];
        let tr = front_trace(&p, x);
        let e: Vec<f64> = prob.y[a + WARMUP..b]
            .iter()
            .zip(&conv_b.apply(&tr.z)[WARMUP..])
            .map(|(y, yh)| y - yh)
            .collect();
        // BQ_pre and band columns: their change of the curve input, carried through the
        // linearised curve in one lockstep pass.
        let mut da: Vec<Vec<f64>> = Vec::with_capacity(N_LIN);
        for i in BQ_PRE {
            let s1 = filter(bq_pre(&perturbed[i]), x);
            let ds: Vec<f64> = s1
                .iter()
                .zip(&tr.s)
                .map(|(u, v)| (u - v) / FD_STEP)
                .collect();
            da.push(conv_a.apply(&ds));
        }
        for c in &conv_da {
            da.push(c.apply(&tr.s));
        }
        let mut lin = through_curve_lanes(&tr, &p, &da).into_iter();
        let mut nl = curve_columns(&tr, &p, theta).into_iter();
        let cols: Vec<Vec<f64>> = (0..n)
            .map(|i| {
                let dz = match i {
                    _ if i < N_LIN => lin.next().expect("one lane per BQ_pre / band column"),
                    _ if CURVE.contains(&i) => nl.next().expect("three curve columns"),
                    _ => filter(bq_post(&perturbed[i]), &tr.v)
                        .iter()
                        .zip(&tr.z)
                        .map(|(u, v)| (u - v) / FD_STEP)
                        .collect(),
                };
                let mut c = conv_b.apply(&dz);
                c[..WARMUP].iter_mut().for_each(|v| *v = 0.0);
                c
            })
            .collect();
        for i in 0..n {
            jte[i] += dot(&cols[i][WARMUP..], &e);
            for j in 0..=i {
                jtj[i * n + j] += dot(&cols[i][WARMUP..], &cols[j][WARMUP..]);
            }
        }
        plan.forward(&tr.z, &mut buf, &mut zs);
        for (s, z) in s_zz.iter_mut().zip(&zs) {
            *s += z.norm_sqr();
        }
        for (col, a) in cols.iter().zip(a_zj.iter_mut()) {
            plan.forward(col, &mut buf, &mut js);
            for ((a, z), j) in a.iter_mut().zip(&zs).zip(&js) {
                *a += z.conj() * j;
            }
        }
    }
    // Variable projection (Kaufman's form of the Golub–Pereyra Jacobian): remove from JᵀJ what
    // IR B can absorb, approximated per frequency bin as the best gain from Z to J_i:
    // JᵀJ − (1/N)·Σ_k w_k·Re(conj(A_i)·A_j)/S (Parseval, w_k = 1 at DC/Nyquist, 2 otherwise).
    // Per bin this is a Schur complement of Σ_c [Z; J][Z; J]ᴴ, so the result stays PSD.
    let s_floor = RIDGE * s_zz.iter().sum::<f64>() / bins as f64;
    for k in 0..bins {
        let s = s_zz[k] + s_floor;
        if s <= 0.0 {
            continue;
        }
        let w = if k == 0 || k == nf / 2 { 1.0 } else { 2.0 } / (nf as f64 * s);
        for i in 0..n {
            for j in 0..=i {
                jtj[i * n + j] -= w * (a_zj[i][k].conj() * a_zj[j][k]).re;
            }
        }
    }
    for i in 0..n {
        for j in 0..i {
            jtj[j * n + i] = jtj[i * n + j];
        }
    }
    jtj.iter()
        .chain(&jte)
        .all(|v| v.is_finite())
        .then_some((jtj, jte))
}

/// Carries the changes `da` (one per BQ_pre / band column, `N_LIN` of them) of the curve input
/// through the linearised curve (its recorded slope), the oversampler and BQ_post.
fn through_curve_lanes(tr: &Trace, p: &EngineParams, da: &[Vec<f64>]) -> Vec<Vec<f64>> {
    let mut os = LaneOversampler::<LANES>::new();
    let n = tr.a.len();
    let mut out = vec![vec![0.0; n]; N_LIN];
    for k in 0..n {
        let mut x = [0.0; LANES];
        for (v, d) in x.iter_mut().zip(da) {
            *v = d[k];
        }
        let y = os.process(x, &tr.df[4 * k..4 * k + 4]);
        for (o, v) in out.iter_mut().zip(y) {
            o[k] = v;
        }
    }
    out.iter().map(|d| filter(bq_post(p), d)).collect()
}

/// Columns of the curve parameters θ[14..17) (ln r₊, ln r₋, s), analytic at each 4× point from
/// the recorded curve input, value and slope, then down-sampled and filtered by BQ_post. With
/// K₊ = 1/r₊ and K₋ = e^s/r₋: ∂f/∂ln r = u·f′ − f on the matching side, ∂f/∂s = f for u ≤ 0.
fn curve_columns(tr: &Trace, p: &EngineParams, theta: &[f64; N_THETA]) -> Vec<Vec<f64>> {
    let [c0, c1, c2] = curve_scales(theta);
    let mut os = LaneOversampler::<3>::new();
    let n = tr.a.len();
    let mut out = vec![vec![0.0; n]; 3];
    for k in 0..n {
        let mut v = [[0.0; 3]; 4];
        for (j, vj) in v.iter_mut().enumerate() {
            let i = 4 * k + j;
            let (u, f, d) = (tr.u[i], tr.f[i], tr.df[i]);
            let g = u * d - f;
            *vj = if u > 0.0 {
                [c0 * g, 0.0, 0.0]
            } else {
                [0.0, c1 * g, c2 * f]
            };
        }
        let y = os.down(v);
        for (o, y) in out.iter_mut().zip(y) {
            o[k] = y;
        }
    }
    out.iter().map(|d| filter(bq_post(p), d)).collect()
}

/// Σ a·b over the common length, with eight partial sums (lets the compiler vectorise).
fn dot(a: &[f64], b: &[f64]) -> f64 {
    let n = a.len().min(b.len());
    let (a, b) = (&a[..n], &b[..n]);
    let mut acc = [0.0; 8];
    let (ca, ra) = a.as_chunks::<8>();
    let (cb, rb) = b.as_chunks::<8>();
    for (x, y) in ca.iter().zip(cb) {
        for l in 0..8 {
            acc[l] += x[l] * y[l];
        }
    }
    let tail: f64 = ra.iter().zip(rb).map(|(x, y)| x * y).sum();
    acc.iter().sum::<f64>() + tail
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::engine::Oversampler4x;
    use crate::fit::model::front;
    use crate::fit::param::theta_init;

    fn setup() -> ([f64; N_THETA], Vec<f64>) {
        let mut t = theta_init(8.0);
        t[16] = 0.3;
        t[5] = 4.0;
        t[9] = -3.0;
        let x = (0..3000)
            .map(|k| {
                let k = k as f64;
                0.3 * (0.031 * k).sin() + 0.2 * (0.17 * k + 1.0).sin() - 0.05
            })
            .collect();
        (t, x)
    }

    #[test]
    fn curve_columns_match_central_differences() {
        let (t, x) = setup();
        let p = to_params(&t, &[]);
        let cols = curve_columns(&front_trace(&p, &x), &p, &t);
        for (c, i) in cols.iter().zip(CURVE) {
            let (mut a, mut b) = (t, t);
            a[i] += 1e-3;
            b[i] -= 1e-3;
            let (za, zb) = (
                front(&to_params(&a, &[]), &x),
                front(&to_params(&b, &[]), &x),
            );
            let (mut err, mut sig) = (0.0, 0.0);
            for ((u, v), c) in za.iter().zip(&zb).zip(c) {
                let fd = (u - v) / 2e-3;
                err += (fd - c).powi(2);
                sig += fd * fd;
            }
            assert!(err / sig < 1e-6, "θ{i}: rel err² {}", err / sig);
        }
    }

    #[test]
    fn lanes_match_scalar_oversampler() {
        let (t, x) = setup();
        let p = to_params(&t, &[]);
        let tr = front_trace(&p, &x);
        let da: Vec<Vec<f64>> = (0..N_LIN)
            .map(|l| {
                x.iter()
                    .map(|v| v * (l as f64 + 1.0) - 0.01 * l as f64)
                    .collect()
            })
            .collect();
        let lanes = through_curve_lanes(&tr, &p, &da);
        for (d, got) in da.iter().zip(&lanes) {
            let mut os = Oversampler4x::new();
            let mut k = 0;
            let dv: Vec<f64> = d
                .iter()
                .map(|&w| {
                    os.process(w, &mut |u| {
                        k += 1;
                        u * tr.df[k - 1]
                    })
                })
                .collect();
            assert_eq!(&filter(bq_post(&p), &dv), got);
        }
    }
}
