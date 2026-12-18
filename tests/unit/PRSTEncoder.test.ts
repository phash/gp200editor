import { describe, it, expect } from 'vitest';
import { readFileSync, existsSync } from 'fs';
import { join } from 'path';
import { PRSTEncoder } from '@/core/PRSTEncoder';
import { PRSTDecoder, PRST_MAGIC } from '@/core/PRSTDecoder';
import type { GP200Preset } from '@/core/types';
import { SysExCodec } from '@/core/SysExCodec';

function loadRealFixture(name: string): Uint8Array | null {
  const p = join(process.cwd(), 'planung', name);
  return existsSync(p) ? new Uint8Array(readFileSync(p)) : null;
}

/** A preset with 11 effect slots — the real GP-200 format always has exactly 11 */
const EMPTY_PARAMS = Array(15).fill(0);
const samplePreset: GP200Preset = {
  version: '1',
  patchName: 'MyPatch',
  effects: Array.from({ length: 11 }, (_, i) => ({
    slotIndex: i,
    effectId: 0,
    enabled: false,
    params: EMPTY_PARAMS,
  })),
  checksum: 0,
  fxLoopSend: 4,
  fxLoopReturn: 4,
};

describe('PRSTEncoder', () => {
  it('schreibt den Magic-Header "TSRP"', () => {
    const encoder = new PRSTEncoder();
    const buf = encoder.encode(samplePreset);
    const arr = new Uint8Array(buf);
    const magic = String.fromCharCode(arr[0], arr[1], arr[2], arr[3]);
    expect(magic).toBe(PRST_MAGIC);
  });

  it('erzeugt genau 1224 Bytes', () => {
    const encoder = new PRSTEncoder();
    expect(encoder.encode(samplePreset).byteLength).toBe(1224);
  });

  it('encode -> decode ergibt das gleiche Preset (round-trip)', () => {
    const encoder = new PRSTEncoder();
    const buf = new Uint8Array(encoder.encode(samplePreset));
    const decoder = new PRSTDecoder(buf);
    const decoded = decoder.decode();
    expect(decoded.patchName).toBe(samplePreset.patchName);
    expect(decoded.version).toBe(samplePreset.version);
    // Checksum: verify decoded value matches recomputed sum(bytes[0:0x4C6]) & 0xFFFF
    let expectedSum = 0;
    for (let i = 0; i < 0x4C6; i++) expectedSum += buf[i];
    expect(decoded.checksum).toBe(expectedSum & 0xFFFF);
    expect(decoded.effects).toHaveLength(11);
    expect(decoded.effects[0].enabled).toBe(false);
    expect(decoded.effects[0].slotIndex).toBe(0);
    expect(decoded.effects[0].params).toHaveLength(15);
  });

  it('round-trips author field', () => {
    const preset: GP200Preset = { ...samplePreset, author: 'TestAuthor' };
    const encoder = new PRSTEncoder();
    const buf = new Uint8Array(encoder.encode(preset));
    const decoded = new PRSTDecoder(buf).decode();
    expect(decoded.author).toBe('TestAuthor');
  });

  it('round-trips preset without author', () => {
    const encoder = new PRSTEncoder();
    const buf = new Uint8Array(encoder.encode(samplePreset));
    const decoded = new PRSTDecoder(buf).decode();
    expect(decoded.author).toBeUndefined();
  });

  it('writes author at offset 0x54', () => {
    const preset: GP200Preset = { ...samplePreset, author: 'Me' };
    const encoder = new PRSTEncoder();
    const buf = new Uint8Array(encoder.encode(preset));
    expect(buf[0x54]).toBe('M'.charCodeAt(0));
    expect(buf[0x55]).toBe('e'.charCodeAt(0));
    expect(buf[0x56]).toBe(0); // null terminated
  });

  it('round-trips a real 1224-byte .prst (decode → encode → byte-compare)', () => {
    const original = loadRealFixture('57-A Stone in Love.prst');
    if (!original) return; // fixture not checked out on this host
    expect(original.byteLength).toBe(1224);
    const preset = new PRSTDecoder(original).decode();
    const encoded = new Uint8Array(new PRSTEncoder().encode(preset));

    // Routing + effect blocks + controller assignments must survive
    // round-trip. The trailing 2 bytes (checksum) are recomputed, so we
    // stop one byte short of OFFSET_CHECKSUM (0x4C6).
    for (let i = 0x8C; i < 0x4C6; i++) {
      if (encoded[i] !== original[i]) {
        throw new Error(
          `byte diff at 0x${i.toString(16)}: original=${original[i]} encoded=${encoded[i]}`,
        );
      }
    }
  });

  it('round-trips the firmware version byte (0x15)', () => {
    const buf = new Uint8Array(1224);
    buf[0x00] = 0x54; buf[0x01] = 0x53; buf[0x02] = 0x52; buf[0x03] = 0x50;
    buf[0x15] = 0x05;
    for (let slot = 0; slot < 11; slot++) {
      const base = 0xa0 + slot * 0x48;
      buf[base] = 0x14; buf[base + 2] = 0x44;
      buf[base + 4] = slot;
    }
    const preset = new PRSTDecoder(buf).decode();
    expect(preset.version).toBe('5');
    const encoded = new Uint8Array(new PRSTEncoder().encode(preset));
    expect(encoded[0x15]).toBe(0x05);
  });

  it('round-trips float32 param values', () => {
    const preset: GP200Preset = {
      ...samplePreset,
      effects: samplePreset.effects.map((slot, i) => ({
        ...slot,
        params: i === 0
          ? [50.0, 25.5, 100.0, 0.0, -12.0, 0.1, 0, 0, 0, 0, 0, 0, 0, 0, 0]
          : EMPTY_PARAMS,
      })),
    };
    const encoder = new PRSTEncoder();
    const buf = new Uint8Array(encoder.encode(preset));
    const decoder = new PRSTDecoder(buf);
    const decoded = decoder.decode();
    const params = decoded.effects[0].params;
    expect(params[0]).toBeCloseTo(50.0, 5);
    expect(params[1]).toBeCloseTo(25.5, 5);
    expect(params[2]).toBeCloseTo(100.0, 5);
    expect(params[3]).toBeCloseTo(0.0, 5);
    expect(params[4]).toBeCloseTo(-12.0, 5);
    expect(params[5]).toBeCloseTo(0.1, 5);
  });

  it('writes fxLoopSend/Return to bytes 0x92/0x93', () => {
    const preset: GP200Preset = {
      version: '1',
      patchName: 'X',
      effects: Array.from({ length: 11 }, (_, i) => ({
        slotIndex: i, effectId: 0, enabled: false, params: Array(15).fill(0),
      })),
      checksum: 0,
      fxLoopSend: 2,
      fxLoopReturn: 8,
    };
    const ab = new PRSTEncoder().encode(preset);
    const bytes = new Uint8Array(ab);
    expect(bytes[0x92]).toBe(2);
    expect(bytes[0x93]).toBe(8);
  });

  it('preserves fxLoopSend/Return through encode→decode round-trip', () => {
    const preset: GP200Preset = {
      version: '1',
      patchName: 'X',
      effects: Array.from({ length: 11 }, (_, i) => ({
        slotIndex: i, effectId: 0, enabled: false, params: Array(15).fill(0),
      })),
      checksum: 0,
      fxLoopSend: 5,
      fxLoopReturn: 9,
    };
    const ab = new PRSTEncoder().encode(preset);
    const decoded = new PRSTDecoder(new Uint8Array(ab)).decode();
    expect(decoded.fxLoopSend).toBe(5);
    expect(decoded.fxLoopReturn).toBe(9);
  });

  it('writes fxLoopSend/Return for rawSource-based preset (user edit)', () => {
    // Encode a synthetic preset first, then re-decode and re-encode with edited
    // fxLoop values — this exercises the rawSource path (the second encode has
    // rawSource set from the first decode).
    const initial = new PRSTEncoder().encode({
      version: '1',
      patchName: 'X',
      effects: Array.from({ length: 11 }, (_, i) => ({
        slotIndex: i, effectId: 0, enabled: false, params: Array(15).fill(0),
      })),
      checksum: 0,
      fxLoopSend: 4,
      fxLoopReturn: 4,
    });
    const decoded = new PRSTDecoder(new Uint8Array(initial)).decode();
    expect(decoded.rawSource).toBeDefined(); // confirm we're on the rawSource path
    // User edits SEND/RETURN
    const edited = { ...decoded, fxLoopSend: 3, fxLoopReturn: 9 };
    const reencoded = new Uint8Array(new PRSTEncoder().encode(edited));
    expect(reencoded[0x92]).toBe(3);
    expect(reencoded[0x93]).toBe(9);
  });
});

// Silent-presets H4: without an original file to start from (HLX import,
// preset pulled from the device, 1176-byte factory file) the encoder wrote the
// per-block parameter count at +7 (reads as 0x0F00 = 3840) and left the whole
// controller/EXP region zeroed. Device-written files carry '0f 00' at +6 and
// a default controller block (EXP 1 → VOL Volume 0–100).
describe('PRSTEncoder without rawSource writes device-like structure', () => {
  const deviceFile = (): Uint8Array =>
    new Uint8Array(readFileSync(join(process.cwd(), 'prst', "63-D It's GP-200.prst")));

  function synthetic(): Uint8Array {
    const preset = new PRSTDecoder(deviceFile()).decode();
    // Drop the original bytes: this is what HLX import / device pull produce.
    return new Uint8Array(new PRSTEncoder().encode({ ...preset, rawSource: undefined }));
  }

  it("writes the parameter count as '0f 00' at +6/+7 of every effect block", () => {
    const bytes = synthetic();
    for (let i = 0; i < 11; i++) {
      const base = 0xA0 + i * 0x48;
      expect([bytes[base + 6], bytes[base + 7]], `block ${i}`).toEqual([0x0F, 0x00]);
    }
  });

  it('matches the device-written fixture in every effect block header', () => {
    const dev = deviceFile();
    const bytes = synthetic();
    for (let i = 0; i < 11; i++) {
      const base = 0xA0 + i * 0x48;
      expect(Array.from(bytes.subarray(base, base + 12)), `block ${i}`)
        .toEqual(Array.from(dev.subarray(base, base + 12)));
    }
  });

  it('seeds the controller/EXP region (0x3B0-0x4C5) with the device default assignment', () => {
    const dev = deviceFile();
    const bytes = synthetic();
    expect(Array.from(bytes.subarray(0x3B0, 0x4C6))).toEqual(Array.from(dev.subarray(0x3B0, 0x4C6)));
    // EXP 1 → block 10 (VOL), param 0 (Volume), range 0..100
    expect(bytes[0x3BD]).toBe(10);
    expect(bytes[0x3BE]).toBe(0);
  });

  it('writes the device header constant at 0x20', () => {
    expect(synthetic()[0x20]).toBe(0x28);
  });

  it('is stable across decode → encode → decode', () => {
    // Both encodes run WITHOUT rawSource — otherwise the second one would
    // just copy the first one's bytes back and could never fail.
    const once = synthetic();
    const decoded = new PRSTDecoder(once).decode();
    const twice = new Uint8Array(new PRSTEncoder().encode({ ...decoded, rawSource: undefined }));
    // 0x1C (timestamp) lies before 0x30 and is excluded.
    expect(Array.from(twice.subarray(0x30, 0x4C6))).toEqual(Array.from(once.subarray(0x30, 0x4C6)));
  });

  it('does not overwrite the last VOL params (0x3B0-0x3B7 belong to block 10)', () => {
    const preset = new PRSTDecoder(deviceFile()).decode();
    const effects = preset.effects.map((e) =>
      e.slotIndex === 10 ? { ...e, params: e.params.map((v, i) => (i >= 13 ? 1.5 : v)) } : e);
    const bytes = new Uint8Array(new PRSTEncoder().encode({ ...preset, effects, rawSource: undefined }));
    const vol = new PRSTDecoder(bytes).decode().effects.find((e) => e.slotIndex === 10)!;
    expect(vol.params.slice(13)).toEqual([1.5, 1.5]);
  });

  it('keeps a rawSource-based encode byte-exact (controller region untouched)', () => {
    const dev = deviceFile();
    const preset = new PRSTDecoder(dev).decode();
    const bytes = new Uint8Array(new PRSTEncoder().encode(preset));
    expect(Array.from(bytes)).toEqual(Array.from(dev));
  });
  it('treats a 1176-byte rawSource (factory file) like no rawSource instead of writing a headerless file', () => {
    const preset = new PRSTDecoder(deviceFile()).decode();
    const short = new Uint8Array(1176);
    const bytes = new Uint8Array(new PRSTEncoder().encode({ ...preset, rawSource: short }));
    expect(String.fromCharCode(...bytes.subarray(0, 4))).toBe('TSRP');
    expect(String.fromCharCode(...bytes.subarray(0x28, 0x2C))).toBe('MRAP');
    expect([bytes[0xA0], bytes[0xA2], bytes[0xA6], bytes[0xA7]]).toEqual([0x14, 0x44, 0x0F, 0x00]);
    expect(Array.from(bytes.subarray(0x3B0, 0x4C6))).toEqual(Array.from(deviceFile().subarray(0x3B0, 0x4C6)));
    expect(new PRSTDecoder(bytes).decode().patchName).toBe(preset.patchName);
  });
});

// A preset pulled from the device (parseReadChunks) has no .prst to start
// from, but the 1176-byte dump carries the slot's real controller/EXP
// assignments (dump[912..] = .prst[0x3B8..]; checked against 204 captured
// dumps). Saving such a preset must keep them, not claim the factory default.
describe('pulled preset keeps the device controller/EXP assignments', () => {
  const deviceFile = (): Uint8Array =>
    new Uint8Array(readFileSync(join(process.cwd(), 'prst', "63-D It's GP-200.prst")));

  // Device dump layout = .prst shifted by 40 bytes (name at 28, blocks at 120).
  function dumpFromFile(): Uint8Array {
    const dump = new Uint8Array(1176);
    dump.set(deviceFile().subarray(40, 40 + 1176));
    return dump;
  }

  it('maps the dump trailer into 0x3B8.. so EXP 1 → AMP survives an encode', () => {
    const dump = dumpFromFile();
    dump[912 + 5] = 3;      // EXP entry 0: block 10 (VOL) → 3 (AMP)
    dump[912 + 6] = 2;      //              param 0 → 2
    dump[1080 + 6] = 0x19;  // volatile bytes the device leaves in the indexed entries
    dump[1080 + 7] = 0x37;
    const pulled = SysExCodec.parsePresetFromDecoded(dump);
    expect(pulled.rawSource).toBeUndefined();

    const bytes = new Uint8Array(new PRSTEncoder().encode(pulled));
    expect(bytes[0x3BD]).toBe(3);
    expect(bytes[0x3BE]).toBe(2);
    // EXP + switch entries (0x3B8..0x45F) come from the device …
    expect(Array.from(bytes.subarray(0x3B8, 0x460))).toEqual(Array.from(dump.subarray(912, 1080)));
    // … the indexed entries and the tail keep the clean file layout
    expect(Array.from(bytes.subarray(0x460, 0x4C6))).toEqual(Array.from(deviceFile().subarray(0x460, 0x4C6)));
  });

  it('falls back to the default assignment when the dump trailer is not the known layout', () => {
    const dump = dumpFromFile();
    dump.fill(0, 912);
    const bytes = new Uint8Array(new PRSTEncoder().encode(SysExCodec.parsePresetFromDecoded(dump)));
    expect(Array.from(bytes.subarray(0x3B8, 0x4C6))).toEqual(Array.from(deviceFile().subarray(0x3B8, 0x4C6)));
  });

  it('a short dump (no trailer) also gets the default assignment', () => {
    const dump = dumpFromFile().subarray(0, 912);
    const bytes = new Uint8Array(new PRSTEncoder().encode(SysExCodec.parsePresetFromDecoded(dump)));
    expect(bytes[0x3BD]).toBe(10);
  });
});
