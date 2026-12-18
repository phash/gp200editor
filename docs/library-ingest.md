# PRST Library (Factory User + Ingest)

- **System-User:** `factory-library` (owned by seed script `scripts/seed-factory-library-user.ts`, unusable password)
- **145 ingested presets** von guitarpatches.com (auf Prod; dazu 26 öffentliche User-Presets = 171 öffentlich), alle mit `sourceLabel`, `sourceUrl`, `contentHash`, `ingestedAt` Spalten
- **Ingest-CLI:** `tsx scripts/ingest-presets.ts <source>` — sources: `guitarpatches` (10s crawl-delay, 2.5h), `github` (needs `GITHUB_TOKEN`), `valeton-factory --path <folder>`, `manual --file <json>`, `all`
- **Description regen:** `tsx scripts/regen-library-descriptions.ts` nach jedem Description-Generator-Change
- **Amp-Category-Pages:** `/[locale]/amp/[slug]` — 64 real-world Amps × 7 locales via `generateStaticParams` (`src/core/ampCategories.ts`)
- **JSON-API:** `GET /api/share/[token]/json` liefert round-trip `PresetJson` mit signalChain, highlights, raw (siehe `src/core/PRSTJsonCodec.ts`)

## Reparatur alter HLX-Importe (`scripts/repair-hlx-presets.ts`)

Der HLX-Konverter vor 2026-12-18 schrieb Werte in falsche Slots (CAB: High/Low Cut 0 Hz, Volume = Low-Cut-Hz; Guitar EQ: Bänder +50, Volume 0; COMP: Volume = Ratio) und ließ nicht belegte Module als ausgeschaltete Null-Blöcke zurück. Das Skript repariert genau diese Presets.

- **Auslöser ist der Fingerabdruck, nie ein Wertebereich** (`src/core/hlxDamage.ts`): 11 Blöcke, nur ganze Zahlen, ab Slot 3 (AMP: ab Slot 6) alles 0, leere Blöcke = ausgeschalteter Modul-Default **und** die Bytes des alten Encoders (`00 0F` an Block +6/+7, `0x00` an 0x20). Vom Gerät geschriebene Presets werden nie angefasst – auch nicht Delay-Time 4/6/7 bei Sync an (Notenwert, keine ms) oder Datenmüll in CAB-Slots 0/2/3/4, die die DSP ignoriert. Prod 2026-12-18: 6 von 182 öffentlichen Presets.
- **Reparatur (Tier A, nur was stumm macht oder außerhalb des Bereichs liegt):** leere Blöcke → Effekt-Defaults; CAB → Slots 0/2/3/4 = 1/30/15/60, Volume 50, Low/High Cut aus Slot 1/2 (geklemmt); EQ → Bänder in Slot 0–2 flach, Volume 50; COMP → Volume 50 (enthielt die Ratio); sonst nur Regler außerhalb des Bereichs → Default. Die übrigen Konverter-Werte (z. B. Tweedy Tone = Helix-Presence) bleiben. Die Datei wird ohne Original-Bytes neu kodiert (Header `0F 00`, `0x28`, Werks-EXP-Belegung) – das Original stammte komplett vom Encoder.
- **Ablauf:** Standard ist Dry Run (liest DB + S3, auch private Presets, zählt keine Downloads):
  ```bash
  tsx scripts/repair-hlx-presets.ts                                   # Dry Run, Liste + Zusammenfassung
  tsx scripts/repair-hlx-presets.ts --apply [--only id1,id2] [--include-private] [--backup-dir dir]
  tsx scripts/repair-hlx-presets.ts --restore backups/hlx-repair-<zeit>/manifest.json [--force]
  tsx scripts/repair-hlx-presets.ts --file a.prst … [--out dir]       # lokale Dateien, ohne DB/S3
  ```
- **`--apply`** schreibt zuerst jedes Original + `manifest.json` (id, presetKey, sha256 vorher/nachher, DB-Felder vorher/nachher) nach `backups/hlx-repair-<zeit>/` (gitignored), dann überschreibt es das S3-Objekt unter demselben Key (nur wenn es noch den gesicherten sha256 hat) und liest es zurück. Private Presets nur mit `--include-private`, sonst „REPORT ONLY“. `modules`/`effects`/`contentHash` werden per Raw-SQL nur geändert, wenn sich etwas ändert (`updatedAt` bleibt). Share-Seiten zeigen die neuen Werte nach spätestens 1 h (`revalidate`).
- **`--restore`** spielt die Originale zurück, aber nur über Objekte, die noch die reparierten Bytes haben (`--force` überschreibt auch später geänderte). Backup-Ordner aufheben, bis die Reparatur am Gerät geprüft ist.
- Läuft mit derselben Umgebung wie die App (`DATABASE_URL`, `GARAGE_*` inkl. `GARAGE_PRESET_BUCKET`).
