mod common;

use snaptone::bench::{self, BenchResult};
use snaptone::engine::EngineParams;
use snaptone::fit::{fit, stimulus, stimulus_len, FitError, FitOutput};
use snaptone::testsignal;
use snaptone::vtsi::Vtsi;

fn run(sr: u32, sys: impl Fn(&[f32], u32) -> Vec<f32>) -> (FitOutput, BenchResult) {
    let out = fit(&sys(&stimulus(sr).unwrap(), sr), sr, &mut |_| {}).unwrap();
    let r = bench::compare(&sys(&testsignal::test_di(sr), sr), sr, &out.params);
    (out, r)
}

fn amp10(x: &[f32], sr: u32) -> Vec<f32> {
    common::synthetic_amp(x, sr, 10.0)
}

#[test]
fn fit_rejects_bad_nam_output() {
    let n = stimulus_len(48_000).unwrap();
    let ok = vec![0.1f32; n];
    assert!(matches!(
        fit(&ok[..n - 1], 48_000, &mut |_| {}),
        Err(FitError::LengthMismatch { .. })
    ));
    assert!(matches!(
        fit(&ok, 22_050, &mut |_| {}),
        Err(FitError::UnsupportedRate(22_050))
    ));
    let mut bad = ok.clone();
    bad[1000] = f32::NAN;
    assert!(matches!(
        fit(&bad, 48_000, &mut |_| {}),
        Err(FitError::NonFinite)
    ));
    bad[1000] = 2e4;
    assert!(matches!(
        fit(&bad, 48_000, &mut |_| {}),
        Err(FitError::OutOfRange)
    ));
    assert!(matches!(
        fit(&vec![0.0; n], 48_000, &mut |_| {}),
        Err(FitError::Silent)
    ));
    assert!(matches!(
        fit(&[], 48_000, &mut |_| {}),
        Err(FitError::LengthMismatch { .. })
    ));
}

#[test]
fn fit_output_is_a_valid_vtsi_roundtrip() {
    let (out, _) = run(48_000, amp10);
    let back = EngineParams::from_vtsi(&Vtsi::parse(out.vtsi.as_bytes()).unwrap()).unwrap();
    assert_eq!(back, out.params);
    assert_eq!((back.ir_a.len(), back.ir_b.len()), (128, 1024));
}

#[test]
fn fit_init_tracks_synthetic_amp() {
    let t0 = std::time::Instant::now();
    let out = fit(
        &amp10(&stimulus(48_000).unwrap(), 48_000),
        48_000,
        &mut |_| {},
    )
    .unwrap();
    let dt = t0.elapsed();
    let r = bench::compare(
        &amp10(&testsignal::test_di(48_000), 48_000),
        48_000,
        &out.params,
    );
    println!(
        "fit@48k: {:.3} s, train ESR {:.4}, bench ESR {:.4} (gain {:.1} dB, lag {})",
        dt.as_secs_f64(),
        out.train_esr,
        r.esr,
        r.gain_db,
        r.lag
    );
    assert!(
        out.train_esr.is_finite() && r.esr < 0.25,
        "{} {r:?}",
        out.train_esr
    ); // tightened in Task 6
}

#[test]
fn fit_is_deterministic() {
    let y = amp10(&stimulus(48_000).unwrap(), 48_000);
    let a = fit(&y, 48_000, &mut |_| {}).unwrap();
    let b = fit(&y, 48_000, &mut |_| {}).unwrap();
    assert_eq!(a.vtsi.as_bytes(), b.vtsi.as_bytes());
}

#[test]
fn fit_progress_is_monotone() {
    let y = amp10(&stimulus(44_100).unwrap(), 44_100);
    let mut seen = Vec::new();
    fit(&y, 44_100, &mut |p| seen.push(p)).unwrap();
    assert!(seen.len() >= 2, "{seen:?}");
    assert!(seen.windows(2).all(|w| w[0] <= w[1]), "{seen:?}");
    assert!(seen.iter().all(|p| (0.0..=1.0).contains(p)), "{seen:?}");
    assert_eq!(*seen.last().unwrap(), 1.0);
}
