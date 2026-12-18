/**
 * Finds and repairs presets written by the pre-2026-12-18 HLX converter
 * (silent-presets H2).
 *
 * The trigger is the converter's fingerprint, never a value check: device
 * presets legitimately hold values our parameter tables call out of range
 * (a tempo-synced delay Time of 4/6/7 is a note division, not ms) and junk in
 * CAB slots the DSP ignores (device memory, e.g. 6.3e-10 / 2.3e11). A rule
 * that looked at values alone flagged ~50 factory presets on prod.
 *
 * Fingerprint (isOldHlxConverterOutput): the old converter started every
 * block from 15 zeros and wrote whole numbers into slots 0-2 (AMP 0-5), and a
 * module without a matching Helix block got the module default, switched off,
 * all zeros. No device file looks like that: on prod it matched 6 of 182
 * public presets in 11 of 11 blocks, every other preset in at most 8.
 *
 * Byte guard (hasOldEncoderMarks): those files were encoded without original
 * bytes by the old PRSTEncoder, which wrote the block parameter count as
 * '00 0f' at +6/+7 (device: '0f 00') and 0x00 at 0x20 (device: 0x28).
 * assessHlxPreset() repairs only when both hold.
 *
 * Repair (per block, in fingerprinted presets only):
 *   empty block (all 0)   → the effect's defaults (switched-off blocks no
 *                           longer turn on silent)
 *   CAB                   → undocumented slots 0/2/3/4 to the device's 1/30/15/60,
 *                           Volume (held the low-cut Hz) to default,
 *                           Low Cut ← slot 1, High Cut ← slot 2, clamped
 *   EQ                    → bands in slots 0-2 (filled with 50/100) to flat,
 *                           Volume (0) to default
 *   COMP in PRE           → Volume (held the Ratio) to default
 *   any other knob        → its default when out of range (Time/Rate skipped
 *                           while Sync is on); invalid switch/combox values
 *                           → default
 * Everything else the converter wrote stays as it is.
 *
 * Pure functions — used by scripts/repair-hlx-presets.ts and tests.
 */
import type { GP200Preset, EffectSlot } from './types';
import { getEffectParams, type EffectParam, type KnobParam } from './effectParams';
import { EFFECT_MAP, getSlotModule } from './effectNames';
import { defaultParamsFor, clampToParam } from './effectDefaults';
import { PRSTDecoder } from './PRSTDecoder';
import { PRSTEncoder } from './PRSTEncoder';

export interface HlxRepair {
  slotIndex: number;
  /** Block module (by slotIndex), e.g. 'CAB'. */
  module: string;
  effectName: string;
  /** Parameter name, or '(hidden)' for slots the parameter tables do not describe. */
  param: string;
  idx: number;
  current: number;
  proposed: number;
}

/** Effect the old converter put into a module without a matching Helix block (d205c13 MODULE_DEFAULTS). */
export const OLD_HLX_MODULE_DEFAULTS: readonly number[] = [
  0x00000000, // PRE  COMP
  0x05000001, // WAH  V-Wah
  0x03000000, // DST  Green OD
  0x07000001, // AMP  Tweedy
  0x0000001b, // NR   Gate 1
  0x0a000000, // CAB  SUP ZEP
  0x01000035, // EQ   Guitar EQ 1
  0x01000029, // MOD  Detune
  0x0b000000, // DLY  Pure
  0x0c000000, // RVB  Room
  0x06000003, // VOL  Volume
];

const BLOCK_COUNT = 11;
const PARAM_SLOTS = 15;
const AMP_SLOT = 3;
const CAB_SLOT = 5;
const EQ_SLOT = 6;
const PRE_SLOT = 0;
/** Slots the old converter wrote: 0-2, AMP 0-5. */
const writtenSlots = (slotIndex: number) => (slotIndex === AMP_SLOT ? 6 : 3);

const FILE_SIZE = 1224;
const EFFECT_BLOCK_START = 0xa0;
const EFFECT_BLOCK_SIZE = 0x48;
const OFFSET_HEADER_0x20 = 0x20;

const isEmpty = (eff: EffectSlot) => eff.params.every((v) => v === 0);
const nameIs = (def: EffectParam, re: RegExp) => re.test(def.name.trim());

/** True when the preset has exactly the shape the old HLX converter produced. */
export function isOldHlxConverterOutput(preset: GP200Preset): boolean {
  const effects = preset.effects;
  if (effects.length !== BLOCK_COUNT) return false;
  const seen = new Set(effects.map((e) => e.slotIndex));
  if (seen.size !== BLOCK_COUNT || ![...seen].every((s) => s >= 0 && s < BLOCK_COUNT)) return false;
  for (const eff of effects) {
    if (eff.params.length !== PARAM_SLOTS) return false;
    if (eff.params.some((v) => !Number.isInteger(v))) return false;
    if (eff.params.slice(writtenSlots(eff.slotIndex)).some((v) => v !== 0)) return false;
    if (isEmpty(eff) && (eff.enabled || eff.effectId !== OLD_HLX_MODULE_DEFAULTS[eff.slotIndex])) return false;
  }
  return true;
}

/** True when a 1224-byte file carries the old encoder's marks ('00 0f' at block +6/+7, 0x00 at 0x20). */
export function hasOldEncoderMarks(bytes: Uint8Array): boolean {
  if (bytes.byteLength !== FILE_SIZE) return false;
  if (bytes[OFFSET_HEADER_0x20] !== 0x00) return false;
  for (let i = 0; i < BLOCK_COUNT; i++) {
    const base = EFFECT_BLOCK_START + i * EFFECT_BLOCK_SIZE;
    if (bytes[base + 6] !== 0x00 || bytes[base + 7] !== 0x0f) return false;
  }
  return true;
}

function syncOn(eff: EffectSlot, defs: EffectParam[]): boolean {
  return defs.some((d) => d.type === 'switch' && nameIs(d, /sync$/i) && (eff.params[d.idx] ?? 0) !== 0);
}

function invalid(def: EffectParam, value: number, synced: boolean): boolean {
  if (def.type === 'knob') {
    if (synced && nameIs(def, /^(time|rate)$/i)) return false;
    return value < def.min || value > def.max;
  }
  return !def.options.some((o) => o.id === value);
}

/** Target parameter values for one block of a fingerprinted preset. */
function repairBlock(eff: EffectSlot): number[] {
  const defaults = defaultParamsFor(eff.effectId);
  if (isEmpty(eff)) return defaults;

  const defs = getEffectParams(eff.effectId);
  const knob = (re: RegExp) => defs.find((d): d is KnobParam => d.type === 'knob' && nameIs(d, re));
  const target = [...eff.params];

  if (eff.slotIndex === CAB_SLOT) {
    // [norm(Level), min(LowCut,500), min(HighCut,20000)] in slots 0-2
    const lowHz = eff.params[1];
    const highHz = eff.params[2];
    const documented = new Set(defs.map((d) => d.idx));
    for (let idx = 0; idx < PARAM_SLOTS; idx++) if (!documented.has(idx)) target[idx] = defaults[idx];
    const vol = knob(/^volume$/i);
    if (vol) target[vol.idx] = defaults[vol.idx];
    const low = knob(/^low cut$/i);
    if (low) target[low.idx] = clampToParam(low, lowHz);
    const high = knob(/^high cut$/i);
    if (high) target[high.idx] = clampToParam(high, highHz);
  } else if (eff.slotIndex === EQ_SLOT) {
    // generic branch: [norm(Gain|Drive|Level), norm(Tone|Rate), norm(Mix|Volume)] → bands, Volume 0
    for (const d of defs) {
      if (d.type === 'knob' && (d.idx < writtenSlots(eff.slotIndex) || nameIs(d, /^volume$/i))) target[d.idx] = defaults[d.idx];
    }
  } else if (eff.slotIndex === PRE_SLOT && /comp/i.test(EFFECT_MAP[eff.effectId]?.name ?? '')) {
    // [norm(Threshold), norm(Ratio), norm(Level)] → slot 1 is never a level
    const vol = knob(/^volume$/i);
    if (vol && vol.idx === 1) target[vol.idx] = defaults[vol.idx];
  }

  const synced = syncOn(eff, defs);
  for (const d of defs) {
    if (d.idx >= 0 && d.idx < PARAM_SLOTS && invalid(d, target[d.idx], synced)) target[d.idx] = defaults[d.idx];
  }
  return target;
}

/**
 * Lists the changes the repair makes. Empty unless the preset carries the old
 * converter's fingerprint — device-written presets never get a finding.
 */
export function findHlxDamage(preset: GP200Preset): HlxRepair[] {
  if (!isOldHlxConverterOutput(preset)) return [];
  const repairs: HlxRepair[] = [];
  for (const eff of [...preset.effects].sort((a, b) => a.slotIndex - b.slotIndex)) {
    const target = repairBlock(eff);
    const defs = new Map(getEffectParams(eff.effectId).map((d) => [d.idx, d] as const));
    for (let idx = 0; idx < PARAM_SLOTS; idx++) {
      if (target[idx] === eff.params[idx]) continue;
      repairs.push({
        slotIndex: eff.slotIndex,
        module: getSlotModule(eff.slotIndex),
        effectName: EFFECT_MAP[eff.effectId]?.name ?? `0x${eff.effectId.toString(16)}`,
        param: defs.get(idx)?.name.trim() ?? '(hidden)',
        idx,
        current: eff.params[idx],
        proposed: target[idx],
      });
    }
  }
  return repairs;
}

/** Returns a copy of the preset with the proposed values written in. */
export function applyHlxRepairs(preset: GP200Preset, repairs: readonly HlxRepair[]): GP200Preset {
  return {
    ...preset,
    effects: preset.effects.map((eff) => {
      const mine = repairs.filter((r) => r.slotIndex === eff.slotIndex);
      if (mine.length === 0) return eff;
      const params = [...eff.params];
      for (const r of mine) params[r.idx] = r.proposed;
      return { ...eff, params };
    }),
  };
}

export type HlxAssessment =
  | { status: 'not-old-hlx'; repairs: []; output?: undefined }
  /** Fingerprint matches but the bytes are not the old encoder's — report, do not write. */
  | { status: 'bytes-mismatch'; repairs: HlxRepair[]; output?: undefined }
  | { status: 'repair'; repairs: HlxRepair[]; output: Uint8Array };

/**
 * Decides on one stored .prst. For a repair, `output` is a fresh encode
 * without the original bytes: the originals were written entirely by the old
 * encoder, so nothing from a device is lost, and the re-encode also fixes the
 * parameter-count bytes (H4), the 0x20 header byte and the empty EXP region.
 * Throws when the bytes do not decode.
 */
export function assessHlxPreset(bytes: Uint8Array): HlxAssessment {
  const preset = new PRSTDecoder(bytes).decode();
  const repairs = findHlxDamage(preset);
  if (repairs.length === 0) return { status: 'not-old-hlx', repairs: [] };
  if (!hasOldEncoderMarks(bytes)) return { status: 'bytes-mismatch', repairs };
  const repaired = applyHlxRepairs({ ...preset, rawSource: undefined, controllerRegion: undefined }, repairs);
  return { status: 'repair', repairs, output: new Uint8Array(new PRSTEncoder().encode(repaired)) };
}
