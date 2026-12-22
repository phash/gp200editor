# Tests

```bash
npm run test              # Unit-Tests (Vitest, ohne *.wasm.test.ts)
npm run test:wasm         # Echte-Wasm-Tests (*.wasm.test.ts, eigene Config vitest.wasm.config.ts)
npm run test:coverage     # Coverage-Report
npm run test:e2e          # Playwright E2E (App + Garage + DB erforderlich)
```

## Unit-Tests (`tests/unit/`)

Stand 2026-10-22: 846 Tests in 78 Dateien (inkl. Unterordner `api/`, `components/`, `hooks/`, `lib/`). Auswahl:

- `BinaryParser.test.ts`, `BufferGenerator.test.ts`, `types.test.ts`
- `PRSTDecoder.test.ts`, `PRSTEncoder.test.ts` — inkl. Tests gegen echte .prst-Dateien + Dateigröße + Checksum-Roundtrip
- `SysExCodec.test.ts` — Toggle, ParamChange, Reorder, Handshake, EXP, EffectChange, PatchSetting
- `devicePush.test.ts` — Live-Push-Sequenz beim Preset-Laden (Reihenfolge, Timing, 2. Pass, Abort, Progress)
- `HLXConverter.test.ts`, `PRSTJsonCodec.test.ts`, `ampCategories.test.ts`
- `messages-parity.test.ts` + `messages-usage.test.ts` — Key-Parität der 7 Locales + jeder literale `t('…')`-Key existiert in `en.json`
- `guides-content.test.ts` — Guides: Metadaten-Längen, EN/DE/ES/pt-BR vorhanden, Struktur-Parität (Sections/Steps/Links)
- `canonical-urls.test.ts`, `hreflang.test.ts`, `sitemap.test.ts`, `seo-noindex.test.ts`, `middleware-*.test.ts` — SEO/Locale-Routing/Auth-Guard
- `effectNames.test.ts` — Effekt-ID→Name Auflösung
- `effectParams.test.ts` — Parameter-Definitionen
- `useMidiDevice.test.ts` — MIDI Hook Tests
- `validators.preset.test.ts` — Upload/Patch Schema + author/style/publish
- `usePreset.test.ts`, `smoke.test.ts`
- `lib/validators.test.ts` – Auth + Profile Schemas (Login akzeptiert Email/Username)
- `validators.admin.test.ts` – Admin-Schemas (Patch/Warn/Query)
- `errorLog.test.ts` – Error-Logging (Prisma-Mock)

## Rust (`wasm/snaptone`)

`bash scripts/local-ci.sh rust` (Teil von `npm run ci`) führt zwei Läufe aus: `cargo test --release` und `cargo test --release --features bench-cli` (CLI-Binaries, `fit_cli`, ESR-Regressionstor `fit_regression`). Sind `cmake`, ein C++-Compiler und das Submodul `wasm/nam/NeuralAmpModelerCore` vorhanden, baut die Stufe `wasm/nam/build/nam-render` (Release) und setzt `NAM_RENDER`; sonst erscheint eine Warnzeile und `fit_regression` wird übersprungen. Läufe > 30 s gehören auf testbox (`tb-run`).

## Wasm-Artefakte (`src/wasm-dist/`)

`nam.mjs`/`nam.wasm` (NeuralAmpModelerCore, Emscripten) und `snaptone_web.{js,d.ts}`/`snaptone_web_bg.wasm` (`wasm/snaptone-web`) sind eingecheckt; `manifest.json` hält Quell-Hash, sha256 je Datei und Toolchain. Gebaut wird nur mit `scripts/build-wasm.sh` auf testbox (gepinntes `emscripten/emsdk`-Image, `cargo` wasm32 + `wasm-bindgen` 0.2.130):

```bash
ssh testbox "tb-run 'gp200editor:build-wasm (cachytop)' -- bash -lc 'cd ~/work/<kopie> && bash scripts/build-wasm.sh'"
rsync -a testbox:work/<kopie>/src/wasm-dist/ src/wasm-dist/   # + wasm/nam/.submodule-commit
```

`tests/unit/namConvert.wasm.test.ts` (Muster `*.wasm.test.ts`) lädt die echten Module und konvertiert die Test-Modelle in `wasm/nam/testdata/` — CPU-lastig, zig Sekunden. Diese Dateien sind aus `npm run test` ausgeschlossen (`vitest.config.ts` `exclude`), weil sie parallele Worker aushungern und dateisystem-lastige Tests dann zufällig ins 5-s-Timeout laufen. Sie laufen allein über `npm run test:wasm` (`vitest.wasm.config.ts`) bzw. als eigene Stufe `wasm` in `scripts/local-ci.sh` (nach `test`, vor `build`).

`tests/unit/wasm-artifacts.test.ts` prüft die sha256 jeder Datei, den Quell-Hash (`scripts/wasm-source-hash.mjs`: `wasm/snaptone{,-web}` Cargo + `src/**`, `wasm/nam/{CMakeLists.txt,nam_wrapper.*}`, Submodul-Commit, `scripts/build-wasm.sh`) und < 3 MB gzip für beide `.wasm`. Rot mit „wasm artefacts stale“ = Quellen geändert ohne Rebuild. Ohne git (rsync-Kopie, Docker-Kontext) liest der Hash den Submodul-Commit aus `wasm/nam/.submodule-commit`, das der Build in einem git-Checkout schreibt.

## E2E-Tests (`tests/e2e/`)

- `editor.spec.ts` – Datei-Upload, Preset-Anzeige, Effekt-Toggle
- `a11y.spec.ts` – WCAG 2.1 AA mit axe-core
- `auth.spec.ts` – Register, Login, Logout, Passwort-Reset
- `profile.spec.ts` – Profil bearbeiten, Avatar
- `presets.spec.ts` – Preset hochladen, teilen, bearbeiten, löschen, Link widerrufen
- `save-and-gallery.spec.ts` – Save-Dialog, Galerie-Suche/Filter, Gallery→Editor Link
- `ratings.spec.ts` – Preset-Ratings: Anzeige, Bewerten, Persistenz, Editor-Widget
- `comments-flow.spec.ts` – Kommentar posten → antworten → bearbeiten → soft-delete (Antwort bleibt)
- `audio-upload.spec.ts` – Audio-Snippet im Save-Dialog hochladen, erscheint auf der Share-Seite
- `playlists.spec.ts`, `gallery*.spec.ts`, `i18n-locales.spec.ts`, `offline.spec.ts`, `library-share-seo.spec.ts`, `verify-reminder.spec.ts`, `firmware-compat.spec.ts`
- `nam.spec.ts` – `/nam`-Beta: Warnung, `noindex`, kein Navbar-Link; konvertiert `wasm/nam/testdata/{wavenet,lstm,A2}.nam` im echten Chromium (Worker + Wasm unter der Site-CSP), Download = 8192 Byte, beide `.wasm` von `/_next/static/media/` mit `Content-Type: application/wasm`, Laufzeit < 30 s (`NAM_TOTAL_MS=<n>` im Log). Dazu ein Upload an ein simuliertes GP-200 (Web-MIDI-Mock) in Slot DST SnapTone 3 mit Slot-Abfrage und axe. Braucht weder DB noch Garage. Gegen einen Prod-Build laufen lassen (Dev-Server kompiliert den Worker erst beim ersten Aufruf und verfälscht die Zeit):
  ```bash
  npm run build && npx next start -p 3123 &
  TMPDIR=$HOME/.tmp-playwright PLAYWRIGHT_BASE_URL=http://localhost:3123 npx playwright test tests/e2e/nam.spec.ts --workers=1 --reporter=list
  ```
  Auf testbox über `tb-run`; danach Server beenden (der `next-server`-Kindprozess überlebt ein `kill` auf `npx`) und `.next` löschen. `a11y.spec.ts` prüft `/de/nam` mit.
- `midi-*.spec.ts` – MIDI-Handshake/Diagnose; `midi-hardware.spec.ts` braucht echtes Gerät (`playwright-hw.config.ts`)

## E2E-Konventionen (wichtig für parallele Tests)

- Register-Helper: Mailhog-Suche per Recipient (`/api/v2/search?kind=to&query=EMAIL`) — kein globaler DELETE
- Email-Body ist Quoted-Printable: `raw.replace(/=\r?\n/g,'').replace(/=([0-9A-Fa-f]{2})/g, ...decode...)`
- Rate Limiting ist in `NODE_ENV !== 'production'` deaktiviert (für parallele Test-Registrierungen)
- `.prst`-Dateien für Tests: `prst/63-B American Idiot.prst` (author=Galtone Studio, DST aktiv), `prst/63-C claude1.prst` (author leer, DST aktiv aber Round-Trip verliert DST — Bug #53)
- Gallery-Locators: immer `.first()` — mehrere Presets gleichen Namens akkumulieren im Test-DB
- Laufenden Server nutzen: `PLAYWRIGHT_BASE_URL=http://localhost:3101 npx playwright test` — dann startet Playwright keinen eigenen Dev-Server; Helper-URLs sind relativ
- Formulare (Login, Register, Passwort vergessen, Feedback) erst nach der Hydration füllen: `gotoForm(page, url)` wartet, bis der Submit-Button aktiv ist. Davor gesetzte Werte überschreibt React beim Hydrieren
- Mutierende API-Calls über `page.request` brauchen einen `origin`-Header (CSRF-Check), z. B. `headers: { origin: new URL(page.url()).origin }`
- Share-Links lösen nur für veröffentlichte Presets auf — Share-Tests veröffentlichen das Preset vorher
- Wenig RAM (Dev-Server + Chromium): `--workers=1`, sonst „Page crashed“ bzw. OOM-Kill des Dev-Servers
