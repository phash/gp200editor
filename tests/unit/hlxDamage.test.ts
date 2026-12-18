import { describe, it, expect } from 'vitest';
import { existsSync, readFileSync, readdirSync } from 'fs';
import { join } from 'path';
import {
  findHlxDamage,
  findHlxNotes,
  applyHlxRepairs,
  isOldHlxConverterOutput,
  hasOldEncoderMarks,
  assessHlxPreset,
  fingerprintScore,
  hlxSilenceRisks,
} from '@/core/hlxDamage';
import { defaultParamsFor } from '@/core/effectDefaults';
import { getEffectParams, type KnobParam } from '@/core/effectParams';
import { convertHLX, type HLXPreset } from '@/core/HLXConverter';
import { PRSTDecoder } from '@/core/PRSTDecoder';
import { PRSTEncoder } from '@/core/PRSTEncoder';
import type { GP200Preset } from '@/core/types';

const FIXTURES = join(process.cwd(), 'tests/fixtures/hlx-old-converter');

function bytesOf(path: string): Uint8Array {
  const buf = readFileSync(path);
  return new Uint8Array(buf.buffer.slice(buf.byteOffset, buf.byteOffset + buf.byteLength));
}
const decode = (bytes: Uint8Array) => new PRSTDecoder(bytes).decode();
const fixture = (name: string) => bytesOf(join(FIXTURES, `${name}.prst`));
const block = (p: GP200Preset, slotIndex: number) => p.effects.find((e) => e.slotIndex === slotIndex)!;

/** Device-written .prst files: prst/ is tracked, planung/ holds more locally (gitignored). */
function deviceFiles(): string[] {
  return ['prst', 'planung']
    .map((d) => join(process.cwd(), d))
    .filter((d) => existsSync(d))
    .flatMap((d) => readdirSync(d).filter((n) => n.endsWith('.prst')).map((n) => join(d, n)));
}

const summary = (p: GP200Preset) =>
  findHlxDamage(p).map((f) => `${f.module}:${f.idx}:${f.param}:${f.current}->${f.proposed}`);

const knobsOf = (effectId: number) =>
  getEffectParams(effectId).filter((d): d is KnobParam => d.type === 'knob');

/** Writes one float param straight into a copy of the bytes (keeps the old encoder marks). */
function withParam(bytes: Uint8Array, slotIndex: number, idx: number, value: number): Uint8Array {
  const out = new Uint8Array(bytes);
  new DataView(out.buffer).setFloat32(0xa0 + slotIndex * 0x48 + 0x0c + idx * 4, value, true);
  return out;
}

const ALL_FIXTURES = ['warm-cab', 'acoustic', 'vol-gain'];

describe('old HLX converter fixtures', () => {
  // tests/fixtures/hlx-old-converter/*.prst were written by the converter and
  // encoder of d205c13 (the last state before the 2026-12-18 rewrite) from
  // the .hlx files next to them — the exact bytes the gallery presets carry.
  it.each(ALL_FIXTURES)('%s carries the converter fingerprint and the old encoder marks', (name) => {
    const bytes = fixture(name);
    expect(isOldHlxConverterOutput(decode(bytes))).toBe(true);
    expect(hasOldEncoderMarks(bytes)).toBe(true);
    expect(assessHlxPreset(bytes).status).toBe('repair');
  });

  it('repairs the CAB: hidden slots to the device values, Volume to default, the cuts from slots 1/2', () => {
    const p = decode(fixture('warm-cab'));
    expect(block(p, 5).params.slice(0, 7)).toEqual([100, 20, 12000, 0, 0, 0, 0]);
    const cab = block(applyHlxRepairs(p, findHlxDamage(p)), 5);
    expect(cab.enabled).toBe(true);
    expect(cab.params.slice(0, 7)).toEqual([1, 50, 30, 15, 60, 20, 12000]);
  });

  it('resets the COMP volume that holds the Ratio, keeps Sustain', () => {
    const p = decode(fixture('warm-cab'));
    expect(summary(p)).toContain('PRE:1:Volume:100->50');
    expect(summary(p).filter((s) => s.startsWith('PRE:0:'))).toEqual([]);

    const a = decode(fixture('acoustic'));
    expect(summary(a)).toContain('PRE:1:Volume:0->50');
  });

  it('flattens the EQ bands the converter filled and restores the EQ volume', () => {
    const p = decode(fixture('acoustic'));
    expect(block(p, 6).params.slice(0, 6)).toEqual([100, 50, 50, 0, 0, 0]);
    expect(block(applyHlxRepairs(p, findHlxDamage(p)), 6).params.slice(0, 6)).toEqual([0, 0, 0, 0, 0, 50]);
  });

  it('fills empty switched-off blocks with the effect defaults', () => {
    const p = decode(fixture('acoustic'));
    const repaired = applyHlxRepairs(p, findHlxDamage(p));
    for (const slotIndex of [1, 2, 3, 4, 5, 10]) {
      const before = block(p, slotIndex);
      expect(before.params.every((v) => v === 0), `slot ${slotIndex} empty before`).toBe(true);
      const after = block(repaired, slotIndex);
      expect(after.enabled).toBe(false);
      expect(after.params, `slot ${slotIndex}`).toEqual(defaultParamsFor(after.effectId));
    }
  });

  it('leaves converter values that are in range alone (drive, amp, mod, reverb, a filled-in disabled delay)', () => {
    const p = decode(fixture('acoustic'));
    const touched = new Set(findHlxDamage(p).map((r) => r.slotIndex));
    expect(touched.has(7)).toBe(false); // chorus [50, 2, 100]
    expect(touched.has(8)).toBe(false); // disabled Pure [20, 400, 30]
    expect(touched.has(9)).toBe(false); // spring
    const w = decode(fixture('warm-cab'));
    const wTouched = new Set(findHlxDamage(w).map((r) => r.slotIndex));
    for (const s of [2, 3, 7, 9, 10]) expect(wTouched.has(s), `slot ${s}`).toBe(false);
  });

  it.each(ALL_FIXTURES)('%s: no knob out of range and no silent enabled block after the repair', (name) => {
    const p = decode(fixture(name));
    const repaired = applyHlxRepairs(p, findHlxDamage(p));
    for (const eff of repaired.effects) {
      for (const k of knobsOf(eff.effectId)) {
        const v = eff.params[k.idx];
        expect(v >= k.min && v <= k.max, `slot ${eff.slotIndex} ${k.name}=${v}`).toBe(true);
        if (eff.enabled && /^volume$/i.test(k.name.trim())) expect(v, `slot ${eff.slotIndex} volume`).toBeGreaterThan(0);
      }
    }
  });

  it.each(ALL_FIXTURES)('%s: repaired bytes decode, re-encode identically, look device-written and are no longer flagged', (name) => {
    const result = assessHlxPreset(fixture(name));
    expect(result.status).toBe('repair');
    const out = result.output!;
    expect(out.byteLength).toBe(1224);
    // device-like header: 0x28 at 0x20, param count '0f 00' at block +6
    expect(out[0x20]).toBe(0x28);
    for (let i = 0; i < 11; i++) {
      const base = 0xa0 + i * 0x48;
      expect([out[base + 6], out[base + 7]], `block ${i}`).toEqual([0x0f, 0x00]);
    }
    expect(hasOldEncoderMarks(out)).toBe(false);

    const decoded = decode(out);
    const expected = applyHlxRepairs(decode(fixture(name)), result.repairs);
    expect(decoded.patchName).toBe(expected.patchName);
    expect(decoded.author).toBe(expected.author);
    expect(decoded.effects.map(({ slotIndex, enabled, effectId, params }) => ({ slotIndex, enabled, effectId, params })))
      .toEqual(expected.effects.map(({ slotIndex, enabled, effectId, params }) => ({ slotIndex, enabled, effectId, params })));
    expect(new Uint8Array(new PRSTEncoder().encode(decoded))).toEqual(out);

    expect(isOldHlxConverterOutput(decoded)).toBe(false);
    expect(assessHlxPreset(out).status).toBe('not-old-hlx');
  });

  it.each(ALL_FIXTURES)('%s: keeps the original file timestamp and is deterministic', (name) => {
    const bytes = fixture(name);
    const out = assessHlxPreset(bytes).output!;
    expect([...out.subarray(0x1c, 0x20)]).toEqual([...bytes.subarray(0x1c, 0x20)]);
    expect(assessHlxPreset(bytes).output).toEqual(out);
    // checksum still matches the bytes
    let sum = 0;
    for (let i = 0; i < 0x4c6; i++) sum += out[i];
    expect((out[0x4c6] << 8) | out[0x4c7]).toBe(sum & 0xffff);
  });
});

describe('VOL block', () => {
  it('a Helix gain block at 0 dB (old converter: VOL Volume 0, enabled) is set to the default 100', () => {
    const p = decode(fixture('vol-gain'));
    const vol = block(p, 10);
    expect(vol.enabled).toBe(true);
    expect(vol.params.slice(0, 3)).toEqual([0, 50, 50]);
    expect(summary(p)).toContain('VOL:0:Volume:0->100');
    expect(block(applyHlxRepairs(p, findHlxDamage(p)), 10).params[0]).toBe(100);
  });

  it('the converter fallback Volume 50 (Helix volume pedal) is left alone and reported as a note', () => {
    const p = decode(fixture('warm-cab'));
    expect(block(p, 10).params.slice(0, 3)).toEqual([50, 50, 50]);
    expect(summary(p).filter((s) => s.startsWith('VOL:'))).toEqual([]);
    const notes = findHlxNotes(p).filter((n) => n.slotIndex === 10);
    expect(notes).toHaveLength(1);
    expect(notes[0].message).toMatch(/fallback.*default is 100/);
    expect(assessHlxPreset(fixture('warm-cab')).notes).toEqual(findHlxNotes(p));
  });

  it('no note for a disabled fallback VOL block or a VOL with a real value', () => {
    const p = decode(fixture('warm-cab'));
    block(p, 10).enabled = false;
    expect(findHlxNotes(p).filter((n) => n.slotIndex === 10)).toEqual([]);
    const q = decode(fixture('warm-cab'));
    block(q, 10).params[0] = 70;
    expect(findHlxNotes(q).filter((n) => n.slotIndex === 10)).toEqual([]);
  });
});

describe('CAB volume and cuts', () => {
  it('takes the Volume from the Helix level in slot 0 like the current converter (−12 dB → 20)', () => {
    const p = decode(fixture('vol-gain'));
    expect(block(p, 5).params.slice(0, 3)).toEqual([80, 80, 6500]);
    const cab = block(applyHlxRepairs(p, findHlxDamage(p)), 5);
    expect(cab.params.slice(0, 7)).toEqual([1, 20, 30, 15, 60, 80, 6500]);
    expect(findHlxNotes(p).filter((n) => n.slotIndex === 5)).toEqual([]);
  });

  it('slot 0 = 50 (the converter fallback for a missing Level) → default 50 with a note', () => {
    const p = decode(fixture('warm-cab'));
    block(p, 5).params[0] = 50;
    expect(block(applyHlxRepairs(p, findHlxDamage(p)), 5).params[1]).toBe(50);
    expect(findHlxNotes(p).find((n) => n.slotIndex === 5)?.message).toMatch(/fallback/);
  });

  it('a level that would map to a silent Volume → default 50 with a note', () => {
    const p = decode(fixture('warm-cab'));
    block(p, 5).params[0] = 30; // −42 dB → 50 − 105 < 0
    expect(block(applyHlxRepairs(p, findHlxDamage(p)), 5).params[1]).toBe(50);
    expect(findHlxNotes(p).find((n) => n.slotIndex === 5)?.message).toMatch(/silent/);
  });

  it('High Cut 0 Hz → default 20001; a real low High Cut is clamped to the 2 kHz minimum', () => {
    const p = decode(fixture('warm-cab'));
    block(p, 5).params[2] = 0;
    expect(block(applyHlxRepairs(p, findHlxDamage(p)), 5).params[6]).toBe(20001);
    const q = decode(fixture('warm-cab'));
    block(q, 5).params[2] = 1500;
    expect(block(applyHlxRepairs(q, findHlxDamage(q)), 5).params[6]).toBe(2000);
  });
});

describe('review list (near misses, never written)', () => {
  it('an old-encoder file one block off the fingerprint is listed for review', () => {
    const bytes = withParam(fixture('warm-cab'), 7, 3, 1); // knob past slot 2 changed in the editor
    expect(isOldHlxConverterOutput(decode(bytes))).toBe(false);
    expect(fingerprintScore(decode(bytes))).toBe(10);
    const r = assessHlxPreset(bytes);
    expect(r.status).toBe('review');
    expect(r.repairs).toEqual([]);
    expect(r.output).toBeUndefined();
    if (r.status === 'review') expect(r.reasons[0]).toMatch(/10\/11 blocks/);
  });

  it('far off the fingerprint but with a silent enabled block → review with the reason', () => {
    let bytes = fixture('acoustic');
    for (const slot of [7, 8, 9]) bytes = withParam(bytes, slot, 4, 7);
    expect(fingerprintScore(decode(bytes))).toBeLessThan(9);
    const r = assessHlxPreset(bytes);
    expect(r.status).toBe('review');
    if (r.status === 'review') expect(r.reasons.join('\n')).toMatch(/block 6 EQ .*Volume 0/);
  });

  it('far off the fingerprint and nothing silent → not listed', () => {
    let bytes = withParam(fixture('acoustic'), 6, 5, 50); // EQ volume set
    bytes = withParam(bytes, 0, 1, 50); // COMP volume set
    for (const slot of [7, 8, 9]) bytes = withParam(bytes, slot, 4, 7);
    expect(hlxSilenceRisks(decode(bytes))).toEqual([]);
    expect(assessHlxPreset(bytes).status).toBe('not-old-hlx');
  });

  it('without the old encoder marks nothing is listed, even with silent blocks', () => {
    const p = decode(fixture('warm-cab'));
    block(p, 7).params[3] = 1;
    const bytes = new Uint8Array(new PRSTEncoder().encode({ ...p, rawSource: undefined }));
    expect(hasOldEncoderMarks(bytes)).toBe(false);
    expect(assessHlxPreset(bytes).status).toBe('not-old-hlx');
  });
});

describe('never flags device-written or current-converter presets', () => {
  it('finds nothing in the device fixtures', () => {
    const files = deviceFiles();
    expect(files.length).toBeGreaterThan(0);
    for (const f of files) {
      const bytes = bytesOf(f);
      const preset = decode(bytes);
      expect(isOldHlxConverterOutput(preset), f).toBe(false);
      expect(findHlxDamage(preset), f).toEqual([]);
      expect(assessHlxPreset(bytes).status, f).toBe('not-old-hlx');
      if (bytes.byteLength === 1224) expect(hasOldEncoderMarks(bytes), f).toBe(false);
    }
  });

  function deviceLike(): GP200Preset {
    const ids = [0, 0x05000001, 0x03000000, 0x07000001, 27, 0x0a000000, 0x01000035, 0x01000029, 0x0b000000, 0x0c000000, 0x06000003];
    return {
      version: '1',
      patchName: 'Device',
      effects: ids.map((effectId, slotIndex) => ({ slotIndex, effectId, enabled: true, params: defaultParamsFor(effectId) })),
      checksum: 0,
      fxLoopSend: 4,
      fxLoopReturn: 4,
    };
  }

  it('leaves a tempo-synced delay Time of 6 alone (a note division, not ms)', () => {
    const p = deviceLike();
    block(p, 8).params = [20, 6, 50, 1, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0]; // Pure: Time 6, Sync ON
    expect(findHlxDamage(p)).toEqual([]);
  });

  it('leaves device memory in CAB hidden slots alone (random floats, Mess values)', () => {
    const p = deviceLike();
    block(p, 5).params = [6.3e-10, 55, 229132402688, 3.06e24, 1.9e31, 19, 20000, 1.2e-5, 0, 0, 0, 0, 0, 0, 0];
    expect(findHlxDamage(p)).toEqual([]);
    block(p, 5).params = [45, 100, 19535, 15, 60, 19, 20000, 0, 0, 0, 0, 0, 0, 0, 0];
    expect(findHlxDamage(p)).toEqual([]);
  });

  it('even a device preset that looks broken (EQ volume 0, COMP volume 0) is not touched', () => {
    const p = deviceLike();
    block(p, 6).params[5] = 0;
    block(p, 0).params[1] = 0;
    expect(findHlxDamage(p)).toEqual([]);
  });

  it('does not flag the current HLX converter output', () => {
    const hlx = JSON.parse(readFileSync(join(FIXTURES, 'warm-cab.hlx'), 'utf8')) as HLXPreset;
    const preset = convertHLX(hlx);
    expect(isOldHlxConverterOutput(preset)).toBe(false);
    const bytes = new Uint8Array(new PRSTEncoder().encode(preset));
    expect(hasOldEncoderMarks(bytes)).toBe(false);
    expect(assessHlxPreset(bytes).status).toBe('not-old-hlx');
  });
});

describe('fingerprint edge cases', () => {
  const old = () => decode(fixture('warm-cab'));

  it('a fractional value anywhere breaks the fingerprint', () => {
    const p = old();
    block(p, 9).params[0] = 36.5;
    expect(isOldHlxConverterOutput(p)).toBe(false);
  });

  it('a value past slot 2 (AMP: past slot 5) breaks the fingerprint', () => {
    const p = old();
    block(p, 7).params[3] = 1;
    expect(isOldHlxConverterOutput(p)).toBe(false);
    const q = old();
    block(q, 3).params[6] = 1;
    expect(isOldHlxConverterOutput(q)).toBe(false);
  });

  it('an empty block must be a switched-off module default', () => {
    const p = old();
    block(p, 4).enabled = true;
    expect(isOldHlxConverterOutput(p)).toBe(false);
    const q = old();
    block(q, 4).effectId = 28; // another NR effect
    expect(isOldHlxConverterOutput(q)).toBe(false);
  });

  it('the fingerprint alone is not enough: bytes without the old encoder marks are reported, not repaired', () => {
    const p = old();
    const reencoded = new Uint8Array(new PRSTEncoder().encode({ ...p, rawSource: undefined }));
    expect(isOldHlxConverterOutput(decode(reencoded))).toBe(true);
    expect(hasOldEncoderMarks(reencoded)).toBe(false);
    const r = assessHlxPreset(reencoded);
    expect(r.status).toBe('bytes-mismatch');
    expect(r.repairs.length).toBeGreaterThan(0);
    expect(r.output).toBeUndefined();
  });

  it('applyHlxRepairs does not mutate its input', () => {
    const p = old();
    const before = JSON.stringify(p.effects);
    applyHlxRepairs(p, findHlxDamage(p));
    expect(JSON.stringify(p.effects)).toBe(before);
  });
});
