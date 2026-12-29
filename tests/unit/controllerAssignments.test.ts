import { describe, it, expect } from 'vitest';
import {
  assignmentRecord,
  readAssignments,
  withAssignment,
  PATCH_VOLUME_BLOCK,
} from '@/core/controllerAssignments';
import {
  buildDefaultControllerRegion,
  controllerRegionFromDump,
  CONTROLLER_REGION_OFFSET,
} from '@/core/prstControllerDefaults';
import { PRSTEncoder } from '@/core/PRSTEncoder';
import { PRSTDecoder } from '@/core/PRSTDecoder';
import type { GP200Preset } from '@/core/types';

const hex = (b: Uint8Array) => Array.from(b, (x) => x.toString(16).padStart(2, '0')).join(' ');

function preset(overrides: Partial<GP200Preset> = {}): GP200Preset {
  return {
    version: '1', patchName: 'T', checksum: 0, fxLoopSend: 4, fxLoopReturn: 4,
    effects: Array.from({ length: 11 }, (_, slotIndex) => ({ slotIndex, enabled: false, effectId: 0, params: Array(15).fill(0) })),
    ...overrides,
  };
}

// Expected bytes are the records the Valeton editor sent in our own captures.
describe('assignmentRecord', () => {
  const exp = (page: number, item: number, block: number, param: number) =>
    hex(assignmentRecord({ kind: 'exp', page, item, target: { block, param, min: 0, max: 100 } }));

  it('puts page and item together in the id byte (capture 20260323-200517)', () => {
    expect(exp(0, 1, 2, 0)).toBe('0c 00 0c 00 01 02 00 00 00 00 c8 42 00 00 00 00');
    expect(exp(1, 0, 7, 0)).toBe('0c 00 0c 00 10 07 00 00 00 00 c8 42 00 00 00 00');
    expect(exp(1, 2, 9, 1)).toBe('0c 00 0c 00 12 09 01 00 00 00 c8 42 00 00 00 00');
    expect(exp(2, 1, 1, 2)).toBe('0c 00 0c 00 21 01 02 00 00 00 c8 42 00 00 00 00');
  });

  it('clears an EXP target (capture 20260323-203246)', () => {
    expect(hex(assignmentRecord({ kind: 'exp', page: 0, item: 0, target: null })))
      .toBe('0c 00 0c 00 00 ff ff 00 00 00 00 00 00 00 00 00');
  });

  it('writes the CTRL blocks as a bit mask (capture 20260323-122704)', () => {
    expect(hex(assignmentRecord({ kind: 'ctrl', index: 1, blocks: [0, 1, 2, 4] }))).toBe('0f 00 08 00 01 00 00 00 17 00 00 00');
    expect(hex(assignmentRecord({ kind: 'ctrl', index: 7, blocks: [0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10] })))
      .toBe('0f 00 08 00 07 00 00 00 ff 07 00 00');
  });

  it('writes quick knobs as the device reports them (10 00 04 00 id block param 00)', () => {
    expect(hex(assignmentRecord({ kind: 'knob', index: 2, target: { block: PATCH_VOLUME_BLOCK, param: 0 } }))).toBe('10 00 04 00 02 0b 00 00');
    expect(hex(assignmentRecord({ kind: 'knob', index: 0, target: null }))).toBe('10 00 04 00 00 ff 00 00');
  });
});

describe('readAssignments', () => {
  it('shows the device default for a preset without a controller region', () => {
    const a = readAssignments(preset());
    expect(a.exp[0][0]).toEqual({ block: 10, param: 0, min: 0, max: 100 });
    expect(a.exp[1][0]).toEqual({ block: 1, param: 3, min: 0, max: 100 });
    expect(a.exp[2]).toEqual([null, null, null]);
    expect(a.knobs).toEqual([null, null, { block: PATCH_VOLUME_BLOCK, param: 0 }]);
    expect(a.ctrl).toEqual(Array.from({ length: 8 }, () => []));
  });

  it('ignores the noise the device leaves above the 11 block bits', () => {
    const region = new Uint8Array(buildDefaultControllerRegion());
    // mask bytes from capture 20260319-103852: 04 08 dc 03 → only bit 2 is a block
    region.set([0x04, 0x08, 0xdc, 0x03], 9 * 16 + 3 * 8 + 8);
    expect(readAssignments(preset({ controllerRegion: region })).ctrl[0]).toEqual([2]);
  });
});

describe('withAssignment', () => {
  const change = { kind: 'ctrl', index: 3, blocks: [0, 8] } as const;

  it('changes only the addressed assignment and leaves the input untouched', () => {
    const before = preset();
    const after = withAssignment(before, { ...change, blocks: [0, 8] });
    expect(readAssignments(after)).toEqual({ ...readAssignments(before), ctrl: [[], [], [], [0, 8], [], [], [], []] });
    expect(readAssignments(before).ctrl[3]).toEqual([]);
  });

  it('survives encode and decode, from scratch and on top of an original file', () => {
    const fromScratch = withAssignment(preset(), { ...change, blocks: [0, 8] });
    const file = new PRSTDecoder(new Uint8Array(new PRSTEncoder().encode(fromScratch))).decode();
    expect(readAssignments(file).ctrl[3]).toEqual([0, 8]);

    const edited = withAssignment(file, { kind: 'exp', page: 2, item: 1, target: { block: 3, param: 0, min: 20, max: 80 } });
    const again = new PRSTDecoder(new Uint8Array(new PRSTEncoder().encode(edited))).decode();
    expect(readAssignments(again).exp[2][1]).toEqual({ block: 3, param: 0, min: 20, max: 80 });
    expect(readAssignments(again).ctrl[3]).toEqual([0, 8]);
  });
});

describe('controllerRegionFromDump', () => {
  it('keeps the CTRL switches of the slot, without the noise bytes', () => {
    const dump = new Uint8Array(1176);
    dump.set(buildDefaultControllerRegion().subarray(0, 264), 912);
    // CTRL 2 as read from a device: state 1, two noise bytes, DST, noise above the mask
    dump.set([0x0f, 0, 8, 0, 1, 1, 0x5c, 0x53, 0x04, 0x10, 0x18, 0xff], 912 + 168 + 12);
    const region = controllerRegionFromDump(dump)!;
    expect(hex(region.subarray(180, 192))).toBe('0f 00 08 00 01 01 00 00 04 00 00 00');
    expect(CONTROLLER_REGION_OFFSET).toBe(0x3b8);
  });
});
