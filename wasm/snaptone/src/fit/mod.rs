//! Clean-room NAM → SnapTone fit (direct optimisation of the engine blocks).
//!
//! Input is the NAM model's answer to the fixed multi-level [`stimulus`] (sweeps, plucked chords,
//! noise staircase) at the model rate. Both signals are resampled to the device rate 44.1 kHz;
//! the target is delayed by [`FIT_DELAY`] samples so the causal engine can match it.
//!
//! Stages:
//! 1. **Preparation** — validate the NAM output, resample, place `N_CHUNKS` chunks of `CHUNK`
//!    samples (each preceded by `WARMUP` samples of filter warm-up) evenly over the stimulus.
//! 2. **Initialisation** — for every BQ_pre start in `PRE_INITS` and every second symmetric
//!    drive in `DRIVES`, the parameter vector θ = `theta_init(drive)` (flat IR A, BQ_pre from the
//!    list, identity BQ_post) is rendered through the engine chain without IR B
//!    ([`model::front`]) on every second chunk; IR B (1024 taps) is the least-squares FIR from
//!    that front output to the target ([`firls::fir_ls`]). The best drive of each BQ_pre start
//!    is kept; the `RACE_STARTS` best of these also try their neighbouring drives.
//! 3. **Refinement** — Levenberg–Marquardt on θ against the chunk ESR over all chunks, IR B
//!    re-solved for every candidate (`lm`): `RACE_ITERS` iterations for each finalist, then
//!    one of them continues (the best start on the coarse grid unless another is clearly
//!    ahead).
//! 4. **Final** — the front output over the whole stimulus gives the final least-squares IR B;
//!    the parameters are written to a VTSI, parsed back, and the training ESR of the parsed
//!    parameters (what the device sees) is reported.
//!
//! Objective throughout: the error-to-signal ratio of the engine output against the NAM output
//! in the time domain (IR B by least squares absorbs the output level).
//!
//! Determinism: same input gives bit-identical output for one build on one CPU feature path
//! (rustfft picks its SIMD kernels at runtime, so results may differ in the last bits across
//! CPUs or targets).
//!
//! No level-wise or per-band harmonic analysis; level enters only through the broadband ESR over the whole stimulus (design-around rules 1–2).

pub mod firls;
pub mod linalg;
mod lm;
pub mod minphase;
pub mod model;
pub mod param;
mod prep;
pub mod stimulus;

pub use stimulus::{stimulus, stimulus_len, STIM_SECONDS};

use crate::engine::{render, EngineParams};
use crate::esr::esr;
use crate::fft::FirConvolver;
use crate::vtsi::Vtsi;
use firls::{fir_ls, fir_ls_from, Segment};
use model::front;
use param::{theta_init, to_params, N_THETA};
use std::f64::consts::PI;
use std::fmt;

/// Delay of the fit target in samples at 44.1 kHz: lets the causal engine (≈4.4-sample
/// oversampler delay) match it; harmless on the device and for `bench::compare` (aligns ±256).
pub const FIT_DELAY: usize = 8;

const N_CHUNKS: usize = 24;
const CHUNK: usize = 2048;
const WARMUP: usize = 1024;
const RIDGE: f64 = 1e-6;
const DRIVES: [f64; 11] = [
    1e-2, 0.5, 1.0, 2.0, 4.0, 8.0, 16.0, 32.0, 64.0, 128.0, 256.0,
];
const IR_B_TAPS: usize = 1024;
/// Stop band of IR B. The stimulus ends at 19 kHz and has little energy above 18 kHz (the sweeps
/// pass it in milliseconds, the chords stop at 18 kHz), so the target says almost nothing there;
/// an unpenalised least-squares IR B boosts that band by tens of dB (inverting the oversampler's
/// band edge) and fails on signals that do reach it. Its energy above `OOB_HZ` is penalised with
/// weight `OOB_WEIGHT` relative to the data (see `oob_segment`).
const OOB_HZ: f64 = 18_000.0;
const OOB_WEIGHT: f64 = 1e-2;
const OOB_LEN: usize = 511;
/// BQ_pre starts of the initialisation (θ[0..4]): identity (zero pair = pole pair) and three
/// second-order high-passes (zeros near DC, poles at Q ≈ 0.7 near 150, 400 and 900 Hz). The
/// optimiser moves the input high-pass corner only within its basin (the curve sees a different
/// signal for every corner), so the corners are offered as starts.
const PRE_INITS: [[f64; 4]; 4] = [
    [0.0; 4],
    [6.0, -6.0, 4.0, -5.0],
    [6.0, -6.0, 3.19, -4.35],
    [6.0, -6.0, 2.35, -3.53],
];
/// Finalists of the initialisation that each get `RACE_ITERS` optimiser iterations on all
/// chunks; one of them (see `RACE_MARGIN`) continues for the rest of `lm::MAX_ITERS`.
const RACE_STARTS: usize = 2;
const RACE_ITERS: usize = 4;
/// After `RACE_ITERS` iterations the ESR still predicts the final basin only roughly (slow
/// starters exist); the finalist that was best on the coarse grid keeps the lead unless the
/// other one's ESR is lower by more than this fraction. Set on public cases only.
const RACE_MARGIN: f64 = 0.2;
/// `fir_ls` passes for IR B on the chunks (initialisation and optimiser): Toeplitz solution plus
/// one refinement pass; the final IR B over the whole stimulus is solved to convergence.
const INNER_PASSES: usize = 2;

/// Result of [`fit`].
pub struct FitOutput {
    /// Parameters as parsed back from `vtsi` (what the device sees).
    pub params: EngineParams,
    /// The SnapTone capture image.
    pub vtsi: Vtsi,
    /// ESR of `render(params, x, 1.0)` against the delayed target over the whole stimulus (44.1 kHz).
    pub train_esr: f64,
}

/// Fits engine parameters to `nam_out`, the NAM model's output for `stimulus(sr)` at `sr` Hz.
///
/// `progress` receives non-decreasing values in [0, 1]; the last call is exactly 1.0.
pub fn fit(nam_out: &[f32], sr: u32, progress: &mut dyn FnMut(f32)) -> Result<FitOutput, FitError> {
    fit_with(nam_out, sr, &DRIVES, &PRE_INITS, true, progress)
}

/// Linear baseline (test hook): the pipeline with the single drive `DRIVES[0]`, identity BQ_pre
/// and no refinement.
#[doc(hidden)]
pub fn fit_linear_only(nam_out: &[f32], sr: u32) -> Result<FitOutput, FitError> {
    fit_with(
        nam_out,
        sr,
        &DRIVES[..1],
        &PRE_INITS[..1],
        false,
        &mut |_| {},
    )
}

fn fit_with(
    nam_out: &[f32],
    sr: u32,
    drives: &[f64],
    pre_inits: &[[f64; 4]],
    refine: bool,
    progress: &mut dyn FnMut(f32),
) -> Result<FitOutput, FitError> {
    progress(0.0);
    let pb = prep::prepare(nam_out, sr)?;

    let init_chunks: Vec<(usize, usize)> = pb.chunks.iter().step_by(2).copied().collect();
    // Coarse grid on every second chunk: every second drive (factor 4) for every BQ_pre start;
    // the best drive of each start is kept. A start whose IR B cannot be solved is skipped.
    let eval = |di: usize, pi: usize| {
        let mut theta = theta_init(drives[di]);
        theta[..4].copy_from_slice(&pre_inits[pi]);
        chunk_fit(&pb, &init_chunks, &theta, None).map(|(e, _)| Start { e, theta, di, pi })
    };
    let coarse: Vec<usize> = (0..drives.len()).step_by(2).collect();
    let total = (coarse.len() * pre_inits.len()) as f32;
    let mut done = 0.0f32;
    let mut starts: Vec<Start> = Vec::new();
    for pi in 0..pre_inits.len() {
        let mut best = None;
        for &di in &coarse {
            best = Start::better(best, eval(di, pi));
            done += 1.0;
            progress(0.1 * done / total);
        }
        starts.extend(best);
    }
    // The RACE_STARTS best starts (one without refinement), each with its two neighbouring
    // drives (factor 2) tried as well.
    starts.sort_by(|a, b| a.e.total_cmp(&b.e));
    starts.truncate(if refine { RACE_STARTS } else { 1 });
    for s in starts.iter_mut() {
        for dj in [s.di.wrapping_sub(1), s.di + 1] {
            if dj < drives.len() {
                *s = Start::better(Some(*s), eval(dj, s.pi)).unwrap_or(*s);
            }
        }
    }
    progress(0.15);
    let mut theta = starts
        .first()
        .ok_or(FitError::Internal("init: no finite chunk ESR"))?
        .theta;

    if refine {
        // The start with the smallest initial ESR is not reliably the best basin (a wrong
        // input high-pass corner is a local minimum the optimiser does not leave): every
        // finalist gets RACE_ITERS iterations, then one of them goes on (see RACE_MARGIN).
        let n = starts.len() as f32;
        let mut runs: Vec<lm::Lm> = Vec::new();
        for (i, s) in starts.iter().enumerate() {
            let span = (0.15 + 0.3 * i as f32 / n, 0.15 + 0.3 * (i + 1) as f32 / n);
            if let Some(mut r) = lm::Lm::new(&pb, &pb.chunks, s.theta) {
                r.run(RACE_ITERS, span, progress);
                runs.push(r);
            }
        }
        // runs[0] is the best start on the coarse grid (the list is ordered by the coarse-grid
        // ESR; the neighbour-drive pass does not reorder it); another finalist takes over only
        // if it is clearly ahead after the race.
        let lead = runs.first().map_or(f64::INFINITY, |r| r.esr);
        let pick = (0..runs.len())
            .filter(|&i| i == 0 || runs[i].esr < (1.0 - RACE_MARGIN) * lead)
            .min_by(|&a, &b| runs[a].esr.total_cmp(&runs[b].esr));
        if let Some(best) = pick.map(|i| &mut runs[i]) {
            best.run(lm::MAX_ITERS - RACE_ITERS, (0.45, 0.9), progress);
            theta = best.theta;
        }
    }
    progress(0.9);

    let z = front(&to_params(&theta, &[]), &pb.x);
    let oob = oob_segment(z[WARMUP..].iter().map(|v| v * v).sum());
    let zero = vec![0.0; oob.len()];
    let segs = [
        Segment {
            z: &z,
            y: &pb.y,
            skip: WARMUP,
        },
        Segment {
            z: &oob,
            y: &zero,
            skip: IR_B_TAPS - 1,
        },
    ];
    let h_b = fir_ls(&segs, IR_B_TAPS, RIDGE)
        .ok_or(FitError::Internal("final: IR B least squares failed"))?;
    progress(0.95);

    let mut vtsi = Vtsi::new_empty();
    to_params(&theta, &h_b)
        .write_to(&mut vtsi)
        .map_err(|_| FitError::Internal("final: parameters not writable"))?;
    vtsi.finalize();
    let params = Vtsi::parse(vtsi.as_bytes())
        .and_then(|v| EngineParams::from_vtsi(&v))
        .map_err(|_| FitError::Internal("final: VTSI round trip failed"))?;

    let x32: Vec<f32> = pb.x.iter().map(|&v| v as f32).collect();
    let y32: Vec<f32> = pb.y.iter().map(|&v| v as f32).collect();
    let train_esr = esr(&y32, &render(&params, &x32, 1.0));
    if !train_esr.is_finite() {
        return Err(FitError::Internal("final: non-finite training ESR"));
    }
    progress(1.0);
    Ok(FitOutput {
        params,
        vtsi,
        train_esr,
    })
}

/// Chunk ESR of `theta` over `chunks`: front on the chunks, IR B by least squares
/// ([`fir_ls_from`] with the stop-band segment, warm start `h0`, `INNER_PASSES` passes), residual
/// counted from `WARMUP` on. `None` if IR B cannot be solved or the ESR is not finite.
fn chunk_fit(
    pb: &prep::Problem,
    chunks: &[(usize, usize)],
    theta: &[f64; N_THETA],
    h0: Option<&[f64]>,
) -> Option<(f64, Vec<f64>)> {
    let p = to_params(theta, &[]);
    let zs: Vec<Vec<f64>> = chunks
        .iter()
        .map(|&(a, b)| front(&p, &pb.x[a..b]))
        .collect();
    let mut segs: Vec<Segment> = zs
        .iter()
        .zip(chunks)
        .map(|(z, &(a, b))| Segment {
            z,
            y: &pb.y[a..b],
            skip: WARMUP,
        })
        .collect();
    let n_data = segs.len();
    let oob = oob_segment(zs.iter().flat_map(|z| &z[WARMUP..]).map(|v| v * v).sum());
    let zero = vec![0.0; oob.len()];
    segs.push(Segment {
        z: &oob,
        y: &zero,
        skip: IR_B_TAPS - 1,
    });
    let h = fir_ls_from(&segs, IR_B_TAPS, RIDGE, h0, INNER_PASSES)?;
    let conv = FirConvolver::new(&h);
    let (mut err, mut sig) = (0.0, 0.0);
    for s in &segs[..n_data] {
        let yh = conv.apply(s.z);
        for (&y, &yh) in s.y.iter().zip(&yh).skip(s.skip) {
            err += (y - yh).powi(2);
            sig += y * y;
        }
    }
    let e = err / sig;
    e.is_finite().then_some((e, h))
}

/// Extra least-squares segment that penalises the energy of IR B above `OOB_HZ` (target 0):
/// a windowed-sinc high-pass of `OOB_LEN` taps, scaled to `OOB_WEIGHT · energy` (energy of the
/// counted front output), padded with `IR_B_TAPS − 1` zeros on both sides so that its residual
/// is exactly the high-passed IR B.
fn oob_segment(energy: f64) -> Vec<f64> {
    let lag = IR_B_TAPS - 1;
    let c = (OOB_LEN - 1) as f64 / 2.0;
    let fc = OOB_HZ / 44_100.0;
    let g = (OOB_WEIGHT * energy).sqrt();
    let mut z = vec![0.0; OOB_LEN + 2 * lag];
    for (n, v) in z[lag..lag + OOB_LEN].iter_mut().enumerate() {
        let t = n as f64 - c;
        let sinc = if t == 0.0 {
            2.0 * fc
        } else {
            (2.0 * PI * fc * t).sin() / (PI * t)
        };
        let hann = 0.5 - 0.5 * (2.0 * PI * (n as f64 + 1.0) / (OOB_LEN as f64 + 1.0)).cos();
        let delta = if t == 0.0 { 1.0 } else { 0.0 };
        *v = g * (delta - sinc * hann);
    }
    z
}

/// A start of the optimiser: initial chunk ESR, θ, drive index and BQ_pre start index.
#[derive(Clone, Copy)]
struct Start {
    e: f64,
    theta: [f64; N_THETA],
    di: usize,
    pi: usize,
}

impl Start {
    /// The one with the smaller ESR (the first on a tie); `None` loses.
    fn better(a: Option<Start>, b: Option<Start>) -> Option<Start> {
        match (a, b) {
            (Some(x), Some(y)) if y.e < x.e => Some(y),
            (None, y) => y,
            (x, _) => x,
        }
    }
}

/// Errors of the NAM → SnapTone fit.
#[derive(Debug, Clone, PartialEq, Eq)]
pub enum FitError {
    /// Sample rate is not one of `resample::SUPPORTED_SAMPLE_RATES`.
    UnsupportedRate(u32),
    /// A signal does not have the length the stimulus defines.
    LengthMismatch { expected: usize, got: usize },
    /// The model output contains NaN or infinity.
    NonFinite,
    /// The model output exceeds the range the fit accepts.
    OutOfRange,
    /// The model output is (numerically) silent.
    Silent,
    /// Internal invariant violated (numerical failure).
    Internal(&'static str),
}

impl fmt::Display for FitError {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        match self {
            FitError::UnsupportedRate(sr) => write!(f, "unsupported sample rate {sr}"),
            FitError::LengthMismatch { expected, got } => {
                write!(f, "length mismatch: expected {expected} samples, got {got}")
            }
            FitError::NonFinite => write!(f, "model output contains non-finite values"),
            FitError::OutOfRange => write!(f, "model output out of range"),
            FitError::Silent => write!(f, "model output is silent"),
            FitError::Internal(m) => write!(f, "internal fit error: {m}"),
        }
    }
}

impl std::error::Error for FitError {}
