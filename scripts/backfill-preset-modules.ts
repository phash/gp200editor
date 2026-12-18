#!/usr/bin/env tsx
/**
 * Recomputes the `Preset.modules` column (gallery module filter) for every
 * stored preset from its .prst binary.
 *
 * Needed once after the module fix of 2026-12-18: `modules` used to come
 * from the effect id's home module, so e.g. OD 9 or Penesas in the DST block
 * was tagged PRE. It now comes from the block (slotIndex).
 *
 * Default is a dry run: it only reads (DB + preset storage) and prints the
 * affected count, ids and per-preset changes. Nothing is written unless
 * `--apply` is passed. Updates go through raw SQL so `updatedAt` (sitemap
 * lastmod) is not bumped.
 *
 * Usage: tsx scripts/backfill-preset-modules.ts [--dry-run | --apply]
 *
 * Auto-descriptions written by the ingest are not touched here; run
 * scripts/regen-library-descriptions.ts --dry-run for those.
 */
import { prisma } from '../src/lib/prisma';
import { downloadPresetBuffer } from '../src/lib/storage';
import { PRSTDecoder } from '../src/core/PRSTDecoder';
import { planModuleUpdate, summarizeModuleUpdates, type ModuleUpdate } from './ingest/moduleBackfill';

const apply = process.argv.includes('--apply');
if (apply && process.argv.includes('--dry-run')) {
  console.error('Pass either --dry-run or --apply, not both.');
  process.exit(2);
}

const PAGE_SIZE = 200;

async function main() {
  const changes: Array<ModuleUpdate & { id: string; name: string }> = [];
  let scanned = 0;
  let failed = 0;
  let cursor: string | undefined;

  for (;;) {
    const rows = await prisma.preset.findMany({
      select: { id: true, name: true, presetKey: true, modules: true },
      orderBy: { id: 'asc' },
      take: PAGE_SIZE,
      ...(cursor ? { skip: 1, cursor: { id: cursor } } : {}),
    });
    if (rows.length === 0) break;
    cursor = rows[rows.length - 1].id;

    for (const row of rows) {
      scanned++;
      try {
        const buf = await downloadPresetBuffer(row.presetKey);
        const bytes = new Uint8Array(buf.buffer.slice(buf.byteOffset, buf.byteOffset + buf.byteLength));
        const preset = new PRSTDecoder(bytes).decode();
        const plan = planModuleUpdate(row.modules, preset);
        if (!plan) continue;
        changes.push({ id: row.id, name: row.name, ...plan });
        const diff = [...plan.added.map((m) => `+${m}`), ...plan.removed.map((m) => `-${m}`)].join(' ');
        console.log(`${apply ? 'UPDATE' : 'DRY'} ${row.id} "${row.name}": ${diff}  [${row.modules.join(',')}] -> [${plan.next.join(',')}]`);
        if (apply) {
          await prisma.$executeRaw`UPDATE "Preset" SET "modules" = ${plan.next} WHERE "id" = ${row.id}`;
        }
      } catch (err) {
        failed++;
        console.warn(`! ${row.id} "${row.name}": ${err instanceof Error ? err.message : String(err)}`);
      }
    }
  }

  const summary = summarizeModuleUpdates(changes);
  console.log('');
  console.log(`${apply ? '' : 'DRY RUN '}Scanned ${scanned}, affected ${changes.length}, failed ${failed}`);
  console.log(`Added per module:   ${JSON.stringify(summary.added)}`);
  console.log(`Removed per module: ${JSON.stringify(summary.removed)}`);
  if (changes.length > 0) console.log(`Affected ids: ${changes.map((c) => c.id).join(' ')}`);
  if (!apply && changes.length > 0) console.log('Nothing written. Re-run with --apply to update.');
}

main()
  .then(() => prisma.$disconnect())
  .then(() => process.exit(0))
  .catch(async (err) => {
    console.error(err);
    await prisma.$disconnect();
    process.exit(1);
  });
