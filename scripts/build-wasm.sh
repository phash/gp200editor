#!/usr/bin/env bash
# Reproducible build of the browser wasm modules committed in src/wasm-dist/:
#   nam.mjs + nam.wasm            NeuralAmpModelerCore (C++) via Emscripten, pinned Docker image
#   snaptone_web.{js,d.ts} + snaptone_web_bg.wasm   wasm/snaptone-web via cargo + wasm-bindgen
#   manifest.json                 source hash + artefact sha256 + toolchain versions
# tests/unit/wasm-artifacts.test.ts fails when the sources change without a rebuild.
#
# Runs on testbox (heavy): rsync the worktree to ~/work/<copy>, then
#   ssh testbox "tb-run '<label>' -- bash -lc 'cd ~/work/<copy> && bash scripts/build-wasm.sh'"
# and copy src/wasm-dist/ (and wasm/nam/.submodule-commit) back.
# Needs: docker, cargo with the wasm32-unknown-unknown target, wasm-bindgen CLI 0.2.130, node.
set -euo pipefail

EMSDK_IMAGE="emscripten/emsdk:7.0.5"
WASM_BINDGEN_VERSION="0.2.130"

ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
cd "$ROOT"
DIST="src/wasm-dist"
NAM_BUILD="wasm/nam/build-wasm"

# --- submodule -------------------------------------------------------------------------
# In a git checkout: fetch the pinned NeuralAmpModelerCore (+ nested Eigen) and record its
# commit for git-less trees (rsync copies, Docker contexts). Without git the recorded file
# must already be there.
if git rev-parse --is-inside-work-tree >/dev/null 2>&1; then
  git submodule update --init --recursive
  git ls-tree HEAD wasm/nam/NeuralAmpModelerCore | awk '{print $3}' > wasm/nam/.submodule-commit
fi
test -s wasm/nam/.submodule-commit || { echo "missing wasm/nam/.submodule-commit" >&2; exit 1; }
test -f wasm/nam/NeuralAmpModelerCore/NAM/dsp.h || { echo "NeuralAmpModelerCore submodule not checked out" >&2; exit 1; }
test -f wasm/nam/NeuralAmpModelerCore/Dependencies/eigen/Eigen/Core || { echo "Eigen submodule not checked out" >&2; exit 1; }

have_bindgen="$(wasm-bindgen --version | awk '{print $2}')"
[ "$have_bindgen" = "$WASM_BINDGEN_VERSION" ] || {
  echo "wasm-bindgen CLI $have_bindgen, need $WASM_BINDGEN_VERSION (cargo install wasm-bindgen-cli --version $WASM_BINDGEN_VERSION)" >&2
  exit 1
}

rm -rf "$DIST" "$NAM_BUILD"
mkdir -p "$DIST"

# --- snaptone-web (Rust) ---------------------------------------------------------------
(
  cd wasm/snaptone-web
  RUSTFLAGS="-C target-feature=+simd128" cargo build --release --locked --target wasm32-unknown-unknown
)
wasm-bindgen --target web --out-dir "$DIST" \
  wasm/snaptone-web/target/wasm32-unknown-unknown/release/snaptone_web.wasm
rm -f "$DIST/snaptone_web_bg.wasm.d.ts"

# --- NAM (C++ via Emscripten) ----------------------------------------------------------
# Flags live in wasm/nam/CMakeLists.txt (if(EMSCRIPTEN) branch, target nam_wasm).
# Runs as root inside the container (the emsdk cache must be writable for the
# wasm-exceptions libc++ variant); ownership is handed back at the end.
docker run --rm -v "$ROOT":/src -w /src "$EMSDK_IMAGE" bash -c "
  set -e
  emcmake cmake -S wasm/nam -B $NAM_BUILD -DCMAKE_BUILD_TYPE=Release
  cmake --build $NAM_BUILD --target nam_wasm -j\$(nproc)
  chown -R $(id -u):$(id -g) $NAM_BUILD
"
cp "$NAM_BUILD/nam.mjs" "$NAM_BUILD/nam.wasm" "$DIST/"
chmod 644 "$DIST"/*   # emcc marks nam.wasm executable; keep git modes stable

# --- manifest --------------------------------------------------------------------------
RUST_VERSION="$(rustc --version)" EMSDK_IMAGE="$EMSDK_IMAGE" WASM_BINDGEN_VERSION="$WASM_BINDGEN_VERSION" \
node --input-type=module -e "
import { createHash } from 'node:crypto';
import { readFileSync, writeFileSync } from 'node:fs';
import { computeSourceHash } from '$ROOT/scripts/wasm-source-hash.mjs';
const dist = '$ROOT/$DIST';
const files = ['nam.mjs', 'nam.wasm', 'snaptone_web.d.ts', 'snaptone_web.js', 'snaptone_web_bg.wasm'];
const artifacts = Object.fromEntries(
  files.map((f) => [f, createHash('sha256').update(readFileSync(dist + '/' + f)).digest('hex')]),
);
const manifest = {
  sourceHash: computeSourceHash('$ROOT'),
  artifacts,
  toolchain: {
    rust: process.env.RUST_VERSION,
    wasmBindgen: process.env.WASM_BINDGEN_VERSION,
    emsdk: process.env.EMSDK_IMAGE,
  },
};
writeFileSync(dist + '/manifest.json', JSON.stringify(manifest, null, 2) + '\n');
"
ls -l "$DIST"
