# NAM → SnapTone, Teil 1: Interop-Grundlage — Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Alles bauen, was der clean-room-Fit braucht und was ohne Gerät prüfbar ist: VTSI-Codec (Rust + TS), Upload-Runner, öffentliche Interop-Spec mit Geräte-Signalmodell, NAM-Renderer (nativ), Engine-Simulator, private Baseline gegen Valeton, Patent-Recherche.

**Architecture:** Rust-Crate `wasm/snaptone` (Codec + Simulator + Bench-CLI) und C++-Wrapper `wasm/nam` um NeuralAmpModelerCore, beide in diesem Repo und öffentlich. TS-Codec in `src/core/` für den späteren Upload. Valeton-abgeleitete Referenzdaten (Editor-VTSIs, Captures) bleiben in `~/claude/gp200-re` und werden nur über Umgebungsvariablen in Tests eingebunden.

**Tech Stack:** Rust stable (cargo), C++17 + CMake, NeuralAmpModelerCore (MIT, Git-Submodule), TypeScript + Vitest.

**Spec:** `docs/superpowers/specs/2026-12-20-nam-to-snaptone-design.md` (rev. 2)

**Folgepläne (werden nach Abschluss dieses Plans geschrieben, weil sie auf dessen Ergebnissen aufbauen):**
Teil 2 = clean-room-Fit (§5.3, braucht Interop-Spec + Simulator + Baseline). Teil 3 = WASM-Build + Seite `/nam` + Gerätetest (§5.4–5.8, Phase 4–7).

## Global Constraints

- Nie Valeton-Binaries, -Firmware, Dekompilate, Referenz-VTSIs aus dem Valeton-Editor, Captures oder Valeton-Texte ins Repo. Tests mit solchen Daten lesen sie aus `$SNAPTONE_PRIVATE` (= `~/claude/gp200-re`) und werden übersprungen, wenn die Variable fehlt.
- `docs/snaptone-vtsi.md` enthält nur Interop-Fakten (Format, Upload, Geräte-Signalmodell). **Nichts** aus dem Editor-Fit: keine Schätzer, Testsignal-Details, Iterationen, Startwerte, Tabellen, Pegelfaktoren. Quelle für das Signalmodell ausschließlich Firmware-Analyse und VTSI-Dateien (Details im privaten Workspace).
- Agenten, die an Teil 2 (Fit) arbeiten werden, dürfen diesen Plan lesen, aber nie den privaten Referenz-Fit oder dessen Notizen. Tasks dieses Plans, die diese lesen dürfen: keine.
- VTSI: 8192 B; `+0x00 'VTSI'`, `+0x04 u32 LE used = 0x1288`, `+0x08 u16 BE CRC-16/MODBUS über [0x0C, used)`, `+0x0A u16 = 0`, `+0x14 u32 LE = 0x1200`, Datenblock `+0x88`, 0x1200 B.
- Upload-Stream: `13 10 18 20` | u32 LE Slot (0 = SnapTone 1, 1 = SnapTone 2) | u32 LE Bytesumme der 8192 VTSI-Bytes | 16 B Name (ASCII, NUL-gepaddet, Nicht-ASCII → `?`) | 8192 B VTSI = 8220 B.
- Chunk: `F0 21 25 7E 47 50 2D 32 12 1C` | kind `0x40` | `off & 0x7F` | `off >> 7` | Nibbles (hi, lo) von bis zu 183 Stream-Bytes | `F7`. 8220 B → 45 Chunks.
- Modellraten 44100 / 48000 / 96000; `.nam` ohne `sample_rate` = 48000.
- ESR mit Pegelabgleich: `g = Σ(y·ŷ)/Σ(ŷ²)`, `ESR = Σ(y − g·ŷ)² / Σ(y²)`; `y` = NAM-Ausgang, `ŷ` = Simulator-Ausgang.
- Rust- und C++-Tests, Builds > 30 s laufen auf testbox via `tb-run` (CLAUDE.md global). Vitest-Einzeltests lokal ok.

## Review Focus

1. **Kaputte oder fremde Datei als VTSI** (zu kurz, falsche Magic, `used` > 8192) → `Err`, nie Panic/Out-of-bounds. Test in Task 1.
2. **Name mit Umlauten, Emoji oder > 16 Zeichen** → genau 16 Bytes, Nicht-ASCII als `?`, abgeschnitten. Test in Task 2.
3. **Abbruch mitten im Upload** → nach `abort()` wird kein weiterer Chunk gesendet, Promise rejected mit `AbortError`. Test in Task 3.
4. **`.nam` ohne `sample_rate` oder mit 22050 Hz** → Default 48000 bzw. klarer Fehler `unsupported sample rate`, kein stiller Unsinn. Test in Task 5.
5. **A2-/SlimmableContainer- und LSTM-Modelle** laden im Wrapper (nicht nur WaveNet). Test in Task 5.

---

### Task 1: Rust-Crate + VTSI-Container

**Files:**
- Create: `wasm/snaptone/Cargo.toml` (crate `snaptone`, lib + `[[bin]] snaptone-bench` ab Task 7), `wasm/snaptone/src/lib.rs`, `wasm/snaptone/src/vtsi.rs`
- Test: `wasm/snaptone/tests/vtsi.rs`
- Modify: `.gitignore` (`wasm/snaptone/target/`)

**Interfaces:**
- Produces:
  - `pub const VTSI_SIZE: usize = 0x2000; pub const VTSI_USED: u32 = 0x1288; pub const DATA_OFFSET: usize = 0x88; pub const DATA_LEN: usize = 0x1200;`
  - `pub fn crc16_modbus(data: &[u8]) -> u16`
  - `pub struct Vtsi { bytes: Box<[u8; VTSI_SIZE]> }` mit `pub fn parse(b: &[u8]) -> Result<Vtsi, VtsiError>`, `pub fn new_empty() -> Vtsi` (Magic, used, 0x14 gesetzt, Rest 0), `pub fn data(&self) -> &[u8]`, `pub fn data_mut(&mut self) -> &mut [u8]`, `pub fn finalize(&mut self)` (CRC neu, `+0x0A = 0`), `pub fn as_bytes(&self) -> &[u8]`
  - `pub enum VtsiError { WrongSize(usize), BadMagic, BadUsed(u32), BadCrc { stored: u16, computed: u16 } }`

- [ ] **Step 1: Failing tests schreiben**

```rust
#[test] fn crc_check_value() { assert_eq!(crc16_modbus(b"123456789"), 0x4B37); }
#[test] fn empty_roundtrip() {
    let mut v = Vtsi::new_empty(); v.data_mut()[0] = 0x55; v.finalize();
    let p = Vtsi::parse(v.as_bytes()).unwrap();
    assert_eq!(p.as_bytes(), v.as_bytes());
    assert_eq!(&v.as_bytes()[0..4], b"VTSI");
}
#[test] fn rejects_short() { assert!(matches!(Vtsi::parse(&[0u8; 100]), Err(VtsiError::WrongSize(100)))); }
#[test] fn rejects_magic() { let mut b = Vtsi::new_empty().as_bytes().to_vec(); b[0] = b'X'; assert!(matches!(Vtsi::parse(&b), Err(VtsiError::BadMagic))); }
#[test] fn rejects_used_overflow() { let mut v = Vtsi::new_empty(); v.finalize(); let mut b = v.as_bytes().to_vec(); b[4..8].copy_from_slice(&0x3000u32.to_le_bytes()); assert!(matches!(Vtsi::parse(&b), Err(VtsiError::BadUsed(0x3000)))); }
#[test] fn rejects_bad_crc() { let mut v = Vtsi::new_empty(); v.finalize(); let mut b = v.as_bytes().to_vec(); b[0x100] ^= 1; assert!(matches!(Vtsi::parse(&b), Err(VtsiError::BadCrc { .. }))); }
#[test] fn private_real_files_parse() {
    let Ok(root) = std::env::var("SNAPTONE_PRIVATE") else { return };
    for f in ["fender_drri_cl.vtsi", "metallica_84_bell_tolls.vtsi"] {
        let b = std::fs::read(format!("{root}/samples/vtsi/{f}")).unwrap();
        let v = Vtsi::parse(&b).unwrap();
        let mut c = Vtsi::parse(&b).unwrap(); c.finalize();
        assert_eq!(v.as_bytes(), c.as_bytes(), "{f}");
    }
}
```

- [ ] **Step 2: Tests laufen lassen, Fehlschlag prüfen**

Run (nach rsync auf testbox): `ssh testbox "tb-run 'gp200editor:snaptone-test (cachytop)' -- bash -lc 'cd ~/work/gp200editor/wasm/snaptone && cargo test'"`
Expected: Kompilierfehler (`Vtsi` nicht definiert).

- [ ] **Step 3: `vtsi.rs` implementieren** — Prüfreihenfolge in `parse`: Größe, Magic, `used` ∈ (0x0C, VTSI_SIZE], CRC.

- [ ] **Step 4: Tests grün** — gleicher Befehl, einmal zusätzlich mit `SNAPTONE_PRIVATE=~/work/gp200-re` (gp200-re vorher nach testbox syncen). Expected: 7 passed.

- [ ] **Step 5: Commit** `feat(snaptone): VTSI container codec in Rust`

---

### Task 2: TS-Codec für den Upload-Stream

**Files:**
- Create: `src/core/SnapToneCodec.ts`
- Test: `tests/unit/SnapToneCodec.test.ts`, Fixture `tests/fixtures/snaptone/synthetic-chunks.json`

**Interfaces:**
- Produces:
  - `export const SNAPTONE_VTSI_SIZE = 8192`
  - `export function crc16Modbus(data: Uint8Array): number`
  - `export function encodeSnapToneName(name: string): Uint8Array` (16 B)
  - `export function buildSnapToneStream(vtsi: Uint8Array, name: string, slot: 0 | 1): Uint8Array` (8220 B; wirft bei falscher Länge)
  - `export function buildSnapToneChunks(stream: Uint8Array): Uint8Array[]`

- [ ] **Step 1: Fixture erzeugen** — synthetische VTSI (`VTSI` + used + 0x14 + Datenblock `i & 0xFF`, CRC via `tools/vtsi.py fix`), dann `python3 -I ~/claude/gp200-re/tools/vtsi.py chunks syn.vtsi "Test Amp" 1 tests/fixtures/snaptone/synthetic-chunks.json`. Die synthetische VTSI als Base64 mit in die JSON legen (`vtsiBase64`). Keine Valeton-Daten.

- [ ] **Step 2: Failing tests**

```ts
it('crc check value', () => expect(crc16Modbus(new TextEncoder().encode('123456789'))).toBe(0x4b37));
it('matches the reference chunker byte for byte', () => {
  const { vtsiBase64, chunks } = fixture;
  const out = buildSnapToneChunks(buildSnapToneStream(b64(vtsiBase64), 'Test Amp', 1));
  expect(out.map((c) => Array.from(c))).toEqual(chunks);
});
it('stream layout', () => {
  const s = buildSnapToneStream(b64(fixture.vtsiBase64), 'Test Amp', 1);
  expect(s.length).toBe(8220);
  expect(Array.from(s.slice(0, 8))).toEqual([0x13, 0x10, 0x18, 0x20, 1, 0, 0, 0]);
});
it('45 chunks, last carries 168 bytes', () => {
  const c = buildSnapToneChunks(new Uint8Array(8220));
  expect(c).toHaveLength(45);
  expect(c[44].length).toBe(10 + 3 + 168 * 2 + 1);
  expect([c[1][11], c[1][12]]).toEqual([183 & 0x7f, 183 >> 7]);
});
it('name: one ? per non-ASCII codepoint, cut at 16, NUL padded', () => {
  expect(Array.from(encodeSnapToneName('Ölbad 🎸'))).toEqual([...'?lbad ?'].map((ch) => ch.charCodeAt(0)).concat(Array(9).fill(0)));
  expect(encodeSnapToneName('A'.repeat(30))).toHaveLength(16);
});
it('rejects wrong VTSI size', () => expect(() => buildSnapToneStream(new Uint8Array(100), 'x', 0)).toThrow());
```

- [ ] **Step 3: Test laufen, Fehlschlag** — `npx vitest run tests/unit/SnapToneCodec.test.ts` → FAIL (Modul fehlt).
- [ ] **Step 4: Implementieren** in `src/core/SnapToneCodec.ts`.
- [ ] **Step 5: Grün** — gleicher Befehl → PASS. Lint + Typecheck: `bash scripts/local-ci.sh lint typecheck`.
- [ ] **Step 6: Commit** `feat(snaptone): upload stream and chunk codec`

---

### Task 3: Upload-Runner mit Abbruch, Timeout, Fortschritt

**Files:**
- Create: `src/core/snapToneUpload.ts`
- Test: `tests/unit/snapToneUpload.test.ts`

**Interfaces:**
- Consumes: `buildSnapToneChunks` (Task 2)
- Produces:
  - `export interface SnapToneSender { sendChunk(chunk: Uint8Array): void }`
  - `export interface SnapToneUploadOptions { interChunkDelayMs?: number; timeoutMs?: number; signal?: AbortSignal; onProgress?: (sent: number, total: number) => void; sleep?: (ms: number) => Promise<void> }`
  - `export async function uploadSnapTone(sender: SnapToneSender, chunks: Uint8Array[], opts?: SnapToneUploadOptions): Promise<void>`
  - `export const SNAPTONE_INTER_CHUNK_DELAY_MS: number` (Wert aus Step 1)

- [ ] **Step 1: Chunk-Abstand messen** — `python3 -I scripts/analyze-sysex.py ~/claude/gp200-re/captures/IR-NAM.import/nam_import.pcap` → Median-Abstand der `sub=0x1C`-H→D-Nachrichten. `SNAPTONE_INTER_CHUNK_DELAY_MS = max(Median aufgerundet, 20)`. Messwert + Quelle als Kommentar an die Konstante (kein Capture-Inhalt).
- [ ] **Step 2: Failing tests** — mit Fake-Sender und Fake-`sleep`:
  - `sends all chunks in order and reports progress` → 45 `sendChunk`-Aufrufe, `onProgress` zuletzt `(45, 45)`.
  - `waits interChunkDelayMs between chunks, not after the last` → 44 `sleep`-Aufrufe mit genau dem Wert.
  - `stops immediately on abort` → `abort()` nach Chunk 10; danach 0 weitere `sendChunk`; Promise rejects, `err.name === 'AbortError'`.
  - `rejects with TimeoutError when timeoutMs is exceeded` → Fake-Uhr; `err.name === 'TimeoutError'`, keine weiteren Chunks.
- [ ] **Step 3: Fehlschlag prüfen** — `npx vitest run tests/unit/snapToneUpload.test.ts` → FAIL.
- [ ] **Step 4: Implementieren** (Muster wie `src/core/devicePush.ts`: injizierbares `sleep`, `signal` vor jedem Chunk prüfen). Kein Effect-Change, kein Lesen vom Gerät (Spec §5.6, Issue #98).
- [ ] **Step 5: Grün** → PASS. **Commit** `feat(snaptone): abortable upload runner`

---

### Task 4: Interop-Spec mit Geräte-Signalmodell

**Files:**
- Create: `docs/snaptone-vtsi.md`
- Read only: Firmware-Analyse und echte VTSI-Dateien im privaten Workspace (genaue Quellen dort). **Nicht** den privaten Referenz-Fit oder dessen Notizen.

**Interfaces:**
- Produces: `docs/snaptone-vtsi.md` mit diesen Abschnitten, je Feld Offset, Typ, Bedeutung, Formel:
  1. Container (Global Constraints) 2. Upload-Stream + Chunks 3. **Datenblock-Layout** (jedes Feld in `+0x88..+0x1288`, das die Engine liest) 4. **Signalfluss der Engine** als Gleichungen: Stufenfolge, Biquad-Form und Koeffizienten-Konvention, IR-Längen und Abtastrate der IRs, Kennlinie der Nichtlinearität mit ihren Parametern, Oversampling-Faktor, Ein-/Ausgangspegel 5. Prüft das Gerät die CRC beim Laden? (Ja/Nein/unbekannt + Fundstelle) 6. Offene Punkte mit Auswirkung.

- [ ] **Step 1: Engine-Einstiege durchgehen** — Init- und Process-Routine der SnapTone-Engine (Fundstellen nur im privaten Workspace); jede Lese-Adresse relativ zum VTSI-Datenblock in einer privaten Arbeitsnotiz festhalten.
- [ ] **Step 2: Gegenprobe an echten Dateien** — für jedes Feld Wertebereich in den privaten Beispiel-VTSIs prüfen (plausibel? z. B. IR-Energie, Biquad-Stabilität: Pole im Einheitskreis).
- [ ] **Step 3: Spec schreiben** in eigenen Worten und Formeln; keine Code-Zitate aus dem Dekompilat, keine Adressen außer als Fundstellen-Hinweis im privaten Notizfile.
- [ ] **Step 4: Prüfung** — zweiter Agent (frisch, ohne Zugriff auf den privaten Referenz-Fit) liest nur `docs/snaptone-vtsi.md` und beantwortet: „Kannst du daraus einen Simulator schreiben, ohne zu raten?“ Jede Raten-Stelle → Spec ergänzen. Zusätzlich `docs/snaptone-vtsi.md` per grep gegen die private Liste der Editor-Fit-Begriffe prüfen → keine Treffer, die aus dem Editor-Fit stammen.
- [ ] **Step 5: Commit** `docs(snaptone): interoperability spec and device signal model`

---

### Task 5: NAM-Wrapper + native Render-CLI

**Files:**
- Create: `wasm/nam/CMakeLists.txt`, `wasm/nam/nam_wrapper.h`, `wasm/nam/nam_wrapper.cpp`, `wasm/nam/nam_render.cpp`, `wasm/nam/test_wrapper.cpp`
- Submodule: `wasm/nam/NeuralAmpModelerCore` (Commit pinnen, im Commit-Text nennen; Eigen kommt über dessen Submodule/Deps)
- Test-Fixtures: `wasm/nam/testdata/` = Kopie von `NeuralAmpModelerCore/example_models/{wavenet,lstm,A2,slimmable_container}.nam` (MIT, Lizenzdatei dazu)

**Interfaces:**
- Produces (C-ABI, später identisch für Emscripten):
  - `typedef struct NamModel NamModel;`
  - `NamModel* nam_load(const char* json, size_t len, char* err, size_t errlen);` (NULL bei Fehler, Text in `err`)
  - `double nam_sample_rate(const NamModel*);` (fehlt im JSON → 48000)
  - `void nam_prewarm(NamModel*);`
  - `int nam_process(NamModel*, const float* in, float* out, int n);` (intern blockweise)
  - `void nam_free(NamModel*);`
  - CLI: `nam-render <model.nam> <in.f32> <out.f32>` (raw f32 LE mono, Modellrate) — Exit 2 + Meldung `unsupported sample rate <x>` außerhalb {44100, 48000, 96000}.

- [ ] **Step 1: Failing test** `test_wrapper.cpp` (CTest):
  - jedes `testdata/*.nam` lädt, `nam_sample_rate` ∈ {44100, 48000, 96000}
  - 48000 Samples Rauschen (fester Seed) → Ausgang endlich (kein NaN/Inf), Länge gleich
  - JSON mit entferntem `sample_rate` → 48000
  - JSON mit `"sample_rate": 22050` → CLI Exit 2
  - kaputtes JSON → `nam_load` = NULL, `err` nicht leer
- [ ] **Step 2: Fehlschlag** — `ssh testbox "tb-run 'gp200editor:nam-test (cachytop)' -- bash -lc 'cd ~/work/gp200editor/wasm/nam && cmake -B build -DCMAKE_BUILD_TYPE=Release && cmake --build build -j4 && ctest --test-dir build --output-on-failure'"` → FAIL.
- [ ] **Step 3: Implementieren** über die öffentliche NAM-Core-API (`nam::get_dsp`, `prewarm`, `process`).
- [ ] **Step 4: Grün** → PASS. Zusätzlich privat: alle 14 `.nam` aus `$SNAPTONE_PRIVATE/samples/nam/` laden + rendern (Skript-Schleife, Exit 0).
- [ ] **Step 5: Commit** `feat(nam): C wrapper and native render CLI around NeuralAmpModelerCore`

---

### Task 6: Engine-Simulator (Rust)

**Files:**
- Create: `wasm/snaptone/src/engine.rs`, `wasm/snaptone/src/esr.rs`
- Test: `wasm/snaptone/tests/engine.rs`

**Interfaces:**
- Consumes: `Vtsi` (Task 1), Signalmodell aus `docs/snaptone-vtsi.md` (Task 4)
- Produces:
  - `pub struct EngineParams { … }` = typisierte Sicht auf den Datenblock gemäß Spec §3 (Feldnamen = Spec-Namen), `impl EngineParams { pub fn from_vtsi(v: &Vtsi) -> Result<Self, VtsiError>; pub fn write_to(&self, v: &mut Vtsi); }`
  - `pub fn render(p: &EngineParams, input: &[f32], input_sr: u32) -> Vec<f32>` (Ausgang bei `input_sr`)
  - `pub fn esr(y: &[f32], y_hat: &[f32]) -> f64` (Formel Global Constraints)

- [ ] **Step 1: Failing tests**
  - `esr_identical_is_zero`, `esr_scaled_is_zero` (ŷ = 0,5·y → 0), `esr_uncorrelated_near_one`
  - `params_roundtrip` → `from_vtsi(write_to(p)) == p` für synthetische Werte
  - `neutral_params_pass_signal` → Parameter, die laut Spec §4 eine Durchleitung ergeben (Einheits-IRs, Identitäts-Biquads, lineare Kennlinie) → `esr(input, render(...)) < 1e-6`
  - privat: `valeton_vtsi_tracks_nam` → DI (Task 7) durch `nam-render` (Metallica `.nam`) vs. `render(from_vtsi(metallica VTSI))`; Grenze `esr < 0.1` als Plausibilität (echte Baseline kommt aus Task 7)
- [ ] **Step 2: Fehlschlag** (cargo test auf testbox) → FAIL.
- [ ] **Step 3: Implementieren** strikt nach `docs/snaptone-vtsi.md`. Fehlt dort etwas → zurück zu Task 4, Spec ergänzen, nicht raten.
- [ ] **Step 4: Grün** inkl. privatem Test. **Commit** `feat(snaptone): device engine simulator and ESR`

---

### Task 7: Test-DI, Bench-CLI und private Baseline

**Files:**
- Create: `wasm/snaptone/src/testsignal.rs` (deterministisches Gitarren-ähnliches DI: Karplus-Strong-Akkorde + Einzelnoten, 20 s, fester Seed, Pegel −12 dBFS Spitze), `wasm/snaptone/src/bin/snaptone-bench.rs`
- Private Ausgabe: `~/claude/gp200-re/samples/nam/baseline.md` und Referenz-VTSIs des Valeton-Editors (nur privater Workspace)

**Interfaces:**
- Produces:
  - `pub fn test_di(sr: u32) -> Vec<f32>`
  - CLI `snaptone-bench <model.nam> <file.vtsi> [--nam-render <path>]` → eine Zeile `name<TAB>esr`
- [ ] **Step 1: Failing test** `test_di_is_deterministic_and_bounded` (zweimal gleich; max |x| ≤ 0,2512; Länge = 20·sr).
- [ ] **Step 2: Implementieren + grün**, Commit `feat(snaptone): synthetic DI and ESR bench CLI`.
- [ ] **Step 3: Referenz-VTSIs erzeugen (privat)** — für jede der 14 `.nam` mit dem privaten Referenz-Werkzeug die Editor-VTSI erzeugen; nur im privaten Workspace ablegen.
- [ ] **Step 4: Baseline messen** — `snaptone-bench` für alle 14 Paare → `baseline.md` (Tabelle Modell | Architektur | ESR Valeton). Das ist die Messlatte „ESR ≤ Valeton × 1,10“ für Teil 2. Commit im privaten Repo.

---

### Task 8: Patent-Recherche (Gate für Teil 2)

**Files:**
- Create: `docs/snaptone-fit-provenance.md` (Abschnitte: „Patent search“, „Clean-room record“ — Letzterer wird in Teil 2 gefüllt)

- [ ] **Step 1: Suchen** — Google Patents + Espacenet: Anmelder `Hotone`, `Valeton`, `Changsha Hotone`, `Shenzhen Hotone`; Begriffe `amplifier capture`, `tone capture`, `neural amp`, `nonlinear system identification guitar`, `Wiener Hammerstein`, `profiling amplifier`; Zeitraum ab 2015.
- [ ] **Step 2: Bewerten** — pro Treffer: Nummer, Titel, Anmelder, Status (erteilt/angemeldet, Länder), Hauptanspruch in einem Satz, betrifft Spec §5.3 ja/nein/unklar.
- [ ] **Step 3: Ergebnis** — Fazit-Zeile oben: `KEIN RELEVANTES PATENT GEFUNDEN` oder `STOPP — Rücksprache mit Manuel` (Spec Phase 2). Commit `docs(snaptone): patent search for the capture fit`.

---

## Abschluss Teil 1

- [ ] `bash scripts/local-ci.sh lint typecheck test` grün (testbox), Rust/CMake-Tests grün (testbox).
- [ ] PR mit Tasks 1–3, 5–8 (öffentlich). Task 4 im selben PR. Keine Dateien aus `gp200-re` im Diff (`git diff --stat` prüfen).
- [ ] Teil-2-Plan schreiben (Fit), Eingaben: `docs/snaptone-vtsi.md`, Simulator-API, `baseline.md`, Patent-Fazit.
