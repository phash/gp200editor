mod common;
use common::{neutral_params, synthetic_params};
use snaptone::bench::{compare, BenchResult};
use snaptone::engine::*;
use snaptone::esr::*;
use snaptone::resample::resample;
use snaptone::testsignal::test_di;
use snaptone::vtsi::*;

// ---------- helpers ----------

fn lcg_noise(n: usize, seed: u64, amp: f32) -> Vec<f32> {
    let mut s = seed;
    (0..n)
        .map(|_| {
            s = s
                .wrapping_mul(6364136223846793005)
                .wrapping_add(1442695040888963407);
            ((s >> 11) as f64 / (1u64 << 53) as f64 * 2.0 - 1.0) as f32 * amp
        })
        .collect()
}

fn to_vtsi(p: &EngineParams) -> Vtsi {
    let mut v = Vtsi::new_empty();
    p.write_to(&mut v).unwrap();
    v.finalize();
    v
}

/// Gain and phase of an impulse response at frequency f (Hz, sr 44100).
fn response_at(h: &[f64], f: f64) -> (f64, f64) {
    let w = 2.0 * std::f64::consts::PI * f / 44100.0;
    let (mut re, mut im) = (0.0, 0.0);
    for (n, &v) in h.iter().enumerate() {
        re += v * (w * n as f64).cos();
        im -= v * (w * n as f64).sin();
    }
    ((re * re + im * im).sqrt(), im.atan2(re))
}

fn identity_chain_impulse(n: usize) -> Vec<f64> {
    let mut os = Oversampler4x::new();
    (0..n)
        .map(|i| os.process(if i == 0 { 1.0 } else { 0.0 }, &mut |x| x))
        .collect()
}

fn group_delay(h: &[f64], f: f64) -> f64 {
    let df = 1.0;
    let (_, p1) = response_at(h, f - df);
    let (_, p2) = response_at(h, f + df);
    let mut dp = p2 - p1;
    while dp > std::f64::consts::PI {
        dp -= 2.0 * std::f64::consts::PI;
    }
    while dp < -std::f64::consts::PI {
        dp += 2.0 * std::f64::consts::PI;
    }
    -dp / (2.0 * std::f64::consts::PI * 2.0 * df / 44100.0)
}

// ---------- ESR ----------

#[test]
fn esr_identical_is_zero() {
    let y = lcg_noise(10_000, 1, 0.5);
    assert!(esr(&y, &y) < 1e-12);
}

#[test]
fn esr_scaled_is_zero() {
    let y = lcg_noise(10_000, 2, 0.5);
    let yh: Vec<f32> = y.iter().map(|v| 0.5 * v).collect();
    assert!(esr(&y, &yh) < 1e-12);
}

#[test]
fn esr_uncorrelated_near_one() {
    let y = lcg_noise(100_000, 3, 0.5);
    let yh = lcg_noise(100_000, 4, 0.5);
    let e = esr(&y, &yh);
    assert!((e - 1.0).abs() < 0.02, "esr {e}");
}

#[test]
fn esr_aligned_finds_lag() {
    let y = lcg_noise(20_000, 5, 0.5);
    // y_hat lags behind y by 7 samples: y_hat[n + 7] = 0.3 * y[n]
    let mut yh = vec![0.0f32; 7];
    yh.extend(y.iter().map(|v| 0.3 * v));
    yh.truncate(y.len());
    let (e, lag) = esr_aligned(&y, &yh, 32);
    assert_eq!(lag, 7);
    assert!(e < 1e-10, "esr {e}");
    let (e2, lag2) = esr_aligned(&yh, &y, 32);
    assert_eq!(lag2, -7);
    assert!(e2 < 1e-10, "esr {e2}");
}

#[test]
fn esr_aligned_skips_lags_with_silent_reference() {
    // y = 300 zeros + noise; y_hat = 0.5·y[300..800] → true lag −300. Lags ≥ 200 overlap only
    // the silent head of y and must not win with a degenerate ESR of 0.
    let mut y = vec![0.0f32; 300];
    y.extend(lcg_noise(1000, 6, 0.5));
    let yh: Vec<f32> = y[300..800].iter().map(|v| 0.5 * v).collect();
    let (e, lag) = esr_aligned(&y, &yh, 400);
    assert_eq!(lag, -300);
    assert!(e < 1e-10, "esr {e}");
}

// ---------- params ----------

#[test]
fn params_roundtrip() {
    let p = synthetic_params();
    let v = to_vtsi(&p);
    let q = EngineParams::from_vtsi(&Vtsi::parse(v.as_bytes()).unwrap()).unwrap();
    assert_eq!(p, q);
}

#[test]
fn write_to_uses_standard_layout() {
    let v = to_vtsi(&synthetic_params());
    let b = v.as_bytes();
    let u = |o: usize| u32::from_le_bytes(b[o..o + 4].try_into().unwrap());
    assert_eq!((u(0x78), u(0x7C), u(0x80), u(0x84)), (0, 128, 128, 1024));
    assert_eq!(f64::from_le_bytes(b[0x58..0x60].try_into().unwrap()), -1.93);
    assert_eq!(f32::from_le_bytes(b[0x68..0x6C].try_into().unwrap()), 0.03);
}

#[test]
fn from_vtsi_rejects_non_standard() {
    let base = to_vtsi(&synthetic_params()).as_bytes().to_vec();
    let mutate = |f: &dyn Fn(&mut Vec<u8>)| {
        let mut b = base.clone();
        f(&mut b);
        let crc = crc16_modbus(&b[0x0C..0x1288]);
        b[8..10].copy_from_slice(&crc.to_be_bytes());
        EngineParams::from_vtsi(&Vtsi::parse(&b).unwrap())
    };
    assert!(mutate(&|_| {}).is_ok());
    assert!(mutate(&|b| b[0x12] = 1).is_err(), "reserved_12");
    assert!(mutate(&|b| b[0x13] = 1).is_err(), "reserved_13");
    assert!(
        mutate(&|b| b[0x14..0x18].copy_from_slice(&0x1000u32.to_le_bytes())).is_err(),
        "data_len"
    );
    assert!(
        mutate(&|b| b[0x7C..0x80].copy_from_slice(&0u32.to_le_bytes())).is_err(),
        "ir_a_len 0"
    );
    assert!(
        mutate(&|b| b[0x7C..0x80].copy_from_slice(&129u32.to_le_bytes())).is_err(),
        "ir_a_len 129"
    );
    assert!(
        mutate(&|b| b[0x84..0x88].copy_from_slice(&1025u32.to_le_bytes())).is_err(),
        "ir_b_len 1025"
    );
    assert!(
        mutate(&|b| b[0x80..0x84].copy_from_slice(&129u32.to_le_bytes())).is_err(),
        "ir_b out of block"
    );
    // start + len must not wrap (usize is 32 bit on wasm32)
    let huge = (u32::MAX - 10).to_le_bytes();
    assert!(
        mutate(&|b| b[0x78..0x7C].copy_from_slice(&huge)).is_err(),
        "ir_a_start overflow"
    );
    assert!(
        mutate(&|b| b[0x80..0x84].copy_from_slice(&huge)).is_err(),
        "ir_b_start overflow"
    );
    assert!(
        mutate(&|b| b[0x68..0x6C].copy_from_slice(&f32::NAN.to_le_bytes())).is_err(),
        "nan nl"
    );
    assert!(
        mutate(&|b| b[0x20..0x28].copy_from_slice(&f64::INFINITY.to_le_bytes())).is_err(),
        "inf bq"
    );
    assert!(
        mutate(&|b| b[0x100..0x104].copy_from_slice(&f32::NAN.to_le_bytes())).is_err(),
        "nan ir"
    );
    // wrong used (CRC recomputed over the standard range is then wrong as well)
    let mut b = base.clone();
    b[4..8].copy_from_slice(&0x1000u32.to_le_bytes());
    let crc = crc16_modbus(&b[0x0C..0x1000]);
    b[8..10].copy_from_slice(&crc.to_be_bytes());
    assert!(
        EngineParams::from_vtsi(&Vtsi::parse(&b).unwrap()).is_err(),
        "used"
    );
    // CRC not finalized
    let mut v = Vtsi::new_empty();
    synthetic_params().write_to(&mut v).unwrap();
    assert!(EngineParams::from_vtsi(&v).is_err(), "crc");
}

#[test]
fn write_to_enforces_writer_rules() {
    // roundtrip of a parsed file through write_to
    let v = to_vtsi(&synthetic_params());
    let p = EngineParams::from_vtsi(&v).unwrap();
    let mut w = Vtsi::new_empty();
    p.write_to(&mut w).unwrap();
    w.finalize();
    assert_eq!(w.as_bytes(), v.as_bytes());
    // invalid params → Err, container untouched
    let bad: Vec<Box<dyn Fn(&mut EngineParams)>> = vec![
        Box::new(|p| p.ir_a.clear()),
        Box::new(|p| p.ir_b.clear()),
        Box::new(|p| p.ir_a.resize(129, 0.0)),
        Box::new(|p| p.ir_b.resize(1025, 0.0)),
        Box::new(|p| p.nl_neg_rate = f32::NAN),
        Box::new(|p| p.post_a2 = f64::INFINITY),
        Box::new(|p| p.ir_b[5] = f32::NEG_INFINITY),
    ];
    for (i, f) in bad.iter().enumerate() {
        let mut q = synthetic_params();
        f(&mut q);
        let mut w = Vtsi::new_empty();
        let before = w.as_bytes().to_vec();
        assert!(q.write_to(&mut w).is_err(), "case {i}");
        assert_eq!(w.as_bytes(), &before[..], "case {i} touched the container");
    }
}

#[test]
fn from_vtsi_honours_start_and_len() {
    let mut b = to_vtsi(&synthetic_params()).as_bytes().to_vec();
    // IR A: 64 samples at element 1000 (inside the block), IR B: 100 samples at element 0
    b[0x78..0x7C].copy_from_slice(&1000u32.to_le_bytes());
    b[0x7C..0x80].copy_from_slice(&64u32.to_le_bytes());
    b[0x80..0x84].copy_from_slice(&0u32.to_le_bytes());
    b[0x84..0x88].copy_from_slice(&100u32.to_le_bytes());
    let crc = crc16_modbus(&b[0x0C..0x1288]);
    b[8..10].copy_from_slice(&crc.to_be_bytes());
    let v = Vtsi::parse(&b).unwrap();
    let p = EngineParams::from_vtsi(&v).unwrap();
    let el = |i: usize| f32::from_le_bytes(b[0x88 + 4 * i..0x8C + 4 * i].try_into().unwrap());
    assert_eq!(p.ir_a.len(), 64);
    assert_eq!(p.ir_b.len(), 100);
    assert_eq!(p.ir_a[0], el(1000));
    assert_eq!(p.ir_b[99], el(99));
}

// ---------- oversampler ----------

#[test]
fn oversampler_matches_spec_control_values() {
    let h = identity_chain_impulse(8192);
    let (g0, _) = response_at(&h, 0.0);
    assert!((g0 - 1.0).abs() < 1e-6, "dc gain {g0}");
    for f in [100.0, 1000.0, 5000.0, 10000.0, 15000.0, 20000.0] {
        let (g, _) = response_at(&h, f);
        let db = 20.0 * g.log10();
        assert!(db.abs() < 0.03, "{f} Hz: {db} dB");
    }
    let gd_low = group_delay(&h, 500.0);
    let gd_10k = group_delay(&h, 10000.0);
    assert!((gd_low - 4.4).abs() < 0.15, "group delay 500 Hz {gd_low}");
    assert!((gd_10k - 5.4).abs() < 0.15, "group delay 10 kHz {gd_10k}");
}

#[test]
fn halfband_coefficients_ascending_in_unit_interval() {
    for (n, tbw) in [(7, 0.05), (5, 0.10), (4, 0.12), (6, 0.06)] {
        let c = halfband_coefs(n, tbw);
        assert_eq!(c.len(), n);
        assert!(c.windows(2).all(|w| w[0] < w[1]), "{c:?}");
        assert!(c.iter().all(|&a| a > 0.0 && a < 1.0), "{c:?}");
        assert!(c.iter().all(|&a| a == a as f32 as f64), "f32-rounded");
    }
}

// ---------- render ----------

#[test]
fn neutral_params_pass_signal() {
    let p = neutral_params();
    // |x| <= 1e-3 (spec §7.1), band-limited to stay well inside the oversampler passband
    let raw = lcg_noise(44_100, 7, 1.0);
    let mut x = vec![0.0f32; raw.len()];
    let mut s = 0.0f32;
    for (i, &v) in raw.iter().enumerate() {
        s += 0.2 * (v - s);
        x[i] = s;
    }
    let peak = x.iter().fold(0.0f32, |m, v| m.max(v.abs()));
    for v in x.iter_mut() {
        *v *= 1e-3 / peak;
    }
    let y = render(&p, &x, 1.0);
    assert_eq!(y.len(), x.len());

    // (a) spec §7.1: against the same oversampling chain with f(x) = x
    let mut os = Oversampler4x::new();
    let reference: Vec<f32> = x
        .iter()
        .map(|&v| os.process(v as f64, &mut |u| u) as f32)
        .collect();
    let e = esr(&reference, &y);
    assert!(e < 1e-6, "esr vs identity chain {e}");

    // (b) against the raw input, integer-aligned. The oversampler delay is ≈4.4 samples below
    // 1 kHz and ≈5.4 at 10 kHz (§4.6), so an integer alignment leaves a fractional delay
    // (≈0.4 samples → ESR ≈ (2π·f·0.4/44100)² per partial) and 1e-6 is unreachable this way;
    // use low partials (≤ 660 Hz) where the delay is ≈4.4: lag 4, ESR below 5e-3.
    let x2: Vec<f32> = (0..44_100)
        .map(|n| {
            let t = n as f64 / 44_100.0;
            let s: f64 = [110.0, 220.0, 330.0, 440.0, 660.0]
                .iter()
                .map(|f| (2.0 * std::f64::consts::PI * f * t + f / 100.0).sin())
                .sum();
            (2e-4 * s) as f32
        })
        .collect();
    let y2 = render(&p, &x2, 1.0);
    let (ea, lag) = esr_aligned(&x2, &y2, 16);
    eprintln!(
        "neutral: esr vs identity chain {e:.3e}, integer-aligned vs input {ea:.3e} at lag {lag}"
    );
    assert_eq!(lag, 4);
    assert!(ea < 5e-3, "aligned esr vs input {ea}");
}

fn direct_conv(x: &[f64], h: &[f32]) -> Vec<f64> {
    (0..x.len())
        .map(|n| {
            (0..h.len().min(n + 1))
                .map(|k| h[k] as f64 * x[n - k])
                .sum()
        })
        .collect()
}

#[test]
fn ir_convolution_matches_direct_formula() {
    // quasi-linear curve, so the chain is LTI: y = h_B ∗ OS(h_A ∗ x) (§4.4, §4.7)
    let mut p = neutral_params();
    p.ir_a = (0..100)
        .map(|i| ((i as f32) * 0.7).sin() * 0.9f32.powi(i))
        .collect();
    p.ir_b = (0..700)
        .map(|i| ((i as f32) * 0.05).cos() * 0.995f32.powi(i))
        .collect();
    let x = lcg_noise(5000, 21, 1e-4);
    let y = render(&p, &x, 1.0);
    let xa = direct_conv(&x.iter().map(|&v| v as f64).collect::<Vec<_>>(), &p.ir_a);
    let mut os = Oversampler4x::new();
    let b: Vec<f64> = xa.iter().map(|&v| os.process(v, &mut |u| u)).collect();
    let expect: Vec<f32> = direct_conv(&b, &p.ir_b).iter().map(|&v| v as f32).collect();
    let e = esr(&expect, &y);
    assert!(e < 1e-6, "esr {e}");
}

#[test]
fn render_is_causal_and_level_sensitive() {
    let p = synthetic_params();
    let x = lcg_noise(4096, 9, 0.2);
    let y1 = render(&p, &x, 1.0);
    let y10 = render(&p, &x, 10.0);
    assert!(y1.iter().all(|v| v.is_finite()));
    // nonlinear: 10x input is not 10x output
    let lin: Vec<f32> = y1.iter().map(|v| v * 10.0).collect();
    assert!(esr(&lin, &y10) > 1e-3);
    // causal: changing the tail does not change the head
    let mut x2 = x.clone();
    for v in x2[3000..].iter_mut() {
        *v = 0.0;
    }
    let y2 = render(&p, &x2, 1.0);
    assert_eq!(&y1[..3000], &y2[..3000]);
}

#[test]
fn controls_default_is_render_and_mix_zero_is_dry() {
    let p = synthetic_params();
    let x = lcg_noise(3000, 11, 0.2);
    assert_eq!(
        render(&p, &x, 1.0),
        render_with_controls(&p, &Controls::default(), &x, 1.0)
    );
    let dry = render_with_controls(
        &p,
        &Controls {
            mix: 0,
            ..Controls::default()
        },
        &x,
        0.5,
    );
    for (d, v) in dry.iter().zip(&x) {
        assert!((d - 0.5 * v).abs() < 1e-7);
    }
    // Volume 0 = −24 dB on the effect signal
    let quiet = render_with_controls(
        &p,
        &Controls {
            volume: 0,
            ..Controls::default()
        },
        &x,
        1.0,
    );
    let loud = render(&p, &x, 1.0);
    let r = 10f64.powf(-1.2);
    for (q, l) in quiet.iter().zip(&loud) {
        assert!((*q as f64 - r * *l as f64).abs() < 1e-6);
    }
    // EQ away from neutral changes the signal
    let bassy = render_with_controls(
        &p,
        &Controls {
            bass: 100,
            ..Controls::default()
        },
        &x,
        1.0,
    );
    assert!(esr(&loud, &bassy) > 1e-6);
}

#[test]
fn empty_ir_gives_silence() {
    let mut p = synthetic_params();
    p.ir_b.clear();
    let y = render(&p, &lcg_noise(500, 12, 0.2), 1.0);
    assert!(y.iter().all(|&v| v == 0.0));
}

// ---------- resample ----------

#[test]
fn resample_sine_48k_to_44k1() {
    let f = 1000.0;
    let x: Vec<f32> = (0..48_000)
        .map(|n| (0.5 * (2.0 * std::f64::consts::PI * f * n as f64 / 48_000.0).sin()) as f32)
        .collect();
    let y = resample(&x, 48_000, 44_100);
    assert_eq!(y.len(), 44_100);
    // middle part (away from edges): compare to the ideal sine at 44.1 kHz (amplitude, frequency, zero latency)
    let mid = 2000..42_100;
    let ideal: Vec<f32> = mid
        .clone()
        .map(|n| (0.5 * (2.0 * std::f64::consts::PI * f * n as f64 / 44_100.0).sin()) as f32)
        .collect();
    let got = &y[mid];
    let e = esr(&ideal, got);
    assert!(e < 1e-6, "esr {e}");
    let rms =
        |v: &[f32]| (v.iter().map(|a| (*a as f64).powi(2)).sum::<f64>() / v.len() as f64).sqrt();
    let db = 20.0 * (rms(got) / rms(&ideal)).log10();
    assert!(db.abs() < 0.1, "amplitude {db} dB");
}

fn sine(f: f64, sr: f64, n: usize) -> Vec<f32> {
    (0..n)
        .map(|i| (0.5 * (2.0 * std::f64::consts::PI * f * i as f64 / sr).sin()) as f32)
        .collect()
}

#[test]
fn resample_passband_19k_and_alias_rejection_23k() {
    let rms =
        |v: &[f32]| (v.iter().map(|a| (*a as f64).powi(2)).sum::<f64>() / v.len() as f64).sqrt();
    let mid = 2000..42_100;
    // 19 kHz stays (passband edge ≈ 20.07 kHz)
    let y = resample(&sine(19_000.0, 48_000.0, 48_000), 48_000, 44_100);
    let ideal = sine(19_000.0, 44_100.0, 44_100);
    let db = 20.0 * (rms(&y[mid.clone()]) / rms(&ideal[mid.clone()])).log10();
    assert!(db.abs() < 0.01, "19 kHz gain {db} dB");
    // 23 kHz (above the 22.05 kHz output Nyquist) must not alias into the output
    let y = resample(&sine(23_000.0, 48_000.0, 48_000), 48_000, 44_100);
    let db = 20.0 * (rms(&y[mid]) / (0.5 / 2f64.sqrt())).log10();
    assert!(db < -100.0, "23 kHz alias {db} dB");
}

#[test]
fn resample_same_rate_is_identity() {
    let x = lcg_noise(1000, 13, 0.3);
    assert_eq!(resample(&x, 44_100, 44_100), x);
}

#[test]
#[should_panic(expected = "unsupported sample rate")]
fn resample_rejects_unsupported_rate() {
    resample(&[0.0; 16], 48_000, 1);
}

// ---------- test DI ----------

#[test]
#[should_panic(expected = "unsupported sample rate")]
fn test_di_rejects_unsupported_rate() {
    test_di(u32::MAX);
}

#[test]
fn test_di_is_deterministic_and_bounded() {
    for sr in [44_100u32, 48_000] {
        let a = test_di(sr);
        let b = test_di(sr);
        assert_eq!(a.len(), 20 * sr as usize);
        assert_eq!(a, b);
        let peak = a.iter().fold(0.0f32, |m, v| m.max(v.abs()));
        assert!(peak <= 0.2512 && peak > 0.1, "peak {peak}");
        // not silent for long stretches: every second carries signal
        for s in 0..20 {
            let seg = &a[s * sr as usize..(s + 1) * sr as usize];
            let rms =
                (seg.iter().map(|v| (*v as f64).powi(2)).sum::<f64>() / seg.len() as f64).sqrt();
            assert!(rms > 1e-3, "second {s} rms {rms}");
        }
    }
    // same musical content at both rates
    let r = resample(&test_di(48_000), 48_000, 44_100);
    assert!(esr(&test_di(44_100), &r) < 1e-9);
}

// ---------- private: Valeton VTSI vs NAM ----------

#[test]
fn valeton_vtsi_tracks_nam() {
    let (Ok(root), Ok(nam_render)) = (
        std::env::var("SNAPTONE_PRIVATE"),
        std::env::var("NAM_RENDER"),
    ) else {
        eprintln!("valeton_vtsi_tracks_nam: skipped (SNAPTONE_PRIVATE / NAM_RENDER not set)");
        return;
    };
    // private, uniquely named dir; removed when `tmp_dir` drops
    let tmp_dir = tempfile::Builder::new()
        .prefix("snaptone-t6-")
        .tempdir()
        .unwrap();
    let tmp = tmp_dir.path();
    let di48 = test_di(48_000);
    let inp = tmp.join("di48.f32");
    let outp = tmp.join("nam48.f32");
    std::fs::write(
        &inp,
        di48.iter()
            .flat_map(|v| v.to_le_bytes())
            .collect::<Vec<u8>>(),
    )
    .unwrap();
    let st = std::process::Command::new(&nam_render)
        .arg(format!("{root}/samples/nam/Metallica 84 Bell tolls.nam"))
        .arg(&inp)
        .arg(&outp)
        .status()
        .unwrap();
    assert!(st.success(), "nam-render failed");
    let raw = std::fs::read(&outp).unwrap();
    drop(tmp_dir);
    let nam48: Vec<f32> = raw
        .chunks_exact(4)
        .map(|c| f32::from_le_bytes(c.try_into().unwrap()))
        .collect();

    let v = Vtsi::parse(
        &std::fs::read(format!("{root}/samples/vtsi/metallica_84_bell_tolls.vtsi")).unwrap(),
    )
    .unwrap();
    let p = EngineParams::from_vtsi(&v).unwrap();
    let BenchResult {
        esr: e,
        gain_db: g_db,
        lag,
    } = compare(&nam48, 48_000, &p);
    eprintln!("valeton_vtsi_tracks_nam: g = {g_db:+.2} dB, lag = {lag}, esr = {e:.4}");
    // Controller ruling (Task 6 review): the plan's 0.1 limit was unfounded — the measured 0.383
    // (g ≈ −9.3 dB, lag 0) was confirmed by an independent reimplementation of the spec model.
    // This is only a sanity bound; the real yardstick is the Task-7 baseline (Valeton ESR per pair).
    assert!(e < 0.5, "esr {e} at g = {g_db:+.2} dB, lag {lag}");
}
