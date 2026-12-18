import { describe, it, expect } from 'vitest';
import { readFileSync, readdirSync } from 'fs';
import { join } from 'path';
import { findHlxDamage, applyHlxRepairs } from '@/core/hlxDamage';
import { defaultParamsFor } from '@/core/effectDefaults';
import { PRSTDecoder } from '@/core/PRSTDecoder';
import type { GP200Preset } from '@/core/types';

const zeros = () => Array<number>(15).fill(0);
const pad = (head: number[]) => [...head, ...Array<number>(15 - head.length).fill(0)];

// The exact shape the old HLXConverter.extractParams produced: every block
// started from 15 zeros and got its mapped values in slots 0-2.
//   COMP  [norm(Threshold), norm(Ratio), norm(Level)] → Volume (idx 1) = Ratio
//   CAB   [norm(Level dB), min(LowCut,500), min(HighCut,20000)]
//         → Volume (idx 1) = low-cut Hz, hidden idx 2 = high-cut Hz,
//           real Low/High Cut (idx 5/6) = 0 Hz, hidden 0/3/4 wrong
//   EQ    default branch: [norm(undefined)=50, 50, 50] → bands +50 (max boost),
//         Volume (idx 5) = 0
function damagedHlxPreset(): GP200Preset {
  const effects = Array.from({ length: 11 }, (_, i) => ({ slotIndex: i, effectId: 0, enabled: false, params: zeros() }));
  effects[0] = { slotIndex: 0, effectId: 0x00000000, enabled: true, params: pad([55, 0, 70]) };
  effects[5] = { slotIndex: 5, effectId: 0x0A000013, enabled: true, params: pad([100, 80, 12000]) };
  effects[6] = { slotIndex: 6, effectId: 0x01000035, enabled: true, params: pad([50, 50, 50]) };
  return { version: '1', patchName: 'Sweet and Warm', effects, checksum: 0, fxLoopSend: 4, fxLoopReturn: 4 };
}

const summary = (p: GP200Preset) =>
  findHlxDamage(p).map((f) => `${f.module}:${f.idx}:${f.param}:${f.current}->${f.proposed}`).sort();

describe('findHlxDamage', () => {
  it('flags everything the old HLX converter left in CAB, EQ and COMP', () => {
    expect(summary(damagedHlxPreset())).toEqual([
      // CAB: hidden slots back to the device values, low-cut Hz out of the
      // Volume slot, the 0 Hz cuts back into range
      'CAB:0:(hidden):100->1',
      'CAB:1:Volume:80->50',
      'CAB:2:(hidden):12000->30',
      'CAB:3:(hidden):0->15',
      'CAB:4:(hidden):0->60',
      'CAB:5:Low Cut:0->19',
      'CAB:6:High Cut:0->20001',
      // Guitar EQ 1: +50 dB-ish max boost on the first three bands, volume 0
      'EQ:0:125Hz:50->0',
      'EQ:1:400Hz:50->0',
      'EQ:2:800Hz:50->0',
      'EQ:5:Volume:0->50',
      // COMP: volume 0
      'PRE:1:Volume:0->50',
    ]);
  });

  it('flags a CAB volume that holds a low-cut frequency above 100', () => {
    const p = damagedHlxPreset();
    p.effects[5].params = pad([100, 200, 12000]);
    expect(summary(p)).toContain('CAB:1:Volume:200->50');
  });

  it('in an old-converter preset, also resets a COMP volume that holds the Ratio value', () => {
    const p = damagedHlxPreset();
    p.effects[0].params = pad([55, 100, 70]); // Ratio 1.0 → 100 in the Volume slot
    expect(summary(p)).toContain('PRE:1:Volume:100->50');
  });

  it('leaves a non-default COMP volume alone when the preset shows no old-converter signature', () => {
    const p = damagedHlxPreset();
    p.effects[5] = { ...p.effects[5], params: defaultParamsFor(0x0A000013) };
    p.effects[6] = { ...p.effects[6], params: defaultParamsFor(0x01000035) };
    p.effects[0].params = pad([55, 100]);
    expect(findHlxDamage(p)).toEqual([]);
  });

  it('flags any knob outside its range in an enabled block', () => {
    const p = damagedHlxPreset();
    p.effects[8] = { slotIndex: 8, effectId: 0x0B000000, enabled: true, params: pad([20, 500, 300]) }; // Pure: Feedback 300
    expect(summary(p)).toContain('DLY:2:Feedback:300->50');
  });

  it('ignores disabled blocks', () => {
    const p = damagedHlxPreset();
    p.effects = p.effects.map((e) => ({ ...e, enabled: false }));
    expect(findHlxDamage(p)).toEqual([]);
  });

  it('applyHlxRepairs writes the proposed values without touching anything else', () => {
    const p = damagedHlxPreset();
    const repaired = applyHlxRepairs(p, findHlxDamage(p));
    expect(repaired.effects[5].params).toEqual(defaultParamsFor(0x0A000013));
    expect(repaired.effects[6].params.slice(0, 6)).toEqual([0, 0, 0, 0, 0, 50]);
    expect(repaired.effects[0].params[1]).toBe(50);
    expect(repaired.effects[0].params[0]).toBe(55);
    expect(findHlxDamage(repaired)).toEqual([]);
    // input is not mutated
    expect(p.effects[5].params[6]).toBe(0);
  });

  it('finds nothing in device-written presets', () => {
    const dir = join(process.cwd(), 'prst');
    const files = readdirSync(dir).filter((n) => n.endsWith('.prst'));
    expect(files.length).toBeGreaterThan(0);
    for (const f of files) {
      const buf = readFileSync(join(dir, f));
      const preset = new PRSTDecoder(new Uint8Array(buf.buffer.slice(buf.byteOffset, buf.byteOffset + buf.byteLength))).decode();
      expect(findHlxDamage(preset), f).toEqual([]);
    }
  });
});
