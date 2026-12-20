//! Direct optimisation of θ: Levenberg–Marquardt on the chunk ESR with IR B eliminated.
//!
//! For a fixed θ, IR B is the least-squares FIR from the front output to the target, so the
//! objective is a function of θ alone (variable projection: Golub & Pereyra, "The
//! differentiation of pseudo-inverses and nonlinear least squares problems whose variables
//! separate", SIAM J. Numer. Anal. 10(2), 1973). Each iteration linearises the engine output
//! `h_B ∗ front(θ)` with IR B held fixed (Gauss–Newton Jacobian, forward differences in θ),
//! solves the damped normal equations (Levenberg–Marquardt) and re-solves IR B for the
//! candidate; a candidate is accepted only if its chunk ESR is lower.
//!
//! Jacobian columns follow the chain stage by stage: a parameter's forward difference is formed
//! at the stage it acts on (BQ_pre, IR A, curve, BQ_post) and carried through the later stages,
//! which are linear except for the static curve, where the recorded slope is used. The normal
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
use super::model::{bq_post, bq_pre, curve, filter, front_trace, ir_a, Trace};
use super::param::{to_params, N_THETA};
use super::prep::Problem;
use super::{chunk_fit, RIDGE, WARMUP};
use crate::engine::{EngineParams, Oversampler4x};
use crate::fft::{Fft, FirConvolver};

/// Iteration limit, forward-difference step in θ, initial damping.
pub(crate) const MAX_ITERS: usize = 8;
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

/// Refines `theta0` and reports progress from 0.15 to 0.9. Never returns a θ with a higher chunk
/// ESR than `theta0` (if `theta0` itself cannot be evaluated it is returned unchanged).
pub(crate) fn refine(
    prob: &Problem,
    theta0: [f64; N_THETA],
    progress: &mut dyn FnMut(f32),
) -> [f64; N_THETA] {
    let Some((mut esr, mut h)) = chunk_fit(prob, &prob.chunks, &theta0, None) else {
        return theta0;
    };
    let mut theta = theta0;
    let mut lambda = LAMBDA0;
    let mut small_gains = 0;
    for it in 0..MAX_ITERS {
        let Some((jtj, jte)) = normal_equations(prob, &theta, &h) else {
            break;
        };
        let mut accepted = false;
        for _ in 0..=MAX_REJECTS {
            let cand = step(&jtj, &jte, lambda).and_then(|d| {
                let t = boxed_add(&theta, &d);
                let (e, hc) = chunk_fit(prob, &prob.chunks, &t, Some(&h))?;
                (e < esr).then_some((t, e, hc))
            });
            if let Some((t, e, hc)) = cand {
                small_gains = if (esr - e) / esr < MIN_GAIN {
                    small_gains + 1
                } else {
                    0
                };
                (theta, esr, h) = (t, e, hc);
                lambda /= LAMBDA_DOWN;
                accepted = true;
                break;
            }
            lambda *= LAMBDA_UP;
        }
        progress(0.15 + 0.75 * (it + 1) as f32 / MAX_ITERS as f32);
        if !accepted || small_gains >= 2 {
            break;
        }
    }
    theta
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
    let len_max = prob.chunks.iter().map(|&(a, b)| b - a).max()?;
    let nf = (len_max + h_b.len()).next_power_of_two();
    let fft = Fft::new(nf);
    let bins = nf / 2 + 1;
    // Per frequency bin, summed over chunks: S = Σ|Z|², A_i = Σ conj(Z)·J_i (J_i: spectrum of the
    // counted part of column i).
    let mut s_zz = vec![0.0; bins];
    let mut a_re = vec![vec![0.0; bins]; n];
    let mut a_im = vec![vec![0.0; bins]; n];
    let mut jtj = vec![0.0; n * n];
    let mut jte = vec![0.0; n];
    for &(a, b) in &prob.chunks {
        let x = &prob.x[a..b];
        let tr = front_trace(&p, x);
        let e: Vec<f64> = prob.y[a + WARMUP..b]
            .iter()
            .zip(&conv_b.apply(&tr.z)[WARMUP..])
            .map(|(y, yh)| y - yh)
            .collect();
        let cols: Vec<Vec<f64>> = (0..n)
            .map(|i| {
                let dz = match i {
                    _ if BQ_PRE.contains(&i) => {
                        let s1 = filter(bq_pre(&perturbed[i]), x);
                        let ds: Vec<f64> = s1
                            .iter()
                            .zip(&tr.s)
                            .map(|(u, v)| (u - v) / FD_STEP)
                            .collect();
                        through_curve(&tr, &p, &conv_a.apply(&ds))
                    }
                    _ if BANDS.contains(&i) => {
                        through_curve(&tr, &p, &conv_da[i - BANDS.start].apply(&tr.s))
                    }
                    _ if CURVE.contains(&i) => curve_column(&tr, &p, &perturbed[i]),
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
        let (zr, zi, _, _) = pair_spectra(&fft, &tr.z, &[]);
        for k in 0..bins {
            s_zz[k] += zr[k] * zr[k] + zi[k] * zi[k];
        }
        for i in (0..n).step_by(2) {
            let other: &[f64] = if i + 1 < n { &cols[i + 1] } else { &[] };
            let (ar, ai, br, bi) = pair_spectra(&fft, &cols[i], other);
            for (m, (cr, ci)) in [(i, (ar, ai)), (i + 1, (br, bi))] {
                if m < n {
                    for k in 0..bins {
                        a_re[m][k] += zr[k] * cr[k] + zi[k] * ci[k];
                        a_im[m][k] += zr[k] * ci[k] - zi[k] * cr[k];
                    }
                }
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
                jtj[i * n + j] -= w * (a_re[i][k] * a_re[j][k] + a_im[i][k] * a_im[j][k]);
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

/// Spectra (bins 0..=N/2) of two real signals, zero-padded to the plan size, from one complex
/// transform: `(re_a, im_a, re_b, im_b)`.
fn pair_spectra(fft: &Fft, a: &[f64], b: &[f64]) -> (Vec<f64>, Vec<f64>, Vec<f64>, Vec<f64>) {
    let nf = fft.len();
    let mut xr = vec![0.0; nf];
    let mut xi = vec![0.0; nf];
    xr[..a.len()].copy_from_slice(a);
    xi[..b.len()].copy_from_slice(b);
    fft.run(&mut xr, &mut xi, false);
    let bins = nf / 2 + 1;
    let (mut ar, mut ai, mut br, mut bi) = (
        vec![0.0; bins],
        vec![0.0; bins],
        vec![0.0; bins],
        vec![0.0; bins],
    );
    for k in 0..bins {
        let j = (nf - k) % nf;
        ar[k] = 0.5 * (xr[k] + xr[j]);
        ai[k] = 0.5 * (xi[k] - xi[j]);
        br[k] = 0.5 * (xi[k] + xi[j]);
        bi[k] = -0.5 * (xr[k] - xr[j]);
    }
    (ar, ai, br, bi)
}

/// Carries a change `da` of the curve input through the linearised curve, the oversampler and
/// BQ_post (all linear except the curve, replaced by its recorded slope).
fn through_curve(tr: &Trace, p: &EngineParams, da: &[f64]) -> Vec<f64> {
    let mut os = Oversampler4x::new();
    let mut k = 0;
    let dv: Vec<f64> = da
        .iter()
        .map(|&w| {
            os.process(w, &mut |u| {
                let d = u * tr.df[k];
                k += 1;
                d
            })
        })
        .collect();
    filter(bq_post(p), &dv)
}

/// Forward difference of the front output for a change of the curve parameters only
/// (the oversampler sees the same 4× points as in `tr`).
fn curve_column(tr: &Trace, p: &EngineParams, q: &EngineParams) -> Vec<f64> {
    let c = curve(q);
    let mut os = Oversampler4x::new();
    let mut k = 0;
    let dv: Vec<f64> =
        tr.a.iter()
            .map(|&w| {
                os.process(w, &mut |u| {
                    let d = (c.apply(u) - tr.f[k]) / FD_STEP;
                    k += 1;
                    d
                })
            })
            .collect();
    filter(bq_post(p), &dv)
}

fn dot(a: &[f64], b: &[f64]) -> f64 {
    a.iter().zip(b).map(|(x, y)| x * y).sum()
}
