/**
 * SnapTone upload stream codec: wraps an 8192-byte VTSI container into the
 * 8220-byte upload stream and splits it into SysEx chunks.
 */

export const SNAPTONE_VTSI_SIZE = 8192;

const STREAM_HEADER = [0x13, 0x10, 0x18, 0x20];
const NAME_LEN = 16;
const STREAM_SIZE = STREAM_HEADER.length + 4 + 4 + NAME_LEN + SNAPTONE_VTSI_SIZE;
const CHUNK_PREFIX = [0xf0, 0x21, 0x25, 0x7e, 0x47, 0x50, 0x2d, 0x32, 0x12, 0x1c];
const CHUNK_DATA_MAX = 183;

/** CRC-16/MODBUS (poly 0xA001 reflected, init 0xFFFF). */
export function crc16Modbus(data: Uint8Array): number {
  let crc = 0xffff;
  for (const b of data) {
    crc ^= b;
    for (let i = 0; i < 8; i++) crc = crc & 1 ? (crc >>> 1) ^ 0xa001 : crc >>> 1;
  }
  return crc;
}

/**
 * ASCII, 16 bytes, NUL-padded; each non-ASCII codepoint and each control
 * character (0x00–0x1F, 0x7F) becomes one '?'.
 */
export function encodeSnapToneName(name: string): Uint8Array {
  const out = new Uint8Array(NAME_LEN);
  let i = 0;
  for (const ch of name) {
    if (i >= NAME_LEN) break;
    const cp = ch.codePointAt(0)!;
    out[i++] = cp >= 0x20 && cp < 0x7f ? cp : 0x3f;
  }
  return out;
}

export function buildSnapToneStream(vtsi: Uint8Array, name: string, slot: 0 | 1): Uint8Array {
  if (vtsi.length !== SNAPTONE_VTSI_SIZE) {
    throw new Error(`VTSI must be ${SNAPTONE_VTSI_SIZE} bytes, got ${vtsi.length}`);
  }
  const out = new Uint8Array(STREAM_SIZE);
  const view = new DataView(out.buffer);
  out.set(STREAM_HEADER, 0);
  view.setUint32(4, slot, true);
  let sum = 0;
  for (const b of vtsi) sum = (sum + b) >>> 0;
  view.setUint32(8, sum, true);
  out.set(encodeSnapToneName(name), 12);
  out.set(vtsi, 12 + NAME_LEN);
  return out;
}

/** Largest stream the 14-bit chunk offset (two 7-bit SysEx bytes) can address. */
const STREAM_MAX = 0x3fff;

export function buildSnapToneChunks(stream: Uint8Array): Uint8Array[] {
  if (stream.length > STREAM_MAX) {
    throw new Error(`stream too long for 14-bit chunk offsets: ${stream.length} > ${STREAM_MAX}`);
  }
  const chunks: Uint8Array[] = [];
  for (let off = 0; off < stream.length; off += CHUNK_DATA_MAX) {
    const part = stream.subarray(off, Math.min(off + CHUNK_DATA_MAX, stream.length));
    const c = new Uint8Array(CHUNK_PREFIX.length + 3 + part.length * 2 + 1);
    c.set(CHUNK_PREFIX, 0);
    let p = CHUNK_PREFIX.length;
    c[p++] = 0x40;
    c[p++] = off & 0x7f;
    c[p++] = off >> 7;
    for (const b of part) {
      c[p++] = b >> 4;
      c[p++] = b & 0x0f;
    }
    c[p] = 0xf7;
    chunks.push(c);
  }
  return chunks;
}
