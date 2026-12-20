//! Clean-room NAM → SnapTone fit (direct optimisation of the engine blocks).
//!
//! Input is the NAM model's answer to the fixed multi-level [`stimulus`] (sweeps, plucked chords,
//! noise staircase) at the model rate. Both signals are resampled to the device rate 44.1 kHz;
//! the target is delayed by [`FIT_DELAY`] samples so the causal engine can match it.
//!
//! Stages:
//! 1. **Preparation** — validate the NAM output, resample, place `N_CHUNKS` chunks of `CHUNK`
//!    samples (each preceded by `WARMUP` samples of filter warm-up) evenly over the stimulus.
//! 2. **Initialisation** — for every symmetric drive in `DRIVES`, the parameter vector
//!    θ = `theta_init(drive)` (identity filters, flat IR A) is rendered through the engine chain
//!    without IR B ([`model::front`]) on the chunks; IR B (1024 taps) is the least-squares FIR
//!    from that front output to the target ([`firls::fir_ls`]). The drive with the smallest
//!    chunk ESR wins.
//! 3. **Refinement** — direct optimisation of θ against the same objective (added in a later step).
//! 4. **Final** — the front output over the whole stimulus gives the final least-squares IR B;
//!    the parameters are written to a VTSI, parsed back, and the training ESR of the parsed
//!    parameters (what the device sees) is reported.
//!
//! Objective throughout: the error-to-signal ratio of the engine output against the NAM output
//! in the time domain (IR B by least squares absorbs the output level).
//!
//! No level-wise or per-band harmonic analysis; level enters only through the broadband ESR over the whole stimulus (design-around rules 1–2).

pub mod firls;
pub mod linalg;
pub mod minphase;
pub mod model;
pub mod param;
mod prep;
pub mod stimulus;

pub use stimulus::{stimulus, stimulus_len, STIM_SECONDS};

use crate::engine::{render, EngineParams};
use crate::esr::esr;
use crate::fft::convolve;
use crate::vtsi::Vtsi;
use firls::{fir_ls, Segment};
use model::front;
use param::{theta_init, to_params, N_THETA};
use std::fmt;

/// Delay of the fit target in samples at 44.1 kHz: lets the causal engine (≈4.4-sample
/// oversampler delay) match it; harmless on the device and for `bench::compare` (aligns ±256).
pub const FIT_DELAY: usize = 8;

const N_CHUNKS: usize = 8;
const CHUNK: usize = 8192;
const WARMUP: usize = 2048;
const RIDGE: f64 = 1e-6;
const DRIVES: [f64; 11] = [
    1e-2, 0.5, 1.0, 2.0, 4.0, 8.0, 16.0, 32.0, 64.0, 128.0, 256.0,
];
const IR_B_TAPS: usize = 1024;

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
    progress(0.0);
    let pb = prep::prepare(nam_out, sr)?;

    let mut best: Option<(f64, [f64; N_THETA])> = None;
    for (i, &drive) in DRIVES.iter().enumerate() {
        let theta = theta_init(drive);
        let e = chunk_esr(&pb, &theta)?;
        if best.is_none_or(|(b, _)| e < b) {
            best = Some((e, theta));
        }
        progress(0.15 * (i + 1) as f32 / DRIVES.len() as f32);
    }
    let (_, theta) = best.ok_or(FitError::Internal("init: no finite chunk ESR"))?;

    // Task 6: refine θ here
    progress(0.9);

    let z = front(&to_params(&theta, &[]), &pb.x);
    let seg = Segment {
        z: &z,
        y: &pb.y,
        skip: WARMUP,
    };
    let h_b = fir_ls(&[seg], IR_B_TAPS, RIDGE)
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

/// ESR over the chunks after the least-squares IR B for `theta` (residual from `WARMUP` on).
fn chunk_esr(pb: &prep::Problem, theta: &[f64; N_THETA]) -> Result<f64, FitError> {
    let p = to_params(theta, &[]);
    let zs: Vec<Vec<f64>> = pb
        .chunks
        .iter()
        .map(|&(a, b)| front(&p, &pb.x[a..b]))
        .collect();
    let segs: Vec<Segment> = zs
        .iter()
        .zip(&pb.chunks)
        .map(|(z, &(a, b))| Segment {
            z,
            y: &pb.y[a..b],
            skip: WARMUP,
        })
        .collect();
    let h = fir_ls(&segs, IR_B_TAPS, RIDGE)
        .ok_or(FitError::Internal("init: IR B least squares failed"))?;
    let (mut err, mut sig) = (0.0, 0.0);
    for s in &segs {
        let yh = convolve(s.z, &h);
        for (&y, &yh) in s.y.iter().zip(&yh).skip(s.skip) {
            err += (y - yh).powi(2);
            sig += y * y;
        }
    }
    Ok(if sig > 0.0 { err / sig } else { f64::INFINITY })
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
