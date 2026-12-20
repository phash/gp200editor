//! Small dense solvers: Levinson recursion (symmetric Toeplitz) and Cholesky (dense SPD).
//!
//! Levinson with a general right-hand side: Golub & Van Loan, *Matrix Computations*, 4th ed.,
//! Johns Hopkins University Press 2013, section 4.7.3 (Levinson / Durbin).
//! Cholesky: same book, section 4.2.

/// Solves `T(r)·h = b` for the symmetric Toeplitz matrix `T[i][j] = r[|i−j|]`, O(n²).
/// `None` if the sizes mismatch, the input is empty or non-finite, or `T` is not positive definite.
#[doc(hidden)]
pub fn levinson_solve(r: &[f64], b: &[f64]) -> Option<Vec<f64>> {
    let n = b.len();
    if n == 0 || r.len() != n || !r.iter().chain(b).all(|v| v.is_finite()) || r[0] <= 0.0 {
        return None;
    }
    let mut x = vec![0.0; n];
    x[0] = b[0] / r[0];
    // a: forward prediction coefficients a[0..m] (a_1..a_m), e: prediction error.
    let mut a: Vec<f64> = Vec::with_capacity(n);
    let mut tmp = vec![0.0; n];
    let mut e = r[0];
    for m in 1..n {
        // Reflection coefficient: extend the predictor from order m−1 to m.
        let mut acc = r[m];
        for (j, aj) in a.iter().enumerate() {
            acc += aj * r[m - 1 - j];
        }
        let k = -acc / e;
        if !k.is_finite() || k.abs() >= 1.0 {
            return None;
        }
        for j in 0..a.len() {
            tmp[j] = a[j] + k * a[a.len() - 1 - j];
        }
        a.clear();
        a.extend_from_slice(&tmp[..m - 1]);
        a.push(k);
        e *= 1.0 - k * k;
        if e <= 0.0 || !e.is_finite() {
            return None;
        }
        // Extend the solution: backward vector v = [a_m, …, a_1, 1].
        let mut s = 0.0;
        for j in 0..m {
            s += x[j] * r[m - j];
        }
        let mu = (b[m] - s) / e;
        for j in 0..m {
            x[j] += mu * a[m - 1 - j];
        }
        x[m] = mu;
    }
    x.iter().all(|v| v.is_finite()).then_some(x)
}

/// Solves `A·x = b` for a dense SPD `n×n` matrix (row-major) by Cholesky factorisation.
/// `None` on size mismatch, non-finite input, or when `A` is not positive definite.
#[doc(hidden)]
pub fn cholesky_solve(a: &[f64], n: usize, b: &[f64]) -> Option<Vec<f64>> {
    if n == 0 || b.len() != n || a.len() != n.checked_mul(n)? {
        return None;
    }
    if !a.iter().chain(b).all(|v| v.is_finite()) {
        return None;
    }
    let mut l = vec![0.0; a.len()];
    for i in 0..n {
        for j in 0..=i {
            let mut s = a[i * n + j];
            for k in 0..j {
                s -= l[i * n + k] * l[j * n + k];
            }
            if i == j {
                if s <= 0.0 {
                    return None;
                }
                l[i * n + i] = s.sqrt();
            } else {
                l[i * n + j] = s / l[j * n + j];
            }
        }
    }
    let mut y = vec![0.0; n];
    for i in 0..n {
        let mut s = b[i];
        for k in 0..i {
            s -= l[i * n + k] * y[k];
        }
        y[i] = s / l[i * n + i];
    }
    for i in (0..n).rev() {
        let mut s = y[i];
        for k in i + 1..n {
            s -= l[k * n + i] * y[k];
        }
        y[i] = s / l[i * n + i];
    }
    y.iter().all(|v| v.is_finite()).then_some(y)
}
