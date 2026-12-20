//! Bounded parameter vector θ ↔ `EngineParams`. Every θ ∈ ℝ²¹ maps to valid engine parameters
//! (poles inside |z| ≤ 0.9995, positive finite K±, r±); IR B is passed separately.
//!
//! Layout: `[0..4)` BQ_pre, `[4..14)` IR A band gains, `[14..17)` NL, `[17..21)` BQ_post.

use super::minphase::minphase_fir;
use crate::engine::EngineParams;
use std::f64::consts::PI;

#[doc(hidden)]
pub const N_THETA: usize = 21;
/// Band centres of IR A; the 1000 Hz band (index 3) is pinned at 0 dB, the other ten are θ[4..14).
#[doc(hidden)]
pub const BAND_HZ: [f64; 11] = [
    300.0, 450.0, 680.0, 1000.0, 1500.0, 2250.0, 3400.0, 5000.0, 7500.0, 11000.0, 16000.0,
];
const PINNED_BAND: usize = 3;
const POLE_MAX: f64 = 0.9995;
const GAIN_LIMIT_DB: f64 = 24.0;
const IR_A_LEN: usize = 128;
const IR_B_LEN: usize = 1024;
const LN_R_MIN: f64 = -6.907_755_278_982_137; // ln 1e-3
const LN_R_MAX: f64 = 9.210_340_371_976_184; // ln 1e4

fn sigmoid(u: f64) -> f64 {
    1.0 / (1.0 + (-u).exp())
}

/// Soft clamp of `x` into `[lo, hi]` (tanh, smooth, monotone).
fn soft_clamp(x: f64, lo: f64, hi: f64) -> f64 {
    let (c, h) = ((lo + hi) / 2.0, (hi - lo) / 2.0);
    c + h * ((x - c) / h).tanh()
}

/// Inverse of `soft_clamp` for targets strictly inside the range (argument limited to ±0.999).
fn soft_unclamp(y: f64, lo: f64, hi: f64) -> f64 {
    let (c, h) = ((lo + hi) / 2.0, (hi - lo) / 2.0);
    c + h * ((y - c) / h).clamp(-0.999, 0.999).atanh()
}

/// Biquad from u = (zero radius, zero angle, pole radius, pole angle): one conjugate pair each,
/// `(b0, b1, b2, a1, a2)`. With `normalise_hz = Some(f)` the numerator is scaled to |H| = 1 at f
/// (44.1 kHz); with `None`, b0 = 1.
#[doc(hidden)]
pub fn biquad_from(u: &[f64; 4], normalise_hz: Option<f64>) -> [f64; 5] {
    let (rz, az) = (POLE_MAX * sigmoid(u[0]), PI * sigmoid(u[1]));
    let (rp, ap) = (POLE_MAX * sigmoid(u[2]), PI * sigmoid(u[3]));
    let mut c = [
        1.0,
        -2.0 * rz * az.cos(),
        rz * rz,
        -2.0 * rp * ap.cos(),
        rp * rp,
    ];
    if let Some(f) = normalise_hz {
        let w = 2.0 * PI * f / 44_100.0;
        let mag = |a0: f64, a1: f64, a2: f64| {
            let re = a0 + a1 * w.cos() + a2 * (2.0 * w).cos();
            let im = -(a1 * w.sin() + a2 * (2.0 * w).sin());
            re.hypot(im)
        };
        let g = mag(c[0], c[1], c[2]) / mag(1.0, c[3], c[4]);
        if g > 0.0 && g.is_finite() {
            c[0] /= g;
            c[1] /= g;
            c[2] /= g;
        }
    }
    c
}

/// Initial θ: identity filters (zero pair = pole pair), 0 dB bands, symmetric NL with
/// r₊ = r₋ = `drive` (limited to the representable range).
#[doc(hidden)]
pub fn theta_init(drive: f64) -> [f64; N_THETA] {
    let mut t = [0.0; N_THETA];
    let ln_r = soft_unclamp(drive.max(1e-12).ln(), LN_R_MIN, LN_R_MAX);
    t[14] = ln_r;
    t[15] = ln_r;
    t
}

/// d ln r₊/dθ14, d ln r₋/dθ15 and ds/dθ16 (slopes of the soft clamps in [`to_params`]).
pub(crate) fn curve_scales(theta: &[f64; N_THETA]) -> [f64; 3] {
    let h = (LN_R_MAX - LN_R_MIN) / 2.0;
    let c = (LN_R_MAX + LN_R_MIN) / 2.0;
    let sech2 = |t: f64| 1.0 - t.tanh().powi(2);
    let ln4 = 4f64.ln();
    [
        sech2((theta[14] - c) / h),
        sech2((theta[15] - c) / h),
        sech2(theta[16] / ln4),
    ]
}

/// θ → engine parameters; `ir_b` (≤ 1024 taps, extra taps ignored) is zero-padded to 1024.
#[doc(hidden)]
pub fn to_params(theta: &[f64; N_THETA], ir_b: &[f64]) -> EngineParams {
    let pre = biquad_from(&[theta[0], theta[1], theta[2], theta[3]], Some(1000.0));
    let post = biquad_from(&[theta[17], theta[18], theta[19], theta[20]], None);

    let mut gains = [0.0; 11];
    let mut it = theta[4..14].iter();
    for (i, g) in gains.iter_mut().enumerate() {
        if i != PINNED_BAND {
            let v = it.next().copied().unwrap_or(0.0);
            *g = GAIN_LIMIT_DB * (v / GAIN_LIMIT_DB).tanh();
        }
    }
    let ir_a: Vec<f32> = minphase_fir(&gains, IR_A_LEN)
        .iter()
        .map(|&v| v as f32)
        .collect();

    let rp = soft_clamp(theta[14], LN_R_MIN, LN_R_MAX).exp();
    let rn = soft_clamp(theta[15], LN_R_MIN, LN_R_MAX).exp();
    let ln4 = 4f64.ln();
    let s = ln4 * (theta[16] / ln4).tanh();

    let mut b = vec![0.0f32; IR_B_LEN];
    for (d, &v) in b.iter_mut().zip(ir_b) {
        *d = v as f32;
    }
    EngineParams {
        pre_b0: pre[0],
        pre_b1: pre[1],
        pre_b2: pre[2],
        pre_a1: pre[3],
        pre_a2: pre[4],
        post_b0: post[0],
        post_b1: post[1],
        post_b2: post[2],
        post_a1: post[3],
        post_a2: post[4],
        nl_pos_limit: (1.0 / rp) as f32,
        nl_neg_limit: (s.exp() / rn) as f32,
        nl_pos_rate: rp as f32,
        nl_neg_rate: rn as f32,
        ir_a,
        ir_b: b,
    }
}
