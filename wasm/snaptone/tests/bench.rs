mod common;
use common::{neutral_params, synthetic_params};
use snaptone::bench::*;
use snaptone::engine::*;
use snaptone::resample::resample;
use snaptone::testsignal::test_di;
use snaptone::vtsi::Vtsi;

/// Nonlinear, non-trivial parameters, stored as a VTSI and parsed back (the CLI path).
fn synthetic_vtsi_params() -> EngineParams {
    let mut v = Vtsi::new_empty();
    synthetic_params().write_to(&mut v).unwrap();
    v.finalize();
    EngineParams::from_vtsi(&Vtsi::parse(v.as_bytes()).unwrap()).unwrap()
}

#[test]
fn fit_gain_recovers_the_simulators_own_gain() {
    // "NAM output" = the simulator itself at +7 dB input gain, delayed by 3 samples:
    // the bench must find that gain, the lag, and a vanishing ESR.
    let p = synthetic_vtsi_params();
    let di = test_di(44_100)[..3 * 44_100].to_vec();
    let mut y = vec![0.0f32; 3];
    y.extend(render(&p, &di, 10f64.powf(7.0 / 20.0)));
    y.truncate(di.len());
    let r = fit_gain(&y, &di, &p);
    assert!((r.gain_db - 7.0).abs() < 0.1, "{r:?}");
    assert_eq!(r.lag, -3, "{r:?}");
    assert!(r.esr < 1e-4, "{r:?}");
}

#[test]
fn compare_identity_model_at_48k() {
    // identity "NAM" at 48 kHz against a transparent device: lag = oversampler delay (≈4.4 samples low,
    // ≈5.4 at 10 kHz), small ESR left by that fractional, frequency-dependent delay (the DI is broadband).
    // A linear chain makes the ESR flat in the gain, so the gain itself is not checked.
    let nam48: Vec<f32> = test_di(48_000).iter().map(|v| 0.5 * v).collect();
    let r = compare(&nam48, 48_000, &neutral_params());
    assert!((4..=5).contains(&r.lag), "{r:?}");
    assert!(r.esr < 0.1, "{r:?}");
    assert!(r.gain_db.is_finite());
}

#[test]
fn compare_resamples_the_model_output() {
    // the same simulator output, handed over at 48 kHz, gives the same gain as at 44.1 kHz
    let p = synthetic_vtsi_params();
    let y44 = render(&p, &test_di(44_100), 10f64.powf(-5.0 / 20.0));
    let y48 = resample(&y44, 44_100, 48_000);
    let r = compare(&y48, 48_000, &p);
    assert!((r.gain_db + 5.0).abs() < 0.2, "{r:?}");
    assert_eq!(r.lag, 0, "{r:?}");
    assert!(r.esr < 1e-3, "{r:?}");
}

#[test]
fn nam_header_reads_top_level_fields() {
    let j = r#"{"version": "0.5.4", "metadata": {"architecture": "fake", "sample_rate": 1},
        "architecture": "SlimmableContainer",
        "config": {"submodels": [{"model": {"architecture": "WaveNet", "sample_rate": 44100}}], "s": "a\"}b"},
        "weights": [1.0, -2e-3, 3],
        "sample_rate": 44100.0}"#;
    assert_eq!(
        nam_header(j).unwrap(),
        ("SlimmableContainer".to_string(), 44_100)
    );
    // missing sample_rate → 48 kHz (NAM default)
    assert_eq!(
        nam_header(r#"{"architecture":"LSTM","config":{},"weights":[]}"#).unwrap(),
        ("LSTM".to_string(), 48_000)
    );
    assert_eq!(
        nam_header(r#"{"architecture":"LSTM","sample_rate":null}"#).unwrap(),
        ("LSTM".to_string(), 48_000)
    );
    assert!(nam_header(r#"{"config":{}}"#).is_err(), "no architecture");
    assert!(nam_header("[1,2]").is_err());
    assert!(nam_header(r#"{"architecture":"LSTM","sample_rate":-5}"#).is_err());
    assert!(
        nam_header(r#"{"architecture":"LSTM","sample_rate":22050}"#).is_err(),
        "unsupported rate"
    );
    assert_eq!(
        nam_header(r#"{"architecture":"LSTM","sample_rate":96000}"#)
            .unwrap()
            .1,
        96_000
    );
    assert!(
        nam_header(r#"{"architecture":"LSTM""#).is_err(),
        "truncated"
    );
}

#[test]
fn format_line_is_tab_separated() {
    let r = BenchResult {
        esr: 0.1234564,
        gain_db: -9.254,
        lag: -2,
    };
    assert_eq!(
        format_line("Bell tolls", "WaveNet", &r),
        "Bell tolls\tWaveNet\t0.123456\t-9.25\t-2"
    );
}
