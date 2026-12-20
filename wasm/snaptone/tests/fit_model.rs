mod common;

fn naive_convolve(x: &[f64], h: &[f64]) -> Vec<f64> {
    (0..x.len())
        .map(|n| {
            (0..h.len().min(n + 1))
                .map(|k| h[k] * x[n - k])
                .sum::<f64>()
        })
        .collect()
}

#[test]
fn front_then_ir_b_equals_render() {
    let p = common::synthetic_params();
    let x: Vec<f32> = snaptone::testsignal::test_di(44_100)[..44_100].to_vec();
    let xd: Vec<f64> = x.iter().map(|&v| v as f64).collect();
    let z = snaptone::fit::model::front(&p, &xd);
    let hb: Vec<f64> = p.ir_b.iter().map(|&v| v as f64).collect();
    let y = naive_convolve(&z, &hb);
    let r = snaptone::engine::render(&p, &x, 1.0);
    assert_eq!(y.len(), r.len());
    let err = y
        .iter()
        .zip(&r)
        .map(|(a, b)| (a - *b as f64).abs())
        .fold(0.0, f64::max);
    assert!(err < 1e-5, "max abs diff {err}");
}

#[test]
fn front_speed_report() {
    let p = common::synthetic_params();
    let x: Vec<f64> = snaptone::testsignal::test_di(44_100)
        .iter()
        .cycle()
        .take(441_000)
        .map(|&v| v as f64)
        .collect();
    let t = std::time::Instant::now();
    let z = snaptone::fit::model::front(&p, &x);
    let ns = t.elapsed().as_nanos() as f64 / x.len() as f64;
    assert_eq!(z.len(), x.len());
    eprintln!("front: {ns:.1} ns/sample");
}
