import { describe, it, expect } from 'vitest';
import { planModuleUpdate, summarizeModuleUpdates } from '../../scripts/ingest/moduleBackfill';
import type { GP200Preset } from '@/core/types';

function preset(blocks: Record<number, number>): GP200Preset {
  return {
    version: '1',
    patchName: 'T',
    effects: Array.from({ length: 11 }, (_, slotIndex) => ({
      slotIndex,
      enabled: slotIndex in blocks,
      effectId: blocks[slotIndex] ?? 0,
      params: Array(15).fill(0),
    })),
    checksum: 0,
    fxLoopSend: 4,
    fxLoopReturn: 4,
  };
}

describe('planModuleUpdate', () => {
  it('moves a DST-block Penesas preset from PRE to DST', () => {
    const plan = planModuleUpdate(['PRE', 'AMP'], preset({ 2: 0x03000014, 3: 0x07000001 }));
    expect(plan).toEqual({ next: ['DST', 'AMP'], added: ['DST'], removed: ['PRE'] });
  });

  it('keeps PRE when another PRE effect is active', () => {
    const plan = planModuleUpdate(['PRE', 'AMP'], preset({ 0: 0, 2: 0x03000001, 3: 0x07000001 }));
    expect(plan).toEqual({ next: ['PRE', 'DST', 'AMP'], added: ['DST'], removed: [] });
  });

  it('returns null when the stored modules already match (order-insensitive)', () => {
    expect(planModuleUpdate(['AMP', 'DST'], preset({ 2: 0x03000000, 3: 0x07000001 }))).toBeNull();
  });
});

describe('summarizeModuleUpdates', () => {
  it('counts additions and removals per module', () => {
    const summary = summarizeModuleUpdates([
      { added: ['DST'], removed: ['PRE'] },
      { added: ['DST', 'WAH'], removed: [] },
    ]);
    expect(summary).toEqual({ added: { DST: 2, WAH: 1 }, removed: { PRE: 1 } });
  });
});
