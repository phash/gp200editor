use snaptone::fit::firls::{fir_ls, Segment};
use snaptone::fit::linalg::{cholesky_solve, levinson_solve};

struct Rng(u64);
impl Rng {
    fn next(&mut self) -> f64 {
        self.0 ^= self.0 << 13;
        self.0 ^= self.0 >> 7;
        self.0 ^= self.0 << 17;
        (self.0 >> 11) as f64 / (1u64 << 53) as f64
    }
    fn sym(&mut self) -> f64 {
        2.0 * self.next() - 1.0
    }
}

#[test]
fn levinson_matches_dense() {
    let n = 64;
    let mut rng = Rng(0x1234_5678_9abc_def1);
    // Diagonally dominant symmetric Toeplitz => SPD.
    let mut r: Vec<f64> = (0..n).map(|_| rng.sym()).collect();
    r[0] = n as f64;
    let b: Vec<f64> = (0..n).map(|_| rng.sym()).collect();
    let mut a = vec![0.0; n * n];
    for i in 0..n {
        for j in 0..n {
            a[i * n + j] = r[i.abs_diff(j)];
        }
    }
    let x1 = levinson_solve(&r, &b).expect("spd");
    let x2 = cholesky_solve(&a, n, &b).expect("spd");
    let d = x1
        .iter()
        .zip(&x2)
        .map(|(p, q)| (p - q).abs())
        .fold(0.0, f64::max);
    assert!(d < 1e-9, "max diff {d}");
}

#[test]
fn fir_ls_recovers_known_fir() {
    let taps = 1024;
    let mut rng = Rng(0xdead_beef_cafe_f00d);
    let h_true: Vec<f64> = (0..taps)
        .map(|k| (-(k as f64) / 150.0).exp() * (0.05 * k as f64).cos())
        .collect();
    let zs: Vec<Vec<f64>> = (0..3)
        .map(|_| (0..20_000).map(|_| rng.sym()).collect())
        .collect();
    let ys: Vec<Vec<f64>> = zs
        .iter()
        .map(|z| {
            (0..z.len())
                .map(|n| (0..taps.min(n + 1)).map(|k| h_true[k] * z[n - k]).sum())
                .collect()
        })
        .collect();
    let segs: Vec<Segment> = zs
        .iter()
        .zip(&ys)
        .map(|(z, y)| Segment {
            z,
            y,
            skip: taps - 1,
        })
        .collect();
    let h = fir_ls(&segs, taps, 1e-9).expect("solvable");
    assert_eq!(h.len(), taps);
    let d = h
        .iter()
        .zip(&h_true)
        .map(|(p, q)| (p - q).abs())
        .fold(0.0, f64::max);
    assert!(d < 1e-4, "max err {d}");
}

#[test]
fn fir_ls_rejects_silence() {
    let z = vec![0.0; 5000];
    let y = vec![0.0; 5000];
    let segs = [Segment {
        z: &z,
        y: &y,
        skip: 63,
    }];
    assert!(fir_ls(&segs, 64, 1e-9).is_none());
}

#[test]
fn fir_ls_rejects_bad_segments() {
    let z = vec![1.0; 100];
    let y = vec![1.0; 100];
    assert!(fir_ls(
        &[Segment {
            z: &z,
            y: &y,
            skip: 3
        }],
        64,
        1e-9
    )
    .is_none());
    assert!(fir_ls(
        &[Segment {
            z: &z,
            y: &y[..50],
            skip: 63
        }],
        64,
        1e-9
    )
    .is_none());
    assert!(fir_ls(
        &[Segment {
            z: &z[..60],
            y: &y[..60],
            skip: 63
        }],
        64,
        1e-9
    )
    .is_none());
    assert!(fir_ls(&[], 64, 1e-9).is_none());
    assert!(fir_ls(
        &[Segment {
            z: &z,
            y: &y,
            skip: 63
        }],
        0,
        1e-9
    )
    .is_none());
}

#[test]
fn cholesky_rejects_indefinite() {
    assert!(cholesky_solve(&[1.0, 2.0, 2.0, 1.0], 2, &[1.0, 1.0]).is_none());
    assert!(cholesky_solve(&[1.0, 0.0, 0.0, 1.0], 2, &[1.0]).is_none());
}
