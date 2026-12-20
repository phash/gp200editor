//! Parameter sets shared by the integration tests.
use snaptone::engine::EngineParams;

#[allow(dead_code)]
pub fn neutral_params() -> EngineParams {
    let k = 1.0e4f32;
    let mut ir_a = vec![0.0f32; 128];
    ir_a[0] = 1.0;
    let mut ir_b = vec![0.0f32; 1024];
    ir_b[0] = 1.0;
    EngineParams {
        pre_b0: 1.0,
        pre_b1: 0.0,
        pre_b2: 0.0,
        pre_a1: 0.0,
        pre_a2: 0.0,
        post_b0: 1.0,
        post_b1: 0.0,
        post_b2: 0.0,
        post_a1: 0.0,
        post_a2: 0.0,
        nl_pos_limit: k,
        nl_neg_limit: k,
        nl_pos_rate: 1.0 / k,
        nl_neg_rate: 1.0 / k,
        ir_a,
        ir_b,
    }
}

#[allow(dead_code)]
pub fn synthetic_params() -> EngineParams {
    let ir_a: Vec<f32> = (0..128)
        .map(|i| ((i as f32) * 0.37).sin() / (1.0 + i as f32))
        .collect();
    let ir_b: Vec<f32> = (0..1024)
        .map(|i| ((i as f32) * 0.11).cos() * (-(i as f32) / 200.0).exp())
        .collect();
    EngineParams {
        pre_b0: 0.9,
        pre_b1: -0.1,
        pre_b2: 0.05,
        pre_a1: -0.5,
        pre_a2: 0.06,
        // invented values: 2nd-order high-pass, complex poles with |p| = sqrt(0.935) < 1
        post_b0: 0.97,
        post_b1: -1.94,
        post_b2: 0.97,
        post_a1: -1.93,
        post_a2: 0.935,
        nl_pos_limit: 0.03,
        nl_neg_limit: 0.025,
        nl_pos_rate: 1.6,
        nl_neg_rate: 2.2,
        ir_a,
        ir_b,
    }
}

/// RBJ-cookbook biquad (Bristow-Johnson, "Cookbook formulae for audio EQ biquad filter
/// coefficients"), normalised to a0 = 1, applied in direct form I.
struct Rbj {
    c: [f64; 5],
    s: [f64; 4],
}

impl Rbj {
    fn new(b: [f64; 3], a: [f64; 3]) -> Rbj {
        Rbj {
            c: [
                b[0] / a[0],
                b[1] / a[0],
                b[2] / a[0],
                a[1] / a[0],
                a[2] / a[0],
            ],
            s: [0.0; 4],
        }
    }
    fn w(f: f64, sr: u32, q: f64) -> (f64, f64) {
        let w0 = 2.0 * std::f64::consts::PI * f / sr as f64;
        (w0.cos(), w0.sin() / (2.0 * q))
    }
    fn highpass(f: f64, q: f64, sr: u32) -> Rbj {
        let (c, al) = Rbj::w(f, sr, q);
        Rbj::new(
            [(1.0 + c) / 2.0, -(1.0 + c), (1.0 + c) / 2.0],
            [1.0 + al, -2.0 * c, 1.0 - al],
        )
    }
    fn lowpass(f: f64, q: f64, sr: u32) -> Rbj {
        let (c, al) = Rbj::w(f, sr, q);
        Rbj::new(
            [(1.0 - c) / 2.0, 1.0 - c, (1.0 - c) / 2.0],
            [1.0 + al, -2.0 * c, 1.0 - al],
        )
    }
    fn peaking(f: f64, db: f64, q: f64, sr: u32) -> Rbj {
        let (c, al) = Rbj::w(f, sr, q);
        let a = 10f64.powf(db / 40.0);
        Rbj::new(
            [1.0 + al * a, -2.0 * c, 1.0 - al * a],
            [1.0 + al / a, -2.0 * c, 1.0 - al / a],
        )
    }
    fn process(&mut self, x: f64) -> f64 {
        let [b0, b1, b2, a1, a2] = self.c;
        let y = b0 * x + b1 * self.s[0] + b2 * self.s[1] - a1 * self.s[2] - a2 * self.s[3];
        self.s = [x, self.s[0], y, self.s[2]];
        y
    }
}

/// Generic amp-like test system designed at `sr` (deliberately outside the engine's model class):
/// HP 120 Hz → peak 800 Hz +9 dB → asymmetric tanh → LP 5 kHz → peak 110 Hz +6 dB → ×0.5.
#[allow(dead_code)]
pub fn synthetic_amp(x: &[f32], sr: u32, drive: f64) -> Vec<f32> {
    let mut hp = Rbj::highpass(120.0, 0.7, sr);
    let mut mid = Rbj::peaking(800.0, 9.0, 0.8, sr);
    let mut lp = Rbj::lowpass(5000.0, 0.7, sr);
    let mut low = Rbj::peaking(110.0, 6.0, 2.0, sr);
    let b0: f64 = std::env::var("BIAS")
        .ok()
        .and_then(|v| v.parse().ok())
        .unwrap_or(0.1);
    let nopre = std::env::var("NOPRE").is_ok();
    let bias = (b0 * drive).tanh();
    x.iter()
        .map(|&v| {
            let u = if nopre {
                v as f64
            } else {
                mid.process(hp.process(v as f64))
            };
            let s = (drive * (u + b0)).tanh() - bias;
            (0.5 * low.process(lp.process(s))) as f32
        })
        .collect()
}

/// Pure RBJ peaking EQ (linear test system) designed at `sr`.
#[allow(dead_code)]
pub fn rbj_peaking(x: &[f32], sr: u32, f: f64, db: f64, q: f64) -> Vec<f32> {
    let mut eq = Rbj::peaking(f, db, q, sr);
    x.iter().map(|&v| eq.process(v as f64) as f32).collect()
}
