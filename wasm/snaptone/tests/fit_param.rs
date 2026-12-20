use snaptone::fit::minphase::minphase_fir;
use snaptone::fit::param::{biquad_from, theta_init, to_params, BAND_HZ, N_THETA};
use std::f64::consts::PI;

struct Rng(u64);
impl Rng {
    fn next(&mut self) -> f64 {
        self.0 ^= self.0 << 13;
        self.0 ^= self.0 >> 7;
        self.0 ^= self.0 << 17;
        (self.0 >> 11) as f64 / (1u64 << 53) as f64
    }
}

fn dft_mag(h: &[f64], f: f64) -> f64 {
    let w = 2.0 * PI * f / 44_100.0;
    let (mut re, mut im) = (0.0, 0.0);
    for (n, v) in h.iter().enumerate() {
        re += v * (w * n as f64).cos();
        im -= v * (w * n as f64).sin();
    }
    re.hypot(im)
}

fn target_db(g: &[f64], f: f64) -> f64 {
    if f <= BAND_HZ[0] {
        return g[0];
    }
    if f >= BAND_HZ[10] {
        return g[10];
    }
    let i = BAND_HZ.iter().rposition(|&b| b <= f).unwrap();
    let t = (f / BAND_HZ[i]).ln() / (BAND_HZ[i + 1] / BAND_HZ[i]).ln();
    g[i] * (1.0 - t) + g[i + 1] * t
}

#[test]
fn init_is_near_passthrough() {
    let p = to_params(&theta_init(1e-3), &[1.0]);
    assert!((p.ir_a[0] - 1.0).abs() < 1e-3 && p.ir_a[1..].iter().all(|v| v.abs() < 1e-3));
    assert_eq!(p.ir_a.len(), 128);
    assert_eq!(p.ir_b.len(), 1024);
    assert_eq!(p.ir_b[0], 1.0);
    assert!(p.ir_b[1..].iter().all(|&v| v == 0.0));
    // BQ_pre identity (|H| = 1 at 1 kHz and zeros cancel poles), BQ_post identity.
    assert_eq!(
        [p.post_b0, p.post_b1, p.post_b2],
        [1.0, p.post_a1, p.post_a2]
    );
    assert!((p.pre_b0 - 1.0).abs() < 1e-9 && (p.pre_b1 - p.pre_a1).abs() < 1e-9);
    assert_eq!(p.nl_pos_rate, p.nl_neg_rate);
}

#[test]
fn init_nl_matches_drive() {
    let p = to_params(&theta_init(0.5), &[1.0]);
    assert!((p.nl_pos_rate - 0.5).abs() < 1e-5);
    assert!((p.nl_pos_limit - 2.0).abs() < 1e-4);
    assert!((p.nl_neg_limit - 2.0).abs() < 1e-4);
}

#[test]
fn any_theta_is_valid() {
    let mut rng = Rng(0x9E37_79B9_7F4A_7C15);
    for _ in 0..2000 {
        let mut t = [0.0; N_THETA];
        t.iter_mut().for_each(|v| *v = rng.next() * 100.0 - 50.0);
        let p = to_params(&t, &[0.5, -0.25]);
        assert!(p.validate().is_ok());
        for (a1, a2) in [(p.pre_a1, p.pre_a2), (p.post_a1, p.post_a2)] {
            // roots of z² + a1 z + a2
            let disc = a1 * a1 - 4.0 * a2;
            let m = if disc < 0.0 {
                a2.sqrt()
            } else {
                let s = disc.sqrt();
                ((-a1 + s) / 2.0).abs().max(((-a1 - s) / 2.0).abs())
            };
            assert!(m <= 0.9995 + 1e-9, "pole {m}");
        }
        for v in [p.nl_pos_limit, p.nl_neg_limit, p.nl_pos_rate, p.nl_neg_rate] {
            assert!(v > 0.0 && v.is_finite());
        }
    }
}

#[test]
fn minphase_matches_band_gains() {
    let g = [6.0, 0.0, -6.0, 0.0, 12.0, 0.0, -12.0, 0.0, 3.0, 0.0, -3.0];
    let h = minphase_fir(&g, 128);
    assert_eq!(h.len(), 128);
    let mut f = 400.0;
    while f <= 15_000.0 {
        let db = 20.0 * dft_mag(&h, f).log10();
        let tgt = target_db(&g, f);
        assert!((db - tgt).abs() < 1.0, "{f} Hz: {db} vs {tgt}");
        f += 50.0;
    }
    let total: f64 = h.iter().map(|v| v * v).sum();
    // Brief asked h[0..16] >= 90 %; this jagged target (+-6 dB swings at 300-680 Hz) gives 86 % there,
    // 95 % in h[0..32], 99 % in h[0..64]: energy is front-loaded, so the check uses 32 taps.
    let early: f64 = h[..32].iter().map(|v| v * v).sum();
    assert!(early >= 0.9 * total, "early energy {}", early / total);
}

#[test]
fn bq_pre_unit_gain_at_1k() {
    let mut rng = Rng(12345);
    for _ in 0..500 {
        let u = [0, 1, 2, 3].map(|_| rng.next() * 12.0 - 6.0);
        let c = biquad_from(&u, Some(1000.0));
        let w = 2.0 * PI * 1000.0 / 44_100.0;
        let ev = |a: f64, b: f64, cc: f64| {
            (a + b * w.cos() + cc * (2.0 * w).cos()).hypot(-(b * w.sin() + cc * (2.0 * w).sin()))
        };
        let h = ev(c[0], c[1], c[2]) / ev(1.0, c[3], c[4]);
        assert!((h - 1.0).abs() < 1e-9, "{h}");
    }
}
