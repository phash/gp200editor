import { describe, it, expect } from 'vitest';
import { readFileSync, readdirSync } from 'fs';
import { join } from 'path';
import { findHlxDamage, applyHlxRepairs } from '@/core/hlxDamage';
import { PRSTDecoder } from '@/core/PRSTDecoder';
import type { GP200Preset } from '@/core/types';

const zeros = () => Array<number>(15).fill(0);

// The shape the old HLXConverter produced: every value in slots 0-2, the
// real CAB cut / EQ volume / COMP volume slots left at 0.
function damagedHlxPreset(): GP200Preset {
  const effects = Array.from({ length: 11 }, (_, i) => ({ slotIndex: i, effectId: 0, enabled: false, params: zeros() }));
  effects[0] = { slotIndex: 0, effectId: 0x00000000, enabled: true, params: [55, 0, 70, ...Array(12).fill(0)] }; // COMP: Volume (idx1) = 0
  effects[5] = { slotIndex: 5, effectId: 0x0A000013, enabled: true, params: [100, 80, 12000, ...Array(12).fill(0)] }; // CAB: low/high cut 0
  effects[6] = { slotIndex: 6, effectId: 0x01000035, enabled: true, params: [50, 50, 50, ...Array(12).fill(0)] }; // Guitar EQ 1: Volume (idx5) = 0
  return { version: '1', patchName: 'Sweet and Warm', effects, checksum: 0, fxLoopSend: 4, fxLoopReturn: 4 };
}

describe('findHlxDamage', () => {
  it('flags CAB high/low cut, EQ volume and COMP volume left at 0 by the old HLX converter', () => {
    const found = findHlxDamage(damagedHlxPreset());
    const summary = found.map((f) => `${f.module}:${f.param}:${f.current}->${f.proposed}`).sort();
    expect(summary).toEqual([
      'CAB:High Cut:0->20001',
      'CAB:Low Cut:0->19',
      'EQ:Volume:0->50',
      'PRE:Volume:0->50',
    ]);
  });

  it('ignores disabled blocks', () => {
    const p = damagedHlxPreset();
    p.effects = p.effects.map((e) => ({ ...e, enabled: false }));
    expect(findHlxDamage(p)).toEqual([]);
  });

  it('applyHlxRepairs writes the proposed values to the real slots without touching anything else', () => {
    const p = damagedHlxPreset();
    const repaired = applyHlxRepairs(p, findHlxDamage(p));
    expect(repaired.effects[5].params.slice(0, 7)).toEqual([100, 80, 12000, 0, 0, 19, 20001]);
    expect(repaired.effects[6].params[5]).toBe(50);
    expect(repaired.effects[0].params[1]).toBe(50);
    expect(findHlxDamage(repaired)).toEqual([]);
    // input is not mutated
    expect(p.effects[5].params[6]).toBe(0);
  });

  it('finds nothing in device-written presets', () => {
    const dir = join(process.cwd(), 'prst');
    for (const f of readdirSync(dir).filter((n) => n.endsWith('.prst'))) {
      const buf = readFileSync(join(dir, f));
      const preset = new PRSTDecoder(new Uint8Array(buf.buffer.slice(buf.byteOffset, buf.byteOffset + buf.byteLength))).decode();
      expect(findHlxDamage(preset), f).toEqual([]);
    }
  });
});
