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

### Emscripten 7.0.5 runtime and system libraries — MIT OR NCSA (+ linked libraries)

`nam.wasm` and its loader `nam.mjs` are produced by Emscripten 7.0.5 (pinned Docker image
`emscripten/emsdk:7.0.5`, see `scripts/build-wasm.sh`). `nam.mjs` is Emscripten's generated
JavaScript runtime; `nam.wasm` statically links Emscripten's system libraries:

- Emscripten runtime (`nam.mjs`, Emscripten's own system code) — MIT or University of
  Illinois/NCSA Open Source License (dual). Notice: `Copyright (c) 2010-2014 Emscripten authors,
  see AUTHORS file.` — <https://github.com/emscripten-core/emscripten/blob/main/LICENSE>
- LLVM libc++, libc++abi, libunwind, compiler-rt — Apache-2.0 WITH LLVM-exception —
  <https://github.com/llvm/llvm-project/blob/main/libcxx/LICENSE.TXT>
- musl libc — MIT. Notice: `Copyright © 2005-2020 Rich Felker, et al.` —
  <https://git.musl-libc.org/cgit/musl/tree/COPYRIGHT>
- dlmalloc (Doug Lea) — public domain (CC0) — <https://creativecommons.org/publicdomain/zero/1.0/>

The licence texts ship in the image under `/emsdk/upstream/emscripten/LICENSE` and
`/emsdk/upstream/emscripten/system/lib/{libcxx,libcxxabi,libunwind,compiler-rt}/LICENSE.TXT`,
`…/system/lib/libc/musl/COPYRIGHT`.

## Rust (`snaptone_web_bg.wasm`)

### realfft 3.5.1 — MIT

- Source: <https://github.com/HEnquist/realfft>
- Notice: `Copyright (c) 2020 Henrik Enquist and RealFFT contributors`
- Licence: MIT — <https://github.com/HEnquist/realfft/blob/master/LICENSE>

### rustfft 6.4.1 — MIT OR Apache-2.0

- Source: <https://github.com/ejmahler/RustFFT>
- Notice: `Copyright (c) 2015 The RustFFT Developers`
- Licence: MIT (chosen) or Apache-2.0 — <https://github.com/ejmahler/RustFFT/blob/master/LICENSE-MIT>

### wasm-bindgen 0.2.130, wasm-bindgen-shared 0.2.130, js-sys 0.3.107 — MIT OR Apache-2.0

- Source: <https://github.com/wasm-bindgen/wasm-bindgen> (formerly `rustwasm/wasm-bindgen`)
- Notice: `Copyright (c) 2014 Alex Crichton`
- Licence: MIT (chosen) or Apache-2.0 — <https://github.com/wasm-bindgen/wasm-bindgen/blob/main/LICENSE-MIT>
- The generated JavaScript glue `snaptone_web.js` / `snaptone_web.d.ts` comes from the
  wasm-bindgen CLI 0.2.130 under the same licence.

### console_error_panic_hook 0.1.7 — MIT OR Apache-2.0

- Source: <https://github.com/rustwasm/console_error_panic_hook>
- Notice: `Copyright (c) 2018 Nick Fitzgerald`
- Licence: MIT (chosen) or Apache-2.0 — <https://github.com/rustwasm/console_error_panic_hook/blob/master/LICENSE-MIT>

### Further crates compiled into `snaptone_web_bg.wasm`

Complete list from `cargo tree -e normal,no-proc-macro --target wasm32-unknown-unknown` in
`wasm/snaptone-web` (build-time-only proc-macro crates such as `syn`, `quote`, `proc-macro2`,
`wasm-bindgen-macro` are not part of the module):

| Crate | Version | Licence |
|---|---|---|
| cfg-if | 1.0.5 | MIT OR Apache-2.0 |
| futures-core, futures-task, futures-util | 0.3.34 | MIT OR Apache-2.0 |
| num-complex | 0.4.6 | MIT OR Apache-2.0 |
| num-integer | 0.1.47 | MIT OR Apache-2.0 |
| num-traits | 0.2.19 | MIT OR Apache-2.0 |
| pin-project-lite | 0.2.19 | Apache-2.0 OR MIT |
| primal-check | 0.3.4 | MIT OR Apache-2.0 |
| slab | 0.4.12 | MIT |
| strength_reduce | 0.2.4 | MIT OR Apache-2.0 |
| transpose | 0.2.3 | MIT OR Apache-2.0 |
| unicode-ident | 1.0.27 | (MIT OR Apache-2.0) AND Unicode-3.0 |

For each dual-licensed crate the MIT option is chosen. Licence texts and copyright notices ship
with each crate on crates.io (`LICENSE-MIT`, `LICENSE-APACHE`, `LICENSE-UNICODE`).
