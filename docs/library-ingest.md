# PRST Library (Factory User + Ingest)

- **System-User:** `factory-library` (owned by seed script `scripts/seed-factory-library-user.ts`, unusable password)
- **145 ingested presets** von guitarpatches.com (auf Prod; dazu 26 öffentliche User-Presets = 171 öffentlich), alle mit `sourceLabel`, `sourceUrl`, `contentHash`, `ingestedAt` Spalten
- **Ingest-CLI:** `tsx scripts/ingest-presets.ts <source>` — sources: `guitarpatches` (10s crawl-delay, 2.5h), `github` (needs `GITHUB_TOKEN`), `valeton-factory --path <folder>`, `manual --file <json>`, `all`
- **Description regen:** `tsx scripts/regen-library-descriptions.ts` nach jedem Description-Generator-Change
- **Amp-Category-Pages:** `/[locale]/amp/[slug]` — 64 real-world Amps × 7 locales via `generateStaticParams` (`src/core/ampCategories.ts`)
- **JSON-API:** `GET /api/share/[token]/json` liefert round-trip `PresetJson` mit signalChain, highlights, raw (siehe `src/core/PRSTJsonCodec.ts`)

## Reparatur alter HLX-Importe (`scripts/repair-hlx-presets.ts`)

Der HLX-Konverter vor 2026-12-18 schrieb Werte in falsche Slots (CAB: High/Low Cut 0 Hz, Volume = Low-Cut-Hz; Guitar EQ: Bänder +50, Volume 0; COMP: Volume = Ratio; VOL: Volume = norm(Gain) – ein Helix-Gain-Block mit 0 dB wurde Volume 0) und ließ nicht belegte Module als ausgeschaltete Null-Blöcke zurück. Das Skript repariert genau diese Presets.

- **Auslöser ist der Fingerabdruck, nie ein Wertebereich** (`src/core/hlxDamage.ts`): 11 Blöcke, nur ganze Zahlen, ab Slot 3 (AMP: ab Slot 6) alles 0, leere Blöcke = ausgeschalteter Modul-Default **und** die Bytes des alten Encoders (`00 0F` an Block +6/+7, `0x00` an 0x20). Vom Gerät geschriebene Presets werden nie angefasst – auch nicht Delay-Time 4/6/7 bei Sync an (Notenwert, keine ms) oder Datenmüll in CAB-Slots 0/2/3/4, die die DSP ignoriert. Prod 2026-12-18: 6 von 182 öffentlichen Presets.
- **Reparatur (nur was stumm macht oder außerhalb des Bereichs liegt):** leere Blöcke → Effekt-Defaults; CAB → Slots 0/2/3/4 = 1/30/15/60, Volume aus dem Helix-Level in Slot 0 wie im neuen Konverter (50 + dB × 2,5; Slot 0 = 50 = Konverter-Fallback oder ein Ergebnis ≤ 0 → 50 mit NOTE), Low/High Cut aus Slot 1/2 (geklemmt, High Cut 0 Hz → 20001); EQ → Bänder in Slot 0–2 flach, Volume 50; COMP → Volume 50 (enthielt die Ratio); VOL → Volume 0 → 100; sonst nur Regler außerhalb des Bereichs → Default. Die übrigen Konverter-Werte bleiben absichtlich stehen, auch in Slots, die der Effekt nicht nutzt (AMP Tweedy 3–5, VOL 1–2, COMP 2) – die DSP ignoriert sie. Nur die verdeckten CAB-Slots bekommen die Gerätewerte.
- **Datei:** neu kodiert ohne Original-Bytes (Header `0F 00`, `0x28`), der Zeitstempel 0x1C–0x1F bleibt vom Original. Neu ist die **Werks-EXP-Belegung (EXP 1 → VOL Volume 0–100)**, wo der alte Encoder Nullen schrieb – wie bei jedem neuen HLX-Import. Am Gerät regelt ein Expression-Pedal danach die Lautstärke; steht es beim Laden auf Fersenposition, ist das Preset leise, bis das Pedal bewegt wird.
- **NOTE** (nur Hinweis, keine Änderung): z. B. VOL Volume 50 mit Slots 0–2 = 50/50/50 – das ist der Fallback des alten Konverters für einen Helix-Lautstärkepedal-Block; Gerätedefault wäre 100. Entscheidung von Hand.
- **REVIEW** (nur Liste, nie geschrieben): Dateien mit den alten Encoder-Bytes, die den Fingerabdruck knapp verfehlen (≥ 9 von 11 Blöcken, z. B. nach Bearbeitung im Editor) oder einen eingeschalteten CAB mit High Cut < 2000 bzw. EQ/COMP mit Volume 0 haben. Hinweis: Die alten Encoder-Bytes hat auch jede Datei ohne Original (vom Gerät geladen, 1176-Byte-Werksdatei), daher nur zur Ansicht.
- **`--apply`** braucht `--backup-dir <absoluter Pfad>`; darunter entsteht `hlx-repair-<zeit>/` mit jedem Original + `manifest.json` (id, presetKey, sha256 vorher/nachher, DB-Felder vorher/nachher), bevor irgendetwas hochgeladen wird. In einem Container muss der Pfad ein Bind-Mount sein (Prüfung über `/proc/self/mountinfo`, sonst Abbruch; `--allow-ephemeral-backup` übergeht das) – Garage hat keine Versionierung, ohne Backup bleibt nur der nächtliche Tarball. Vor jedem Upload wird die DB-Zeile neu gelesen: existiert sie noch, zeigt sie noch auf denselben `presetKey`, ist sie noch öffentlich (ohne `--include-private`), hat das Objekt noch den gesicherten sha256? Sonst `skipped-changed`. Jeder Upload wird zurückgelesen. `modules`/`effects`/`contentHash` werden per Raw-SQL nur geändert, wenn sich etwas ändert, und nur `WHERE id AND presetKey` passen (genau 1 Zeile, `updatedAt` bleibt). Ein Austausch der Datei genau zwischen Prüfung und Upload ist nicht abgefangen (kein bedingtes PUT). Private Presets nur mit `--include-private`, sonst „REPORT ONLY“. Share-Seiten zeigen die neuen Werte nach spätestens 1 h (`revalidate`).
- **`--restore`** spielt die Originale zurück, aber nur über Objekte, die noch die reparierten Bytes haben (`--force` überschreibt auch später geänderte). Einträge, die die Reparatur nie geschrieben hat (`skipped-changed`), und Presets mit neuem `presetKey` werden nie zurückgespielt, auch nicht mit `--force`. Backup-Ordner aufheben, bis die Reparatur am Gerät geprüft ist.
- **Lokal / Tests:** `tests/unit/hlxDamage.test.ts`, `hlxRepairRun.test.ts`; `hlxRepairDb.test.ts` prüft das Raw-SQL gegen echtes Postgres, nur mit `HLX_REPAIR_PG_URL` (Anleitung im Testkopf).

### Auf Prod ausführen

Das Runner-Image (Next standalone) hat weder `scripts/` noch `tsx`, Postgres und Garage sind nur im Compose-Netz erreichbar. Deshalb ein Wegwerf-Container im Netz `gp200editor_default`, Code read-only aus `/opt/gp200editor` (vorher PR mergen + `deploy-update.sh`), Backups auf den Host nach `/opt/backup/gp200editor/hlx-repair`:

```bash
ssh musikersuche@musikersuche.org
cd /opt/gp200editor
HLX='apk add -q openssl >/dev/null && mkdir /w && cd /src && tar cf - --exclude=node_modules --exclude=.next --exclude=.git . | tar xf - -C /w && cd /w && npm install --legacy-peer-deps --no-audit --no-fund >/dev/null 2>&1 && npx prisma generate >/dev/null 2>&1 && npx -y tsx scripts/repair-hlx-presets.ts'
RUN='docker run --rm --network gp200editor_default --env-file .env.prod -v /opt/gp200editor:/src:ro -v /opt/backup/gp200editor/hlx-repair:/backups node:24-alpine sh -c'

$RUN "$HLX"                                                    # 1. Dry Run: Liste prüfen
$RUN "$HLX --apply --backup-dir /backups --only <id1>,<id2>,…" # 2. Reparatur (Ids aus dem Dry Run)
ls -l /opt/backup/gp200editor/hlx-repair/*/                     # 3. Backup + manifest.json auf dem Host?
$RUN "$HLX --restore /backups/hlx-repair-<zeit>/manifest.json"  # Rückgängig
```
