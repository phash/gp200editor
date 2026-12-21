#!/usr/bin/env bash
#
# Local CI pipeline — replacement for the removed GitHub Actions workflow.
#
# Stages (fail fast):
#   1. lint       — ESLint via `next lint`
#   2. typecheck  — `tsc --noEmit`
#   3. test       — Vitest unit tests (without the real-wasm tests)
#   4. wasm       — Vitest real-wasm conversion tests (`npm run test:wasm`), run
#                   alone because they are CPU-bound and starve parallel workers
#   5. build      — `next build` (catches SSR/bundler errors)
#   6. rust       — `cargo test --release` in wasm/snaptone, then a second pass
#                   with `--features bench-cli` (builds nam-render when cmake is
#                   available, else fit_regression is skipped with a notice);
#                   whole stage skipped when cargo is not installed (prod Docker)
#
# Usage:
#   bash scripts/local-ci.sh            # all stages
#   bash scripts/local-ci.sh lint       # one stage
#   bash scripts/local-ci.sh lint test  # a subset (order preserved)
#
# Exit codes:
#   0  all requested stages passed
#   >0 first failing stage's exit code
#
set -euo pipefail

cd "$(dirname "$0")/.."

RED=$'\033[0;31m'
GREEN=$'\033[0;32m'
YELLOW=$'\033[0;33m'
BOLD=$'\033[1m'
RESET=$'\033[0m'

log_stage() { printf '\n%s==> %s%s\n' "$BOLD" "$1" "$RESET"; }
log_ok()    { printf '%s✔ %s%s\n' "$GREEN" "$1" "$RESET"; }
log_fail()  { printf '%s✘ %s%s\n' "$RED" "$1" "$RESET"; }
log_warn()  { printf '%s! %s%s\n' "$YELLOW" "$1" "$RESET"; }

run_lint() {
  log_stage "Lint (next lint)"
  npx --no-install next lint
  log_ok "Lint"
}

run_typecheck() {
  log_stage "Typecheck (tsc --noEmit)"
  npx --no-install tsc --noEmit
  log_ok "Typecheck"
}

run_test() {
  log_stage "Unit tests (vitest run)"
  # usePreset.test.ts is excluded in the original CI because jsdom fails on
  # an obscure indexeddb-in-workers edge case; keep the exclusion to match.
  npx --no-install vitest run --exclude tests/unit/usePreset.test.ts
  log_ok "Tests"
}

run_wasm() {
  log_stage "Wasm conversion tests (vitest.wasm.config.ts)"
  npx --no-install vitest run --config vitest.wasm.config.ts
  log_ok "Wasm tests"
}

run_rust() {
  log_stage "Rust tests (wasm/snaptone, cargo test --release)"
  if ! command -v cargo >/dev/null 2>&1; then
    log_warn "cargo not found — skipping Rust stage"
    return 0
  fi
  (cd wasm/snaptone && cargo test --release)
  # Browser wrapper (native tests of the plain-Rust layer; the wasm32 build runs via scripts/build-wasm.sh)
  (cd wasm/snaptone-web && cargo test --release)
  # Second pass with the CLI feature: snaptone-fit / snaptone-bench, the CLI tests and the
  # public ESR regression gate (fit_regression), which needs the nam-render reference renderer.
  local nam_render=""
  if command -v cmake >/dev/null 2>&1 \
    && { command -v c++ >/dev/null 2>&1 || command -v g++ >/dev/null 2>&1 || command -v clang++ >/dev/null 2>&1; } \
    && [ -d wasm/nam/NeuralAmpModelerCore/NAM ]; then
    log_stage "nam-render (wasm/nam, cmake Release)"
    cmake -S wasm/nam -B wasm/nam/build -DCMAKE_BUILD_TYPE=Release >/dev/null
    cmake --build wasm/nam/build --target nam-render -j "$(nproc 2>/dev/null || echo 2)" >/dev/null
    nam_render="$PWD/wasm/nam/build/nam-render"
  else
    log_warn "cmake, a C++ compiler or the NeuralAmpModelerCore submodule missing — fit_regression will be SKIPPED (no NAM_RENDER)"
  fi
  log_stage "Rust tests with CLI feature (cargo test --release --features bench-cli)"
  if [ -n "$nam_render" ]; then
    (cd wasm/snaptone && NAM_RENDER="$nam_render" cargo test --release --features bench-cli)
  else
    (cd wasm/snaptone && env -u NAM_RENDER cargo test --release --features bench-cli)
  fi
  log_ok "Rust"
}

run_build() {
  log_stage "Build (next build)"
  # Skip prisma generate — the dev environment already has it.
  SKIP_ENV_VALIDATION=1 npx --no-install next build
  log_ok "Build"
}

stages=("$@")
if [ ${#stages[@]} -eq 0 ]; then
  stages=(lint typecheck test wasm build rust)
fi

start_ts=$SECONDS
for stage in "${stages[@]}"; do
  case "$stage" in
    lint)      run_lint ;;
    typecheck) run_typecheck ;;
    test)      run_test ;;
    wasm)      run_wasm ;;
    build)     run_build ;;
    rust)      run_rust ;;
    *)
      log_fail "Unknown stage: $stage"
      echo "Valid stages: lint, typecheck, test, wasm, build, rust"
      exit 2
      ;;
  esac
done

elapsed=$((SECONDS - start_ts))
printf '\n%s==> Local CI passed in %ds%s\n' "$BOLD$GREEN" "$elapsed" "$RESET"
