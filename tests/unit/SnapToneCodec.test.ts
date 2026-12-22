import { describe, it, expect } from 'vitest';
import fixture from '../fixtures/snaptone/synthetic-chunks.json';
import {
  crc16Modbus,
  encodeSnapToneName,
  buildSnapToneStream,
  buildSnapToneChunks,
  buildSnapToneSlotQuery,
  parseSnapToneSlotStatus,
  snapToneSlotHolds,
  snapToneSlotInfo,
} from '@/core/SnapToneCodec';

const b64 = (s: string) => new Uint8Array(Buffer.from(s, 'base64'));

describe('SnapToneCodec', () => {
  it('crc check value', () =>
    expect(crc16Modbus(new TextEncoder().encode('123456789'))).toBe(0x4b37));

  it('matches the reference chunker byte for byte', () => {
    const { vtsiBase64, chunks } = fixture;
    const out = buildSnapToneChunks(buildSnapToneStream(b64(vtsiBase64), 'Test Amp', 1));
    expect(out.map((c) => Array.from(c))).toEqual(chunks);
  });

  it('stream layout', () => {
    const s = buildSnapToneStream(b64(fixture.vtsiBase64), 'Test Amp', 1);
    expect(s.length).toBe(8220);
    expect(Array.from(s.slice(0, 8))).toEqual([0x13, 0x10, 0x18, 0x20, 1, 0, 0, 0]);
  });

  it('45 chunks, last carries 168 bytes', () => {
    const c = buildSnapToneChunks(new Uint8Array(8220));
    expect(c).toHaveLength(45);
    expect(c[44].length).toBe(10 + 3 + 168 * 2 + 1);
    expect([c[1][11], c[1][12]]).toEqual([183 & 0x7f, 183 >> 7]);
  });

  it('name: one ? per non-ASCII codepoint, cut at 16, NUL padded', () => {
    expect(Array.from(encodeSnapToneName('Ölbad 🎸'))).toEqual(
      [...'?lbad ?'].map((ch) => ch.charCodeAt(0)).concat(Array(9).fill(0)),
    );
    expect(encodeSnapToneName('A'.repeat(30))).toHaveLength(16);
  });

  it('name: control characters become ?', () => {
    expect(Array.from(encodeSnapToneName('a\u0000b\nc\u001f\u007f~'))).toEqual(
      [...'a?b?c??~'].map((ch) => ch.charCodeAt(0)).concat(Array(8).fill(0)),
    );
  });

  it('chunker rejects streams beyond the 14-bit offset range', () => {
    expect(() => buildSnapToneChunks(new Uint8Array(0x4000))).toThrow(/14-bit/);
    const c = buildSnapToneChunks(new Uint8Array(0x3fff));
    expect(c.every((x) => x[12] < 0x80)).toBe(true);
  });

  it('rejects wrong VTSI size', () =>
    expect(() => buildSnapToneStream(new Uint8Array(100), 'x', 0)).toThrow());
});

describe('SnapTone slots', () => {
  const reply = (slot: number, state: number, name: string) => {
    const m = buildSnapToneSlotQuery(slot);
    m[8] = 0x12;
    const put = (i: number, b: number) => { m[13 + i * 2] = b >> 4; m[14 + i * 2] = b & 0x0f; };
    put(6, state);
    [...name].forEach((ch, i) => put(12 + i, ch.charCodeAt(0)));
    return m;
  };

  it('maps 0-4 to AMP 1-5 and 5-9 to DST 1-5', () => {
    expect([0, 4, 5, 9].map(snapToneSlotInfo)).toEqual([
      { block: 'AMP', number: 1 }, { block: 'AMP', number: 5 },
      { block: 'DST', number: 1 }, { block: 'DST', number: 5 },
    ]);
  });

  it('rejects slots outside 0-9', () => {
    for (const slot of [-1, 10, 1.5]) {
      expect(() => buildSnapToneStream(b64(fixture.vtsiBase64), 'x', slot)).toThrow(RangeError);
      expect(() => buildSnapToneSlotQuery(slot)).toThrow(RangeError);
    }
  });

  it('builds the captured slot query (padding zeroed)', () => {
    const m = buildSnapToneSlotQuery(7);
    expect(m).toHaveLength(70);
    expect(Array.from(m.slice(8, 29))).toEqual([0x11, 0x1c, 0, 0, 0, 1, 2, 1, 0, 1, 8, 0, 0, 0, 7, 0, 0, 0, 1, 0, 0]);
  });

  it('parses empty and used slots and ignores other messages', () => {
    expect(parseSnapToneSlotStatus(reply(7, 1, ''))).toEqual({ slot: 7, used: false, name: '' });
    expect(parseSnapToneSlotStatus(reply(9, 0, 'Test Amp'))).toEqual({ slot: 9, used: true, name: 'Test Amp' });
    expect(parseSnapToneSlotStatus(buildSnapToneSlotQuery(7))).toBeNull(); // request, not a reply
    expect(parseSnapToneSlotStatus(new Uint8Array([0xf0, 1, 0xf7]))).toBeNull();
  });

  it('compares names as they are sent, also when the device keeps 15 characters', () => {
    const used = (name: string) => ({ slot: 0, used: true, name });
    expect(snapToneSlotHolds(used('Amp'), 'Amp ')).toBe(true);
    expect(snapToneSlotHolds(used('ABCDEFGHIJKLMNO'), 'ABCDEFGHIJKLMNOP')).toBe(true);
    expect(snapToneSlotHolds(used('Am'), 'Amp')).toBe(false);
    expect(snapToneSlotHolds({ slot: 0, used: false, name: 'Amp' }, 'Amp')).toBe(false);
  });
});
