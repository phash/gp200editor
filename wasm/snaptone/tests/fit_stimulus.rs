use snaptone::fit::{stimulus, stimulus_len, FitError};
use snaptone::testsignal::test_di;

#[test]
fn stimulus_is_deterministic_and_sized() {
    for sr in [44_100, 48_000, 96_000] {
        let a = stimulus(sr).unwrap();
        assert_eq!(a.len(), 8 * sr as usize);
        assert_eq!(stimulus_len(sr).unwrap(), a.len());
        assert_eq!(a, stimulus(sr).unwrap());
        let peak = a.iter().fold(0f32, |m, v| m.max(v.abs()));
        assert!(peak <= 0.708 && peak > 0.4, "{sr}: {peak}");
        assert!(a.iter().all(|v| v.is_finite()));
    }
}

#[test]
fn stimulus_rejects_other_rates() {
    assert!(matches!(
        stimulus(22_050),
        Err(FitError::UnsupportedRate(22_050))
    ));
    assert!(matches!(
        stimulus_len(22_050),
        Err(FitError::UnsupportedRate(22_050))
    ));
}

/// In-place iterative radix-2 FFT.
fn fft(re: &mut [f64], im: &mut [f64]) {
    let n = re.len();
    let mut j = 0;
    for i in 1..n {
        let mut bit = n >> 1;
        while j & bit != 0 {
            j ^= bit;
            bit >>= 1;
        }
        j |= bit;
        if i < j {
            re.swap(i, j);
            im.swap(i, j);
        }
    }
    let mut len = 2;
    while len <= n {
        let ang = -2.0 * std::f64::consts::PI / len as f64;
        for start in (0..n).step_by(len) {
            for k in 0..len / 2 {
                let (s, c) = (ang * k as f64).sin_cos();
                let (a, b) = (start + k, start + k + len / 2);
                let (tr, ti) = (re[b] * c - im[b] * s, re[b] * s + im[b] * c);
                re[b] = re[a] - tr;
                im[b] = im[a] - ti;
                re[a] += tr;
                im[a] += ti;
            }
        }
        len <<= 1;
    }
}

#[test]
fn stimulus_is_band_limited_at_96k() {
    let x = stimulus(96_000).unwrap();
    let n = x.len().next_power_of_two();
    let mut re: Vec<f64> = x.iter().map(|&v| v as f64).collect();
    re.resize(n, 0.0);
    let mut im = vec![0.0; n];
    fft(&mut re, &mut im);
    let power = |k: usize| re[k] * re[k] + im[k] * im[k];
    let total: f64 = (0..=n / 2).map(power).sum();
    let first = (20_500.0 / 96_000.0 * n as f64).ceil() as usize;
    let above: f64 = (first..=n / 2).map(power).sum();
    assert!(above < 1e-6 * total, "above/total = {}", above / total);
}

#[test]
fn stimulus_spans_levels() {
    let sr = 48_000usize;
    let x = stimulus(sr as u32).unwrap();
    let rms: Vec<f64> = x
        .chunks_exact(sr / 20)
        .map(|w| (w.iter().map(|&v| (v as f64).powi(2)).sum::<f64>() / w.len() as f64).sqrt())
        .collect();
    let loud = rms.iter().cloned().fold(0.0, f64::max);
    let quiet = rms
        .iter()
        .cloned()
        .filter(|&r| r > 1e-4) // not silence (above -80 dBFS)
        .fold(f64::MAX, f64::min);
    let span_db = 20.0 * (loud / quiet).log10();
    assert!(span_db >= 40.0, "span {span_db} dB");
}

#[test]
fn stimulus_is_not_the_test_di() {
    let a = stimulus(48_000).unwrap();
    let b = test_di(48_000);
    let n = a.len() - 1000;
    let ea: f64 = a[1000..1000 + n].iter().map(|&v| (v as f64).powi(2)).sum();
    for lag in -1000i64..=1000 {
        let (mut dot, mut eb) = (0.0f64, 0.0f64);
        for i in 0..n {
            let ai = a[1000 + i] as f64;
            let bi = b[(1000 + i as i64 + lag) as usize] as f64;
            dot += ai * bi;
            eb += bi * bi;
        }
        let c = dot / (ea * eb).sqrt();
        assert!(c.abs() < 0.05, "lag {lag}: {c}");
    }
}

#[test]
fn sweeps_reach_19_khz() {
    // The sweeps are synchronized (L = 0.15 s) and last L·ln(19000/20) s each; the section of
    // 3.3 s starts at 0.1 s and the silences after each sweep share the remainder equally.
    // Zero crossings in the last 14..2 ms of the third sweep give its frequency there.
    let sr = 48_000usize;
    let x = stimulus(48_000).unwrap();
    let n = (0.15 * (19_000.0f64 / 20.0).ln() * sr as f64).round() as usize;
    let gap = (3.3 * sr as f64).round() as usize / 3 - n;
    let end = (0.1 * sr as f64) as usize + 3 * n + 2 * gap;
    let win = &x[end - 14 * sr / 1000..end - 2 * sr / 1000];
    assert!(win.iter().any(|v| v.abs() > 1e-6), "no signal at sweep end");
    let crossings = win.windows(2).filter(|p| p[0] * p[1] < 0.0).count();
    let hz = crossings as f64 / 2.0 / (win.len() as f64 / sr as f64);
    assert!((16_500.0..19_500.0).contains(&hz), "end frequency {hz}");
}
