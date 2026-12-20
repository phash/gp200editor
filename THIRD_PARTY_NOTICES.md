# Third-party notices

The NAM → SnapTone converter on `/nam` runs two WebAssembly modules in the browser
(`src/wasm-dist/nam.wasm`, `src/wasm-dist/snaptone_web_bg.wasm`). They are built by
`scripts/build-wasm.sh` from the sources in `wasm/` and contain the open-source components
listed below. All are used unmodified. The full licence texts ship with each component's
source (git submodule `wasm/nam/NeuralAmpModelerCore` and the crates.io packages) and are
linked here.

The rest of Preset Forge contains no third-party code compiled into these modules. No
Valeton software, firmware or data is part of them.

## C++ (`nam.wasm`)

### NeuralAmpModelerCore — MIT

- Source: <https://github.com/sdatkinson/NeuralAmpModelerCore> (submodule commit `98e6836`)
- Notice: `Copyright (c) 2023 Steven Atkinson`
- Licence: MIT — <https://github.com/sdatkinson/NeuralAmpModelerCore/blob/main/LICENSE>

### Eigen (tag 5.0.1) — MPL-2.0

- Source: <https://gitlab.com/libeigen/eigen> (submodule of NeuralAmpModelerCore, tag `5.0.1`)
- Licence: Mozilla Public License 2.0 — <https://www.mozilla.org/MPL/2.0/>
- MPL-2.0 is file-level copyleft: Eigen's source files are used unmodified and are available
  at the link above and in `wasm/nam/NeuralAmpModelerCore/Dependencies/eigen`.

### nlohmann/json 3.12.0 — MIT

- Source: <https://github.com/nlohmann/json>
- Notice: `SPDX-FileCopyrightText: 2013 - 2025 Niels Lohmann <https://nlohmann.me>`
- Licence: MIT — <https://github.com/nlohmann/json/blob/develop/LICENSE.MIT>

## Rust (`snaptone_web_bg.wasm`)

### realfft 3.5.1 — MIT

- Source: <https://github.com/HEnquist/realfft>
- Notice: `Copyright (c) 2020 Henrik Enquist and RealFFT contributors`
- Licence: MIT — <https://github.com/HEnquist/realfft/blob/master/LICENSE>

### rustfft 6.4.1 — MIT OR Apache-2.0

- Source: <https://github.com/ejmahler/RustFFT>
- Notice: `Copyright (c) 2015 The RustFFT Developers`
- Licence: MIT (chosen) or Apache-2.0 — <https://github.com/ejmahler/RustFFT/blob/master/LICENSE-MIT>

### wasm-bindgen 0.2.130, js-sys 0.3.107, console_error_panic_hook 0.1.7 — MIT OR Apache-2.0

- Source: <https://github.com/rustwasm/wasm-bindgen>, <https://github.com/rustwasm/console_error_panic_hook>
- Notices: `Copyright (c) 2014 Alex Crichton` (wasm-bindgen, js-sys), `Copyright (c) 2018 Nick Fitzgerald` (console_error_panic_hook)
- Licence: MIT (chosen) or Apache-2.0 — <https://github.com/rustwasm/wasm-bindgen/blob/main/LICENSE-MIT>

Other crates in `wasm/snaptone-web/Cargo.lock` are MIT and/or Apache-2.0 licensed; see each
crate's `Cargo.toml` `license` field.
