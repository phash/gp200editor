//! ESR bench: how well a SnapTone parameter set reproduces a NAM model on the test DI.
//!
//! The NAM output (rendered elsewhere, at the model rate, from `test_di(model_sr)`) is resampled to 44.1 kHz and
//! compared with the device simulator fed `test_di(44_100)`. The simulator's input gain is unknown (the device
//! level depends on the capture), so it is searched: a 6 dB scan over ±40 dB, then a golden-section refinement.
//! ESR is level-matched on the output side (`esr::esr`) and aligned over ±`MAX_LAG` samples.

use crate::engine::{render, EngineParams};
use crate::esr::esr_aligned;
use crate::resample::{is_supported_rate, resample, SUPPORTED_SAMPLE_RATES};
use crate::testsignal::test_di;

/// Device rate of the simulator.
pub const DEVICE_SR: u32 = 44_100;
/// Alignment search range in samples (±).
pub const MAX_LAG: usize = 256;
const GAIN_RANGE_DB: f64 = 40.0;
const SCAN_STEP_DB: f64 = 6.0;
const GAIN_TOL_DB: f64 = 0.05;

#[derive(Debug, Clone, Copy, PartialEq)]
pub struct BenchResult {
    /// Level-matched, aligned ESR at the best input gain.
    pub esr: f64,
    /// Simulator input gain in dB at which the ESR is minimal.
    pub gain_db: f64,
    /// Lag in samples (`esr_aligned` convention: > 0 = simulator late).
    pub lag: isize,
}

/// Compare a NAM output rendered at `model_sr` from `test_di(model_sr)` with the simulator running `p`.
///
/// # Panics
/// If `model_sr` is not in [`SUPPORTED_SAMPLE_RATES`] (see [`resample`]).
pub fn compare(nam_out: &[f32], model_sr: u32, p: &EngineParams) -> BenchResult {
    let y = resample(nam_out, model_sr, DEVICE_SR);
    fit_gain(&y, &test_di(DEVICE_SR), p)
}

/// Search the simulator input gain that minimises the ESR of `render(p, di, g)` against `y` (both at 44.1 kHz).
pub fn fit_gain(y: &[f32], di: &[f32], p: &EngineParams) -> BenchResult {
    let esr_at = |db: f64| esr_aligned(y, &render(p, di, 10f64.powf(db / 20.0)), MAX_LAG);

    let mut best = (f64::INFINITY, 0.0);
    let mut db = -GAIN_RANGE_DB;
    while db <= GAIN_RANGE_DB {
        let (e, _) = esr_at(db);
        if e < best.0 {
            best = (e, db);
        }
        db += SCAN_STEP_DB;
    }
    let (mut a, mut b) = (
        (best.1 - SCAN_STEP_DB).max(-GAIN_RANGE_DB),
        (best.1 + SCAN_STEP_DB).min(GAIN_RANGE_DB),
    );
    let phi = (5f64.sqrt() - 1.0) / 2.0;
    let mut c = b - phi * (b - a);
    let mut d = a + phi * (b - a);
    let (mut fc, mut fd) = (esr_at(c).0, esr_at(d).0);
    while b - a > GAIN_TOL_DB {
        if fc < fd {
            b = d;
            d = c;
            fd = fc;
            c = b - phi * (b - a);
            fc = esr_at(c).0;
        } else {
            a = c;
            c = d;
            fc = fd;
            d = a + phi * (b - a);
            fd = esr_at(d).0;
        }
    }
    let mid = 0.5 * (a + b);
    let (e, lag) = esr_at(mid);
    // the scan point can beat the bracket's midpoint on a rough ESR surface
    if best.0 < e {
        let (e0, lag0) = esr_at(best.1);
        return BenchResult {
            esr: e0,
            gain_db: best.1,
            lag: lag0,
        };
    }
    BenchResult {
        esr: e,
        gain_db: mid,
        lag,
    }
}

/// One output line: `name<TAB>arch<TAB>esr<TAB>gain_db<TAB>lag`.
pub fn format_line(name: &str, arch: &str, r: &BenchResult) -> String {
    format!("{name}\t{arch}\t{:.6}\t{:.2}\t{}", r.esr, r.gain_db, r.lag)
}

/// Top-level `architecture` and `sample_rate` of a `.nam` JSON file (nested models are skipped).
/// A missing or `null` sample rate means 48 kHz, as in NeuralAmpModelerCore. Rates outside
/// [`SUPPORTED_SAMPLE_RATES`] are rejected.
pub fn nam_header(json: &str) -> Result<(String, u32), String> {
    let mut s = Scanner {
        b: json.as_bytes(),
        i: 0,
    };
    s.ws();
    s.expect(b'{')?;
    let (mut arch, mut sr) = (None, None);
    s.ws();
    if s.peek() != Some(b'}') {
        loop {
            s.ws();
            let key = s.string()?;
            s.ws();
            s.expect(b':')?;
            s.ws();
            let start = s.i;
            s.value()?;
            let raw = &json[start..s.i];
            match key.as_str() {
                "architecture" => arch = Some(unquote(raw)?),
                "sample_rate" => sr = Some(raw.to_string()),
                _ => {}
            }
            s.ws();
            match s.next() {
                Some(b',') => continue,
                Some(b'}') => break,
                _ => return Err(format!("malformed JSON at byte {}", s.i)),
            }
        }
    }
    let arch = arch.ok_or("no top-level \"architecture\"")?;
    let sr = match sr.as_deref() {
        None | Some("null") => 48_000,
        Some(v) => {
            let f: f64 = v.parse().map_err(|_| format!("bad sample_rate {v}"))?;
            if !(f >= 1.0 && f <= 1.0e6 && f.fract() == 0.0) {
                return Err(format!("bad sample_rate {v}"));
            }
            f as u32
        }
    };
    if !is_supported_rate(sr) {
        return Err(format!(
            "unsupported sample_rate {sr} (supported: {SUPPORTED_SAMPLE_RATES:?})"
        ));
    }
    Ok((arch, sr))
}

fn unquote(raw: &str) -> Result<String, String> {
    let mut s = Scanner {
        b: raw.as_bytes(),
        i: 0,
    };
    s.string()
}

struct Scanner<'a> {
    b: &'a [u8],
    i: usize,
}

impl Scanner<'_> {
    fn peek(&self) -> Option<u8> {
        self.b.get(self.i).copied()
    }
    fn next(&mut self) -> Option<u8> {
        let c = self.peek();
        self.i += 1;
        c
    }
    fn ws(&mut self) {
        while matches!(self.peek(), Some(b' ' | b'\t' | b'\n' | b'\r')) {
            self.i += 1;
        }
    }
    fn expect(&mut self, c: u8) -> Result<(), String> {
        if self.next() == Some(c) {
            Ok(())
        } else {
            Err(format!("expected '{}' at byte {}", c as char, self.i - 1))
        }
    }
    /// A JSON string; escapes other than `\"` and `\\` are kept verbatim (keys and names here are plain ASCII).
    fn string(&mut self) -> Result<String, String> {
        self.expect(b'"')?;
        let mut out = Vec::new();
        loop {
            match self.next() {
                None => return Err("unterminated string".into()),
                Some(b'"') => break,
                Some(b'\\') => match self.next() {
                    Some(c @ (b'"' | b'\\' | b'/')) => out.push(c),
                    Some(c) => out.extend([b'\\', c]),
                    None => return Err("unterminated string".into()),
                },
                Some(c) => out.push(c),
            }
        }
        String::from_utf8(out).map_err(|e| e.to_string())
    }
    /// Skip one JSON value of any kind.
    fn value(&mut self) -> Result<(), String> {
        match self.peek() {
            Some(b'"') => self.string().map(|_| ()),
            Some(b'{' | b'[') => {
                let mut depth = 0usize;
                loop {
                    match self.peek() {
                        None => return Err("unterminated container".into()),
                        Some(b'"') => {
                            self.string()?;
                            continue;
                        }
                        Some(b'{' | b'[') => depth += 1,
                        Some(b'}' | b']') => {
                            depth -= 1;
                            if depth == 0 {
                                self.i += 1;
                                return Ok(());
                            }
                        }
                        _ => {}
                    }
                    self.i += 1;
                }
            }
            Some(_) => {
                let start = self.i;
                while matches!(self.peek(), Some(c) if !matches!(c, b',' | b'}' | b']' | b' ' | b'\t' | b'\n' | b'\r'))
                {
                    self.i += 1;
                }
                if self.i == start {
                    Err(format!("empty value at byte {start}"))
                } else {
                    Ok(())
                }
            }
            None => Err("unexpected end of JSON".into()),
        }
    }
}
