//! Fit preparation: validate the NAM output, bring stimulus and target to 44.1 kHz, place chunks.

use super::stimulus::LEAD_SILENCE_S;
use super::{stimulus, stimulus_len, FitError, CHUNK, FIT_DELAY, N_CHUNKS, WARMUP};
use crate::bench::DEVICE_SR;
use crate::resample::resample;

/// Largest |sample| accepted in the NAM output.
const MAX_ABS: f32 = 1e4;
/// RMS at or below which the NAM output counts as silent.
const MIN_RMS: f64 = 1e-7;
/// Window inside the stimulus' leading silence (`LEAD_SILENCE_S`) in which the model's static
/// offset is measured (seconds; clear of the start-up and of the first sweep's fade-in).
const OFFSET_FROM_S: f64 = 0.02;
const OFFSET_TO_S: f64 = 0.09;
const _: () = assert!(OFFSET_TO_S <= LEAD_SILENCE_S);

/// Fit problem at 44.1 kHz: stimulus `x`, delayed target `y` (same length), and the chunks
/// `(begin, end)` used by the initialisation; the residual of a chunk counts from `begin + WARMUP`.
pub(crate) struct Problem {
    pub(crate) x: Vec<f64>,
    pub(crate) y: Vec<f64>,
    pub(crate) chunks: Vec<(usize, usize)>,
}

/// Validates `nam_out` (the model's answer to `stimulus(sr)`) and builds the [`Problem`].
pub(crate) fn prepare(nam_out: &[f32], sr: u32) -> Result<Problem, FitError> {
    let expected = stimulus_len(sr)?;
    if nam_out.len() != expected {
        return Err(FitError::LengthMismatch {
            expected,
            got: nam_out.len(),
        });
    }
    if !nam_out.iter().all(|v| v.is_finite()) {
        return Err(FitError::NonFinite);
    }
    if nam_out.iter().any(|v| v.abs() > MAX_ABS) {
        return Err(FitError::OutOfRange);
    }
    // Silence is judged without the model's static offset (its mean output in the stimulus'
    // leading silence): a constant output carries no information for the fit. The target
    // itself keeps the offset.
    let (q0, q1) = (
        (OFFSET_FROM_S * sr as f64) as usize,
        (OFFSET_TO_S * sr as f64) as usize,
    );
    let offset = nam_out[q0..q1].iter().map(|&v| v as f64).sum::<f64>() / (q1 - q0) as f64;
    let ac_energy: f64 = nam_out.iter().map(|&v| (v as f64 - offset).powi(2)).sum();
    if (ac_energy / expected as f64).sqrt() <= MIN_RMS {
        return Err(FitError::Silent);
    }

    let x: Vec<f64> = resample(&stimulus(sr)?, sr, DEVICE_SR)
        .iter()
        .map(|&v| v as f64)
        .collect();
    let len = x.len();
    if len < WARMUP + CHUNK {
        return Err(FitError::Internal("stimulus shorter than one chunk"));
    }
    let mut y = vec![0.0; FIT_DELAY];
    y.extend(resample(nam_out, sr, DEVICE_SR).iter().map(|&v| v as f64));
    y.resize(len, 0.0);

    let span = len - WARMUP - CHUNK;
    let chunks = (0..N_CHUNKS)
        .map(|k| {
            let start = WARMUP + k * span / (N_CHUNKS - 1);
            (start - WARMUP, start + CHUNK)
        })
        .collect();
    Ok(Problem { x, y, chunks })
}
