import { describe, it, expect } from 'vitest';
import { readFileSync, readdirSync } from 'fs';
import { join } from 'path';
import {
  BLOCK_MODULES, factoryEffectIdsForModule, isLegalInModule, isSnapTone, isUserIr, isUserSlotEffect,
} from '@/core/effectModules';
import { PRSTDecoder } from '@/core/PRSTDecoder';

describe('effectModules', () => {
  it('recognises SnapTone and User IR slots', () => {
    expect(isSnapTone(0x0F000000)).toBe(true);
    expect(isSnapTone(0x0F000009)).toBe(true);
    expect(isSnapTone(0x07000001)).toBe(false);
    expect(isUserIr(0x0A100000)).toBe(true);
    expect(isUserIr(0x0A100013)).toBe(true);
    expect(isUserIr(0x0A000013)).toBe(false);
    expect(isUserSlotEffect(0x0A000000)).toBe(false);
  });

  it('knows effects the firmware offers in more than one block', () => {
    expect(isLegalInModule(0x03000001, 'PRE')).toBe(true); // OD 9
    expect(isLegalInModule(0x03000001, 'DST')).toBe(true);
    expect(isLegalInModule(0x0400002D, 'NR')).toBe(true); // Auto Swell
    expect(isLegalInModule(0x0400002D, 'MOD')).toBe(true);
    expect(isLegalInModule(0x07000001, 'DST')).toBe(false);
  });

  it('never offers SnapTone or User IR as factory candidates', () => {
    for (const m of BLOCK_MODULES) {
      const ids = factoryEffectIdsForModule(m);
      expect(ids.length, m).toBeGreaterThan(0);
      expect(ids.some(isUserSlotEffect), m).toBe(false);
      expect(ids.every((id) => isLegalInModule(id, m)), m).toBe(true);
    }
    expect(factoryEffectIdsForModule('DST')).toContain(0x03000001);
  });

  it('every block of the device-written fixtures holds an effect legal for that block', () => {
    const dir = join(process.cwd(), 'prst');
    for (const f of readdirSync(dir).filter((n) => n.endsWith('.prst'))) {
      const buf = readFileSync(join(dir, f));
      const preset = new PRSTDecoder(new Uint8Array(buf.buffer.slice(buf.byteOffset, buf.byteOffset + buf.byteLength))).decode();
      for (const e of preset.effects) {
        expect(isLegalInModule(e.effectId, BLOCK_MODULES[e.slotIndex]), `${f} block ${e.slotIndex}: 0x${e.effectId.toString(16)}`).toBe(true);
      }
    }
  });
});
