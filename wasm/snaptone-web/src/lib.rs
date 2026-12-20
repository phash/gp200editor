//! Browser build of the NAM → SnapTone fit (wasm-bindgen, `--target web`).
//!
//! The bindgen layer is thin; all logic lives in plain-Rust `*_inner` functions that return a stable
//! error code (`&'static str`) so it is testable natively. Every input is validated before calling into
//! `snaptone`, so no library panic is reachable from JS.

use snaptone::bench::compare;
use snaptone::engine::EngineParams;
use snaptone::fit::{fit, stimulus, stimulus_len, FitError};
use snaptone::resample::is_supported_rate;
use snaptone::testsignal::test_di;
use snaptone::vtsi::{Vtsi, VTSI_SIZE};
use wasm_bindgen::prelude::*;

/// Maps a library error to the code JS sees (exactly one of the documented strings).
pub fn error_code(e: &FitError) -> &'static str {
    match e {
        FitError::UnsupportedRate(_) => "unsupported_rate",
        FitError::LengthMismatch { .. } => "length_mismatch",
        FitError::NonFinite => "non_finite",
        FitError::OutOfRange => "out_of_range",
        FitError::Silent => "silent",
        FitError::Internal(_) => "internal",
    }
}

pub fn stimulus_inner(sr: u32) -> Result<Vec<f32>, &'static str> {
    stimulus(sr).map_err(|e| error_code(&e))
}

pub fn test_di_inner(sr: u32) -> Result<Vec<f32>, &'static str> {
    if !is_supported_rate(sr) {
        return Err("unsupported_rate");
    }
    Ok(test_di(sr))
}

/// Result of a fit: the VTSI image bytes and the training ESR.
pub struct FitInner {
    pub vtsi: Vec<u8>,
    pub train_esr: f64,
}

pub fn fit_inner(
    nam_out: &[f32],
    sr: u32,
    progress: &mut dyn FnMut(f32),
) -> Result<FitInner, &'static str> {
    let expected = stimulus_len(sr).map_err(|e| error_code(&e))?;
    if nam_out.len() != expected {
        return Err("length_mismatch");
    }
    let out = fit(nam_out, sr, progress).map_err(|e| error_code(&e))?;
    let vtsi = out.vtsi.as_bytes().to_vec();
    if vtsi.len() != VTSI_SIZE {
        return Err("internal");
    }
    Ok(FitInner {
        vtsi,
        train_esr: out.train_esr,
    })
}

/// Bench ESR of a VTSI against the NAM model's output for `test_di(sr)` (level-matched, lag search).
pub fn bench_esr_inner(vtsi: &[u8], nam_di_out: &[f32], sr: u32) -> Result<f64, &'static str> {
    if !is_supported_rate(sr) {
        return Err("unsupported_rate");
    }
    if nam_di_out.len() != test_di(sr).len() {
        return Err("length_mismatch");
    }
    if nam_di_out.iter().any(|v| !v.is_finite()) {
        return Err("non_finite");
    }
    let params = Vtsi::parse(vtsi)
        .and_then(|v| EngineParams::from_vtsi(&v))
        .map_err(|_| "internal")?;
    Ok(compare(nam_di_out, sr, &params).esr)
}

#[wasm_bindgen(start)]
pub fn start() {
    console_error_panic_hook::set_once();
}

#[wasm_bindgen]
pub struct FitResult {
    vtsi: Vec<u8>,
    train_esr: f64,
}

#[wasm_bindgen]
impl FitResult {
    #[wasm_bindgen(getter)]
    pub fn vtsi(&self) -> js_sys::Uint8Array {
        js_sys::Uint8Array::from(self.vtsi.as_slice())
    }
    #[wasm_bindgen(getter)]
    pub fn train_esr(&self) -> f64 {
        self.train_esr
    }
}

#[wasm_bindgen(js_name = stimulus)]
pub fn stimulus_js(sr: u32) -> Result<Vec<f32>, JsError> {
    stimulus_inner(sr).map_err(|c| JsError::new(c))
}

#[wasm_bindgen(js_name = fit)]
pub fn fit_js(
    nam_out: Vec<f32>,
    sr: u32,
    on_progress: &js_sys::Function,
) -> Result<FitResult, JsError> {
    let mut cb = |p: f32| {
        let _ = on_progress.call1(&JsValue::NULL, &JsValue::from_f64(f64::from(p)));
    };
    let r = fit_inner(&nam_out, sr, &mut cb).map_err(|c| JsError::new(c))?;
    Ok(FitResult {
        vtsi: r.vtsi,
        train_esr: r.train_esr,
    })
}

#[wasm_bindgen(js_name = test_di)]
pub fn test_di_js(sr: u32) -> Result<Vec<f32>, JsError> {
    test_di_inner(sr).map_err(|c| JsError::new(c))
}

#[wasm_bindgen(js_name = bench_esr)]
pub fn bench_esr_js(vtsi: Vec<u8>, nam_di_out: Vec<f32>, sr: u32) -> Result<f64, JsError> {
    bench_esr_inner(&vtsi, &nam_di_out, sr).map_err(|c| JsError::new(c))
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn error_codes_cover_every_variant() {
        assert_eq!(error_code(&FitError::UnsupportedRate(1)), "unsupported_rate");
        assert_eq!(
            error_code(&FitError::LengthMismatch { expected: 1, got: 2 }),
            "length_mismatch"
        );
        assert_eq!(error_code(&FitError::NonFinite), "non_finite");
        assert_eq!(error_code(&FitError::OutOfRange), "out_of_range");
        assert_eq!(error_code(&FitError::Silent), "silent");
        assert_eq!(error_code(&FitError::Internal("x")), "internal");
    }

    #[test]
    fn stimulus_rejects_unsupported_rate() {
        assert_eq!(stimulus_inner(22_050).unwrap_err(), "unsupported_rate");
        assert_eq!(stimulus_inner(48_000).unwrap().len(), 8 * 48_000);
    }

    #[test]
    fn test_di_rejects_unsupported_rate() {
        assert_eq!(test_di_inner(22_050).unwrap_err(), "unsupported_rate");
        assert!(!test_di_inner(44_100).unwrap().is_empty());
    }

    #[test]
    fn fit_silent_input_is_silent() {
        let z = vec![0.0f32; stimulus_len(48_000).unwrap()];
        assert_eq!(fit_inner(&z, 48_000, &mut |_| {}).err(), Some("silent"));
    }

    #[test]
    fn fit_validates_before_the_library() {
        assert_eq!(fit_inner(&[], 22_050, &mut |_| {}).err(), Some("unsupported_rate"));
        assert_eq!(fit_inner(&[0.0; 10], 48_000, &mut |_| {}).err(), Some("length_mismatch"));
        let mut x = vec![0.1f32; stimulus_len(44_100).unwrap()];
        x[5] = f32::NAN;
        assert_eq!(fit_inner(&x, 44_100, &mut |_| {}).err(), Some("non_finite"));
    }

    #[test]
    fn bench_validates_inputs() {
        assert_eq!(bench_esr_inner(&[], &[], 22_050).err(), Some("unsupported_rate"));
        assert_eq!(bench_esr_inner(&[], &[0.0; 4], 44_100).err(), Some("length_mismatch"));
        let di = vec![0.0f32; test_di(44_100).len()];
        assert_eq!(bench_esr_inner(&[0; 3], &di, 44_100).err(), Some("internal"));
    }
}
