//! snaptone-fit <model.nam> -o <out.vtsi> [--nam-render <path>]
//!
//! Renders the fit stimulus through the NAM model with nam-render (wasm/nam), fits the SnapTone engine
//! parameters to the output and writes the 8192-byte VTSI. Prints `name<TAB>arch<TAB>train_esr<TAB>fit_ms`.
//! The nam-render binary is taken from `--nam-render`, else `$NAM_RENDER`, else `nam-render` on the PATH.
//! Build: `cargo build --release --features bench-cli --bin snaptone-fit`.
//! The output file is written via a temporary file in its directory and renamed; nothing is left behind on error.

use std::io::Write;
use std::path::{Path, PathBuf};
use std::process::ExitCode;
use std::time::Instant;

use snaptone::bench::nam_header;
use snaptone::fit::{fit, stimulus};
use snaptone::namrender::render_nam;

const USAGE: &str = "usage: snaptone-fit <model.nam> -o <out.vtsi> [--nam-render <path>]";

fn main() -> ExitCode {
    match run() {
        Ok(line) => {
            println!("{line}");
            ExitCode::SUCCESS
        }
        Err(e) => {
            eprintln!("snaptone-fit: {e}");
            ExitCode::FAILURE
        }
    }
}

fn run() -> Result<String, String> {
    let mut pos = Vec::new();
    let mut out: Option<PathBuf> = None;
    let mut nam_render = std::env::var_os("NAM_RENDER")
        .map(PathBuf::from)
        .unwrap_or_else(|| "nam-render".into());
    let mut args = std::env::args_os().skip(1);
    while let Some(a) = args.next() {
        if a == "-o" {
            out = Some(args.next().ok_or(USAGE)?.into());
        } else if a == "--nam-render" {
            nam_render = args.next().ok_or(USAGE)?.into();
        } else if a.to_string_lossy().starts_with('-') {
            return Err(USAGE.into());
        } else {
            pos.push(PathBuf::from(a));
        }
    }
    let [model] = <[PathBuf; 1]>::try_from(pos).map_err(|_| USAGE.to_string())?;
    let out = out.ok_or(USAGE)?;

    let json = std::fs::read_to_string(&model).map_err(|e| format!("{}: {e}", model.display()))?;
    let (arch, sr) = nam_header(&json).map_err(|e| format!("{}: {e}", model.display()))?;

    let x = stimulus(sr).map_err(|e| e.to_string())?;
    let nam_out = render_nam(&nam_render, &model, &x)?;
    let start = Instant::now();
    let fitted = fit(&nam_out, sr, &mut |_| {}).map_err(|e| e.to_string())?;
    let fit_ms = start.elapsed().as_millis();

    write_atomic(&out, fitted.vtsi.as_bytes())?;
    let name = model.file_stem().unwrap_or_default().to_string_lossy();
    Ok(format!("{name}\t{arch}\t{:.6}\t{fit_ms}", fitted.train_esr))
}

/// Write `bytes` to `path` through a temporary file in the same directory and rename it into place.
/// The temporary file is removed on every error path (and on panic) when it is dropped.
fn write_atomic(path: &Path, bytes: &[u8]) -> Result<(), String> {
    let err = |e: &dyn std::fmt::Display| format!("{}: {e}", path.display());
    let dir = match path.parent() {
        Some(d) if !d.as_os_str().is_empty() => d,
        _ => Path::new("."),
    };
    let mut tmp = tempfile::Builder::new()
        .prefix(".snaptone-fit-")
        .tempfile_in(dir)
        .map_err(|e| err(&e))?;
    tmp.write_all(bytes).map_err(|e| err(&e))?;
    tmp.persist(path).map_err(|e| err(&e.error))?;
    Ok(())
}
