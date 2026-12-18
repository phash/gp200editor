/**
 * Default controller / expression-pedal region of a .prst file (0x3B0–0x4C5).
 *
 * The editor does not model this region yet. A preset decoded from a real
 * file carries it along via rawSource, but a preset built from scratch (HLX
 * import, preset pulled from the device, 1176-byte factory file) used to get
 * 278 zero bytes here — no EXP assignment at all, unlike every file the
 * device writes. This is the assignment a GP-200 writes for a preset whose
 * controllers were never touched, transcribed from our own device-written
 * presets (prst/63-C, prst/63-D and four more user presets share it byte for
 * byte). Format facts only, no device firmware data.
 *
 * Layout (little-endian):
 *   0x3B0  8 × 00
 *   0x3B8  9 × 16 B  EXP assignments: 0c 00 0c 00 | id | block | param | 00 |
 *                    f32 100.0 | f32 0.0          (block 0xFF = unassigned)
 *                    id 0x00 → block 10 (VOL) param 0 (Volume)  = EXP 1 → volume
 *                    id 0x10 → block 1 (WAH) param 3
 *   0x448  3 × 8 B   10 00 04 00 | id | block | 00 00
 *   0x460  8 × 12 B  0f 00 08 00 | index | 00 × 7
 *   0x4C0  c0 04 00 00 00 00
 */

export const CONTROLLER_REGION_OFFSET = 0x3B0;
export const CONTROLLER_REGION_LENGTH = 0x4C6 - 0x3B0; // 278 bytes, up to the checksum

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
  let o = 8; // 0x3B0..0x3B7 stay zero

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
