/**
 * Scan / backup / repair / restore flow for scripts/repair-hlx-presets.ts.
 * Storage and DB come in as small interfaces so the whole flow is unit-tested
 * (tests/unit/hlxRepairRun.test.ts); the CLI wires in Garage S3 and Prisma.
 *
 * Safety rules:
 *  - only presets that assessHlxPreset() marks 'repair' are touched (old HLX
 *    converter fingerprint + old encoder bytes, see src/core/hlxDamage.ts)
 *  - every original is written to the backup dir and the manifest is on disk
 *    before the first upload
 *  - an object is only overwritten when it still has the backed-up sha256,
 *    and every upload is read back and checked
 *  - restore only overwrites objects that still hold the repaired bytes
 *    (or with force)
 */
import { createHash } from 'crypto';
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'fs';
import { dirname, join } from 'path';
import { z } from 'zod';
import { assessHlxPreset, type HlxAssessment } from '@/core/hlxDamage';
import { PRSTDecoder } from '@/core/PRSTDecoder';
import { extractModules, extractEffects } from '@/core/extractModules';

export interface PresetRow {
  id: string;
  name: string;
  owner: string;
  presetKey: string;
  public: boolean;
  shareToken: string;
  downloadCount: number;
  modules: string[];
  effects: string[];
  contentHash: string | null;
}

export interface PresetStore {
  download(key: string): Promise<Uint8Array>;
  upload(key: string, bytes: Uint8Array): Promise<void>;
}

export interface DerivedFields {
  modules: string[];
  effects: string[];
  contentHash: string | null;
}

export interface PresetDb {
  updateDerived(id: string, fields: DerivedFields): Promise<void>;
}

export type Log = (line: string) => void;

export interface Candidate {
  row: PresetRow;
  original: Uint8Array;
  assessment: Extract<HlxAssessment, { status: 'repair' }>;
}

export interface ScanResult {
  scanned: number;
  candidates: Candidate[];
  /** Old-converter fingerprint, but the bytes are not the old encoder's: reported, never written. */
  mismatches: Array<{ row: PresetRow; assessment: HlxAssessment }>;
  failed: Array<{ row: PresetRow; error: string }>;
}

export const sha256Hex = (bytes: Uint8Array) => createHash('sha256').update(bytes).digest('hex');

const errMsg = (err: unknown) => (err instanceof Error ? err.message : String(err));

export async function scanPresets(rows: readonly PresetRow[], store: PresetStore, log: Log): Promise<ScanResult> {
  const result: ScanResult = { scanned: 0, candidates: [], mismatches: [], failed: [] };
  for (const row of rows) {
    result.scanned++;
    try {
      const original = await store.download(row.presetKey);
      const assessment = assessHlxPreset(original);
      if (assessment.status === 'repair') result.candidates.push({ row, original, assessment });
      else if (assessment.status === 'bytes-mismatch') result.mismatches.push({ row, assessment });
    } catch (err) {
      result.failed.push({ row, error: errMsg(err) });
      log(`  ! ${row.id} "${row.name}": ${errMsg(err)}`);
    }
  }
  return result;
}

export function selectForRepair(
  candidates: readonly Candidate[],
  opts: { includePrivate?: boolean; only?: readonly string[] },
): { selected: Candidate[]; reportOnly: Candidate[] } {
  const inScope = opts.only && opts.only.length > 0 ? candidates.filter((c) => opts.only!.includes(c.row.id)) : [...candidates];
  return {
    selected: inScope.filter((c) => c.row.public || opts.includePrivate),
    reportOnly: inScope.filter((c) => !c.row.public && !opts.includePrivate),
  };
}

// ── Manifest ───────────────────────────────────────────────────────────

const DerivedSchema = z.object({
  modules: z.array(z.string()),
  effects: z.array(z.string()),
  contentHash: z.string().nullable(),
});

const EntrySchema = z.object({
  id: z.string(),
  name: z.string(),
  owner: z.string(),
  presetKey: z.string(),
  /** Backup file, relative to the manifest. */
  file: z.string(),
  bytes: z.number().int(),
  sha256: z.string(),
  repairedSha256: z.string(),
  derivedBefore: DerivedSchema,
  derivedAfter: DerivedSchema,
  status: z.enum(['backed-up', 'repaired', 'skipped-changed', 'failed']),
  error: z.string().optional(),
});

const ManifestSchema = z.object({
  kind: z.literal('hlx-repair-backup'),
  version: z.literal(1),
  createdAt: z.string(),
  entries: z.array(EntrySchema),
});

export type ManifestEntry = z.infer<typeof EntrySchema>;
export type Manifest = z.infer<typeof ManifestSchema>;

const MANIFEST_FILE = 'manifest.json';

function writeManifest(dir: string, manifest: Manifest): void {
  writeFileSync(join(dir, MANIFEST_FILE), `${JSON.stringify(manifest, null, 2)}\n`);
}

const sameSet = (a: readonly string[], b: readonly string[]) =>
  a.length === b.length && a.every((x) => b.includes(x));
const sameDerived = (a: DerivedFields, b: DerivedFields) =>
  sameSet(a.modules, b.modules) && sameSet(a.effects, b.effects) && a.contentHash === b.contentHash;

function derivedAfter(row: PresetRow, repaired: Uint8Array): DerivedFields {
  const preset = new PRSTDecoder(repaired).decode();
  return {
    modules: extractModules(preset),
    effects: extractEffects(preset),
    // contentHash is the ingest's sha256 of the stored bytes; only kept in sync where it is set
    contentHash: row.contentHash === null ? null : sha256Hex(repaired),
  };
}

async function readBack(store: PresetStore, key: string): Promise<string> {
  return sha256Hex(await store.download(key));
}

/**
 * Writes all backups + the manifest, then repairs one preset after the
 * other. The manifest on disk is updated after every preset, so an aborted
 * run can still be restored.
 */
export async function applyRepairs(
  candidates: readonly Candidate[],
  opts: { store: PresetStore; db: PresetDb; backupDir: string; log: Log; now?: Date },
): Promise<Manifest> {
  const { store, db, backupDir, log } = opts;
  if (existsSync(join(backupDir, MANIFEST_FILE))) {
    throw new Error(`${join(backupDir, MANIFEST_FILE)} already exists — pick a new --backup-dir`);
  }
  mkdirSync(backupDir, { recursive: true });

  const manifest: Manifest = {
    kind: 'hlx-repair-backup',
    version: 1,
    createdAt: (opts.now ?? new Date()).toISOString(),
    entries: [],
  };
  const repairedBytes = new Map<string, Uint8Array>();

  // 1. backups first — nothing is uploaded before every original is on disk
  for (const c of candidates) {
    const file = `${c.row.id}.prst`;
    writeFileSync(join(backupDir, file), c.original);
    const sha256 = sha256Hex(c.original);
    if (sha256Hex(new Uint8Array(readFileSync(join(backupDir, file)))) !== sha256) {
      throw new Error(`backup of ${c.row.id} does not read back identically`);
    }
    const output = c.assessment.output;
    repairedBytes.set(c.row.id, output);
    manifest.entries.push({
      id: c.row.id,
      name: c.row.name,
      owner: c.row.owner,
      presetKey: c.row.presetKey,
      file,
      bytes: c.original.byteLength,
      sha256,
      repairedSha256: sha256Hex(output),
      derivedBefore: { modules: c.row.modules, effects: c.row.effects, contentHash: c.row.contentHash },
      derivedAfter: derivedAfter(c.row, output),
      status: 'backed-up',
    });
  }
  writeManifest(backupDir, manifest);
  log(`Backup: ${manifest.entries.length} original(s) + ${join(backupDir, MANIFEST_FILE)}`);

  // 2. repair
  for (const entry of manifest.entries) {
    try {
      const current = await readBack(store, entry.presetKey);
      if (current !== entry.sha256) {
        entry.status = 'skipped-changed';
        log(`  SKIP ${entry.id} "${entry.name}": object changed since the backup`);
        continue;
      }
      await store.upload(entry.presetKey, repairedBytes.get(entry.id)!);
      const written = await readBack(store, entry.presetKey);
      if (written !== entry.repairedSha256) throw new Error(`read-back sha256 ${written} ≠ ${entry.repairedSha256}`);
      if (!sameDerived(entry.derivedBefore, entry.derivedAfter)) {
        await db.updateDerived(entry.id, entry.derivedAfter);
      }
      entry.status = 'repaired';
      log(`  REPAIRED ${entry.id} "${entry.name}" (${entry.owner})`);
    } catch (err) {
      entry.status = 'failed';
      entry.error = errMsg(err);
      log(`  FAILED ${entry.id} "${entry.name}": ${entry.error}`);
    } finally {
      writeManifest(backupDir, manifest);
    }
  }
  return manifest;
}

export type RestoreStatus = 'restored' | 'already-original' | 'changed-since-repair' | 'bad-backup' | 'failed';

export async function restoreFromManifest(
  manifestPath: string,
  opts: { store: PresetStore; db: PresetDb; log: Log; force?: boolean },
): Promise<Array<{ id: string; name: string; status: RestoreStatus; error?: string }>> {
  const { store, db, log } = opts;
  const manifest = ManifestSchema.parse(JSON.parse(readFileSync(manifestPath, 'utf8')));
  const dir = dirname(manifestPath);
  const report: Array<{ id: string; name: string; status: RestoreStatus; error?: string }> = [];

  for (const entry of manifest.entries) {
    const done = (status: RestoreStatus, error?: string) => {
      report.push({ id: entry.id, name: entry.name, status, ...(error ? { error } : {}) });
      log(`  ${status.toUpperCase()} ${entry.id} "${entry.name}"${error ? `: ${error}` : ''}`);
    };
    try {
      const original = new Uint8Array(readFileSync(join(dir, entry.file)));
      if (sha256Hex(original) !== entry.sha256) {
        done('bad-backup', `backup file sha256 does not match the manifest`);
        continue;
      }
      const current = await readBack(store, entry.presetKey);
      if (current === entry.sha256) {
        done('already-original');
        continue;
      }
      if (current !== entry.repairedSha256 && !opts.force) {
        done('changed-since-repair', 'object differs from the repaired bytes; --force overwrites it');
        continue;
      }
      await store.upload(entry.presetKey, original);
      const written = await readBack(store, entry.presetKey);
      if (written !== entry.sha256) throw new Error(`read-back sha256 ${written} ≠ ${entry.sha256}`);
      if (!sameDerived(entry.derivedBefore, entry.derivedAfter)) {
        await db.updateDerived(entry.id, entry.derivedBefore);
      }
      done('restored');
    } catch (err) {
      done('failed', errMsg(err));
    }
  }
  return report;
}
