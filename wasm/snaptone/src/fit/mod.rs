//! Clean-room NAM → SnapTone fit (direct optimisation of the engine blocks).

pub mod firls;
pub mod linalg;
pub mod minphase;
pub mod model;
pub mod param;
pub mod stimulus;

pub use stimulus::{stimulus, stimulus_len, STIM_SECONDS};

use std::fmt;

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
