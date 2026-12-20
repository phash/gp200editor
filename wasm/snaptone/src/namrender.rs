//! Run the `nam-render` helper (wasm/nam) on a model; shared by the native CLIs (feature `bench-cli`).

use std::path::Path;
use std::process::Command;

/// Run nam-render on `input` (raw f32 LE at the model rate) and read its output back. The scratch directory is
/// unique, private (0700) and removed on drop, also on panic.
pub fn render_nam(nam_render: &Path, model: &Path, input: &[f32]) -> Result<Vec<f32>, String> {
    let dir = tempfile::Builder::new()
        .prefix("snaptone-nam-")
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
