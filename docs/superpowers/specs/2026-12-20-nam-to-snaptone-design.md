# NAM → SnapTone im Browser — Design Spec

**Datum:** 2026-12-20
**Status:** Entwurf, wartet auf Freigabe (rev. 2: eigener Fit statt Port des privaten Referenz-Fits)
**Scope:** Nutzer laden eine `.nam`-Datei in Preset Forge, der Browser rechnet sie per WebAssembly in eine
SnapTone-Capture (VTSI, 8192 B) um und schreibt sie per USB-MIDI in SnapTone-Slot 1 oder 2 des GP-200.
Ohne Windows, ohne Valeton-Editor, ohne Server.

---

## 1. Warum

Der GP-200 spielt keine `.nam`-Dateien direkt. Der offizielle Valeton-Editor (nur Windows) rechnet sie in ein
eigenes Format (SnapTone/VTSI) um und lädt sie aufs Gerät. Nutzer unter Linux, macOS und ChromeOS haben dafür heute
keinen Weg. Preset Forge ist bereits der einzige GP-200-Editor mit Linux-Support; die NAM-Umwandlung schließt die
größte verbleibende Lücke zum Valeton-Editor (Issue #69, #93, #98 zeigen die Nachfrage).

## 2. Ziele, Nicht-Ziele, Anti-Ziele

**Ziele**
- `.nam` → VTSI komplett im Browser des Nutzers (WebAssembly in einem Web Worker).
- VTSI per USB in SnapTone 1 oder 2 schreiben, mit Namen (≤ 16 ASCII-Zeichen).
- Fertige `.vtsi` zusätzlich als Datei herunterladbar (Backup).
- Maßstab (Entscheidung Manuel): **klingt am Gerät wie das Original**. Byte-Gleichheit mit dem Valeton-Editor ist
  *kein* Ziel.

**Nicht-Ziele**
- Hosten/Teilen von `.nam`-Dateien oder VTSI in der Galerie.
- IR-Upload (User-IR in CAB) — eigenes Thema.
- Andere Valeton-Geräte (GP-5/50/150/180).
- Mobile Browser / Safari für den USB-Teil (kein Web MIDI). Umwandeln + Download darf dort trotzdem funktionieren.

**Anti-Ziele** (Fehlschlag, auch wenn es technisch läuft)
- Gerät hängt oder muss neu gestartet werden, ohne dass die UI das abfängt.
- `.nam`-Datei verlässt den Rechner des Nutzers.
- Valeton-Binaries, -Tabellen, -Testsignal oder dekompilierter Code im öffentlichen Repo
  (CLAUDE.md „Nicht tun“; Regeln im privaten Workspace).
- **Valetons Fit-Verfahren nachbauen.** Ausgeliefert wird nur ein selbst entworfenes Verfahren (§5.3). Der private
  Referenz-Fit und Valeton-VTSIs sind ausschließlich Messlatte in privaten Tests.
- Klang hörbar anders als die `.nam` — dann lieber nicht veröffentlichen.

## 3. Ausgangslage

Alles im privaten Workspace `~/claude/gp200-re` (lokales Git, kein Remote):

| Teil | Stand |
|---|---|
| VTSI-Container (`+0x00 'VTSI'`, `+0x04 used=0x1288`, `+0x08` CRC-16/MODBUS BE über `[0x0C, used)`, `+0x14 = 0x1200`, Datenblock ab `+0x88`) | gelöst, `tools/vtsi.py` |
| Upload: 28-B-Wrapper (`13 10 18 20`, u32 Slot 0/1, u32 Bytesumme, 16 B Name) + SysEx `sub=0x1C`, kind `0x40`, 183 B/Chunk | gelöst, byte-gleich zu 2 echten Captures — **von uns nie ans Gerät gesendet** |
| Geräte-Signalmodell: Wiener-Hammerstein `BQ1 → IR A → NL (oversampled) → BQ2 → IR B` | aus der Firmware, öffentlich in `docs/snaptone-vtsi.md` |
| Privater Referenz-Fit (Messlatte, nie ausgeliefert) | vorhanden; Details, Genauigkeit und Laufzeit nur im privaten Workspace |

Laufzeit-Ziel für den eigenen Fit: wenige Sekunden pro Datei im Browser (WASM).

Bekanntes Risiko: `docs/sysex-protocol.md` §Offen — „IR Upload reliability: sub=0x1C multi-chunk transfer times out.
Device never responds.“ Issue #98: Gerät hing nach Effect-Change auf SnapTone (kein Upload im Capture).

## 4. Ansätze (entschieden: B)

| | Ansatz | Trade-off |
|---|---|---|
| A | Alles Rust: Fit-Port + eigener NAM-Nachbau | eine Toolchain; aber jede NAM-Architektur (WaveNet-Größen, LSTM, neue 1.8.1-Typen) selbst bauen + pflegen, Inferenzfehler gehen direkt in den Klang |
| **B** | **Fit in Rust → WASM; NAM über offiziellen NeuralAmpModelerCore (MIT) per Emscripten → WASM** | alle Architekturen, die das offizielle Plugin kann, gratis + upstream gepflegt; Preis: zwei Toolchains (cargo + emsdk) |
| C | Alles C++ (Fit nach C++ portiert + NAM-Core) | eine Toolchain; Fit-Port in C++ mühsamer zu testen/nach WASM zu bringen |

**Rechtliche Linie (Entscheidung Manuel 2026-12-20: „sauber“):** § 69e UrhG deckt Dekompilieren nur, soweit für
Interoperabilität unerlässlich. Unerlässlich sind Format, Upload und die Art, wie das Gerät die Felder auswertet —
nicht Valetons Verfahren, die Felder zu berechnen. Deshalb kein Port des privaten Referenz-Fits, sondern ein eigener Fit aus
Interop-Spec + Lehrbuch-Systemidentifikation (§5.3). Der Quellcode darf dann öffentlich sein.

Manuel hat **B** gewählt (2026-12-20). Grund: Klangtreue hängt am stärksten an der NAM-Inferenz; der offizielle
Code schließt diese Fehlerquelle aus. Laufort WebAssembly beim Nutzer (Entscheidung Manuel) statt Server: kein
Upload der `.nam`, keine Serverlast, offline-fähig.

## 5. Design

### 5.1 Pipeline (alles im Web Worker)

```
.nam (JSON) ─► nam.wasm: Modell laden, sr aus Datei (meist 48 kHz)
eigene Testsignale(sr) ─► nam.wasm: Inferenz ─► Antworten(sr)      (Fit darf mehrfach abfragen)
(Signale, Antworten, sr) ─► snaptone.wasm (Rust): eigener Fit ─► VTSI-Datenblock ─► Container + CRC ─► 8192 B
VTSI + Name + Slot ─► TS: Wrapper + sub=0x1C-Chunks ─► useMidiDevice
```

- Zwei getrennte WASM-Module, Daten als `Float32Array` zwischen ihnen (Transferables).
- Fortschritt an die UI: Phase (Modell laden / Inferenz / Fit / Upload) + Prozent.
- Unterstützte Modellraten: 44,1 / 48 / 96 kHz; andere → klare Fehlermeldung.

### 5.2 Interop-Spec (öffentlich, `docs/snaptone-vtsi.md`)

Die einzige Brücke zwischen Reverse Engineering und neuem Code. Enthält nur, was für Interoperabilität nötig ist:
- VTSI-Container (Header, Längen, CRC), Upload-Wrapper, Chunking (§3).
- **Geräte-Signalmodell:** was die SnapTone-Engine der Firmware mit den Feldern macht — Stufenfolge, Filterform
  der Biquads, IR-Längen und -Rate, Kennlinie und Parameter der Nichtlinearität, Oversampling-Faktor, Pegel.
  Quelle: Firmware-Analyse (Details im privaten Workspace), in eigenen Worten und Formeln. Was im Editor-Fit
  steckt (Schätzer, Testsignal, Iterationen, Startwerte, Tabellen, Pegelfaktoren), gehört **nicht** hinein.
- Dazu ein **Engine-Simulator** (Rust, öffentlich): rendert Audio aus einer VTSI so, wie das Gerät es täte. Validiert
  ohne Gerät gegen echte Valeton-VTSIs: Simulator(Valeton-VTSI) muss der zugehörigen `.nam` mit dem ESR folgen, den
  Valeton selbst erreicht (§5.5).

### 5.3 Eigener Fit (clean-room, Rust, `snaptone-fit`)

- **Wer:** ein eigener Entwickler-Durchgang (Subagent), der nur die Interop-Spec §5.2, den Engine-Simulator, die
  NAM-Testmodelle und öffentliche Literatur bekommt. Kein Zugriff auf den privaten Referenz-Fit, dessen Notizen oder Dekompilate.
  Herkunft wird in `docs/snaptone-fit-provenance.md` festgehalten (wer sah was, Quellen).
- **Was:** das Gerätemodell ist ein Blockmodell (lineare Filter/IRs um eine statische Nichtlinearität). Dafür gibt es
  Standardverfahren — z. B. Exponential-Sweep-Messung (Farina), Mehrpegel-Messungen für die Kennlinie,
  anschließende Optimierung aller Parameter direkt auf ESR(Engine-Simulator, NAM). Die Wahl trifft der Builder.
- **Testsignal:** frei wählbar, weil wir den Fit selbst entwerfen (keine Valeton-Vorgaben). Deterministisch
  im Code erzeugt, bei Modellrate.
- Zielgröße ist direkt die Abnahme in §5.5; Laufzeit < 3 s im Fit, ≤ 30 s gesamt (§5.4).
- Raten 44,1 / 48 / 96 kHz; Resampling der IRs auf die Geräterate mit Rust-Resampler. *(Builder-Call)*

### 5.4 NAM-Modul (`nam.wasm`)

- NeuralAmpModelerCore (MIT) + Eigen per Emscripten, schmaler C-Wrapper: `load(json) → sr`, `process(in, out, n)`.
- Laufzeitbudget gesamt (Modell laden + Inferenz + Fit): ≤ 30 s auf einem Mittelklasse-Laptop für die größte
  gängige WaveNet. Erst single-threaded + WASM-SIMD. Threads (SharedArrayBuffer → COOP/COEP-Header, Konflikt mit
  Matomo/youtube-nocookie) nur, wenn gemessen nötig — dann nur auf `/nam`. *(Builder-Call)*
- Die ESR-Prüfung aus §5.5 läuft in der UI nicht automatisch (zweiter Inferenzlauf), nur in Tests.
- Version pinnen; Update = bewusster Schritt mit Regressionstest gegen die Test-`.nam`-Sammlung.
- NAM-Prewarm wie im offiziellen Plugin (das Core-API bietet ihn); Effekt auf das Ergebnis messen (SPEC §8.3 Q1).

### 5.5 Qualitätsmaß „klingt wie das Original“

Automatisch, im Test und optional in der UI:
1. Ein fremdes DI-Testsignal (nicht im Stimulus) durch die `.nam` (nam.wasm) → `y_nam`.
2. Dasselbe DI durch den Engine-Simulator (§5.2) mit unserer VTSI → `y_vtsi`.
3. ESR (`Σ(y_nam−y_vtsi)² / Σy_nam²`) nach Pegelabgleich.

Der Simulator läuft auf dem **fertigen VTSI-Inhalt** (IRs bereits auf 44,1 kHz resampelt, wie das Gerät sie
sieht), nicht auf den internen Fit-IRs — so wird auch der Resampling-Schritt mitgeprüft. *(Builder-Call)*

**Abnahme-Set** (liegt in `~/claude/gp200-re/samples/nam/`, nur intern, nie ins öffentliche Repo): 14 `.nam` —
derselbe Boss-Amp als LSTM 1×16, LSTM 2×8, WaveNet nano/feather/standard und A2-Slimmable (mikeoliphant/NeuralAudio,
CC BY-NC-ND 4.0) plus 8 echte Amp-/Pedal-Captures (pelennor2170/NAM_models, GPL-3.0) plus die Metallica-Capture mit
echter Valeton-VTSI. Architektur-Parsing zusätzlich gegen die MIT-Testmodelle aus NeuralAmpModelerCore. Für jede erzeugt ein privates Werkzeug
(Details im privaten Workspace) die Valeton-Editor-VTSI als Referenz. Dasselbe Set dient dem Hörtest.

**Abnahmegrenze:** unser ESR ≤ ESR des Valeton-Editors × 1,10 auf denselben `.nam`-Dateien (Editor-VTSI aus dem
privaten Referenz-Werkzeug, gemessen mit demselben Engine-Simulator). Damit vergleichen wir gegen Valetons eigene
Qualität statt gegen eine erfundene Zahl. Dieser Vergleich läuft **nur im privaten Workspace** (Referenz-Werkzeug nutzt das
Valeton-Binary); öffentlich bleibt ein Regressionstest mit festen ESR-Grenzen je Testmodell.
- Test-DI für den ESR (nicht Teil des Fits): eigene Aufnahme von Manuel oder selbst erzeugtes Signal.

Danach Hörtest von Manuel am Gerät mit ≥ 5 `.nam` verschiedener Architekturen (A/B gegen Valeton-Editor-VTSI).
Erst dann öffentlich.

### 5.6 Upload aufs Gerät

- `src/core/SnapToneCodec.ts`: Wrapper + Chunking, clean-room nach eigener Spec `docs/snaptone-vtsi.md`
  (nur Formatfakten).
- Senden über `useMidiDevice` mit `AbortSignal`, Gesamt-Timeout, Fortschritt — Muster wie `devicePush.ts`.
- Slot-Auswahl SnapTone 1 / 2, Name ≤ 16 ASCII (Eingabe gefiltert).
- Kein Effect-Change auf SnapTone als Teil des Uploads (Issue #98).
- Fehler/Timeout: verständliche Meldung + Hinweis „Gerät aus- und einschalten“, VTSI-Download bleibt verfügbar.

### 5.7 UI (Vorschlag, Builder darf Details ändern)

Eigene Seite `/nam` („NAM to GP-200“), verlinkt aus Editor-Navbar und Hilfe; SEO-Ziel „nam gp-200 linux“.

```
┌ NAM → GP-200 SnapTone ─────────────────────────────┐
│ [ .nam-Datei hierher ziehen ]                      │
│ Modell: Metallica 84 · WaveNet standard · 48 kHz   │
│ ▓▓▓▓▓▓▓▓░░░░  Fit … 62 %                           │
│ Name: [Metallica84    ]  Slot: (•) 1  ( ) 2        │
│ [ Auf GP-200 schreiben ]   [ .vtsi herunterladen ] │
│ Hinweis: inoffiziell, Klang ≈ Valeton-Editor       │
└────────────────────────────────────────────────────┘
```

- Alle Strings in 7 Locales, `messages-usage`/Parität grün.
- Matomo: `trackEvent('SnapTone', 'Convert'|'Upload'|'Download'|'Error', <arch|code>)`, keine Dateinamen.
- Freischaltung zur Laufzeit statt Build-Flag: bis zum bestandenen Hörtest nur für Admins sichtbar (`isAdmin`),
  danach für alle. So kann der Hörtest auf Prod laufen, ohne Sonder-Build. *(Builder-Call)*
- Mindest-Firmware: 1.8.x (Stand der Captures). Ältere FW → Hinweis, Upload trotzdem erlauben. *(Builder-Call)*

### 5.8 Build & Auslieferung

- Quellen öffentlich im Repo: `wasm/snaptone/` (Rust: Spec-Codec, Engine-Simulator, Fit), `wasm/nam/` (Wrapper,
  NeuralAmpModelerCore als Git-Submodule).
- Build-Skript `scripts/build-wasm.sh` (cargo + wasm-pack, emsdk), läuft auf testbox; die `.wasm`-Artefakte werden
  ins Repo committet (`public/wasm/`), damit Docker-/Prod-Build keine Rust-/Emscripten-Toolchain braucht.
  CI prüft, dass die Artefakte zum Quellstand passen (Hash).
- Lizenzhinweise (NAM-Core MIT, Eigen MPL-2.0) auf der Seite / in `THIRD_PARTY`.
- Größenbudget: beide Module zusammen < 3 MB gzip, Lazy-Load nur auf `/nam`.

## 5.9 Testen ohne Gerät

Manuel hat derzeit kein GP-200. Ohne Gerät abgedeckt:
- **Klang bis zur VTSI:** Engine-Simulator + ESR gegen die Valeton-Editor-VTSI aus dem privaten Referenz-Werkzeug (§5.5). Das ist der
  Kern von „klingt wie das Original“ und braucht kein Gerät.
- **Simulator = Gerät?** Ohne Gerät nur indirekt: Simulator(Valeton-VTSI) muss der `.nam` so nah folgen wie
  erwartet. Der letzte Beweis ist der Hörtest.
- **Upload-Bytes:** Unit-Tests gegen die 2 echten Captures (byte-gleich), Web-MIDI-Mock für Ablauf, Abbruch, Timeout.

Nur mit Gerät: ob das GP-200 den Upload annimmt und der Hörtest (beides Phase 6, vor der Freischaltung). Phase 1–5
blockiert das nicht.

## 6. Phasen

1. **Interop-Spec + Engine-Simulator** (§5.2) aus der Firmware-Analyse; Validierung mit Valeton-VTSIs aus dem Referenz-Werkzeug
   für das Abnahme-Set.
2. **Patent-Recherche** Hotone/Valeton (Capture-/Profiling-Verfahren), Ergebnis in `docs/snaptone-fit-provenance.md`.
   Trifft ein Patent das Vorhaben, Stopp und Rücksprache.
3. **Clean-room-Fit** (§5.3) nativ in Rust, ESR-Abnahme gegen Editor-Referenz.
4. **WASM:** nam.wasm + snaptone.wasm, Worker, Laufzeit messen.
5. **Web-Integration** hinter Admin-Freischaltung (Seite, Upload, i18n, Tracking, Tests).
6. **Am Gerät (Gate vor Freischaltung):** Upload-Test mit Debug-Werkzeug (Admin-Seite schreibt VTSI, protokolliert
   jede Geräteantwort), danach Hörtest ≥ 5 Captures. Läuft, sobald ein Gerät verfügbar ist.
7. Freischaltung für alle, Changelog, Hilfe/Guide.

## 7. Offene Entscheidungen (Manuel)

1. **Gerätezugang** für Phase 6: Manuel, sobald das GP-200 wieder da ist, oder externe Tester (z. B. Melder von
   #98/#69). Blockiert Phase 1–5 nicht.
2. Optional: Erstberatung Fachanwalt IT-Recht vor Phase 7.

## 8. Dem Builder überlassen

Crate-/Modulstruktur, Worker-Protokoll, Fit-Verfahren und Testsignal (innerhalb §5.3), Toleranzen der privaten Referenz-Tests,
UI-Details innerhalb §5.7, Wahl FFT-Bibliothek in Rust (`rustfft`/`realfft` o. ä.).
