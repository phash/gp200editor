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

# Tag for humans, digest for reproducibility (docker pull of 7.0.5 on 2026-12-20).
EMSDK_IMAGE="emscripten/emsdk:7.0.5@sha256:b65cf3fb6a6737d45401458342164e1e5a1f20b5917bc4dc6c445bae6a0f10c1"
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

# --- private work dir --------------------------------------------------------------------
# Fixed path (the Rust crates must compile from one fixed directory, see below — the path is
# part of the artefact bytes), but private: created 0700 by this user and refused if it is a
# symlink, belongs to someone else or is open to others (no pre-planted files or symlinks in
# shared /tmp). The flock file and the staging output live inside it.
WORK="/tmp/gp200editor-snaptone-wasm"
if [ ! -e "$WORK" ] && [ ! -L "$WORK" ]; then
  mkdir -m 700 "$WORK"
fi
if [ -L "$WORK" ] || [ ! -d "$WORK" ] || [ "$(stat -c %u "$WORK")" != "$(id -u)" ] || [ "$(stat -c %a "$WORK")" != "700" ]; then
  echo "refusing $WORK: must be a directory owned by $(id -un) with mode 700 (not a symlink)" >&2
  exit 1
fi
exec 9>"$WORK/lock"
flock 9

# Build into a staging dir; src/wasm-dist is only replaced once both modules built.
STAGE="$(mktemp -d "$WORK/dist.XXXXXX")"
trap 'rm -rf "$STAGE" "$WORK/snaptone" "$WORK/snaptone-web"' EXIT
rm -rf "$NAM_BUILD"

# --- snaptone-web (Rust) ---------------------------------------------------------------
# Path independence: cargo hashes the absolute path of the `../snaptone` path dependency into
# its crate metadata; that hash ends up in symbol names, which drive the linker's data layout.
# So the crates are always compiled from one fixed directory, and the remaining absolute
# paths (panic locations: that directory, the cargo registry, the toolchain) are remapped
# so no home directory leaks into the public artefact.
RUST_SRC="$WORK"
CARGO_HOME_DIR="${CARGO_HOME:-$HOME/.cargo}"
RUST_SYSROOT="$(rustc --print sysroot)"
(
  rm -rf "$RUST_SRC/snaptone" "$RUST_SRC/snaptone-web"
  rsync -a --exclude target wasm/snaptone wasm/snaptone-web "$RUST_SRC/"
  cd "$RUST_SRC/snaptone-web"
  CARGO_TARGET_DIR="$ROOT/wasm/snaptone-web/target" \
  RUSTFLAGS="-C target-feature=+simd128 --remap-path-prefix=$RUST_SRC=/build --remap-path-prefix=$CARGO_HOME_DIR=/cargo --remap-path-prefix=$RUST_SYSROOT=/rustc" \
    cargo build --release --locked --target wasm32-unknown-unknown
)
rm -rf "$RUST_SRC/snaptone" "$RUST_SRC/snaptone-web"
wasm-bindgen --target web --out-dir "$STAGE" \
  wasm/snaptone-web/target/wasm32-unknown-unknown/release/snaptone_web.wasm
rm -f "$STAGE/snaptone_web_bg.wasm.d.ts"

# --- NAM (C++ via Emscripten) ----------------------------------------------------------
# Flags live in wasm/nam/CMakeLists.txt (if(EMSCRIPTEN) branch, target nam_wasm).
# Runs as root inside the container (the emsdk cache must be writable for the
# wasm-exceptions libc++ variant); an EXIT trap hands ownership back even when the build fails.
docker run --rm -v "$ROOT":/src -w /src "$EMSDK_IMAGE" bash -c "
  set -e
  trap 'chown -R $(id -u):$(id -g) $NAM_BUILD 2>/dev/null || true' EXIT
  emcmake cmake -S wasm/nam -B $NAM_BUILD -DCMAKE_BUILD_TYPE=Release
  cmake --build $NAM_BUILD --target nam_wasm -j\$(nproc)
"
cp "$NAM_BUILD/nam.mjs" "$NAM_BUILD/nam.wasm" "$STAGE/"
chmod 644 "$STAGE"/*   # emcc marks nam.wasm executable; mktemp files are 600; keep git modes stable

# --- manifest --------------------------------------------------------------------------
RUST_VERSION="$(rustc --version)" EMSDK_IMAGE="$EMSDK_IMAGE" WASM_BINDGEN_VERSION="$WASM_BINDGEN_VERSION" \
node --input-type=module -e "
import { createHash } from 'node:crypto';
import { readFileSync, writeFileSync } from 'node:fs';
import { computeSourceHash } from '$ROOT/scripts/wasm-source-hash.mjs';
const dist = '$STAGE';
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
chmod 644 "$STAGE/manifest.json"

# --- swap in ----------------------------------------------------------------------------
rm -rf "$DIST"
mkdir -p "$DIST"
cp -p "$STAGE"/* "$DIST/"
ls -l "$DIST"
