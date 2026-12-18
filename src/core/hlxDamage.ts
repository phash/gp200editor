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
 *   CAB                   → undocumented slots 0/2/3/4 to the device's 1/30/15/60;
 *                           Volume (held the low-cut Hz) from the Helix level in
 *                           slot 0, as the current converter maps it (dB around
 *                           the default); Low Cut ← slot 1, High Cut ← slot 2,
 *                           clamped (a High Cut of 0 Hz → default)
 *   EQ                    → bands in slots 0-2 (filled with 50/100) to flat,
 *                           Volume (0) to default
 *   COMP in PRE           → Volume (held the Ratio) to default
 *   VOL                   → Volume 0 (a Helix gain block at 0 dB) to default
 *   any other knob        → its default when out of range (Time/Rate skipped
 *                           while Sync is on); invalid switch/combox values
 *                           → default
 * Everything else the converter wrote stays as it is, on purpose also the
 * converter's values in slots the effect does not use (AMP Tweedy 3-5,
 * VOL 1-2, COMP 2): the DSP ignores them, and keeping them keeps the change
 * small. Only the CAB's undocumented slots are reset, to the values the
 * device writes there.
 *
 * Notes (findHlxNotes) flag values the repair cannot tell apart from a real
 * setting and leaves alone, e.g. a VOL Volume of 50 that is the converter's
 * fallback for a Helix volume pedal (device default 100).
 *
 * Review (assessHlxPreset status 'review'): presets with the old encoder
 * marks that miss the fingerprint only by a few blocks (edited after the
 * import) or carry a silent CAB/EQ/COMP. Reported for a human, never written.
 *
 * Pure functions — used by scripts/repair-hlx-presets.ts and tests.
 */
import type { GP200Preset, EffectSlot } from './types';
import { getEffectParams, type EffectParam, type KnobParam } from './effectParams';
import { EFFECT_MAP, getSlotModule } from './effectNames';
import { defaultParamsFor, clampToParam } from './effectDefaults';
import { PRSTDecoder } from './PRSTDecoder';
import { PRSTEncoder } from './PRSTEncoder';

export interface HlxNote {
  slotIndex: number;
  module: string;
  effectName: string;
  message: string;
}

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
const VOL_SLOT = 10;
/** Blocks that must match the fingerprint before a non-matching preset is listed for review. */
export const REVIEW_MIN_MATCHING_BLOCKS = 9;
/** Old converter: normalizeParam() returned 50 for a Helix parameter it did not find. */
const OLD_FALLBACK = 50;
/** Old converter CAB slot 0 = norm(Level, -60..0 dB). */
const CAB_LEVEL_DB_MIN = -60;
/** Current converter: Volume = default + dB × 2.5 (HLXConverter level()). */
const DB_TO_KNOB = 2.5;
/** Slots the old converter wrote: 0-2, AMP 0-5. */
const writtenSlots = (slotIndex: number) => (slotIndex === AMP_SLOT ? 6 : 3);

const FILE_SIZE = 1224;
const EFFECT_BLOCK_START = 0xa0;
const EFFECT_BLOCK_SIZE = 0x48;
const OFFSET_HEADER_0x20 = 0x20;
const OFFSET_TIMESTAMP = 0x1c;

const isEmpty = (eff: EffectSlot) => eff.params.every((v) => v === 0);
const nameIs = (def: EffectParam, re: RegExp) => re.test(def.name.trim());
const effectNameOf = (eff: EffectSlot) => EFFECT_MAP[eff.effectId]?.name ?? `0x${eff.effectId.toString(16)}`;
const knobOf = (effectId: number, re: RegExp) =>
  getEffectParams(effectId).find((d): d is KnobParam => d.type === 'knob' && nameIs(d, re));
const isComp = (eff: EffectSlot) => /comp/i.test(EFFECT_MAP[eff.effectId]?.name ?? '');

/** One block has the shape the old converter wrote. */
function blockMatchesFingerprint(eff: EffectSlot): boolean {
  if (eff.slotIndex < 0 || eff.slotIndex >= BLOCK_COUNT) return false;
  if (eff.params.length !== PARAM_SLOTS) return false;
  if (eff.params.some((v) => !Number.isInteger(v))) return false;
  if (eff.params.slice(writtenSlots(eff.slotIndex)).some((v) => v !== 0)) return false;
  if (isEmpty(eff) && (eff.enabled || eff.effectId !== OLD_HLX_MODULE_DEFAULTS[eff.slotIndex])) return false;
  return true;
}

/** How many blocks have the old converter's shape (0..11). */
export function fingerprintScore(preset: GP200Preset): number {
  return preset.effects.filter(blockMatchesFingerprint).length;
}

/** True when the preset has exactly the shape the old HLX converter produced. */
export function isOldHlxConverterOutput(preset: GP200Preset): boolean {
  const effects = preset.effects;
  if (effects.length !== BLOCK_COUNT) return false;
  const seen = new Set(effects.map((e) => e.slotIndex));
  if (seen.size !== BLOCK_COUNT || ![...seen].every((s) => s >= 0 && s < BLOCK_COUNT)) return false;
  return effects.every(blockMatchesFingerprint);
}

/**
 * Enabled blocks with the old converter's silent values, whatever the rest of
 * the preset looks like: CAB High Cut below 2000 Hz, EQ or PRE-COMP Volume 0.
 * Used for the review list only — device presets can hold such values too.
 */
export function hlxSilenceRisks(preset: GP200Preset): string[] {
  const risks: string[] = [];
  for (const eff of [...preset.effects].sort((a, b) => a.slotIndex - b.slotIndex)) {
    if (!eff.enabled) continue;
    const where = `block ${eff.slotIndex} ${getSlotModule(eff.slotIndex)} ${effectNameOf(eff)}`;
    if (eff.slotIndex === CAB_SLOT) {
      const high = knobOf(eff.effectId, /^high cut$/i);
      if (high && eff.params[high.idx] < high.min) risks.push(`${where}: High Cut ${eff.params[high.idx]} Hz`);
    }
    if (eff.slotIndex === EQ_SLOT || (eff.slotIndex === PRE_SLOT && isComp(eff))) {
      const vol = knobOf(eff.effectId, /^volume$/i);
      if (vol && eff.params[vol.idx] === 0) risks.push(`${where}: Volume 0`);
    }
  }
  return risks;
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

/**
 * CAB Volume from the Helix level the old converter kept in slot 0
 * (norm(Level, -60..0 dB)), mapped like the current converter: default + dB × 2.5.
 * Slot 0 = 50 is also what the converter wrote when the Helix block had no
 * Level, and a result ≤ 0 would make the block silent — both get the default.
 */
function cabVolume(slot0: number, vol: KnobParam): { value: number; note?: string } {
  if (slot0 === OLD_FALLBACK) {
    return { value: vol.default, note: `Volume set to the default ${vol.default}: slot 0 = ${OLD_FALLBACK} can be the converter's fallback for a missing Helix Level (or -30 dB)` };
  }
  const db = (slot0 / 100) * -CAB_LEVEL_DB_MIN + CAB_LEVEL_DB_MIN;
  const value = Math.round(vol.default + db * DB_TO_KNOB);
  if (value < 1) {
    return { value: vol.default, note: `Volume set to the default ${vol.default}: the Helix level ${db.toFixed(1)} dB maps to ${value}, which would be silent` };
  }
  return { value: clampToParam(vol, value) };
}

/** Target parameter values (and notes) for one block of a fingerprinted preset. */
function repairBlock(eff: EffectSlot): { target: number[]; notes: string[] } {
  const defaults = defaultParamsFor(eff.effectId);
  if (isEmpty(eff)) return { target: defaults, notes: [] };

  const defs = getEffectParams(eff.effectId);
  const knob = (re: RegExp) => knobOf(eff.effectId, re);
  const target = [...eff.params];
  const notes: string[] = [];

  if (eff.slotIndex === CAB_SLOT) {
    // [norm(Level), min(LowCut,500), min(HighCut,20000)] in slots 0-2
    const [levelNorm, lowHz, highHz] = eff.params;
    const documented = new Set(defs.map((d) => d.idx));
    for (let idx = 0; idx < PARAM_SLOTS; idx++) if (!documented.has(idx)) target[idx] = defaults[idx];
    const vol = knob(/^volume$/i);
    if (vol) {
      const { value, note } = cabVolume(levelNorm, vol);
      target[vol.idx] = value;
      if (note) notes.push(note);
    }
    const low = knob(/^low cut$/i);
    if (low) target[low.idx] = clampToParam(low, lowHz);
    const high = knob(/^high cut$/i);
    // 0 Hz is no Helix setting (min 1 kHz): use the default instead of the 2 kHz floor
    if (high) target[high.idx] = highHz > 0 ? clampToParam(high, highHz) : defaults[high.idx];
  } else if (eff.slotIndex === EQ_SLOT) {
    // generic branch: [norm(Gain|Drive|Level), norm(Tone|Rate), norm(Mix|Volume)] → bands, Volume 0
    for (const d of defs) {
      if (d.type === 'knob' && (d.idx < writtenSlots(eff.slotIndex) || nameIs(d, /^volume$/i))) target[d.idx] = defaults[d.idx];
    }
  } else if (eff.slotIndex === PRE_SLOT && isComp(eff)) {
    // [norm(Threshold), norm(Ratio), norm(Level)] → slot 1 is never a level
    const vol = knob(/^volume$/i);
    if (vol && vol.idx === 1) target[vol.idx] = defaults[vol.idx];
  } else if (eff.slotIndex === VOL_SLOT) {
    // generic branch: slot 0 = norm(Gain|Drive|Level, 0..1) — a Helix gain block at 0 dB became 0
    const vol = knob(/^volume$/i);
    if (vol && target[vol.idx] === 0) target[vol.idx] = defaults[vol.idx];
    else if (vol && eff.enabled && eff.params.slice(0, 3).every((v) => v === OLD_FALLBACK)) {
      notes.push(`Volume ${OLD_FALLBACK} left as it is: the converter's fallback when the Helix block has no Gain/Level (e.g. a volume pedal); the device default is ${vol.default}`);
    }
  }

  const synced = syncOn(eff, defs);
  for (const d of defs) {
    if (d.idx >= 0 && d.idx < PARAM_SLOTS && invalid(d, target[d.idx], synced)) target[d.idx] = defaults[d.idx];
  }
  return { target, notes };
}

function analyse(preset: GP200Preset): { repairs: HlxRepair[]; notes: HlxNote[] } {
  const repairs: HlxRepair[] = [];
  const notes: HlxNote[] = [];
  if (!isOldHlxConverterOutput(preset)) return { repairs, notes };
  for (const eff of [...preset.effects].sort((a, b) => a.slotIndex - b.slotIndex)) {
    const block = repairBlock(eff);
    const blockModule = getSlotModule(eff.slotIndex);
    const effectName = effectNameOf(eff);
    for (const message of block.notes) notes.push({ slotIndex: eff.slotIndex, module: blockModule, effectName, message });
    const defs = new Map(getEffectParams(eff.effectId).map((d) => [d.idx, d] as const));
    for (let idx = 0; idx < PARAM_SLOTS; idx++) {
      if (block.target[idx] === eff.params[idx]) continue;
      repairs.push({
        slotIndex: eff.slotIndex,
        module: blockModule,
        effectName,
        param: defs.get(idx)?.name.trim() ?? '(hidden)',
        idx,
        current: eff.params[idx],
        proposed: block.target[idx],
      });
    }
  }
  return { repairs, notes };
}

/**
 * Lists the changes the repair makes. Empty unless the preset carries the old
 * converter's fingerprint — device-written presets never get a finding.
 */
export function findHlxDamage(preset: GP200Preset): HlxRepair[] {
  return analyse(preset).repairs;
}

/** Values in a fingerprinted preset the repair leaves (or sets) for a human to check. */
export function findHlxNotes(preset: GP200Preset): HlxNote[] {
  return analyse(preset).notes;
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
  | { status: 'not-old-hlx'; repairs: []; notes: []; output?: undefined }
  /** Old encoder marks, near-fingerprint or silent blocks: listed for a human, never written. */
  | { status: 'review'; repairs: []; notes: []; reasons: string[]; output?: undefined }
  /** Fingerprint matches but the bytes are not the old encoder's — report, do not write. */
  | { status: 'bytes-mismatch'; repairs: HlxRepair[]; notes: HlxNote[]; output?: undefined }
  | { status: 'repair'; repairs: HlxRepair[]; notes: HlxNote[]; output: Uint8Array };

function reviewReasons(preset: GP200Preset): string[] {
  const score = fingerprintScore(preset);
  const risks = hlxSilenceRisks(preset);
  if (score < REVIEW_MIN_MATCHING_BLOCKS && risks.length === 0) return [];
  return [`old encoder bytes, ${score}/${BLOCK_COUNT} blocks match the old converter's fingerprint`, ...risks];
}

/**
 * Decides on one stored .prst. For a repair, `output` is a fresh encode
 * without the original bytes: the originals were written entirely by the old
 * encoder, so nothing from a device is lost, and the re-encode also fixes the
 * parameter-count bytes (H4) and the 0x20 header byte, and writes the
 * device's default controller region (EXP 1 → VOL Volume 0-100) where the old
 * encoder left zeros. The file timestamp (0x1C-0x1F) is kept from the original.
 * Throws when the bytes do not decode.
 */
export function assessHlxPreset(bytes: Uint8Array): HlxAssessment {
  const preset = new PRSTDecoder(bytes).decode();
  const { repairs, notes } = analyse(preset);
  if (repairs.length === 0) {
    const reasons = hasOldEncoderMarks(bytes) && !isOldHlxConverterOutput(preset) ? reviewReasons(preset) : [];
    return reasons.length > 0
      ? { status: 'review', repairs: [], notes: [], reasons }
      : { status: 'not-old-hlx', repairs: [], notes: [] };
  }
  if (!hasOldEncoderMarks(bytes)) return { status: 'bytes-mismatch', repairs, notes };
  const repaired = applyHlxRepairs({ ...preset, rawSource: undefined, controllerRegion: undefined }, repairs);
  const fresh = new Uint8Array(new PRSTEncoder().encode(repaired));
  fresh.set(bytes.subarray(OFFSET_TIMESTAMP, OFFSET_TIMESTAMP + 4), OFFSET_TIMESTAMP);
  // second pass with the patched bytes as rawSource: same content, checksum recomputed
  const output = new Uint8Array(new PRSTEncoder().encode({ ...repaired, rawSource: fresh }));
  return { status: 'repair', repairs, notes, output };
}
