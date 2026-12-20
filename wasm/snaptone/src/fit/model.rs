//! Fit-side model of the engine chain: everything before IR B, sharing the engine's own code.

use crate::engine::{Biquad, Curve, EngineParams, Oversampler4x};
use crate::fft::FirConvolver;

/// `z = BQ_post(↓4 f ↑4 (h_A ∗ BQ_pre(x)))`, fresh zero state, input gain 1 (all knobs 50).
/// Output length = `x.len()`. Convolving `z` with IR B gives `engine::render(p, x, 1.0)`.
#[doc(hidden)]
pub fn front(p: &EngineParams, x: &[f64]) -> Vec<f64> {
    let mut bq_pre = Biquad::new(p.pre_b0, p.pre_b1, p.pre_b2, p.pre_a1, p.pre_a2);
    let s: Vec<f64> = x.iter().map(|&v| bq_pre.process(v)).collect();
    let ir_a: Vec<f64> = p.ir_a.iter().map(|&v| v as f64).collect();
    let a = FirConvolver::new(&ir_a).apply(&s);
    let curve = Curve {
        kp: p.nl_pos_limit as f64,
        kn: p.nl_neg_limit as f64,
        rp: p.nl_pos_rate as f64,
        rn: p.nl_neg_rate as f64,
    };
    let mut os = Oversampler4x::new();
    let mut bq_post = Biquad::new(p.post_b0, p.post_b1, p.post_b2, p.post_a1, p.post_a2);
    a.iter()
        .map(|&v| bq_post.process(os.process(v, &mut |u| curve.apply(u))))
        .collect()
}
