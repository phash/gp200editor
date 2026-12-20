//! Public quality gate: fit -> bench ESR over the MIT-licensed NAM test models (wasm/nam/testdata).
//! Needs feature `bench-cli` and `NAM_RENDER` (skips without). `SNAPTONE_RECORD=1` prints the table and
//! does not assert. Output: `case<TAB>arch<TAB>esr<TAB>gain_db<TAB>train_esr<TAB>fit_ms`.

use std::path::{Path, PathBuf};
use std::time::Instant;

use snaptone::bench::{compare, nam_header};
use snaptone::fit::{fit, stimulus};
use snaptone::namrender::render_nam;
use snaptone::testsignal::test_di;

/// Per-case bench ESR limit (recorded value x 1.2, rounded up to 2 significant digits).
const LIMITS: &[(&str, f64)] = &[
    ("wavenet", 0.04),
    ("lstm", 0.15),
    ("slimmable_container", 0.059),
    ("A2", 0.15),
    ("wavenet@44100", 0.033),
    ("lstm@96000", 0.24),
];

const MAX_FIT_MS: u128 = 3000;

fn testdata(name: &str) -> PathBuf {
    Path::new(env!("CARGO_MANIFEST_DIR")).join(format!("../nam/testdata/{name}.nam"))
}

#[test]
fn esr_regression_over_mit_models() {
    let Ok(nr) = std::env::var("NAM_RENDER") else {
        eprintln!("fit_regression: skipped (NAM_RENDER not set)");
        return;
    };
    let nr = PathBuf::from(nr);
    let record = std::env::var("SNAPTONE_RECORD").is_ok_and(|v| v == "1");
    let tmp = tempfile::tempdir().unwrap();
    let mut failures = Vec::new();

    for &(case, limit) in LIMITS {
        let (base, rate) = match case.split_once('@') {
            Some((b, r)) => (b, Some(r.parse::<u32>().unwrap())),
            None => (case, None),
        };
        let mut model = testdata(base);
        if let Some(r) = rate {
            let json = std::fs::read_to_string(&model).unwrap();
            assert!(json.contains("\"sample_rate\": 48000"), "{case}");
            model = tmp.path().join(format!("{case}.nam"));
            std::fs::write(
                &model,
                json.replacen(
                    "\"sample_rate\": 48000",
                    &format!("\"sample_rate\": {r}"),
                    1,
                ),
            )
            .unwrap();
        }
        let json = std::fs::read_to_string(&model).unwrap();
        let (arch, sr) = nam_header(&json).unwrap();

        let x = stimulus(sr).unwrap();
        let nam_out = match render_nam(&nr, &model, &x) {
            Ok(o) => o,
            Err(e) if e.contains("exit status: 2") => {
                println!("{case}\tskipped (nam-render: {e})");
                continue;
            }
            Err(e) => panic!("{case}: {e}"),
        };
        let t = Instant::now();
        let out = fit(&nam_out, sr, &mut |_| {}).unwrap();
        let fit_ms = t.elapsed().as_millis();
        let r = compare(
            &render_nam(&nr, &model, &test_di(sr)).unwrap(),
            sr,
            &out.params,
        );
        println!(
            "{case}\t{arch}\t{:.4}\t{:.2}\t{:.4}\t{fit_ms}",
            r.esr, r.gain_db, out.train_esr
        );
        if record {
            continue;
        }
        if limit.is_nan() {
            failures.push(format!("{case}: limit not recorded"));
        } else if r.esr > limit || r.esr.is_nan() {
            failures.push(format!("{case}: esr {:.4} > limit {limit}", r.esr));
        }
        if sr == 48_000 && fit_ms >= MAX_FIT_MS {
            failures.push(format!("{case}: fit {fit_ms} ms >= {MAX_FIT_MS} ms"));
        }
    }
    assert!(failures.is_empty(), "{}", failures.join("\n"));
}
