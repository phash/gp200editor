#!/usr/bin/env tsx
/**
 * Repairs stored presets written by the old HLX converter (before
 * 2026-12-18): silent CAB/EQ/COMP blocks, zeroed switched-off blocks.
 *
 * Only presets with the old converter's fingerprint AND the old encoder's
 * bytes are touched (src/core/hlxDamage.ts). Device-written presets are never
 * flagged, whatever values they hold (tempo-synced delay Time 4/6/7, junk in
 * CAB slots the DSP ignores).
 *
 * Default is a dry run: it reads DB + preset storage (all presets, public and
 * private; downloadPresetBuffer does not count downloads) and prints what a
 * repair would change. Nothing is written.
 *
 * --apply needs --backup-dir <absolute path>. It first writes every original
 * object plus manifest.json (id, key, sha256, DB fields before/after) there,
 * then overwrites the S3 object under the same key and reads it back. Inside
 * a container the backup dir must be a bind mount (checked via
 * /proc/self/mountinfo), else the backups die with the container. Public
 * presets only, unless --include-private. Derived DB fields (modules,
 * effects, contentHash) are updated via raw SQL only if the repair changes
 * them (updatedAt untouched).
 *
 * The dry run also lists NOTES (values the repair leaves for a human, e.g. a
 * VOL Volume 50 from the converter's fallback) and REVIEW presets (old
 * encoder bytes, near-fingerprint or silent blocks) — those are never written.
 *
 * Usage (prod: see docs/library-ingest.md for the docker run wrapper):
 *   tsx scripts/repair-hlx-presets.ts                          # dry run, all presets
 *   tsx scripts/repair-hlx-presets.ts --apply --backup-dir /abs/dir [--include-private] [--only id1,id2]
 *   tsx scripts/repair-hlx-presets.ts --restore /abs/dir/manifest.json [--force]
 *   tsx scripts/repair-hlx-presets.ts --file a.prst … [--out dir]   # local files, no DB/S3
 */
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'fs';
import { basename, join } from 'path';
import { assessHlxPreset, type HlxNote, type HlxRepair } from '../src/core/hlxDamage';
import {
  scanPresets,
  selectForRepair,
  applyRepairs,
  restoreFromManifest,
  backupDirProblem,
  prismaPresetDb,
  type PresetRow,
  type PresetStore,
  type PresetDb,
} from './lib/hlxRepairRun';

const args = process.argv.slice(2);
const flag = (name: string) => args.includes(name);
function option(name: string): string | undefined {
  const i = args.indexOf(name);
  if (i < 0) return undefined;
  const v = args[i + 1];
  if (!v || v.startsWith('--')) {
    console.error(`${name} needs a value`);
    process.exit(2);
  }
  return v;
}

const fmt = (v: number) => (Number.isInteger(v) ? String(v) : v.toPrecision(4));

function printRepairs(repairs: readonly HlxRepair[], notes: readonly HlxNote[] = []): void {
  for (const r of repairs) {
    console.log(`    block ${r.slotIndex} ${r.module} ${r.effectName}: ${r.param} [${r.idx}] ${fmt(r.current)} → ${fmt(r.proposed)}`);
  }
  for (const n of notes) console.log(`    NOTE block ${n.slotIndex} ${n.module} ${n.effectName}: ${n.message}`);
}

const toBytes = (buf: Buffer) => new Uint8Array(buf.buffer.slice(buf.byteOffset, buf.byteOffset + buf.byteLength));

async function runFiles(): Promise<void> {
  const out = option('--out');
  const files = args.slice(args.indexOf('--file') + 1).filter((a, i, all) => !a.startsWith('--') && all[i - 1] !== '--out');
  let hits = 0;
  if (out) mkdirSync(out, { recursive: true });
  for (const p of files) {
    try {
      const r = assessHlxPreset(toBytes(readFileSync(p)));
      if (r.status === 'not-old-hlx') continue;
      if (r.status === 'review') {
        console.log(`REVIEW (never written) ${p}`);
        for (const reason of r.reasons) console.log(`    ${reason}`);
        continue;
      }
      hits++;
      console.log(`${r.status === 'repair' ? 'WOULD REPAIR' : 'FINGERPRINT, BYTES DIFFER (skip)'} ${p}`);
      printRepairs(r.repairs, r.notes);
      if (out && r.status === 'repair') {
        writeFileSync(join(out, basename(p)), r.output);
        console.log(`    → ${join(out, basename(p))}`);
      }
    } catch (err) {
      console.warn(`  ! ${p}: ${err instanceof Error ? err.message : String(err)}`);
    }
  }
  console.log(`${hits} of ${files.length} file(s) from the old HLX converter.${out ? '' : ' Nothing written.'}`);
}

async function backends(): Promise<{ store: PresetStore; db: PresetDb; disconnect: () => Promise<void>; prisma: typeof import('../src/lib/prisma').prisma }> {
  // Imported lazily so --file mode needs neither DB nor S3 configuration.
  const { prisma } = await import('../src/lib/prisma');
  const { downloadPresetBuffer, uploadPreset } = await import('../src/lib/storage');
  return {
    prisma,
    store: {
      download: async (key) => toBytes(await downloadPresetBuffer(key)),
      upload: (key, bytes) => uploadPreset(key, Buffer.from(bytes)),
    },
    db: prismaPresetDb(prisma),
    disconnect: () => prisma.$disconnect(),
  };
}

function readMountinfo(): string | null {
  const p = '/proc/self/mountinfo';
  return existsSync(p) ? readFileSync(p, 'utf8') : null;
}

async function runRestore(manifestPath: string): Promise<void> {
  const { store, db, disconnect } = await backends();
  try {
    console.log(`Restoring from ${manifestPath}${flag('--force') ? ' (--force)' : ''}`);
    const report = await restoreFromManifest(manifestPath, { store, db, log: console.log, force: flag('--force') });
    const counts = report.reduce<Record<string, number>>((acc, r) => ({ ...acc, [r.status]: (acc[r.status] ?? 0) + 1 }), {});
    console.log(`\nRestore summary: ${JSON.stringify(counts)}`);
    if (report.some((r) => !['restored', 'already-original', 'not-repaired'].includes(r.status))) process.exitCode = 1;
  } finally {
    await disconnect();
  }
}

async function runGallery(): Promise<void> {
  const apply = flag('--apply');
  const includePrivate = flag('--include-private');
  const only = option('--only')?.split(',').map((s) => s.trim()).filter(Boolean);
  const backupRoot = option('--backup-dir');
  if (apply) {
    // fail before touching DB/S3: a backup that dies with the container is no backup
    const problem = backupRoot === undefined
      ? '--apply needs --backup-dir <absolute path on a host mount>'
      : backupDirProblem(backupRoot, flag('--allow-ephemeral-backup') ? null : readMountinfo());
    if (problem) {
      console.error(problem);
      process.exit(2);
    }
  }
  const { store, db, disconnect, prisma } = await backends();
  try {
    const dbRows = await prisma.preset.findMany({
      select: {
        id: true, name: true, presetKey: true, public: true, shareToken: true, downloadCount: true,
        modules: true, effects: true, contentHash: true, user: { select: { username: true } },
      },
      orderBy: { createdAt: 'asc' },
    });
    const rows: PresetRow[] = dbRows.map(({ user, ...r }) => ({ ...r, owner: user.username }));
    console.log(`Scanning ${rows.length} presets (public + private, read-only)…`);
    const scan = await scanPresets(rows, store, console.log);
    const { selected, reportOnly } = selectForRepair(scan.candidates, { includePrivate, only });

    for (const c of scan.candidates) {
      const tag = selected.includes(c) ? (apply ? 'REPAIR' : 'WOULD REPAIR') : reportOnly.includes(c) ? 'REPORT ONLY (private)' : 'NOT SELECTED (--only)';
      const r = c.row;
      console.log(`\n${tag} ${r.owner}/${r.name} · ${r.public ? 'public' : 'private'} · id ${r.id} · share ${r.shareToken} · ${r.downloadCount} downloads`);
      printRepairs(c.assessment.repairs, c.assessment.notes);
    }
    for (const m of scan.mismatches) {
      console.log(`\nSKIP (fingerprint, but not the old encoder's bytes) ${m.row.owner}/${m.row.name} · id ${m.row.id}`);
      printRepairs(m.assessment.repairs);
    }
    for (const v of scan.review) {
      console.log(`\nREVIEW (never written) ${v.row.owner}/${v.row.name} · ${v.row.public ? 'public' : 'private'} · id ${v.row.id} · share ${v.row.shareToken}`);
      for (const reason of v.reasons) console.log(`    ${reason}`);
    }

    console.log('\n── Summary ──');
    console.log(`Scanned: ${scan.scanned} · unreadable: ${scan.failed.length}`);
    console.log(`Old HLX converter presets: ${scan.candidates.length} (public ${scan.candidates.filter((c) => c.row.public).length}, private ${scan.candidates.filter((c) => !c.row.public).length})`);
    console.log(`Selected for repair: ${selected.length}${reportOnly.length ? ` · private, report only: ${reportOnly.length} (--include-private)` : ''}`);
    if (scan.mismatches.length) console.log(`Fingerprint without old encoder bytes (never written): ${scan.mismatches.length}`);
    if (scan.review.length) console.log(`Review only (old encoder bytes, near-fingerprint or silent block; never written): ${scan.review.length}`);
    const noted = scan.candidates.filter((c) => c.assessment.notes.length > 0).length;
    if (noted) console.log(`Presets with NOTES to check by hand: ${noted}`);
    if (selected.length) console.log(`Ids: ${selected.map((c) => c.row.id).join(' ')}`);

    if (!apply) {
      console.log('DRY RUN — nothing was written. Re-run with --apply --backup-dir <absolute dir> to back up and repair.');
      return;
    }
    if (selected.length === 0) {
      console.log('Nothing to repair.');
      return;
    }
    const backupDir = join(backupRoot!, `hlx-repair-${new Date().toISOString().replace(/[:.]/g, '-')}`);
    console.log(`\nBackups + manifest go to ${backupDir} (check that it exists on the host before trusting the restore).`);
    const manifest = await applyRepairs(selected, { store, db, backupDir, log: console.log, includePrivate });
    const counts = manifest.entries.reduce<Record<string, number>>((acc, e) => ({ ...acc, [e.status]: (acc[e.status] ?? 0) + 1 }), {});
    console.log(`\nApply summary: ${JSON.stringify(counts)}`);
    console.log(`Undo: tsx scripts/repair-hlx-presets.ts --restore ${join(backupDir, 'manifest.json')}`);
    if (manifest.entries.some((e) => e.status !== 'repaired')) process.exitCode = 1;
  } finally {
    await disconnect();
  }
}

async function main() {
  if (flag('--apply') && flag('--restore')) {
    console.error('Pass either --apply or --restore, not both.');
    process.exit(2);
  }
  if (flag('--file')) return runFiles();
  const manifest = option('--restore');
  if (manifest) return runRestore(manifest);
  return runGallery();
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
