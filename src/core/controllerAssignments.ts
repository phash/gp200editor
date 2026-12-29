/**
 * What the quick knobs, CTRL switches and expression pedals do in a preset.
 *
 * Every assignment is one small record. The preset stores it in the controller
 * region (prstControllerDefaults) and the device takes exactly the same bytes
 * as a live edit (SysExCodec.buildAssignment):
 *
 *   quick knob   10 00 04 00 | id | block | param | 00
 *   CTRL switch  0f 00 08 00 | id | state | noise ×2 | u32 block mask
 *   expression   0c 00 0c 00 | page<<4 | item | block | param | 00 | f32 max | f32 min
 *
 * CTRL and EXP come from our own captures of the Valeton editor. The quick knob
 * record appears there only as a device report; that it can also be sent was
 * worked out and tested on a GP-200LT by fenderberg (GitHub issue #56).
 */
import type { GP200Preset } from './types';
import {
  buildDefaultControllerRegion,
  CONTROLLER_REGION_LENGTH,
  CONTROLLER_REGION_OFFSET,
} from './prstControllerDefaults';

/** Quick-knob "block" that stands for the patch volume. */
export const PATCH_VOLUME_BLOCK = 0x0B;
export const QUICK_KNOB_COUNT = 3;
export const CTRL_COUNT = 8;
export const EXP_PAGE_COUNT = 3;
export const EXP_ITEM_COUNT = 3;

const BLOCK_COUNT = 11;
const UNASSIGNED = 0xFF;

const EXP_SIZE = 16;
const KNOB_SIZE = 8;
const CTRL_SIZE = 12;
const KNOB_START = EXP_PAGE_COUNT * EXP_ITEM_COUNT * EXP_SIZE;
const CTRL_START = KNOB_START + QUICK_KNOB_COUNT * KNOB_SIZE;

export interface AssignmentTarget { block: number; param: number }
export interface ExpTarget extends AssignmentTarget { min: number; max: number }

export interface ControllerAssignments {
  /** Quick knobs 1–3; null = not assigned. */
  knobs: (AssignmentTarget | null)[];
  /** CTRL 1–8: the blocks (slotIndex) each one switches. */
  ctrl: number[][];
  /** [EXP 1 A, EXP 1 B, EXP 2], three parameters each. */
  exp: (ExpTarget | null)[][];
}

export type AssignmentChange =
  | { kind: 'knob'; index: number; target: AssignmentTarget | null }
  | { kind: 'ctrl'; index: number; blocks: number[] }
  | { kind: 'exp'; page: number; item: number; target: ExpTarget | null };

/** The encoder uses a full-size rawSource before controllerRegion; so do we. */
function rawSourceWithRegion(preset: GP200Preset): Uint8Array | null {
  const raw = preset.rawSource;
  return raw && raw.byteLength >= CONTROLLER_REGION_OFFSET + CONTROLLER_REGION_LENGTH ? raw : null;
}

/** A copy of the region the encoder would write for this preset. */
function regionOf(preset: GP200Preset): Uint8Array<ArrayBuffer> {
  const raw = rawSourceWithRegion(preset);
  if (raw) return new Uint8Array(raw.subarray(CONTROLLER_REGION_OFFSET, CONTROLLER_REGION_OFFSET + CONTROLLER_REGION_LENGTH));
  if (preset.controllerRegion?.byteLength === CONTROLLER_REGION_LENGTH) return new Uint8Array(preset.controllerRegion);
  return new Uint8Array(buildDefaultControllerRegion());
}

export function readAssignments(preset: GP200Preset): ControllerAssignments {
  const region = regionOf(preset);
  const view = new DataView(region.buffer, region.byteOffset, region.byteLength);
  const range = (length: number) => Array.from({ length }, (_, i) => i);
  const targetAt = (offset: number, maxBlock: number): AssignmentTarget | null => {
    const block = region[offset + 5];
    return block > maxBlock ? null : { block, param: region[offset + 6] };
  };

  return {
    knobs: range(QUICK_KNOB_COUNT).map((i) => targetAt(KNOB_START + i * KNOB_SIZE, PATCH_VOLUME_BLOCK)),
    ctrl: range(CTRL_COUNT).map((i) => {
      // Bits above the 11 blocks are uninitialised memory in device data.
      const mask = view.getUint32(CTRL_START + i * CTRL_SIZE + 8, true);
      return range(BLOCK_COUNT).filter((block) => mask & (1 << block));
    }),
    exp: range(EXP_PAGE_COUNT).map((page) => range(EXP_ITEM_COUNT).map((item) => {
      const offset = (page * EXP_ITEM_COUNT + item) * EXP_SIZE;
      const target = targetAt(offset, BLOCK_COUNT - 1);
      return target && { ...target, max: view.getFloat32(offset + 8, true), min: view.getFloat32(offset + 12, true) };
    })),
  };
}

export function assignmentRecord(change: AssignmentChange): Uint8Array {
  if (change.kind === 'knob') {
    return Uint8Array.from([0x10, 0, 4, 0, change.index, change.target?.block ?? UNASSIGNED, change.target?.param ?? 0, 0]);
  }
  if (change.kind === 'ctrl') {
    const mask = change.blocks.reduce((m, block) => m | (1 << block), 0);
    return Uint8Array.from([0x0F, 0, 8, 0, change.index, 0, 0, 0, mask & 0xFF, mask >> 8, 0, 0]);
  }
  const { page, item, target } = change;
  const record = new Uint8Array(EXP_SIZE);
  record.set([0x0C, 0, 0x0C, 0, (page << 4) | item, target?.block ?? UNASSIGNED, target?.param ?? UNASSIGNED]);
  if (target) {
    const view = new DataView(record.buffer);
    view.setFloat32(8, target.max, true);
    view.setFloat32(12, target.min, true);
  }
  return record;
}

function regionOffset(change: AssignmentChange): number {
  if (change.kind === 'knob') return KNOB_START + change.index * KNOB_SIZE;
  if (change.kind === 'ctrl') return CTRL_START + change.index * CTRL_SIZE;
  return (change.page * EXP_ITEM_COUNT + change.item) * EXP_SIZE;
}

/** The preset with one assignment replaced, so download and re-encode carry it. */
export function withAssignment(preset: GP200Preset, change: AssignmentChange): GP200Preset {
  const region = regionOf(preset);
  region.set(assignmentRecord(change), regionOffset(change));
  const raw = rawSourceWithRegion(preset);
  if (!raw) return { ...preset, controllerRegion: region };
  const rawSource = new Uint8Array(raw);
  rawSource.set(region, CONTROLLER_REGION_OFFSET);
  return { ...preset, rawSource };
}
