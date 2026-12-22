/**
 * SnapTone upload stream codec: wraps an 8192-byte VTSI container into the
 * 8220-byte upload stream and splits it into SysEx chunks.
 */

export const SNAPTONE_VTSI_SIZE = 8192;

/** Slots 0-4 are the AMP block's SnapTone 1-5, slots 5-9 the DST block's (effect ids 0x0F000000 + slot). */
export const SNAPTONE_SLOT_COUNT = 10;

export function snapToneSlotInfo(slot: number): { block: 'AMP' | 'DST'; number: number } {
  return { block: slot < 5 ? 'AMP' : 'DST', number: (slot % 5) + 1 };
}

function assertSlot(slot: number): void {
  if (!Number.isInteger(slot) || slot < 0 || slot >= SNAPTONE_SLOT_COUNT) {
    throw new RangeError(`SnapTone slot must be 0-${SNAPTONE_SLOT_COUNT - 1}, got ${slot}`);
  }
}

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

export function buildSnapToneStream(vtsi: Uint8Array, name: string, slot: number): Uint8Array {
  assertSlot(slot);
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

const SYSEX_HEAD = [0xf0, 0x21, 0x25, 0x7e, 0x47, 0x50, 0x2d, 0x32];
const CMD_REQUEST = 0x11;
const CMD_DATA = 0x12;
const SLOT_RECORD = 0x1012;
const SLOT_RECORD_LEN = 24;

export interface SnapToneSlotStatus {
  slot: number;
  used: boolean;
  name: string;
}

/**
 * Read request for one SnapTone slot (record 0x1012), as the Valeton editor
 * sends it in capture 20260319-114632. Read-only.
 */
export function buildSnapToneSlotQuery(slot: number): Uint8Array {
  assertSlot(slot);
  const record = new Uint8Array(4 + SLOT_RECORD_LEN);
  const view = new DataView(record.buffer);
  view.setUint16(0, SLOT_RECORD, true);
  view.setUint16(2, SLOT_RECORD_LEN, true);
  view.setUint16(4, slot, true);
  view.setUint16(6, 1, true);
  const msg = [...SYSEX_HEAD, CMD_REQUEST, record.length, 0, 0, 0];
  for (const b of record) msg.push(b >> 4, b & 0x0f);
  msg.push(0xf7);
  return new Uint8Array(msg);
}

/**
 * Parses the device's answer to buildSnapToneSlotQuery; null for any other
 * message. Data: slot u16, state u16 (0 = used, 1 = empty), 4 bytes, name[16].
 * Our captures only hold empty slots; the used state and the name position
 * come from the Live Studio project and are not verified on a device.
 */
export function parseSnapToneSlotStatus(msg: Uint8Array): SnapToneSlotStatus | null {
  const recordLen = 4 + SLOT_RECORD_LEN;
  if (msg.length !== 13 + recordLen * 2 + 1 || msg[msg.length - 1] !== 0xf7) return null;
  if (SYSEX_HEAD.some((b, i) => msg[i] !== b) || msg[8] !== CMD_DATA) return null;
  if (msg[9] !== recordLen || msg[10] !== 0 || msg[11] !== 0 || msg[12] !== 0) return null;
  const record = new Uint8Array(recordLen);
  for (let i = 0; i < recordLen; i++) {
    const hi = msg[13 + i * 2];
    const lo = msg[14 + i * 2];
    if (hi > 0x0f || lo > 0x0f) return null;
    record[i] = (hi << 4) | lo;
  }
  const view = new DataView(record.buffer);
  if (view.getUint16(0, true) !== SLOT_RECORD || view.getUint16(2, true) !== SLOT_RECORD_LEN) return null;
  const slot = view.getUint16(4, true);
  if (slot >= SNAPTONE_SLOT_COUNT) return null;
  const nameBytes = record.subarray(12);
  const end = nameBytes.indexOf(0);
  const name = String.fromCharCode(...(end < 0 ? nameBytes : nameBytes.subarray(0, end))).trimEnd();
  return { slot, used: view.getUint16(6, true) === 0 && name !== '', name };
}

/** True if the slot holds a SnapTone with the name we send. Tolerates a device that keeps 15 of 16 characters. */
export function snapToneSlotHolds(status: SnapToneSlotStatus, name: string): boolean {
  if (!status.used) return false;
  const bytes = encodeSnapToneName(name);
  const end = bytes.indexOf(0);
  const sent = String.fromCharCode(...(end < 0 ? bytes : bytes.subarray(0, end)));
  return status.name === sent.trimEnd() || (sent.length === NAME_LEN && status.name === sent.slice(0, NAME_LEN - 1).trimEnd());
}
