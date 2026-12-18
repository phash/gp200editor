import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import { mkdtempSync, readFileSync, writeFileSync, rmSync, existsSync, readdirSync } from 'fs';
import { tmpdir } from 'os';
import { join } from 'path';
import {
  scanPresets,
  selectForRepair,
  applyRepairs,
  restoreFromManifest,
  sha256Hex,
  mountFor,
  backupDirProblem,
  prismaPresetDb,
  type CurrentRow,
  type PresetRow,
  type PresetStore,
  type PresetDb,
  type DerivedFields,
} from '../../scripts/lib/hlxRepairRun';
import { PRSTDecoder } from '@/core/PRSTDecoder';
import { isOldHlxConverterOutput } from '@/core/hlxDamage';

function bytesOf(path: string): Uint8Array {
  const buf = readFileSync(path);
  return new Uint8Array(buf.buffer.slice(buf.byteOffset, buf.byteOffset + buf.byteLength));
}
const OLD = bytesOf(join(process.cwd(), 'tests/fixtures/hlx-old-converter/warm-cab.prst'));
const OLD2 = bytesOf(join(process.cwd(), 'tests/fixtures/hlx-old-converter/acoustic.prst'));
const DEVICE = bytesOf(join(process.cwd(), 'prst/63-C claude1.prst'));

class MemStore implements PresetStore {
  objects = new Map<string, Uint8Array>();
  uploads: string[] = [];
  onDownload?: (key: string, n: number) => void;
  private reads = new Map<string, number>();
  async download(key: string) {
    const n = (this.reads.get(key) ?? 0) + 1;
    this.reads.set(key, n);
    this.onDownload?.(key, n);
    const v = this.objects.get(key);
    if (!v) throw new Error(`no object ${key}`);
    return new Uint8Array(v);
  }
  async upload(key: string, bytes: Uint8Array) {
    this.uploads.push(key);
    this.objects.set(key, new Uint8Array(bytes));
  }
}

class FakeDb implements PresetDb {
  updates: Array<{ id: string; key: string; fields: DerivedFields }> = [];
  /** Rows as the DB holds them now; unknown ids default to the row() helper's key, public. */
  rows = new Map<string, CurrentRow | null>();
  onCurrentRow?: (id: string) => void;
  async currentRow(id: string) {
    this.onCurrentRow?.(id);
    return this.rows.has(id) ? this.rows.get(id)! : { presetKey: `preset-${id}.prst`, public: true };
  }
  async updateDerived(id: string, key: string, fields: DerivedFields) {
    const now = await this.currentRow(id);
    if (!now || now.presetKey !== key) return 0;
    this.updates.push({ id, key, fields });
    return 1;
  }
}

function row(id: string, overrides: Partial<PresetRow> = {}): PresetRow {
  return {
    id,
    name: `Preset ${id}`,
    owner: 'tim',
    presetKey: `preset-${id}.prst`,
    public: true,
    shareToken: `tok-${id}`,
    downloadCount: 0,
    modules: ['PRE', 'DST', 'AMP', 'CAB', 'MOD', 'RVB', 'VOL'],
    effects: ['COMP', 'Green OD', 'Tweedy', 'SUP ZEP', 'Jet', 'Spring', 'Volume'],
    contentHash: null,
    ...overrides,
  };
}

const quiet = () => {};
let dir: string;
let store: MemStore;
let db: FakeDb;

beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), 'hlx-repair-'));
  store = new MemStore();
  db = new FakeDb();
  store.objects.set('preset-a.prst', OLD);
  store.objects.set('preset-b.prst', DEVICE);
  store.objects.set('preset-c.prst', OLD2);
});
afterEach(() => rmSync(dir, { recursive: true, force: true }));

const rows = () => [row('a'), row('b'), row('c', { public: false, owner: 'nomad' })];

describe('scanPresets (dry run)', () => {
  it('reports only old-converter presets and never writes', async () => {
    const scan = await scanPresets(rows(), store, quiet);
    expect(scan.scanned).toBe(3);
    expect(scan.candidates.map((c) => c.row.id)).toEqual(['a', 'c']);
    expect(scan.candidates.every((c) => c.assessment.status === 'repair')).toBe(true);
    expect(store.uploads).toEqual([]);
    expect(db.updates).toEqual([]);
  });

  it('counts unreadable objects as failed and goes on', async () => {
    const scan = await scanPresets([row('missing'), ...rows()], store, quiet);
    expect(scan.failed.map((f) => f.row.id)).toEqual(['missing']);
    expect(scan.candidates).toHaveLength(2);
  });

  it('keeps fingerprint matches without the old encoder bytes apart', async () => {
    const { PRSTEncoder } = await import('@/core/PRSTEncoder');
    const p = new PRSTDecoder(new Uint8Array(OLD)).decode();
    store.objects.set('preset-a.prst', new Uint8Array(new PRSTEncoder().encode({ ...p, rawSource: undefined })));
    const scan = await scanPresets(rows(), store, quiet);
    expect(scan.mismatches.map((c) => c.row.id)).toEqual(['a']);
    expect(scan.candidates.map((c) => c.row.id)).toEqual(['c']);
  });
});

describe('selectForRepair', () => {
  it('takes public presets only unless private ones are included', async () => {
    const scan = await scanPresets(rows(), store, quiet);
    expect(selectForRepair(scan.candidates, {}).selected.map((c) => c.row.id)).toEqual(['a']);
    expect(selectForRepair(scan.candidates, {}).reportOnly.map((c) => c.row.id)).toEqual(['c']);
    expect(selectForRepair(scan.candidates, { includePrivate: true }).selected.map((c) => c.row.id)).toEqual(['a', 'c']);
    expect(selectForRepair(scan.candidates, { includePrivate: true, only: ['c'] }).selected.map((c) => c.row.id)).toEqual(['c']);
  });
});

describe('applyRepairs', () => {
  async function selected(includePrivate = false) {
    const scan = await scanPresets(rows(), store, quiet);
    return selectForRepair(scan.candidates, { includePrivate }).selected;
  }

  it('backs up every original before it writes, then uploads the repaired bytes', async () => {
    const order: string[] = [];
    const origUpload = store.upload.bind(store);
    store.upload = async (key, bytes) => {
      order.push(`upload:${key}:backups=${readdirSync(dir).filter((f) => f.endsWith('.prst')).length}:manifest=${existsSync(join(dir, 'manifest.json'))}`);
      return origUpload(key, bytes);
    };
    const manifest = await applyRepairs(await selected(true), { store, db, backupDir: dir, log: quiet });

    expect(order).toEqual(['upload:preset-a.prst:backups=2:manifest=true', 'upload:preset-c.prst:backups=2:manifest=true']);
    expect(manifest.entries.map((e) => [e.id, e.status])).toEqual([['a', 'repaired'], ['c', 'repaired']]);

    const onDisk = JSON.parse(readFileSync(join(dir, 'manifest.json'), 'utf8'));
    expect(onDisk.entries[0]).toMatchObject({ id: 'a', presetKey: 'preset-a.prst', sha256: sha256Hex(OLD), status: 'repaired' });
    expect(bytesOf(join(dir, onDisk.entries[0].file))).toEqual(OLD);

    const repaired = store.objects.get('preset-a.prst')!;
    expect(sha256Hex(repaired)).toBe(onDisk.entries[0].repairedSha256);
    expect(isOldHlxConverterOutput(new PRSTDecoder(repaired).decode())).toBe(false);
    // stored device preset untouched
    expect(store.objects.get('preset-b.prst')).toEqual(DEVICE);
  });

  it('leaves DB fields alone when the repair does not change them', async () => {
    await applyRepairs(await selected(), { store, db, backupDir: dir, log: quiet });
    expect(db.updates).toEqual([]);
  });

  it('refreshes derived DB fields that the repair changes (stale modules, contentHash)', async () => {
    const scan = await scanPresets([row('a', { modules: ['PRE'], contentHash: 'old' })], store, quiet);
    const manifest = await applyRepairs(scan.candidates, { store, db, backupDir: dir, log: quiet });
    expect(db.updates).toHaveLength(1);
    expect(db.updates[0].id).toBe('a');
    expect(db.updates[0].key).toBe('preset-a.prst');
    expect(db.updates[0].fields.modules).toEqual(['PRE', 'DST', 'AMP', 'CAB', 'MOD', 'RVB', 'VOL']);
    expect(db.updates[0].fields.contentHash).toBe(manifest.entries[0].repairedSha256);
    expect(manifest.entries[0].derivedBefore).toMatchObject({ modules: ['PRE'], contentHash: 'old' });
  });

  it('skips a preset whose object changed after the backup', async () => {
    const list = await selected();
    store.onDownload = (key, n) => {
      if (key === 'preset-a.prst' && n === 2) store.objects.set(key, DEVICE);
    };
    const manifest = await applyRepairs(list, { store, db, backupDir: dir, log: quiet });
    expect(manifest.entries[0].status).toBe('skipped-changed');
    expect(store.uploads).toEqual([]);
  });

  it('skips a preset whose file was replaced (presetKey changed) — no upload, no DB write', async () => {
    const scan = await scanPresets([row('a', { modules: ['PRE'] })], store, quiet);
    db.rows.set('a', { presetKey: 'preset-a-new.prst', public: true });
    const manifest = await applyRepairs(scan.candidates, { store, db, backupDir: dir, log: quiet });
    expect(manifest.entries[0]).toMatchObject({ status: 'skipped-changed', error: expect.stringMatching(/presetKey changed/) });
    expect(store.uploads).toEqual([]);
    expect(db.updates).toEqual([]);
  });

  it('skips a deleted preset and one that went private (unless private presets are included)', async () => {
    const list = await selected();
    db.rows.set('a', null);
    expect((await applyRepairs(list, { store, db, backupDir: join(dir, '1'), log: quiet })).entries[0].status).toBe('skipped-changed');
    db.rows.set('a', { presetKey: 'preset-a.prst', public: false });
    expect((await applyRepairs(list, { store, db, backupDir: join(dir, '2'), log: quiet })).entries[0].status).toBe('skipped-changed');
    expect(store.uploads).toEqual([]);
    expect((await applyRepairs(list, { store, db, backupDir: join(dir, '3'), log: quiet, includePrivate: true })).entries[0].status).toBe('repaired');
  });

  it('marks the entry failed when the conditional DB update hits no row', async () => {
    const scan = await scanPresets([row('a', { modules: ['PRE'] })], store, quiet);
    db.updateDerived = async () => 0;
    const manifest = await applyRepairs(scan.candidates, { store, db, backupDir: dir, log: quiet });
    expect(manifest.entries[0]).toMatchObject({ status: 'failed', error: expect.stringMatching(/0 rows/) });
  });

  it('refuses a relative backup directory before writing anything', async () => {
    await expect(applyRepairs(await selected(), { store, db, backupDir: 'backups/x', log: quiet })).rejects.toThrow(/absolute/);
    expect(store.uploads).toEqual([]);
  });

  it('refuses a backup directory that already holds a manifest', async () => {
    writeFileSync(join(dir, 'manifest.json'), '{}');
    await expect(applyRepairs(await selected(), { store, db, backupDir: dir, log: quiet })).rejects.toThrow(/manifest/);
    expect(store.uploads).toEqual([]);
  });
});

describe('restoreFromManifest', () => {
  async function applied() {
    const scan = await scanPresets([row('a', { modules: ['PRE'], contentHash: 'old' }), row('c', { public: false })], store, quiet);
    await applyRepairs(selectForRepair(scan.candidates, { includePrivate: true }).selected, { store, db, backupDir: dir, log: quiet });
    db.updates = [];
    store.uploads = [];
    return join(dir, 'manifest.json');
  }

  it('puts the original bytes and DB fields back', async () => {
    const report = await restoreFromManifest(await applied(), { store, db, log: quiet });
    expect(report.map((r) => [r.id, r.status])).toEqual([['a', 'restored'], ['c', 'restored']]);
    expect(store.objects.get('preset-a.prst')).toEqual(OLD);
    expect(store.objects.get('preset-c.prst')).toEqual(OLD2);
    // a: stale modules + contentHash were refreshed by the repair and go back;
    // c: its row carried wrong effect names (the acoustic fixture), refreshed, and go back too
    expect(db.updates).toEqual([
      { id: 'a', key: 'preset-a.prst', fields: { modules: ['PRE'], effects: row('a').effects, contentHash: 'old' } },
      { id: 'c', key: 'preset-c.prst', fields: { modules: row('c').modules, effects: row('c').effects, contentHash: null } },
    ]);
  });

  it('is a no-op for objects that are already original', async () => {
    const manifest = await applied();
    await restoreFromManifest(manifest, { store, db, log: quiet });
    store.uploads = [];
    const report = await restoreFromManifest(manifest, { store, db, log: quiet });
    expect(report.every((r) => r.status === 'already-original')).toBe(true);
    expect(store.uploads).toEqual([]);
  });

  it('does not overwrite an object changed since the repair unless forced', async () => {
    const manifest = await applied();
    store.objects.set('preset-a.prst', DEVICE);
    const report = await restoreFromManifest(manifest, { store, db, log: quiet });
    expect(report.find((r) => r.id === 'a')!.status).toBe('changed-since-repair');
    expect(store.objects.get('preset-a.prst')).toEqual(DEVICE);

    const forced = await restoreFromManifest(manifest, { store, db, log: quiet, force: true });
    expect(forced.find((r) => r.id === 'a')!.status).toBe('restored');
    expect(store.objects.get('preset-a.prst')).toEqual(OLD);
  });

  it('never restores an entry the repair skipped, not even with --force', async () => {
    const scan = await scanPresets([row('a')], store, quiet);
    store.onDownload = (key, n) => {
      if (key === 'preset-a.prst' && n === 2) store.objects.set(key, DEVICE); // owner edit before the repair
    };
    await applyRepairs(scan.candidates, { store, db, backupDir: dir, log: quiet });
    store.onDownload = undefined;
    const manifest = join(dir, 'manifest.json');
    for (const force of [false, true]) {
      const report = await restoreFromManifest(manifest, { store, db, log: quiet, force });
      expect(report.map((r) => r.status)).toEqual(['not-repaired']);
    }
    expect(store.objects.get('preset-a.prst')).toEqual(DEVICE);
  });

  it('does not restore to a key the preset no longer uses', async () => {
    const manifest = await applied();
    db.rows.set('a', { presetKey: 'preset-a-new.prst', public: true });
    const report = await restoreFromManifest(manifest, { store, db, log: quiet, force: true });
    expect(report.find((r) => r.id === 'a')!.status).toBe('row-changed');
    expect(store.uploads).not.toContain('preset-a.prst');
    expect(db.updates.find((u) => u.id === 'a')).toBeUndefined();
  });

  it('refuses a backup file whose checksum does not match the manifest', async () => {
    const manifest = await applied();
    const entry = JSON.parse(readFileSync(manifest, 'utf8')).entries[0];
    writeFileSync(join(dir, entry.file), DEVICE);
    const report = await restoreFromManifest(manifest, { store, db, log: quiet });
    expect(report.find((r) => r.id === 'a')!.status).toBe('bad-backup');
    expect(store.uploads).not.toContain('preset-a.prst');
  });
});

describe('backup dir checks', () => {
  // /proc/self/mountinfo of `docker run -v /home/musikersuche/hlx-repair-backups:/backups node:24-alpine`
  const CONTAINER = [
    '1201 1050 0:312 / / rw,relatime master:500 - overlay overlay rw,lowerdir=/var/lib/docker/overlay2/l/X',
    '1202 1201 0:315 / /proc rw,nosuid,nodev,noexec,relatime - proc proc rw',
    '1210 1201 8:2 /home/musikersuche/hlx-repair-backups /backups rw,relatime - ext4 /dev/sda2 rw',
    '1211 1201 8:2 /opt/gp200editor /src ro,relatime - ext4 /dev/sda2 rw',
    '1212 1201 8:2 /a\\040b /with\\040space rw - ext4 /dev/sda2 rw',
  ].join('\n');
  const HOST = '22 1 8:2 / / rw,relatime shared:1 - ext4 /dev/sda2 rw';

  it('finds the mount that holds a path (longest mount point, octal escapes decoded)', () => {
    expect(mountFor('/backups/hlx-repair-1', CONTAINER)).toEqual({ mountPoint: '/backups', fsType: 'ext4' });
    expect(mountFor('/backupsX/y', CONTAINER)).toEqual({ mountPoint: '/', fsType: 'overlay' });
    expect(mountFor('/with space/x', CONTAINER)).toEqual({ mountPoint: '/with space', fsType: 'ext4' });
  });

  it('accepts an absolute dir on a bind mount or on a host filesystem', () => {
    expect(backupDirProblem('/backups', CONTAINER)).toBeNull();
    expect(backupDirProblem('/home/musikersuche/hlx-repair-backups', HOST)).toBeNull();
    expect(backupDirProblem('/anything', null)).toBeNull();
  });

  it('refuses a relative dir and a dir on the container overlay', () => {
    expect(backupDirProblem('backups', HOST)).toMatch(/absolute/);
    expect(backupDirProblem('/w/backups', CONTAINER)).toMatch(/overlay/);
  });
});

describe('scan review list', () => {
  it('lists old-encoder near misses for review and never as candidates', async () => {
    const near = new Uint8Array(OLD);
    new DataView(near.buffer).setFloat32(0xa0 + 7 * 0x48 + 0x0c + 3 * 4, 1, true);
    store.objects.set('preset-a.prst', near);
    const scan = await scanPresets(rows(), store, quiet);
    expect(scan.review.map((r) => r.row.id)).toEqual(['a']);
    expect(scan.candidates.map((c) => c.row.id)).toEqual(['c']);
  });
});

describe('prismaPresetDb', () => {
  it('reads presetKey/public and makes the derived update conditional on the key', async () => {
    const calls: Array<{ sql: string; values: unknown[] }> = [];
    const prisma = {
      preset: { findUnique: async () => ({ presetKey: 'k', public: true }) },
      $executeRaw: async (q: TemplateStringsArray, ...values: unknown[]) => {
        calls.push({ sql: q.join('?'), values });
        return 1;
      },
    };
    const pdb = prismaPresetDb(prisma);
    expect(await pdb.currentRow('x')).toEqual({ presetKey: 'k', public: true });
    expect(await pdb.updateDerived('x', 'k', { modules: ['CAB'], effects: [], contentHash: null })).toBe(1);
    expect(calls[0].sql).toMatch(/WHERE "id" = \? AND "presetKey" = \?$/);
    expect(calls[0].values).toEqual([['CAB'], [], null, 'x', 'k']);
  });
});
