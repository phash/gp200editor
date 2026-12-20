//! snaptone-bench <model.nam> <file.vtsi> [--nam-render <path>]
//!
//! Renders `test_di(model_sr)` through the NAM model with nam-render (wasm/nam), runs the device simulator on the
//! VTSI and prints `name<TAB>arch<TAB>esr<TAB>gain_db<TAB>lag` (see `snaptone::bench`). The nam-render binary is
//! taken from `--nam-render`, else `$NAM_RENDER`, else `nam-render` on the PATH.
//! Build: `cargo build --release --features bench-cli --bin snaptone-bench` (tempfile is a CLI-only dependency).

use std::path::{Path, PathBuf};
use std::process::{Command, ExitCode};

use snaptone::bench::{compare, format_line, nam_header};
use snaptone::engine::EngineParams;
use snaptone::testsignal::test_di;
use snaptone::vtsi::Vtsi;

const USAGE: &str = "usage: snaptone-bench <model.nam> <file.vtsi> [--nam-render <path>]";

fn main() -> ExitCode {
    match run() {
        Ok(line) => {
            println!("{line}");
            ExitCode::SUCCESS
        }
        Err(e) => {
            eprintln!("snaptone-bench: {e}");
            ExitCode::FAILURE
        }
    }
}

fn run() -> Result<String, String> {
    let mut pos = Vec::new();
    let mut nam_render = std::env::var_os("NAM_RENDER")
        .map(PathBuf::from)
        .unwrap_or_else(|| "nam-render".into());
    let mut args = std::env::args_os().skip(1);
    while let Some(a) = args.next() {
        if a == "--nam-render" {
            nam_render = args.next().ok_or(USAGE)?.into();
        } else if a.to_string_lossy().starts_with("--") {
            return Err(USAGE.into());
        } else {
            pos.push(PathBuf::from(a));
        }
    }
    let [model, vtsi] = <[PathBuf; 2]>::try_from(pos).map_err(|_| USAGE.to_string())?;

    let json = std::fs::read_to_string(&model).map_err(|e| format!("{}: {e}", model.display()))?;
    let (arch, sr) = nam_header(&json).map_err(|e| format!("{}: {e}", model.display()))?;
    let bytes = std::fs::read(&vtsi).map_err(|e| format!("{}: {e}", vtsi.display()))?;
    let p = Vtsi::parse(&bytes)
        .and_then(|v| EngineParams::from_vtsi(&v))
        .map_err(|e| format!("{}: {e}", vtsi.display()))?;

    let nam_out = render_nam(&nam_render, &model, &test_di(sr))?;
    let r = compare(&nam_out, sr, &p);
    let name = model.file_stem().unwrap_or_default().to_string_lossy();
    Ok(format_line(&name, &arch, &r))
}

/// Run nam-render on `input` (raw f32 LE at the model rate) and read its output back. The scratch directory is
/// unique, private (0700) and removed on drop, also on panic.
fn render_nam(nam_render: &Path, model: &Path, input: &[f32]) -> Result<Vec<f32>, String> {
    let dir = tempfile::Builder::new()
        .prefix("snaptone-bench-")
        .tempdir()
        .map_err(|e| e.to_string())?;
    let (inp, outp) = (dir.path().join("in.f32"), dir.path().join("out.f32"));
    std::fs::write(
        &inp,
        input
            .iter()
            .flat_map(|v| v.to_le_bytes())
            .collect::<Vec<u8>>(),
    )
    .map_err(|e| e.to_string())?;
    let st = Command::new(nam_render)
        .arg(model)
        .arg(&inp)
        .arg(&outp)
        .status()
        .map_err(|e| format!("{}: {e}", nam_render.display()))?;
    if !st.success() {
        return Err(format!("nam-render failed ({st})"));
    }
    let raw = std::fs::read(&outp).map_err(|e| e.to_string())?;
    let out: Vec<f32> = raw
        .chunks_exact(4)
        .map(|c| f32::from_le_bytes(c.try_into().unwrap()))
        .collect();
    if out.len() != input.len() {
        return Err(format!(
            "nam-render returned {} samples, expected {}",
            out.len(),
            input.len()
        ));
    }
    Ok(out)
}
