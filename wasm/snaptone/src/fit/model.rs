//! Fit-side model of the engine chain: everything before IR B, sharing the engine's own code.

use crate::engine::{halfband_coefs, Biquad, Curve, EngineParams, Oversampler4x, OS_DESIGN};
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
    /// Curve input at the 4× points.
    pub(crate) u: Vec<f64>,
    pub(crate) v: Vec<f64>,
    pub(crate) z: Vec<f64>,
}

pub(crate) fn front_trace(p: &EngineParams, x: &[f64]) -> Trace {
    let s = filter(bq_pre(p), x);
    let a = FirConvolver::new(&ir_a(p)).apply(&s);
    let c = curve(p);
    let mut f = Vec::with_capacity(4 * a.len());
    let mut df = Vec::with_capacity(4 * a.len());
    let mut us = Vec::with_capacity(4 * a.len());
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
                us.push(u);
                y
            })
        })
        .collect();
    let z = filter(bq_post(p), &v);
    Trace {
        s,
        a,
        f,
        df,
        u: us,
        v,
        z,
    }
}

/// `L` copies of the oversampler run in lockstep (one per lane) around a linear, time-varying
/// gain `g[k]` that is the same for all lanes: the linearised curve of the optimiser's Jacobian.
/// Per lane it is the same arithmetic as [`Oversampler4x`] (polyphase allpass paths of
/// `halfband_coefs`); the lanes only let independent columns share one pass.
pub(crate) struct LaneOversampler<const L: usize> {
    // up1, up2, down1, down2; each (path 0, path 1)
    stages: [[LaneChain<L>; 2]; 4],
    p1_prev: [[f64; L]; 2],
}

struct LaneChain<const L: usize> {
    a: Vec<f64>,
    s: Vec<[f64; L]>,
}

impl<const L: usize> LaneChain<L> {
    fn new(a: Vec<f64>) -> Self {
        let s = vec![[0.0; L]; a.len()];
        LaneChain { a, s }
    }
    #[inline(always)]
    fn process(&mut self, mut x: [f64; L]) -> [f64; L] {
        for (&a, s) in self.a.iter().zip(self.s.iter_mut()) {
            for l in 0..L {
                let y = a * x[l] + s[l];
                s[l] = x[l] - a * y;
                x[l] = y;
            }
        }
        x
    }
}

impl<const L: usize> LaneOversampler<L> {
    pub(crate) fn new() -> Self {
        let stages = OS_DESIGN.map(|(n, tbw)| {
            let c = halfband_coefs(n, tbw);
            [
                LaneChain::new(c.iter().step_by(2).copied().collect()),
                LaneChain::new(c.iter().skip(1).step_by(2).copied().collect()),
            ]
        });
        LaneOversampler {
            stages,
            p1_prev: [[0.0; L]; 2],
        }
    }

    /// One 44.1 kHz sample per lane in; `g` holds the four gains of this sample's 4× points
    /// (in [`Oversampler4x::process`] call order).
    #[inline(always)]
    pub(crate) fn process(&mut self, x: [f64; L], g: &[f64]) -> [f64; L] {
        let [up1, up2, ..] = &mut self.stages;
        let u0 = up1[0].process(x);
        let u1 = up1[1].process(x);
        let mul = |v: [f64; L], k: f64| v.map(|e| e * k);
        let v0 = mul(up2[0].process(u0), g[0]);
        let v1 = mul(up2[1].process(u0), g[1]);
        let v2 = mul(up2[0].process(u1), g[2]);
        let v3 = mul(up2[1].process(u1), g[3]);
        self.down([v0, v1, v2, v3])
    }

    /// Down path only: the four 4× values of one sample per lane in, one 44.1 kHz sample out.
    #[inline(always)]
    pub(crate) fn down(&mut self, [v0, v1, v2, v3]: [[f64; L]; 4]) -> [f64; L] {
        let [_, _, down1, down2] = &mut self.stages;
        let down = |st: &mut [LaneChain<L>; 2], prev: &mut [f64; L], e: [f64; L], o: [f64; L]| {
            let p0 = st[0].process(e);
            let mut y = [0.0; L];
            for l in 0..L {
                y[l] = 0.5 * (p0[l] + prev[l]);
            }
            *prev = st[1].process(o);
            y
        };
        let [pa, pb] = &mut self.p1_prev;
        let w0 = down(down1, pa, v0, v1);
        let w1 = down(down1, pa, v2, v3);
        down(down2, pb, w0, w1)
    }
}
