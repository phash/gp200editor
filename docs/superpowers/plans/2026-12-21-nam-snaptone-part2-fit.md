# NAM → SnapTone, Part 2: Clean-Room Fit — Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Kurzfassung (DE):** Eigener Fit in Rust (`wasm/snaptone/src/fit/`), der aus den Antworten eines NAM-Modells auf ein
eigenes, deterministisches Testsignal die Parameter des SnapTone-Blockmodells berechnet und eine fertige VTSI ausgibt.
Verfahren: Signale auf 44,1 kHz bringen, Startwerte per Drive-Raster (Mehrpegel-Trainingsdaten), danach direkte
Optimierung aller Blockparameter auf den ESR des Engine-Simulators (Levenberg–Marquardt, IR B jeweils per
Least Squares eliminiert). Keine pegel-/bandweise Obertonanalyse (Ausweichregel 1). Bibliothek ohne Prozess/Datei/Threads
(wasm32-tauglich), CLI `snaptone-fit` nativ. Öffentliches Qualitäts-Gate: Regressionstest über die MIT-Testmodelle und
synthetische Verstärker mit festen ESR-Grenzen; private Abnahme (≤ Editor × 1,10) macht nur der Controller.

**Goal:** A native Rust fit that turns NAM model output into SnapTone engine parameters / a finished VTSI whose simulator render matches the NAM model by ESR.

**Architecture:** New module tree `snaptone::fit` in the existing dependency-free crate `wasm/snaptone`. The library never runs NAM: callers get the stimulus from `fit::stimulus(sr)`, run it through NAM (natively via `nam-render`, later via `nam.wasm`) and hand the output to `fit::fit`. The fit works entirely at the device rate (44.1 kHz) against the real engine pieces of `engine.rs`, so the exported IRs need no resampling; acceptance renders the VTSI parsed back from bytes.

**Tech Stack:** Rust stable (edition 2021), own radix-2 FFT (`src/fft.rs`), existing `resample`, `engine`, `esr`, `bench`, `testsignal`; `nam-render` (wasm/nam, C++/CMake) for native tests and the CLI.

**Spec:** `docs/superpowers/specs/2026-12-20-nam-to-snaptone-design.md` (§5.3 fit, §5.5 acceptance, §6 phase 3). Device semantics: `docs/snaptone-vtsi.md`. Binding design-around rules: `docs/snaptone-fit-provenance.md`.

## Global Constraints

- **Clean room.** Implementers and reviewers of this plan may read only: the spec, `docs/snaptone-vtsi.md`, `docs/snaptone-fit-provenance.md`, this plan, public code in `wasm/snaptone/` and `wasm/nam/`, `CLAUDE.md`, `docs/testing.md`, `scripts/local-ci.sh`, public literature. Never `~/claude/gp200-re/` (no exception, not even for `SNAPTONE_PRIVATE` tests), never other plans/specs, never git history content (`git log -p`, `git show <old commit>`). Do not search for or speculate about how Valeton's editor fits. Every task report lists the files and literature it opened (feeds Task 9).
- **Design-around rules (provenance doc, binding):** (1) no "breakup value" determination followed by a level-wise search for harmonic onset per frequency band to separate pre and post filter; (2) no noise/chirp profile interpreted as product of pre and post filter and later split, combined with (1); (3) no IR smoothing by low-pass filtering the magnitude response and recombining with the original phase; (4) allowed and intended: direct optimisation of all block parameters against the NAM output (ESR), Farina/Novák exponential sweeps for initial estimates, multi-level signals as training data; (5) any deviation from 1–4 is checked against the provenance doc **before** implementation and reported to the controller. In this plan, level enters the fit only through the broadband ESR objective over the whole stimulus; there is no per-band analysis of any kind.
- Model rates 44 100 / 48 000 / 96 000 (`resample::SUPPORTED_SAMPLE_RATES`); anything else → `FitError::UnsupportedRate`.
- Device rate 44 100 Hz; VTSI standard layout `ir_a` 128 taps, `ir_b` 1024 taps (`docs/snaptone-vtsi.md` §3.2, §7.3); all values finite; biquad poles |p| < 1 (we enforce ≤ 0.9995); K₊, K₋, r₊, r₋ > 0.
- Engine convention for the fit: `input_gain` = 1.0 (NAM full scale 1.0 = 1.0 in the engine buffer, §7.4), all knobs 50, mix 1 — i.e. `engine::render(p, x, 1.0)`. The fit matches the absolute output level (IR B by least squares), not only the shape.
- ESR with level matching: `g = Σ(y·ŷ)/Σ(ŷ²)`, `ESR = Σ(y − g·ŷ)² / Σ(y²)` (`esr::esr`); acceptance = `bench::compare` on `test_di` (never part of the stimulus).
- Runtime: `fit::fit` < 3 s for a 48 kHz model, native `--release` on testbox (spec §5.3).
- Library code (everything under `src/` except `src/bin/` and the feature-gated `namrender` module): no `std::process`, `std::fs`, `std::thread`, no `unsafe`, no new dependency. If the runtime gate fails after the levers in Task 6, `realfft` (spec §8) is the only allowed addition. Untrusted lengths are checked before allocation; no `usize` arithmetic that can overflow on wasm32.
- Deterministic: no clocks, no unseeded randomness in the library; the same input gives byte-identical VTSI.
- Tests and builds > 30 s run on testbox via `tb-run` (global CLAUDE.md). Quick local `cargo check` is fine. Standard commands:
  - Sync: `rsync -a --delete --exclude node_modules --exclude target --exclude .venv --exclude dist --exclude __pycache__ --exclude .mcp.json --exclude .pindex --exclude .claude/settings.local.json --exclude binaries --exclude caps --exclude .next --exclude releases --exclude secrets --exclude .env --exclude wasm/nam/build /home/manuel/claude/gp200editor/ testbox:work/gp200editor/`
  - Rust tests: `ssh testbox "tb-run 'gp200editor:snaptone-fit (cachytop)' -- bash -lc 'cd ~/work/gp200editor/wasm/snaptone && cargo test --release <args>'"` (below: **TB-TEST `<args>`**)
  - nam-render (once, Task 7/8): `ssh testbox "tb-run 'gp200editor:nam-build (cachytop)' -- bash -lc 'cd ~/work/gp200editor/wasm/nam && cmake -B build -DCMAKE_BUILD_TYPE=Release && cmake --build build -j4'"`; tests needing it get `NAM_RENDER=~/work/gp200editor/wasm/nam/build/nam-render` and skip with an `eprintln!` when it is unset (pattern of `tests/engine.rs`).

## Review Focus

1. **Broken NAM output** (NaN/inf, all zeros, |y| > 1e4, wrong length, 22.05 kHz) → `Err(FitError::…)`, never a panic and never a VTSI with non-finite fields. Test `fit_rejects_bad_nam_output` in Task 5.
2. **Clean / nearly linear model** (identity or pure EQ) → the fit must not invent distortion: ESR stays tiny, NL ends quasi-linear, values fit in f32. Test `fit_clean_models` in Task 6.
3. **Extreme-gain model** (hard clipper on loud input) → finite f32 parameters, stable biquads, ESR clearly below the linear baseline. Test `fit_hard_clipper` in Task 6.
4. **Model latency and inverted polarity** (output delayed by 37 samples and/or negated) → same quality as the plain model (≤ 1.2× its ESR). Test `fit_latency_and_polarity` in Task 6.
5. **44.1 kHz and 96 kHz models** (96 kHz output carries content above 22 kHz) → handled by resampling, VTSI valid, ESR within the recorded limit. Tests `fit_rates_synthetic` (Task 6) and the relabelled-rate cases in Task 8.

---

### Task 1: Front renderer on top of the engine

Fit-side access to the engine chain without IR B, sharing the exact engine code so the fit optimises the real device model.

**Files:**
- Modify: `wasm/snaptone/src/engine.rs` (make `Biquad`, `Curve`, their `new`/`process`/`apply` `pub(crate)`; no behaviour change)
- Modify: `wasm/snaptone/src/fft.rs` (add `pub(crate) struct FirConvolver` that caches the FFT of `h`; `convolve` keeps its signature and delegates)
- Modify: `wasm/snaptone/src/lib.rs` (`pub mod fit;`)
- Create: `wasm/snaptone/src/fit/mod.rs` (module declarations only for now), `wasm/snaptone/src/fit/model.rs`
- Test: `wasm/snaptone/tests/fit_model.rs` (integration tests reach `pub` items only, so `model.rs` items used by tests are `pub` but `#[doc(hidden)]`)

**Interfaces:**
- Produces:
  - `pub fn front(p: &EngineParams, x: &[f64]) -> Vec<f64>` in `fit::model`: `z = BQ_post(↓4 f ↑4 (h_A ∗ BQ_pre(x)))` with fresh zero state, input gain 1, length = `x.len()`.
  - `pub(crate) struct FirConvolver { … }` with `pub(crate) fn new(h: &[f64]) -> Self` and `pub(crate) fn apply(&self, x: &[f64]) -> Vec<f64>` (causal, output length = input length).

- [ ] **Step 1: Write the failing tests**

```rust
#[test]
fn front_then_ir_b_equals_render() {
    let p = common::synthetic_params();
    let x: Vec<f32> = snaptone::testsignal::test_di(44_100)[..44_100].to_vec();
    let xd: Vec<f64> = x.iter().map(|&v| v as f64).collect();
    let z = snaptone::fit::model::front(&p, &xd);
    let hb: Vec<f64> = p.ir_b.iter().map(|&v| v as f64).collect();
    let y = naive_convolve(&z, &hb); // test-local O(n·m) reference
    let r = snaptone::engine::render(&p, &x, 1.0);
    let err = y.iter().zip(&r).map(|(a, b)| (a - *b as f64).abs()).fold(0.0, f64::max);
    assert!(err < 1e-5, "max abs diff {err}");
}

#[test]
fn front_speed_report() {
    // front() over 10 s of test_di(44_100) with synthetic_params, timed with Instant;
    // eprintln!("front: {ns:.1} ns/sample"). No assert (budget for Task 6: ≤ 80 ns/sample in release).
}
```

Add `common` reuse via `mod common;` (existing `tests/common/mod.rs`).

- [ ] **Step 2: Run, verify failure** — local `cargo check --tests` → error: `fit` module missing.
- [ ] **Step 3: Implement** `front` by composing `Biquad`, `FirConvolver` (IR A), `Oversampler4x` + `Curve`, `Biquad` exactly in the order of `render_with_controls`. `FirConvolver` reuses the block scheme of `convolve` with a precomputed spectrum of `h`.
- [ ] **Step 4: Verify** — sync, **TB-TEST** `--test fit_model --test engine --test bench -- --nocapture` → all pass; note the printed ns/sample in the task report.
- [ ] **Step 5: Commit** `feat(snaptone-fit): front renderer sharing the engine chain`

---

### Task 2: Parameter vector θ ↔ EngineParams

A compact, always-valid parametrisation of everything except IR B.

**Files:**
- Create: `wasm/snaptone/src/fit/param.rs`, `wasm/snaptone/src/fit/minphase.rs`
- Test: `wasm/snaptone/tests/fit_param.rs`

**Interfaces:**
- Consumes: `EngineParams` (engine.rs), `fft::Fft`.
- Produces (all `pub`, `#[doc(hidden)]` in `fit::param` / `fit::minphase`):
  - `pub const N_THETA: usize = 21;` layout: `[0..4)` BQ_pre, `[4..14)` IR A band gains, `[14..17)` NL, `[17..21)` BQ_post.
  - `pub fn theta_init(drive: f64) -> [f64; N_THETA]` — identity filters, 0 dB bands, symmetric NL with r₊ = r₋ = `drive`.
  - `pub fn to_params(theta: &[f64; N_THETA], ir_b: &[f64]) -> EngineParams` (`ir_b.len()` ≤ 1024, padded to 1024 with zeros; IRs converted to f32).
  - `pub fn biquad_from(u: &[f64; 4], normalise_hz: Option<f64>) -> [f64; 5]` → `(b0, b1, b2, a1, a2)`.
  - `pub const BAND_HZ: [f64; 11] = [300, 450, 680, 1000, 1500, 2250, 3400, 5000, 7500, 11000, 16000];` (1000 Hz band pinned at 0 dB, the other 10 are θ[4..14)).
  - `pub fn minphase_fir(gains_db: &[f64], len: usize) -> Vec<f64>` in `fit::minphase`.

Mapping decisions (the implementer writes the bodies):
- **Biquad:** u = (zero radius, zero angle, pole radius, pole angle) for one complex-conjugate pair each; radius = `0.9995 · sigmoid(u)`, angle = `π · sigmoid(u)`. Identity init: zero pair = pole pair (exact cancellation). BQ_pre is scaled to |H| = 1 at 1 kHz (`normalise_hz = Some(1000.0)`); BQ_post is not normalised (`None`, b0 = 1 before scaling; IR B carries its level).
- **IR A:** log-magnitude on a 1024-point grid at 44.1 kHz, interpolated linearly in log-frequency between band centres (flat outside 300 Hz–16 kHz), gains clamped to ±24 dB (`24·tanh(θ/24)`); minimum phase via real cepstrum (fold, exp, IFFT), truncated to 128 taps with a half-Hann taper over the last 16 taps. This builds an IR from target gains; it does not smooth an existing IR (rule 3).
- **NL:** θ14 = ln r₊, θ15 = ln r₋ (each soft-clamped to [ln 1e-3, ln 1e4]), θ16 = s; K₊ = 1/r₊ (unit slope at 0⁺), K₋ = e^s / r₋ (slope e^s at 0⁻), s soft-clamped to ±ln 4. All four rounded to f32 and must stay > 0 and finite.

- [ ] **Step 1: Write the failing tests**

```rust
#[test] fn init_is_near_passthrough() {
    let p = to_params(&theta_init(1e-3), &[1.0]);
    // BQ_pre ≈ identity at 1 kHz, IR A ≈ δ, BQ_post identity
    assert!((p.ir_a[0] - 1.0).abs() < 1e-3 && p.ir_a[1..].iter().all(|v| v.abs() < 1e-3));
    assert_eq!(p.ir_a.len(), 128); assert_eq!(p.ir_b.len(), 1024);
}
#[test] fn any_theta_is_valid() {
    // 2000 seeded pseudo-random θ in [−50, 50]^21 (xorshift in the test)
    // → p.validate().is_ok(), both biquads' poles |p| ≤ 0.9995 (roots of 1 + a1 z⁻¹ + a2 z⁻²), K±, r± > 0
}
#[test] fn minphase_matches_band_gains() {
    // gains = [+6, 0, −6, 0, +12, 0, −12, 0, +3, 0, −3] dB at BAND_HZ
    // |FFT(h, 4096)| within 1.0 dB of the interpolated target for 400 Hz … 15 kHz
    // and h is minimum phase: energy of h[0..16] ≥ 90 % of total
}
#[test] fn bq_pre_unit_gain_at_1k() { /* random u → |H(e^{j2π·1000/44100})| = 1 ± 1e-9 */ }
```

- [ ] **Step 2: Run, verify failure** — `cargo check --tests` locally → unresolved imports.
- [ ] **Step 3: Implement** `param.rs` and `minphase.rs` per the mapping decisions above.
- [ ] **Step 4: Verify** — sync, **TB-TEST** `--test fit_param` → 4 passed.
- [ ] **Step 5: Commit** `feat(snaptone-fit): bounded parameter vector and min-phase IR A`

---

### Task 3: Least-squares FIR (IR B) and small dense solvers

**Files:**
- Create: `wasm/snaptone/src/fit/linalg.rs`, `wasm/snaptone/src/fit/firls.rs`
- Test: `wasm/snaptone/tests/fit_linalg.rs`

**Interfaces:**
- Consumes: `fft::xcorr` (make it reachable from `fit`, `pub(crate)` already).
- Produces (`pub`, `#[doc(hidden)]`):
  - `pub fn levinson_solve(r: &[f64], b: &[f64]) -> Option<Vec<f64>>` — symmetric Toeplitz system `T(r)·h = b` (Levinson recursion with general right-hand side), `None` if not positive definite.
  - `pub fn cholesky_solve(a: &[f64], n: usize, b: &[f64]) -> Option<Vec<f64>>` — dense SPD n×n (row-major), for the LM step.
  - `pub struct Segment<'a> { pub z: &'a [f64], pub y: &'a [f64], pub skip: usize }` — residual counted for indices `skip..z.len()`; `skip ≥ taps − 1` so history exists.
  - `pub fn fir_ls(segs: &[Segment], taps: usize, ridge: f64) -> Option<Vec<f64>>` — minimise Σ‖y − h∗z‖² over all segments; autocorrelation of z and cross-correlation z→y summed over segments (FFT), Toeplitz system with diagonal loading `(1 + ridge)·r[0]`, solved by `levinson_solve`.

- [ ] **Step 1: Write the failing tests**

```rust
#[test] fn levinson_matches_dense() { /* random SPD Toeplitz n = 64 vs cholesky_solve: max diff < 1e-9 */ }
#[test] fn fir_ls_recovers_known_fir() {
    // z = seeded white noise, 3 segments of 20 000 samples; h_true 1024 taps (decaying cosine);
    // y = h_true ∗ z; fir_ls(segs, 1024, 1e-9) → max |h − h_true| < 1e-4
}
#[test] fn fir_ls_rejects_silence() { /* z = 0 → None */ }
#[test] fn cholesky_rejects_indefinite() { /* [[1,2],[2,1]] → None */ }
```

- [ ] **Step 2: Run, verify failure** — `cargo check --tests` → unresolved imports.
- [ ] **Step 3: Implement** `linalg.rs`, `firls.rs`.
- [ ] **Step 4: Verify** — sync, **TB-TEST** `--test fit_linalg` → 4 passed.
- [ ] **Step 5: Commit** `feat(snaptone-fit): Toeplitz least-squares FIR and dense solvers`

---

### Task 4: Deterministic stimulus

**Files:**
- Create: `wasm/snaptone/src/fit/stimulus.rs`
- Modify: `wasm/snaptone/src/fit/mod.rs` (`FitError`, re-exports)
- Test: `wasm/snaptone/tests/fit_stimulus.rs`

**Interfaces:**
- Consumes: `resample::{resample, is_supported_rate}`.
- Produces (`pub`, re-exported from `fit`):
  - `pub const STIM_SECONDS: usize = 8;`
  - `pub fn stimulus_len(sr: u32) -> Result<usize, FitError>` = `8 · sr`.
  - `pub fn stimulus(sr: u32) -> Result<Vec<f32>, FitError>`.
  - `pub enum FitError { UnsupportedRate(u32), LengthMismatch { expected: usize, got: usize }, NonFinite, OutOfRange, Silent, Internal(&'static str) }` with `Display` (defined here in `fit/mod.rs`, used by all later tasks).

Content (own design, synthesised at a 48 kHz base and resampled like `testsignal::test_di`; seed `0x5EED_F17_0000_0002`, xorshift64*; everything band-limited to 20 Hz–19 kHz; 0.1 s silence at start and end; global peak ≤ 0.708 = −3 dBFS):
1. **Sweeps (3.3 s):** three synchronized exponential sine sweeps (Novák et al. 2010 form) 20 Hz → 19 kHz, 1.0 s each, 50 ms raised-cosine fades, peak amplitudes 0.0316 / 0.126 / 0.501 (−30 / −18 / −6 dBFS), 0.1 s silence between.
2. **Plucked chords (3.4 s):** 17 events every 0.2 s, each 1–4 notes (MIDI 40–76) by additive synthesis (harmonics up to 18 kHz, amplitude 1/k, decay time 0.4 s/√k, 2 ms attack, plus 5 ms of low-passed noise at the onset); event peak levels cycle −36, −24, −18, −12, −6, −3 dBFS. Not Karplus-Strong, not the test DI's score.
3. **Noise staircase (1.1 s):** white noise through a one-pole low-pass at 2 kHz, six 0.18 s steps at RMS −46, −36, −28, −22, −16, −10 dBFS, peaks soft-limited to −3 dBFS by scaling the segment.

- [ ] **Step 1: Write the failing tests**

```rust
#[test] fn stimulus_is_deterministic_and_sized() {
    for sr in [44_100, 48_000, 96_000] {
        let a = stimulus(sr).unwrap();
        assert_eq!(a.len(), 8 * sr as usize);
        assert_eq!(a, stimulus(sr).unwrap());
        let peak = a.iter().fold(0f32, |m, v| m.max(v.abs()));
        assert!(peak <= 0.708 && peak > 0.4, "{sr}: {peak}");
        assert!(a.iter().all(|v| v.is_finite()));
    }
}
#[test] fn stimulus_rejects_other_rates() { assert!(matches!(stimulus(22_050), Err(FitError::UnsupportedRate(22_050)))); }
#[test] fn stimulus_is_band_limited_at_96k() { /* energy above 20.5 kHz < 1e-6 of total (FFT of whole signal) */ }
#[test] fn stimulus_spans_levels() { /* 50 ms windows: RMS of the loudest ≥ 40 dB above the quietest non-silent one */ }
#[test] fn stimulus_is_not_the_test_di() { /* |normalised xcorr| with test_di(48000) < 0.05 for lags ±1000 */ }
```

- [ ] **Step 2: Run, verify failure** — `cargo check --tests` → unresolved imports.
- [ ] **Step 3: Implement** `stimulus.rs` (and `FitError` in `fit/mod.rs`).
- [ ] **Step 4: Verify** — sync, **TB-TEST** `--test fit_stimulus` → 5 passed.
- [ ] **Step 5: Commit** `feat(snaptone-fit): deterministic multi-level stimulus`

---

### Task 5: Fit pipeline with initialisation (no optimiser yet)

A complete, valid `fit()` that already returns a VTSI: preparation, drive-grid initialisation, IR B by least squares, export and round trip. Task 6 adds the optimiser in the marked place.

**Files:**
- Modify: `wasm/snaptone/src/fit/mod.rs` (public API + orchestration + module docs describing the method and the design-around rules)
- Create: `wasm/snaptone/src/fit/prep.rs`
- Modify: `wasm/snaptone/tests/common/mod.rs` (add `synthetic_amp`, see below)
- Test: `wasm/snaptone/tests/fit.rs`

**Interfaces:**
- Consumes: Task 1 `front`, Task 2 `theta_init`/`to_params`/`N_THETA`, Task 3 `fir_ls`/`Segment`, Task 4 `stimulus`/`FitError`, `resample::resample`, `engine::render`, `esr::esr`, `vtsi::Vtsi`.
- Produces (public API, stable for Part 3 / WASM):
  - `pub struct FitOutput { pub params: EngineParams, pub vtsi: Vtsi, pub train_esr: f64 }` — `params` are the values parsed back from `vtsi` (what the device sees); `train_esr` = `esr::esr` of `render(params, x44, 1.0)` against the delayed target over the full stimulus.
  - `pub fn fit(nam_out: &[f32], sr: u32, progress: &mut dyn FnMut(f32)) -> Result<FitOutput, FitError>` — progress values non-decreasing in [0, 1], last call exactly 1.0.
  - `pub const FIT_DELAY: usize = 8;` — target delayed by 8 samples at 44.1 kHz so the causal engine (≈4.4-sample oversampler delay) can match it; harmless on the device and for `bench::compare` (aligns ±256).
  - In `prep.rs` (`pub(crate)`): `struct Problem { x: Vec<f64>, y: Vec<f64>, chunks: Vec<(usize, usize)> }` and `fn prepare(nam_out: &[f32], sr: u32) -> Result<Problem, FitError>`.
  - Tuning constants in `fit/mod.rs`: `N_CHUNKS = 8`, `CHUNK = 8192`, `WARMUP = 2048`, `RIDGE = 1e-6`, `DRIVES = [1e-2, 0.5, 1, 2, 4, 8, 16, 32, 64, 128, 256]`.
  - Test helper `pub fn synthetic_amp(x: &[f32], sr: u32, drive: f64) -> Vec<f32>` in `tests/common/mod.rs` — generic RBJ-cookbook chain designed at `sr`: high-pass 120 Hz Q 0.7 → peaking 800 Hz +9 dB Q 0.8 → `tanh(drive·(v + 0.1)) − tanh(0.1·drive)` → low-pass 5 kHz Q 0.7 → peaking 110 Hz +6 dB Q 2 → ×0.5. Out of the engine's model class on purpose.

Pipeline decisions:
- `prepare`: check `sr` supported, `nam_out.len() == stimulus_len(sr)`, all finite (`NonFinite`), max |y| ≤ 1e4 (`OutOfRange`), RMS > 1e-7 (`Silent`) — in this order, before any allocation proportional to anything but the checked length. Then `x = resample(stimulus(sr), sr, 44_100)`, `y = resample(nam_out, sr, 44_100)` delayed by `FIT_DELAY` (truncate to `x.len()`). Chunks: start_k = WARMUP + k·(len − WARMUP − CHUNK)/(N_CHUNKS − 1), each rendered from `start_k − WARMUP` with the residual counted from `start_k` (`Segment::skip = WARMUP`).
- **Init:** for each drive in `DRIVES`: θ = `theta_init(drive)`, z = `front` on the chunks, `h_B = fir_ls(chunks, 1024, RIDGE)`, chunk ESR; keep the best θ. (Level enters only through this broadband ESR — no per-band analysis.)
- `// Task 6: refine θ here` — identity for now.
- **Final:** z = `front(to_params(θ, …), x)` over the full stimulus, `h_B = fir_ls(one segment from WARMUP, 1024, RIDGE)`; `p = to_params(θ, &h_B)`; write VTSI (`write_to` + `finalize`), parse back (`Vtsi::parse` + `EngineParams::from_vtsi`), compute `train_esr` with the parsed params. Any `None`/invalid → `Err(FitError::Internal(..))`.
- Progress: 0.0 at start, init grid up to 0.15, (Task 6: optimiser 0.15 … 0.9), final 0.9 … 1.0.

- [ ] **Step 1: Write the failing tests** (in `tests/fit.rs`)

```rust
fn run(sr: u32, sys: impl Fn(&[f32], u32) -> Vec<f32>) -> (FitOutput, BenchResult) {
    let out = fit(&sys(&stimulus(sr).unwrap(), sr), sr, &mut |_| {}).unwrap();
    let r = bench::compare(&sys(&testsignal::test_di(sr), sr), sr, &out.params);
    (out, r)
}

#[test] fn fit_rejects_bad_nam_output() {
    let n = stimulus_len(48_000).unwrap();
    let ok = vec![0.1f32; n];
    assert!(matches!(fit(&ok[..n - 1], 48_000, &mut |_| {}), Err(FitError::LengthMismatch { .. })));
    assert!(matches!(fit(&ok, 22_050, &mut |_| {}), Err(FitError::UnsupportedRate(22_050))));
    let mut bad = ok.clone(); bad[1000] = f32::NAN;
    assert!(matches!(fit(&bad, 48_000, &mut |_| {}), Err(FitError::NonFinite)));
    bad[1000] = 2e4; assert!(matches!(fit(&bad, 48_000, &mut |_| {}), Err(FitError::OutOfRange)));
    assert!(matches!(fit(&vec![0.0; n], 48_000, &mut |_| {}), Err(FitError::Silent)));
    assert!(matches!(fit(&[], 48_000, &mut |_| {}), Err(FitError::LengthMismatch { .. })));
}
#[test] fn fit_output_is_a_valid_vtsi_roundtrip() {
    let (out, _) = run(48_000, |x, sr| common::synthetic_amp(x, sr, 10.0));
    let back = EngineParams::from_vtsi(&Vtsi::parse(out.vtsi.as_bytes()).unwrap()).unwrap();
    assert_eq!(back, out.params);
    assert_eq!((back.ir_a.len(), back.ir_b.len()), (128, 1024));
}
#[test] fn fit_init_tracks_synthetic_amp() {
    let (out, r) = run(48_000, |x, sr| common::synthetic_amp(x, sr, 10.0));
    assert!(out.train_esr.is_finite() && r.esr < 0.25, "{} {r:?}", out.train_esr); // tightened in Task 6
}
#[test] fn fit_is_deterministic() { /* two fits of the same input → identical vtsi bytes */ }
#[test] fn fit_progress_is_monotone() { /* collected values non-decreasing, within [0,1], last == 1.0 */ }
```

- [ ] **Step 2: Run, verify failure** — `cargo check --tests` → `fit::fit` missing.
- [ ] **Step 3: Implement** `prep.rs` and the orchestration in `fit/mod.rs` as decided above. Module doc comment: method summary (stages, objective, stimulus) and the sentence "No level-wise or per-band harmonic analysis; level enters only through the broadband ESR over the whole stimulus (design-around rules 1–2)."
- [ ] **Step 4: Verify** — sync, **TB-TEST** `--test fit` → 5 passed.
- [ ] **Step 5: wasm32 check** — `ssh testbox "tb-run 'gp200editor:snaptone-wasm-check (cachytop)' -- bash -lc 'rustup target add wasm32-unknown-unknown >/dev/null && cd ~/work/gp200editor/wasm/snaptone && cargo check --lib --target wasm32-unknown-unknown'"` → OK.
- [ ] **Step 6: Commit** `feat(snaptone-fit): fit pipeline with drive-grid initialisation`

---

### Task 6: Direct optimisation (Levenberg–Marquardt, IR B eliminated)

**Files:**
- Create: `wasm/snaptone/src/fit/lm.rs`
- Modify: `wasm/snaptone/src/fit/mod.rs` (call the optimiser at the Task 5 marker; progress 0.15 … 0.9)
- Test: `wasm/snaptone/tests/fit.rs` (extend)

**Interfaces:**
- Consumes: Task 1 `front`, `FirConvolver`; Task 2 `to_params`, `N_THETA`; Task 3 `fir_ls`, `cholesky_solve`, `Segment`; Task 5 `Problem`, constants.
- Produces: `pub(crate) fn refine(prob: &Problem, theta0: [f64; N_THETA], progress: &mut dyn FnMut(f32)) -> [f64; N_THETA]` — never returns a θ with higher chunk ESR than `theta0`. Constants `MAX_ITERS = 12`, `FD_STEP = 1e-4`, `LAMBDA0 = 1e-2`.
- Produces (test hook, `#[doc(hidden)] pub` in `fit/mod.rs`): `pub fn fit_linear_only(nam_out: &[f32], sr: u32) -> Result<FitOutput, FitError>` — the Task 5 pipeline with `DRIVES = [1e-2]` and no `refine` (the linear baseline).

Algorithm (one reasonable reading; implementer chooses loop details):
```
θ ← θ0; h_B ← fir_ls(front(θ) on chunks)
repeat ≤ MAX_ITERS:
    z  = front(θ) on chunks;  ŷ = h_B ∗ z;  e = y − ŷ          (counted samples only)
    for i in 0..N_THETA: J[:,i] = (h_B ∗ front(θ + FD_STEP·e_i) − ŷ) / FD_STEP   (forward differences, FirConvolver of h_B built once per iteration)
    solve (JᵀJ + λ·diag(JᵀJ)) δ = Jᵀe via cholesky_solve
    θ' = θ + δ;  h_B' = fir_ls(front(θ'))                       (variable projection: IR B re-solved for every trial)
    ESR(θ', h_B') < ESR(θ, h_B) ? accept, λ /= 3 : reject, λ *= 4 (max 4 rejections per iteration)
    stop when the relative ESR gain of two consecutive accepted steps < 1e-3
```
Runtime levers if the gate fails, in this order: reuse the h_B spectrum, `N_CHUNKS` 8 → 6, `MAX_ITERS` 12 → 8, `realfft` (Global Constraints). No threads.

- [ ] **Step 1: Write the failing tests** (initial limits; after the first green run tighten each ESR limit to measured × 1.25, rounded up to 2 significant digits, and note the measured values in the commit message)

```rust
#[test] fn fit_self_consistency() {
    // target = engine itself at 44.1 kHz with params from a non-trivial θ (bands ±6 dB, drive 8, s = 0.3,
    // BQ_post resonant) and a decaying 600-tap h_B
    let (_, r) = run(44_100, |x, _| engine::render(&target_params(), x, 1.0));
    assert!(r.esr < 0.01, "{r:?}");
    assert!(r.gain_db.abs() < 1.0, "level convention input_gain = 1: {r:?}");
}
#[test] fn fit_tracks_synthetic_amp() {
    for drive in [3.0, 10.0, 30.0] {
        let (_, r) = run(48_000, |x, sr| common::synthetic_amp(x, sr, drive));
        assert!(r.esr < 0.05, "drive {drive}: {r:?}");
    }
}
#[test] fn fit_beats_linear_baseline() {
    // baseline = Task 5 pipeline forced to drive 1e-2 and no refinement (expose #[doc(hidden)] pub fn fit_linear_only)
    // ESR(fit) ≤ 0.5 · ESR(baseline) for synthetic_amp drive 10
}
#[test] fn fit_clean_models() {
    // identity (y = 0.5·x) and a pure RBJ peaking EQ: bench ESR < 0.02, nl rates ≤ 2 (quasi-linear at −3 dBFS)
}
#[test] fn fit_hard_clipper() {
    // y = clamp(40·x, −0.3, 0.3) at 48 kHz: params finite in f32, poles ≤ 0.9995, ESR < 0.5 · linear baseline
}
#[test] fn fit_latency_and_polarity() {
    // synthetic_amp drive 10 delayed by 37 samples, and negated: each ESR ≤ 1.2 × plain ESR + 1e-3
}
#[test] fn fit_rates_synthetic() { /* synthetic_amp drive 10 at 44.1 k and 96 k: ESR < 0.05, VTSI round trip ok */ }
#[test] fn fit_runtime_48k() {
    if cfg!(debug_assertions) { eprintln!("fit_runtime_48k: skipped in debug"); return; }
    // time fit() only (not stimulus, not the system): assert < 3.0 s, print the time
}
```

- [ ] **Step 2: Run, verify failure** — sync, **TB-TEST** `--test fit` → new tests fail on the ESR limits (init only).
- [ ] **Step 3: Implement** `lm.rs`, wire it into `fit()`.
- [ ] **Step 4: Verify** — sync, **TB-TEST** `--test fit -- --nocapture` → all pass; runtime printed < 3 s. Then tighten the limits as described and rerun → pass.
- [ ] **Step 5: Re-run the wasm32 check** (Task 5 Step 5) → OK.
- [ ] **Step 6: Commit** `feat(snaptone-fit): Levenberg-Marquardt refinement on simulator ESR` (body: measured ESRs + runtime)

---

### Task 7: CLI `snaptone-fit`

**Files:**
- Create: `wasm/snaptone/src/namrender.rs` (`#[cfg(feature = "bench-cli")] pub mod namrender;` in `lib.rs`) — `render_nam` moved from `src/bin/snaptone-bench.rs` unchanged
- Modify: `wasm/snaptone/src/bin/snaptone-bench.rs` (use `snaptone::namrender::render_nam`)
- Create: `wasm/snaptone/src/bin/snaptone-fit.rs`
- Modify: `wasm/snaptone/Cargo.toml` (`[[bin]] snaptone-fit`, `required-features = ["bench-cli"]`)
- Test: `wasm/snaptone/tests/fit_cli.rs`

**Interfaces:**
- Consumes: `bench::nam_header`, `fit::{stimulus, fit}`, `namrender::render_nam(nam_render: &Path, model: &Path, input: &[f32]) -> Result<Vec<f32>, String>`.
- Produces: `snaptone-fit <model.nam> -o <out.vtsi> [--nam-render <path>]`; nam-render from `--nam-render`, else `$NAM_RENDER`, else `nam-render` on PATH (same as snaptone-bench). Writes the 8192-byte VTSI, prints `name<TAB>arch<TAB>train_esr<TAB>fit_ms` (train_esr `{:.6}`), exit 0; usage/IO/fit errors → message on stderr, exit 1, no output file left behind.

- [ ] **Step 1: Write the failing tests** — run the built binary via `env!("CARGO_BIN_EXE_snaptone-fit")` (requires `--features bench-cli`):

```rust
#[test] fn cli_usage_errors() { /* no args, missing -o, unknown flag → exit 1, stderr starts with "snaptone-fit:" */ }
#[test] fn cli_fits_wavenet_testmodel() {
    let Ok(nr) = std::env::var("NAM_RENDER") else { eprintln!("cli_fits_wavenet_testmodel: skipped (NAM_RENDER not set)"); return };
    // tempdir; snaptone-fit ../nam/testdata/wavenet.nam -o out.vtsi --nam-render $nr → exit 0,
    // stdout "wavenet\tWaveNet\t…", out.vtsi is 8192 B and parses; snaptone-bench on it → exit 0
}
#[test] fn cli_rejects_unsupported_rate() { /* temp copy of wavenet.nam with "sample_rate": 22050 → exit 1, no out file */ }
```

- [ ] **Step 2: Run, verify failure** — sync, build nam-render (Global Constraints), **TB-TEST** `--features bench-cli --test fit_cli` with `NAM_RENDER=…` → fails (binary missing).
- [ ] **Step 3: Implement** the move and the CLI (argument parsing in the style of `snaptone-bench`; write via a temp name in the target directory + rename, remove on error).
- [ ] **Step 4: Verify** — same command → 3 passed; also `--test bench` still green.
- [ ] **Step 5: Commit** `feat(snaptone-fit): snaptone-fit CLI over nam-render`

---

### Task 8: Public quality gate — regression over the MIT test models

**Files:**
- Create: `wasm/snaptone/tests/fit_regression.rs`

**Interfaces:**
- Consumes: `fit::{stimulus, fit}`, `bench::{compare, nam_header}`, `testsignal::test_di`, `namrender::render_nam` (feature `bench-cli`), `wasm/nam/testdata/*.nam` (MIT).
- Produces: `const LIMITS: &[(&str, f64)]` — per case ESR limit; the gate the controller and CI rely on.

Cases: `wavenet`, `lstm`, `slimmable_container`, `A2` (all 48 kHz), plus `wavenet@44100` and `lstm@96000` (temp copies with the top-level `"sample_rate": 48000` replaced; skip a case with a printed note if nam-render exits 2 for it). For each case: `fit(render_nam(stimulus(sr)))`, then `compare(render_nam(test_di(sr)), sr, &out.params)`; print `case<TAB>arch<TAB>esr<TAB>gain_db<TAB>train_esr<TAB>fit_ms`; assert `esr ≤ limit` and `fit_ms < 3000` for 48 kHz cases. If `SNAPTONE_RECORD=1`, print and do not assert.

- [ ] **Step 1: Write the test** with all limits `f64::NAN` placeholders and an assertion that fails on NaN ("limit not recorded").
- [ ] **Step 2: Run, verify failure** — sync, **TB-TEST** `--features bench-cli --test fit_regression -- --nocapture` with `NAM_RENDER=…` → fails with "limit not recorded".
- [ ] **Step 3: Record** — same command with `SNAPTONE_RECORD=1` → table printed. Set each limit = measured × 1.2, rounded up to 2 significant digits. Any case with ESR > 0.3 is reported to the controller in the task report (toy models can be odd; do not tune the fit against single MIT models).
- [ ] **Step 4: Verify** — same command without `SNAPTONE_RECORD` → all pass. Run the full suite **TB-TEST** `--features bench-cli` and `bash scripts/local-ci.sh rust` on testbox → green.
- [ ] **Step 5: Commit** `test(snaptone-fit): ESR regression over the MIT NAM test models` (body: the recorded table)

---

### Task 9: Provenance record and method note

**Files:**
- Modify: `docs/snaptone-fit-provenance.md` (section "Clean-room record": Part 2 entry; new short section "Fit-Verfahren (Teil 2)")

**Interfaces:**
- Consumes: the task reports of Tasks 1–8 (files and literature each author opened), `fit/mod.rs` module docs.
- Produces: the provenance entry the patent-attorney check relies on.

- [ ] **Step 1: Write the Part 2 entry** (German, like the doc): authors = the subagents of this plan (task numbers), sources actually opened (union of the task reports: spec, `docs/snaptone-vtsi.md`, provenance doc, this plan, public `wasm/snaptone`/`wasm/nam` code, MIT test models, literature with full citations), explicit statement "kein Zugriff auf `~/claude/gp200-re`, auf andere Pläne/Specs oder Git-Historie"; any deviation reported by a task is listed verbatim.
- [ ] **Step 2: Write "Fit-Verfahren (Teil 2)"** — 8–12 lines: stimulus (sweeps, plucked chords, noise staircase), resampling to 44.1 kHz, drive-grid start, LM on all block parameters with IR B by least squares, min-phase IR A from band gains, export; then one line per design-around rule stating how the fit complies (1/2: no breakup value, no per-band harmonic-onset search, no product split; 3: no magnitude smoothing with original phase; 4: used).
- [ ] **Step 3: Verify** — `grep -n "Teil 2" docs/snaptone-fit-provenance.md` shows both sections; the gate banner at the top stays unchanged.
- [ ] **Step 4: Commit** `docs(snaptone): clean-room record and method note for the Part 2 fit`

---

### Task 10: Private acceptance gate (controller only)

Not for fit authors. The controller runs it outside the fit authors' view; fit authors never see private files, paths or names.

- [ ] **Step 1:** Controller builds `snaptone-fit` and `snaptone-bench` (release, `--features bench-cli`) on testbox, then for each of the 15 private models: `snaptone-fit <model> -o <tmp>.vtsi` and `snaptone-bench <model> <tmp>.vtsi`; compares the ESR with editor reference × 1.10 (spec §5.5) and checks fit time < 3 s for 48 kHz models.
- [ ] **Step 2:** Pass on all models → note in the controller's report (counts only) and proceed to Part 3.
- [ ] **Step 3:** Any failure → hand back to the fit author **only** a table of anonymous index (`#1 … #15`), our ESR, and the limit ESR — no names, architectures, paths or other data. The fit author improves the method using public tests only (Tasks 5–8 stay green; limits may only be tightened) and the controller reruns. After 3 failed rounds: stop and escalate to Manuel.
