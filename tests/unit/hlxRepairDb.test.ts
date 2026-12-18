/**
 * prismaPresetDb against a real Postgres: the raw UPDATE binds text[] and
 * NULL parameters, which a mock cannot check. Skipped unless
 * HLX_REPAIR_PG_URL points at a throwaway database with the schema pushed:
 *
 *   docker run -d --rm --name hlx-pg -e POSTGRES_PASSWORD=pw -p 127.0.0.1:55432:5432 postgres:16
 *   DATABASE_URL=postgresql://postgres:pw@127.0.0.1:55432/postgres npx prisma db push --skip-generate
 *   HLX_REPAIR_PG_URL=postgresql://postgres:pw@127.0.0.1:55432/postgres npx vitest run tests/unit/hlxRepairDb.test.ts
 *
 * The test cleans up the rows it creates.
 */
import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import { PrismaClient } from '@prisma/client';
import { prismaPresetDb } from '../../scripts/lib/hlxRepairRun';

const url = process.env.HLX_REPAIR_PG_URL;

describe.skipIf(!url)('prismaPresetDb on Postgres', () => {
  let prisma: PrismaClient;
  let userId: string;
  let presetId: string;
  const tag = `hlxrepair-${Date.now()}`;

  beforeAll(async () => {
    prisma = new PrismaClient({ datasources: { db: { url } } });
    const user = await prisma.user.create({
      data: { email: `${tag}@example.test`, username: tag, passwordHash: 'x' },
    });
    userId = user.id;
    const preset = await prisma.preset.create({
      data: {
        userId,
        presetKey: `${tag}.prst`,
        name: 'HLX repair test',
        public: true,
        modules: ['PRE'],
        effects: ['COMP'],
        contentHash: 'old',
      },
    });
    presetId = preset.id;
  });

  afterAll(async () => {
    if (userId) await prisma.user.delete({ where: { id: userId } });
    await prisma?.$disconnect();
  });

  it('reads the current row and null for a missing one', async () => {
    const db = prismaPresetDb(prisma);
    expect(await db.currentRow(presetId)).toEqual({ presetKey: `${tag}.prst`, public: true });
    expect(await db.currentRow('does-not-exist')).toBeNull();
  });

  it('writes text[] and NULL, leaves updatedAt alone, and only when the key matches', async () => {
    const db = prismaPresetDb(prisma);
    const before = await prisma.preset.findUniqueOrThrow({ where: { id: presetId } });

    expect(await db.updateDerived(presetId, 'other-key.prst', { modules: ['X'], effects: [], contentHash: null })).toBe(0);
    expect(await prisma.preset.findUniqueOrThrow({ where: { id: presetId } })).toMatchObject({ modules: ['PRE'], contentHash: 'old' });

    const n = await db.updateDerived(presetId, `${tag}.prst`, {
      modules: ['PRE', 'CAB', 'VOL'],
      effects: ["Mess4 LD", 'O\'Brien "Q"', ''],
      contentHash: null,
    });
    expect(n).toBe(1);
    const after = await prisma.preset.findUniqueOrThrow({ where: { id: presetId } });
    expect(after.modules).toEqual(['PRE', 'CAB', 'VOL']);
    expect(after.effects).toEqual(["Mess4 LD", 'O\'Brien "Q"', '']);
    expect(after.contentHash).toBeNull();
    expect(after.updatedAt.getTime()).toBe(before.updatedAt.getTime());

    expect(await db.updateDerived(presetId, `${tag}.prst`, { modules: [], effects: [], contentHash: 'abc' })).toBe(1);
    expect(await prisma.preset.findUniqueOrThrow({ where: { id: presetId } })).toMatchObject({ modules: [], effects: [], contentHash: 'abc' });
  });
});
