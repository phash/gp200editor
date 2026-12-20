# NAM → SnapTone Part 3 (Browser + Beta) Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** A user drops a `.nam` file on the unlisted page `/nam`, the browser converts it to a SnapTone VTSI (NAM inference + our Rust fit, both WebAssembly in a Web Worker), and the user downloads the `.vtsi` or writes it via USB to SnapTone slot 1 or 2; beta testers are invited by a site banner and report through the existing feedback form.

**Architecture:** Two wasm modules built from repo sources and committed as artefacts: `nam.wasm` (NeuralAmpModelerCore via Emscripten, existing C ABI `wasm/nam/nam_wrapper.h`) and `snaptone_web_bg.wasm` (new wasm-bindgen crate `wasm/snaptone-web` over `wasm/snaptone`). A pure TS pipeline `runConversion()` drives both (testable in Node with the real artefacts); a thin worker wraps it; the `/nam` page uses the shared MIDI context and the Part 1 upload core.

**Tech Stack:** Rust 1.88+ (`wasm32-unknown-unknown`, wasm-bindgen `=0.2.130`), Emscripten (pinned Docker image `emscripten/emsdk`), Next.js 15 (webpack 5 workers), React 19, next-intl (7 locales), Vitest, Playwright.

**Spec:** `docs/superpowers/specs/2026-12-20-nam-to-snaptone-design.md` (§5.1, §5.4, §5.6–§5.9, §6 phases 4–5). Deviations decided by Manuel on 2026-12-20 are listed under Global Constraints and win over the spec.

## Global Constraints

- Pipeline entirely in a Web Worker; `.nam` never leaves the user's machine (no upload, no fetch with model data, no file names in analytics).
- Supported model rates 44 100 / 48 000 / 96 000 Hz; any other → clear error message.
- Total budget (model load + inference + fit) ≤ 30 s on a mid-range laptop for the largest common WaveNet; single-threaded, no SharedArrayBuffer, no COOP/COEP, no `blob:` workers.
- Both wasm modules together < 3 MB gzip; loaded only on `/nam`.
- Upload per spec §5.6: slot SnapTone 1 / 2 (`slot: 0 | 1`), name ≤ 16 ASCII (input filtered while typing), no effect change (#98), abort + total timeout + progress, on error a clear message with the hint "Gerät aus- und einschalten", VTSI download stays available. The upload reads no device ack: word the result as "gesendet", never "gespeichert".
- Minimum firmware 1.8.x: older firmware → hint, upload still allowed.
- Matomo: `trackEvent('SnapTone', 'Convert'|'Upload'|'Download'|'Error', <architecture|errorCode>)`; no file names, no free text; no "Shown" events.
- All UI strings in 7 locales (`de, en, es, fr, it, pt, pt-BR`), real translations; `messages-parity` and `messages-usage` green.
- Licence notices: NeuralAmpModelerCore (MIT), Eigen (MPL-2.0), nlohmann/json (MIT), realfft/rustfft (MIT OR Apache-2.0) in `THIRD_PARTY_NOTICES.md` and on the page.
- **Deviation (Manuel 2026-12-20): `/nam` is public but unlisted** — `robots: { index: false, follow: false }`, not in sitemap, navbar, help or `robots.txt`, no CHANGELOG entry; a prominent beta warning instead of the spec's admin gate. No SEO goal yet.
- **Deviation: feedback goes through the site form** — links to `/feedback?from=/nam&category=BUG` (form already reads `from` and `category`); no GitHub issue as collection point.
- **Deviation: build tooling** — `cargo build --target wasm32-unknown-unknown` + `wasm-bindgen --target web` (CLI 0.2.130 on testbox) instead of wasm-pack; Emscripten via a pinned `emscripten/emsdk` Docker image run through `tb-run` on testbox.
- **Deviation: artefact location** — `src/wasm-dist/` (imported by the worker, so webpack emits content-hashed assets; avoids `public/sw.js` cache-first staleness) instead of `public/wasm/`.
- Never put Valeton binaries, captures, VTSIs or decompiled code into the repo; implementers never open `~/claude/gp200-re`.
- Heavy runs (cargo wasm builds, Emscripten, Playwright, full `npm run ci`) only on testbox via `tb-run`, in the copy `~/work/gp200editor-p3` (rsync from the worktree with the CLAUDE.md excludes plus `--exclude wasm/nam/build`); quick single checks (< 30 s) may run locally.
- `npm install --legacy-peer-deps`, never `npm ci`. Commits end with `Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>`.

## Review Focus

1. A `.nam` whose JSON lacks `sample_rate` or has an unsupported rate, or is not JSON at all → a translated error before any wasm work, never a hung progress bar (Task 3 tests).
2. A wasm panic or C++ exception inside the worker → the page shows `internal` error and the worker is terminated; the next conversion works (Task 3, Task 5 tests).
3. USB disconnect or status change mid-upload → upload aborts, UI shows error + power-cycle hint, download still offered (Task 4 test).
4. User drops a second file or leaves the page while converting → old worker terminated, no stale result shown (Task 5 test).
5. Committed artefacts out of date with their sources → CI fails with a message naming `scripts/build-wasm.sh` (Task 2 test).

---

### Task 1: `snaptone-web` wasm-bindgen crate

**Files:**
- Create: `wasm/snaptone-web/Cargo.toml`, `wasm/snaptone-web/src/lib.rs`, `wasm/snaptone-web/Cargo.lock` (committed)
- Modify: `.gitignore`, `.dockerignore`, `tsconfig.json` exclude (add `wasm/snaptone-web/target`), `scripts/local-ci.sh` rust stage (also `cargo test --release` in `wasm/snaptone-web`)

**Interfaces:**
- Consumes: `snaptone::fit::{fit, stimulus, stimulus_len, FitError}`, `snaptone::resample::SUPPORTED_SAMPLE_RATES`, `snaptone::bench` / `snaptone::testsignal` (whatever `fit_regression.rs` uses to compute the bench ESR on the test DI), `snaptone::vtsi::VTSI_SIZE`.
- Produces (JS names via wasm-bindgen, `--target web`):
  - `stimulus(sr: u32) -> Float32Array` (throws `JsError` "unsupported_rate" for other rates)
  - `fit(nam_out: Float32Array, sr: u32, on_progress: Function) -> FitResult` where `FitResult { vtsi: Uint8Array (8192 B), train_esr: f64 }`; errors thrown as `JsError` whose message is exactly one code: `unsupported_rate | length_mismatch | non_finite | out_of_range | silent | internal`
  - `test_di(sr: u32) -> Float32Array` — the public test DI used by `fit_regression`
  - `bench_esr(vtsi: Uint8Array, nam_di_out: Float32Array, sr: u32) -> f64` — same measure as `snaptone-bench` (level-matched, lag search)

- [ ] **Step 1: Write failing native tests** in `wasm/snaptone-web/src/lib.rs` `#[cfg(test)]`, testing the plain-Rust inner functions the bindgen layer calls (`fit_inner`, `stimulus_inner`, `error_code`): `error_code(&FitError::Silent) == "silent"` for every variant; `stimulus_inner(22050)` is `Err("unsupported_rate")`; `fit_inner` on a zero vector of `stimulus_len(48000)` returns `Err("silent")`.
- [ ] **Step 2: Run** `cd wasm/snaptone-web && cargo test` — expected FAIL (functions missing).
- [ ] **Step 3: Implement.** `crate-type = ["cdylib", "rlib"]`; deps `snaptone = { path = "../snaptone", default-features = false }`, `wasm-bindgen = "=0.2.130"`, `js-sys` matching, `console_error_panic_hook`. `[profile.release]` `opt-level = "s"`, `lto = true`, `codegen-units = 1`. Validate every input before calling into `snaptone` so no library panic is reachable from JS; install the panic hook in a `#[wasm_bindgen(start)]`. Progress: call `on_progress` with the fit's `f32` (0..1); ignore call errors.
- [ ] **Step 4: Run** `cargo test` (native) and on testbox `cargo build --release --target wasm32-unknown-unknown` in `wasm/snaptone-web` — both PASS.
- [ ] **Step 5: Commit** `feat(snaptone-web): wasm-bindgen wrapper for stimulus, fit and bench ESR`.

### Task 2: Reproducible wasm build + committed artefacts

**Files:**
- Create: `scripts/build-wasm.sh`, `src/wasm-dist/` (`nam.mjs`, `nam.wasm`, `snaptone_web.js`, `snaptone_web_bg.wasm`, `snaptone_web.d.ts`, `manifest.json`), `tests/unit/wasm-artifacts.test.ts`, `scripts/wasm-source-hash.mjs`
- Modify: `wasm/nam/CMakeLists.txt` (EMSCRIPTEN branch: skip `nam-render`/`test_wrapper`, add `nam_wasm` link target), `.eslintrc.json` (`ignorePatterns: ["src/wasm-dist/**"]`), `docs/testing.md`

**Interfaces:**
- Produces: `src/wasm-dist/nam.mjs` — Emscripten ES module factory `createNamModule(opts?: { locateFile?, wasmBinary? }) => Promise<NamModule>` exporting `_nam_load, _nam_sample_rate, _nam_prewarm, _nam_process, _nam_free, _malloc, _free, HEAPU8, HEAPF32, UTF8ToString`; `src/wasm-dist/snaptone_web.js` (default `init(input?)` + Task 1 exports); `manifest.json` `{ sourceHash: string, artifacts: { [file]: sha256 }, toolchain: { rust, wasmBindgen, emsdk } }`; `scripts/wasm-source-hash.mjs` exporting `computeSourceHash(repoRoot): string`.

- [ ] **Step 1: Write failing test** `tests/unit/wasm-artifacts.test.ts` (`// @vitest-environment node`): every file in `manifest.artifacts` exists and its sha256 matches; `computeSourceHash(root) === manifest.sourceHash`, failure message `"wasm artefacts stale: run scripts/build-wasm.sh on testbox"`; gzip size of `nam.wasm` + `snaptone_web_bg.wasm` < 3 * 1024 * 1024.
- [ ] **Step 2: Run** `npx vitest run tests/unit/wasm-artifacts.test.ts` — FAIL (no manifest).
- [ ] **Step 3: Implement `computeSourceHash`** over, in sorted path order: `wasm/snaptone/{Cargo.toml,Cargo.lock,src/**}`, `wasm/snaptone-web/{Cargo.toml,Cargo.lock,src/**}`, `wasm/nam/{CMakeLists.txt,nam_wrapper.h,nam_wrapper.cpp}`, the submodule commit of `wasm/nam/NeuralAmpModelerCore` (read from `git ls-tree HEAD wasm/nam/NeuralAmpModelerCore`, fallback `.git` absent → read `wasm/nam/.submodule-commit` written by the build), and `scripts/build-wasm.sh` itself. sha256 hex.
- [ ] **Step 4: Implement `scripts/build-wasm.sh`** (runs on testbox): `git submodule update --init --recursive`; Rust: `cargo build --release --target wasm32-unknown-unknown` in `wasm/snaptone-web` with `RUSTFLAGS="-C target-feature=+simd128"`, then `wasm-bindgen --target web --out-dir src/wasm-dist`; NAM: `docker run --rm -v "$PWD":/src -w /src emscripten/emsdk:<pinned tag> emcmake cmake -S wasm/nam -B wasm/nam/build-wasm -DCMAKE_BUILD_TYPE=Release && cmake --build …` with flags `-O3 -msimd128 -fwasm-exceptions` (compile + link), `-sMODULARIZE -sEXPORT_ES6 -sEXPORT_NAME=createNamModule -sENVIRONMENT=web,worker,node -sALLOW_MEMORY_GROWTH -sFILESYSTEM=0` (drop `FILESYSTEM=0` only if the link fails, note it in the report), exported functions and runtime methods listed above; output `nam.mjs` + `nam.wasm` into `src/wasm-dist/`; finally write `manifest.json`. Pick the newest stable emsdk tag and pin it in the script.
- [ ] **Step 5: Run** on testbox via `tb-run`: `bash scripts/build-wasm.sh`; copy `src/wasm-dist/` back; locally `npx vitest run tests/unit/wasm-artifacts.test.ts` — PASS. Report sizes (raw + gzip) per artefact.
- [ ] **Step 6: Commit** `build(wasm): reproducible nam.wasm and snaptone-web artefacts with source-hash check`.

### Task 3: Conversion pipeline (pure TS + worker + client)

**Files:**
- Create: `src/core/namMeta.ts`, `src/core/namConvert.ts`, `src/workers/namConvert.worker.ts`, `src/lib/namConvertClient.ts`, `tests/unit/namMeta.test.ts`, `tests/unit/namConvert.wasm.test.ts`, `tests/unit/namConvertClient.test.ts`

**Interfaces:**
- Consumes: Task 2 `src/wasm-dist/*`.
- Produces:
  - `parseNamMeta(json: string): { architecture: string; sampleRate: number; name: string | null }` — throws `NamConvertError('invalid_file')` on bad JSON / missing `architecture`; `sampleRate` defaults to 48000 when absent (same as `nam_sample_rate`); `name` from `metadata.name`.
  - `type ConvertPhase = 'load' | 'inference' | 'fit'`; `type ConvertErrorCode = 'invalid_file' | 'unsupported_rate' | 'model_error' | 'silent' | 'fit_failed' | 'internal' | 'aborted'`; `class NamConvertError extends Error { code: ConvertErrorCode }`.
  - `interface ConvertResult { vtsi: Uint8Array; trainEsr: number; architecture: string; sampleRate: number; suggestedName: string; timings: { loadMs: number; inferenceMs: number; fitMs: number } }`
  - `runConversion(mods: { nam: NamModule; snaptone: SnaptoneWeb }, json: string, onProgress: (phase: ConvertPhase, fraction: number) => void): Promise<ConvertResult>` — parse meta, reject unsupported rate before any wasm call, `nam_load` (error string → `model_error` or `unsupported_rate`), `nam_prewarm`, `stimulus(sr)`, inference in blocks of `sr` samples (progress per block), `fit` (progress), `nam_free` in `finally`. `suggestedName` = ASCII-filtered `name` or empty, max 16.
  - `src/workers/namConvert.worker.ts`: message `{ type: 'convert', json: string }` → posts `{ type: 'progress', phase, fraction }`, then `{ type: 'done', result }` (vtsi buffer transferred) or `{ type: 'error', code }`. Loads modules once, lazily.
  - `convertNam(json: string, onProgress, signal?: AbortSignal): Promise<ConvertResult>` in `src/lib/namConvertClient.ts` — creates `new Worker(new URL('../workers/namConvert.worker.ts', import.meta.url), { type: 'module' })` per call, terminates it on done/error/abort; abort → `NamConvertError('aborted')`; worker `error` event → `internal`.

- [ ] **Step 1: Write failing tests.**
  - `namMeta.test.ts`: valid wavenet JSON → `{ architecture: 'WaveNet', sampleRate: 48000 }`; missing `sample_rate` → 48000; `"not json"` → code `invalid_file`; metadata name `"Bläck Amp"` → suggested name `"Blck Amp"` via the same filter the UI uses (export `filterSnapToneName(s: string): string` from `src/core/namMeta.ts`: keep printable ASCII 0x20–0x7E, max 16).
  - `namConvert.wasm.test.ts` (`// @vitest-environment node`, timeout 120 s, loads the real artefacts from `src/wasm-dist` via `fs`): for `wasm/nam/testdata/wavenet.nam` and `lstm.nam`, `runConversion` returns a 8192-byte VTSI; then render `test_di(sr)` through `nam.wasm` and assert `bench_esr(vtsi, out, sr)` ≤ the limits of `wasm/snaptone/tests/fit_regression.rs` for that model; phases arrive in order `load → inference → fit` with non-decreasing fractions ending at 1; a JSON with `"sample_rate": 22050` rejects with `unsupported_rate` and never calls `nam_load` (spy); `"{}"` rejects with `invalid_file`.
  - `namConvertClient.test.ts`: with a fake `Worker` class: progress messages forwarded; `abort()` terminates the worker and rejects `aborted`; worker `error` event → `internal`; a second `convertNam` call while the first runs uses a new worker.
- [ ] **Step 2: Run** `npx vitest run tests/unit/namMeta.test.ts tests/unit/namConvertClient.test.ts` locally and `tests/unit/namConvert.wasm.test.ts` on testbox — FAIL.
- [ ] **Step 3: Implement** per Interfaces. Allocate wasm input/output buffers once per inference via `_malloc`; re-read `HEAPF32` after every call (memory growth detaches views).
- [ ] **Step 4: Run** the three test files (wasm test on testbox) — PASS; report wasm ESR next to the native regression values and the Node timings.
- [ ] **Step 5: Commit** `feat(nam): in-browser conversion pipeline and worker`.

### Task 4: MIDI raw send, reply log and upload hook

**Files:**
- Modify: `src/hooks/useMidiSend.ts` (+ `sendRawSysEx(msg: Uint8Array): void`), `src/hooks/useMidiDevice.ts` (forward it; + `addRawListener(cb: (data: Uint8Array) => void): () => void`, called for every incoming message before existing handling, survives the temporary `onmidimessage` swaps), their tests
- Create: `src/hooks/useSnapToneUpload.ts`, `tests/unit/hooks/useSnapToneUpload.test.ts`

**Interfaces:**
- Consumes: `buildSnapToneStream`, `buildSnapToneChunks` (`src/core/SnapToneCodec.ts`), `uploadSnapTone`, `SNAPTONE_INTER_CHUNK_DELAY_MS` (`src/core/snapToneUpload.ts`), `useMidiDeviceContext()`.
- Produces: `useSnapToneUpload(): { state: 'idle' | 'sending' | 'sent' | 'error'; progress: number /*0..1*/; errorCode: 'not_connected' | 'disconnected' | 'timeout' | 'aborted' | 'send_failed' | null; replyLog: string[] /* hex lines, max 200 */; upload(vtsi: Uint8Array, name: string, slot: 0 | 1): Promise<void>; abort(): void }`. Timeout 15 000 ms. The reply log records every incoming SysEx from upload start until 3 s after the last chunk.

- [ ] **Step 1: Write failing tests** (fake MIDI context): upload while `status !== 'connected'` → `errorCode 'not_connected'`, nothing sent; happy path sends 45 chunks in order, `state 'sent'`, progress 1; status flips to `'disconnected'` after chunk 10 → aborted with `'disconnected'`, no further chunk; an incoming `F0 … F7` during the upload appears in `replyLog` as space-separated hex; `addRawListener` returns an unsubscribe that stops delivery; existing `useMidiDevice`/`useMidiSend` tests still pass.
- [ ] **Step 2: Run** `npx vitest run tests/unit/hooks` — new tests FAIL.
- [ ] **Step 3: Implement.** `sendRawSysEx` throws `'Not connected'` synchronously when there is no output (the hook maps it to `send_failed`).
- [ ] **Step 4: Run** — PASS.
- [ ] **Step 5: Commit** `feat(device): raw SysEx send, reply listener and SnapTone upload hook`.

### Task 5: `/nam` page, i18n, analytics, SEO

**Files:**
- Create: `src/app/[locale]/nam/page.tsx` (server: metadata + client component), `src/components/nam/NamConverter.tsx`, `src/components/nam/NamLicenses.tsx`, `THIRD_PARTY_NOTICES.md`, `tests/unit/components/NamConverter.test.tsx`, `tests/unit/nam-messages.test.ts`
- Modify: `messages/{de,en,es,fr,it,pt,pt-BR}.json` (new namespace `namConvert`), `src/lib/analytics.ts` (`'SnapTone'` in `AnalyticsCategory`) + its test, `tests/unit/seo-noindex.test.ts` (`/nam` case), `tests/unit/sitemap.test.ts` (`/nam` absent), `next.config.mjs` (add `'wasm-unsafe-eval'` to `script-src`)

**Interfaces:**
- Consumes: `convertNam`, `NamConvertError`, `filterSnapToneName` (Task 3), `useSnapToneUpload` (Task 4), `DeviceStatusBar` (connect/status/unsupported browser), `deviceInfo.firmwareValues` from `useMidiDeviceContext()`, `trackEvent`, `buildAlternates`.
- Produces: page at `/nam` with `data-testid`s `nam-beta-warning`, `nam-dropzone`, `nam-progress`, `nam-result`, `nam-name-input`, `nam-slot-1`, `nam-slot-2`, `nam-upload`, `nam-download`, `nam-error`, `nam-reply-log`, `nam-feedback-link`.

- [ ] **Step 1: Write failing tests.**
  - `NamConverter.test.tsx` (mock `convertNam` and `useSnapToneUpload`): beta warning always visible; dropping a file > 20 MB shows `invalid_file` error without calling `convertNam`; progress shows phase label + percent; on success the name input is prefilled from `suggestedName` and typing `"Ä!x"` yields `"!x"`; name longer than 16 is cut; download creates a `Blob` of 8192 bytes named `<name or 'snaptone'>.vtsi` and tracks `('SnapTone','Download', architecture)`; upload button disabled unless connected; upload error shows `nam-error` with the power-cycle hint and the download button stays enabled; firmware `[1,7,…]` shows the firmware hint but upload stays enabled; dropping a second file during conversion aborts the first (abort spy) and the stale result never renders; `nam-feedback-link` href is `/feedback?from=/nam&category=BUG`; after an upload the reply log is shown with a copy button.
  - `nam-messages.test.ts`: every `namConvert.*` key exists in all 7 locales, non-empty, and for non-English locales differs from `en` (same pattern as `tests/unit/whats-new-messages.test.ts`).
  - `seo-noindex.test.ts`: `/nam` `generateMetadata` → `robots { index: false, follow: false }`; `sitemap.test.ts`: no URL ends with `/nam`.
- [ ] **Step 2: Run** these tests — FAIL.
- [ ] **Step 3: Implement.** Layout per spec §5.7 sketch (drop zone, model line `name · architecture · rate`, progress, name + slot radio, `[Auf GP-200 schreiben]`, `[.vtsi herunterladen]`), above it the beta warning (inofficial, beta, device may need a power cycle, keep a backup of the slot, Chrome/Edge needed for USB, conversion works in every browser), below it the feedback call-to-action and `NamLicenses`. Events: `Convert` (architecture) on success, `Upload` on `sent`, `Error` (code). Strings only via `useTranslations('namConvert')`. Copy text in German first, then translate to the other six locales.
- [ ] **Step 4: Run** the tests plus `npx vitest run tests/unit/messages-parity.test.ts tests/unit/messages-usage.test.ts tests/unit/lib/analytics.test.ts` and `npm run lint`, `npx tsc --noEmit` — PASS.
- [ ] **Step 5: Commit** `feat(nam): unlisted /nam beta page with conversion, download and USB upload`.

### Task 6: Beta-tester banner

**Files:**
- Create: `src/components/BetaTesterBanner.tsx`, `src/lib/betaBanner.ts`, `tests/unit/lib/betaBanner.test.ts`, `tests/unit/components/BetaTesterBanner.test.tsx`
- Modify: `src/app/[locale]/layout.tsx` (mount client-only above `<main>`), `messages/*.json` (namespace `betaBanner`: `text`, `cta`, `dismiss`), `tests/unit/nam-messages.test.ts` (cover `betaBanner`)

**Interfaces:**
- Consumes: `isAutomatedClient`, `safeStorage`, `isOtherModalOpen`, `isExcludedPath` from `src/lib/whatsNew.ts`; `trackEvent('Announcement', …)`.
- Produces: `BETA_BANNER_ID = 'nam-beta-2026-12'`, storage key `pf.betaBanner.dismissed`; `shouldShowBetaBanner(pathname: string, env: { webdriver: boolean; ua: string; dismissed: string | null; modalOpen: boolean }): boolean` — false on `/nam`, on `isExcludedPath` paths, for automated clients, when dismissed with the current ID, or while another modal (WhatsNewDialog) is open.

- [ ] **Step 1: Write failing tests:** `shouldShowBetaBanner` truth table for each condition (locale-prefixed paths like `/de/nam` count as `/nam`); component renders link to `/nam` (via `@/i18n/routing` `Link`), dismiss stores the ID and hides it, tracks `('Announcement','Dismiss', BETA_BANNER_ID)`, CTA click tracks `('Announcement','Click', BETA_BANNER_ID)`; nothing rendered on the server pass (mounted flag).
- [ ] **Step 2: Run** — FAIL. **Step 3: Implement.** **Step 4: Run** — PASS.
- [ ] **Step 5: Commit** `feat(nam): dismissible beta-tester banner`.

### Task 7: Browser verification, runtime, docs, cleanup

**Files:**
- Create: `tests/e2e/nam.spec.ts`
- Modify: `tests/e2e/a11y.spec.ts` (add `/nam`), `docs/snaptone-vtsi.md` (§8: browser build, worker protocol, artefact rebuild), `docs/testing.md`, `CLAUDE.md` Referenz-Dokumente row for SnapTone (mention `scripts/build-wasm.sh`)
- Delete: `public/nam-replay-chunks.json` (only if Manuel confirms, see plan handoff)

- [ ] **Step 1: Write** `tests/e2e/nam.spec.ts`: `page.goto('/nam', { waitUntil: 'domcontentloaded' })`; beta warning visible; `meta[name=robots]` contains `noindex`; navbar has no link to `/nam`; set `wasm/nam/testdata/wavenet.nam` on the file input, wait for `nam-result` (timeout 60 s), download yields 8192 bytes; log the elapsed time from drop to result to the console as `NAM_TOTAL_MS=<n>`; expect `< 30000`.
- [ ] **Step 2: Run** on testbox via `tb-run` against a prod build (`npm run build && npx next start -p 3123`, DB/Garage via docker compose as `docs/testing.md` says; `TMPDIR` rule for Chromium) — PASS; record `NAM_TOTAL_MS` for `wavenet.nam`, `lstm.nam`, `A2.nam` in the report. Verify the wasm responses have `Content-Type: application/wasm`.
- [ ] **Step 3: Run** the a11y spec for `/nam` — no violations.
- [ ] **Step 4: Update docs** as listed.
- [ ] **Step 5: Run** full `npm run ci` on testbox — PASS.
- [ ] **Step 6: Commit** `test(nam): e2e, a11y and runtime check; docs`.

### Rollout (controller, needs Manuel)

1. PR, merge, deploy with `scripts/deploy-update.sh`; check `https://preset-forge.com/nam` (noindex header, wasm MIME, conversion of an MIT test model in a real browser).
2. Draft invitation texts (EN) for GitHub #98, #69, #93 and a short announcement issue, all pointing to `/nam` and `/feedback?from=/nam&category=BUG` — show to Manuel, post only after his OK.
3. Feedback triage: read `Feedback` rows with `pagePath = '/nam'` on request.
</content>
</invoke>
