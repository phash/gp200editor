#!/usr/bin/env tsx
/**
 * DRY RUN ONLY — lists gallery presets carrying the parameter damage of the
 * old HLX converter (knobs outside their range, the CAB low/high-cut values in
 * the Volume/hidden slots with 0 Hz cuts, Guitar EQ bands at +50 with volume
 * 0, COMP volume holding the ratio; enabled blocks only — see
 * src/core/hlxDamage.ts) and what a repair would change.
 *
 * This script never writes: no DB update, no S3 upload, no counter change
 * (downloadPresetBuffer reads the object directly, it does not go through the
 * download API). Repairing user presets changes their sound and needs the
 * owner's / admin's explicit decision plus an S3 backup of the originals — do
 * that in a separate, reviewed step.
 *
 * Usage:
 *   tsx scripts/repair-hlx-presets.ts                  # all public presets (DB + S3)
 *   tsx scripts/repair-hlx-presets.ts --file a.prst …  # local .prst files, no DB/S3
 */
import { readFileSync } from 'fs';
import { PRSTDecoder } from '../src/core/PRSTDecoder';
import { findHlxDamage, type HlxRepair } from '../src/core/hlxDamage';
import type { GP200Preset } from '../src/core/types';

function decode(buf: Buffer): GP200Preset {
  return new PRSTDecoder(new Uint8Array(buf.buffer.slice(buf.byteOffset, buf.byteOffset + buf.byteLength))).decode();
}

function report(label: string, repairs: HlxRepair[]): void {
  console.log(`DRY [${label}]`);
  for (const r of repairs) {
    console.log(
      `  block ${r.slotIndex} ${r.module} ${r.effectName}: ${r.param} (slot ${r.idx}) ${r.current} → would set ${r.proposed}`,
    );
  }
}

async function scanFiles(paths: string[]): Promise<number> {
  let hits = 0;
  for (const p of paths) {
    const repairs = findHlxDamage(decode(readFileSync(p)));
    if (repairs.length > 0) {
      hits++;
      report(p, repairs);
    }
  }
  return hits;
}

async function scanGallery(): Promise<number> {
  // Imported lazily so --file mode needs neither DB nor S3 configuration.
  const { prisma } = await import('../src/lib/prisma');
  const { downloadPresetBuffer } = await import('../src/lib/storage');
  const rows = await prisma.preset.findMany({
    where: { public: true },
    select: {
      name: true,
      presetKey: true,
      shareToken: true,
      downloadCount: true,
      user: { select: { username: true } },
    },
    orderBy: { createdAt: 'desc' },
  });
  console.log(`Scanning ${rows.length} public presets (read-only)…`);
  let hits = 0;
  let failed = 0;
  for (const row of rows) {
    try {
      const repairs = findHlxDamage(decode(await downloadPresetBuffer(row.presetKey)));
      if (repairs.length === 0) continue;
      hits++;
      report(`${row.user.username}/${row.name} · ${row.downloadCount} downloads · share ${row.shareToken}`, repairs);
    } catch (err) {
      failed++;
      console.warn(`  skip ${row.name}: ${err instanceof Error ? err.message : String(err)}`);
    }
  }
  if (failed > 0) console.log(`${failed} presets could not be read`);
  await prisma.$disconnect();
  return hits;
}

async function main() {
  const fileIdx = process.argv.indexOf('--file');
  const hits = fileIdx >= 0
    ? await scanFiles(process.argv.slice(fileIdx + 1))
    : await scanGallery();
  console.log(`${hits} preset(s) with HLX-converter damage. DRY RUN — nothing was written.`);
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
