//! Fit-side model of the engine chain: everything before IR B, sharing the engine's own code.

use crate::engine::{Biquad, Curve, EngineParams, Oversampler4x};
use crate::fft::FirConvolver;

pub(crate) fn bq_pre(p: &EngineParams) -> Biquad {
    Biquad::new(p.pre_b0, p.pre_b1, p.pre_b2, p.pre_a1, p.pre_a2)
}

pub(crate) fn bq_post(p: &EngineParams) -> Biquad {
    Biquad::new(p.post_b0, p.post_b1, p.post_b2, p.post_a1, p.post_a2)
}

pub(crate) fn ir_a(p: &EngineParams) -> Vec<f64> {
    p.ir_a.iter().map(|&v| v as f64).collect()
}

pub(crate) fn curve(p: &EngineParams) -> Curve {
    Curve {
        kp: p.nl_pos_limit as f64,
        kn: p.nl_neg_limit as f64,
        rp: p.nl_pos_rate as f64,
        rn: p.nl_neg_rate as f64,
    }
}

/// Runs a biquad over `x` from zero state.
pub(crate) fn filter(mut bq: Biquad, x: &[f64]) -> Vec<f64> {
    x.iter().map(|&v| bq.process(v)).collect()
}

/// `z = BQ_post(↓4 f ↑4 (h_A ∗ BQ_pre(x)))`, fresh zero state, input gain 1 (all knobs 50).
/// Output length = `x.len()`. Convolving `z` with IR B gives `engine::render(p, x, 1.0)`.
#[doc(hidden)]
pub fn front(p: &EngineParams, x: &[f64]) -> Vec<f64> {
    let s = filter(bq_pre(p), x);
    let a = FirConvolver::new(&ir_a(p)).apply(&s);
    let c = curve(p);
    let mut os = Oversampler4x::new();
    let mut post = bq_post(p);
    a.iter()
        .map(|&v| post.process(os.process(v, &mut |u| c.apply(u))))
        .collect()
}

/// The intermediate signals of [`front`] (same arithmetic), for the optimiser's Jacobian.
/// `f` and `df` hold the curve value and slope at the 4× points in the oversampler's call order.
pub(crate) struct Trace {
    pub(crate) s: Vec<f64>,
    pub(crate) a: Vec<f64>,
    pub(crate) f: Vec<f64>,
    pub(crate) df: Vec<f64>,
    pub(crate) v: Vec<f64>,
    pub(crate) z: Vec<f64>,
}

pub(crate) fn front_trace(p: &EngineParams, x: &[f64]) -> Trace {
    let s = filter(bq_pre(p), x);
    let a = FirConvolver::new(&ir_a(p)).apply(&s);
    let c = curve(p);
    let mut f = Vec::with_capacity(4 * a.len());
    let mut df = Vec::with_capacity(4 * a.len());
    let mut os = Oversampler4x::new();
    let v: Vec<f64> = a
        .iter()
        .map(|&w| {
            os.process(w, &mut |u| {
                // Curve::apply and its derivative from one expm1.
                let (y, d) = if u > 0.0 {
                    let em = (-c.rp * u).exp_m1();
                    (-c.kp * em, c.kp * c.rp * (1.0 + em))
                } else {
                    let em = (c.rn * u).exp_m1();
                    (c.kn * em, c.kn * c.rn * (1.0 + em))
                };
                f.push(y);
                df.push(d);
                y
            })
        })
        .collect();
    let z = filter(bq_post(p), &v);
    Trace { s, a, f, df, v, z }
}
