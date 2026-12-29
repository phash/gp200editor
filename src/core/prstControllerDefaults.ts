/**
 * Default controller / expression-pedal region of a .prst file (0x3B8–0x4C5,
 * right after the 11 effect blocks — 0x3B0–0x3B7 are still VOL params 13/14).
 *
 * controllerAssignments.ts reads and edits this region. A preset decoded from a real
 * file carries it along via rawSource, but a preset built from scratch (HLX
 * import, 1176-byte factory file) used to get zero bytes here — no EXP
 * assignment at all, unlike every file the
 * device writes. This is the assignment a GP-200 writes for a preset whose
 * controllers were never touched, transcribed from our own device-written
 * presets (prst/63-C, prst/63-D and four more user presets share it byte for
 * byte). Format facts only, no device firmware data.
 *
 * A preset pulled from the device has no file, but its 1176-byte dump
 * carries the slot's real assignments (controllerRegionFromDump).
 *
 * Layout (little-endian):
 *   0x3B8  9 × 16 B  EXP assignments: 0c 00 0c 00 | id | block | param | 00 |
 *                    f32 100.0 | f32 0.0          (block 0xFF = unassigned)
 *                    id 0x00 → block 10 (VOL) param 0 (Volume)  = EXP 1 → volume
 *                    id 0x10 → block 1 (WAH) param 3
 *   0x448  3 × 8 B   10 00 04 00 | id | block | param | 00   (quick knobs, block 0x0B = patch volume)
 *   0x460  8 × 12 B  0f 00 08 00 | index | state | 00 00 | u32 block mask   (CTRL 1–8)
 *   0x4C0  c0 04 00 00 00 00
 */

export const CONTROLLER_REGION_OFFSET = 0x3B8;
export const CONTROLLER_REGION_LENGTH = 0x4C6 - 0x3B8; // 270 bytes, up to the checksum

/** Where the same region starts in a nibble-decoded device dump (sub=0x18 read). */
const DUMP_REGION_OFFSET = 912;
/**
 * Bytes taken over from the dump as they are: the 9 EXP entries + 3 quick-knob
 * entries (0x3B8–0x45F). The CTRL entries after them carry volatile bytes in
 * the dump (+6/+7 and the mask bits above the 11 blocks differ between two
 * reads of the same preset) where every file has zeros, so only state and
 * block mask are copied.
 */
const DUMP_ASSIGNMENT_LENGTH = 9 * 16 + 3 * 8; // 168

const UNASSIGNED = 0xFF;

/** [id, block, param] of the nine 16-byte EXP entries, in file order. */
const EXP_ENTRIES: ReadonlyArray<readonly [number, number, number]> = [
  [0x00, 10, 0],        // EXP 1 → VOL Volume
  [0x01, UNASSIGNED, 0],
  [0x02, UNASSIGNED, 0],
  [0x10, 1, 3],         // → WAH param 3
  [0x11, UNASSIGNED, 0],
  [0x12, UNASSIGNED, 0],
  [0x20, UNASSIGNED, 0],
  [0x21, UNASSIGNED, 0],
  [0x22, UNASSIGNED, 0],
];

/** [id, block] of the three 8-byte entries that follow. */
const SHORT_ENTRIES: ReadonlyArray<readonly [number, number]> = [
  [0x00, UNASSIGNED],
  [0x01, UNASSIGNED],
  [0x02, 0x0B],
];

const INDEXED_ENTRY_COUNT = 8;

export function buildDefaultControllerRegion(): Uint8Array {
  const out = new Uint8Array(CONTROLLER_REGION_LENGTH);
  const view = new DataView(out.buffer);
  let o = 0;

  for (const [id, block, param] of EXP_ENTRIES) {
    out.set([0x0C, 0x00, 0x0C, 0x00, id, block, param, 0x00], o);
    view.setFloat32(o + 8, 100, true);
    view.setFloat32(o + 12, 0, true);
    o += 16;
  }
  for (const [id, block] of SHORT_ENTRIES) {
    out.set([0x10, 0x00, 0x04, 0x00, id, block, 0x00, 0x00], o);
    o += 8;
  }
  for (let i = 0; i < INDEXED_ENTRY_COUNT; i++) {
    out.set([0x0F, 0x00, 0x08, 0x00, i], o);
    o += 12;
  }
  out.set([0xC0, 0x04], o);
  return out;
}

/**
 * The controller region for a preset pulled from the device: the default
 * layout with the dump's EXP / switch assignments copied in. Returns
 * undefined when the dump is too short or the trailer is not the known
 * layout (the encoder then writes the default assignment).
 */
export function controllerRegionFromDump(decoded: Uint8Array): Uint8Array | undefined {
  if (decoded.length < DUMP_REGION_OFFSET + DUMP_ASSIGNMENT_LENGTH) return undefined;
  const src = decoded.subarray(DUMP_REGION_OFFSET, DUMP_REGION_OFFSET + DUMP_ASSIGNMENT_LENGTH);
  for (let i = 0; i < EXP_ENTRIES.length; i++) {
    const o = i * 16;
    if (src[o] !== 0x0C || src[o + 1] !== 0x00 || src[o + 2] !== 0x0C || src[o + 3] !== 0x00) return undefined;
  }
  for (let i = 0; i < SHORT_ENTRIES.length; i++) {
    const o = EXP_ENTRIES.length * 16 + i * 8;
    if (src[o] !== 0x10 || src[o + 1] !== 0x00 || src[o + 2] !== 0x04 || src[o + 3] !== 0x00) return undefined;
  }
  const out = buildDefaultControllerRegion();
  out.set(src, 0);
  for (let i = 0; i < INDEXED_ENTRY_COUNT; i++) {
    const o = DUMP_ASSIGNMENT_LENGTH + i * 12;
    const entry = decoded.subarray(DUMP_REGION_OFFSET + o, DUMP_REGION_OFFSET + o + 12);
    if (entry.length < 12 || entry[0] !== 0x0F || entry[2] !== 0x08 || entry[4] !== i) continue;
    out[o + 5] = entry[5] & 0x01;
    out[o + 8] = entry[8];
    out[o + 9] = entry[9] & 0x07;
  }
  return out;
}
