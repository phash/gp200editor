//! CLI tests for snaptone-fit (feature `bench-cli`). The nam-render based ones skip without `NAM_RENDER`.

use std::path::{Path, PathBuf};
use std::process::{Command, Output};

use snaptone::vtsi::Vtsi;

fn fit_cmd() -> Command {
    Command::new(env!("CARGO_BIN_EXE_snaptone-fit"))
}

fn wavenet() -> PathBuf {
    Path::new(env!("CARGO_MANIFEST_DIR")).join("../nam/testdata/wavenet.nam")
}

fn stderr(o: &Output) -> String {
    String::from_utf8_lossy(&o.stderr).into_owned()
}

#[test]
fn cli_usage_errors() {
    let dir = tempfile::tempdir().unwrap();
    let out = dir.path().join("o.vtsi");
    let model = wavenet();
    let cases: Vec<Vec<&std::ffi::OsStr>> = vec![
        vec![],
        vec![model.as_os_str()],
        vec![model.as_os_str(), "--bogus".as_ref()],
        vec![model.as_os_str(), "-o".as_ref()],
        vec![out.as_os_str()],
    ];
    for args in cases {
        let o = fit_cmd().args(&args).output().unwrap();
        assert_eq!(o.status.code(), Some(1), "{args:?}");
        assert!(stderr(&o).starts_with("snaptone-fit:"), "{}", stderr(&o));
    }
    assert!(!out.exists());
}

#[test]
fn cli_fits_wavenet_testmodel() {
    let Ok(nr) = std::env::var("NAM_RENDER") else {
        eprintln!("cli_fits_wavenet_testmodel: skipped (NAM_RENDER not set)");
        return;
    };
    let dir = tempfile::tempdir().unwrap();
    let out = dir.path().join("out.vtsi");
    let o = fit_cmd()
        .arg(wavenet())
        .arg("-o")
        .arg(&out)
        .args(["--nam-render", &nr])
        .output()
        .unwrap();
    assert!(o.status.success(), "{}", stderr(&o));
    let stdout = String::from_utf8_lossy(&o.stdout).into_owned();
    println!("{stdout}");
    assert!(stdout.starts_with("wavenet\tWaveNet\t"), "{stdout}");
    let f: Vec<&str> = stdout.trim_end().split('\t').collect();
    assert_eq!(f.len(), 4, "{stdout}");
    assert!(f[2].parse::<f64>().unwrap().is_finite());
    f[3].parse::<u64>().unwrap();
    let bytes = std::fs::read(&out).unwrap();
    assert_eq!(bytes.len(), 8192);
    Vtsi::parse(&bytes).unwrap();

    let b = Command::new(env!("CARGO_BIN_EXE_snaptone-bench"))
        .arg(wavenet())
        .arg(&out)
        .args(["--nam-render", &nr])
        .output()
        .unwrap();
    assert!(b.status.success(), "{}", stderr(&b));
    println!("{}", String::from_utf8_lossy(&b.stdout));
    let leftovers: Vec<_> = std::fs::read_dir(dir.path()).unwrap().collect();
    assert_eq!(leftovers.len(), 1, "temp files left: {leftovers:?}");
}

#[test]
fn cli_rejects_unsupported_rate() {
    let dir = tempfile::tempdir().unwrap();
    let json = std::fs::read_to_string(wavenet()).unwrap();
    assert!(json.contains("\"sample_rate\": 48000"));
    let model = dir.path().join("m22.nam");
    std::fs::write(
        &model,
        json.replace("\"sample_rate\": 48000", "\"sample_rate\": 22050"),
    )
    .unwrap();
    let out = dir.path().join("out.vtsi");
    // nam-render path is bogus on purpose: the rate check must fail first.
    let o = fit_cmd()
        .arg(&model)
        .arg("-o")
        .arg(&out)
        .args(["--nam-render", "/nonexistent/nam-render"])
        .output()
        .unwrap();
    assert_eq!(o.status.code(), Some(1));
    let e = stderr(&o);
    assert!(e.starts_with("snaptone-fit:"), "{e}");
    assert!(!e.contains("nonexistent"), "nam-render ran: {e}");
    assert!(!out.exists());
    assert_eq!(std::fs::read_dir(dir.path()).unwrap().count(), 1);
}
