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
