/**
 * Detects the parameter damage the pre-2026-12-18 HLXConverter left in
 * presets (silent-presets H2). It started every block from 15 zeros and wrote
 * the mapped values into slots 0-2, whatever those slots mean for the chosen
 * effect:
 *
 *   CAB   [norm(Level), min(LowCut,500), min(HighCut,20000)]
 *         → Volume (idx 1) holds the low-cut Hz (80 by default, up to 500),
 *           hidden idx 2 the high-cut Hz, real Low/High Cut (idx 5/6) = 0 Hz,
 *           hidden idx 0/3/4 not the device's 1/15/60
 *   EQ    [50, 50, 50] (normalizeParam(undefined)) → first three bands at
 *         +50 (max boost), Volume 0
 *   COMP  [norm(Threshold), norm(Ratio), norm(Level)] → Volume = Ratio, often 0
 *
 * Rules, applied to enabled blocks only:
 *   1. any knob outside its [min, max]                 → its default
 *   2. CAB carrying the signature (a cut out of range or
 *      hidden idx 2 > 1000 Hz)                          → defaultParamsFor() at idx 0-6
 *   3. EQ with Volume 0                                → Volume + idx 0-2 to defaults
 *   4. COMP with Volume 0, or any non-default COMP
 *      volume in a preset that carries rule 2/3        → Volume default
 *
 * Device-written presets never trigger any of these (see the fixture test).
 * Pure functions — used by scripts/repair-hlx-presets.ts (dry run) and tests.
 */
import type { GP200Preset, EffectSlot } from './types';
import { getEffectParams, type EffectParam, type KnobParam } from './effectParams';
import { EFFECT_MAP } from './effectNames';
import { defaultParamsFor } from './effectDefaults';

export interface HlxRepair {
  slotIndex: number;
  module: string;
  effectName: string;
  /** Parameter name, or '(hidden)' for CAB slots the parameter tables do not describe. */
  param: string;
  idx: number;
  current: number;
  proposed: number;
}

/** The old converter only ever wrote slots 0-2; CAB damage reaches the cuts at 5/6. */
const CAB_SIGNATURE_SLOTS = 7;
const EQ_SIGNATURE_SLOTS = 3;
/** Hidden CAB idx 2 is 30 on the device; the old converter put the high cut (Hz) there. */
const CAB_HIDDEN_HZ_THRESHOLD = 1000;

function knobs(effectId: number): KnobParam[] {
  return getEffectParams(effectId).filter((d): d is KnobParam => d.type === 'knob');
}

function byName(effectId: number, name: string): KnobParam | undefined {
  return knobs(effectId).find((d) => d.name.trim().toLowerCase() === name);
}

const outOfRange = (def: KnobParam, v: number) => v < def.min || v > def.max;

function isComp(module: string, name: string): boolean {
  return module === 'PRE' && /comp/i.test(name);
}

function hasCabSignature(eff: EffectSlot): boolean {
  if ((eff.params[2] ?? 0) > CAB_HIDDEN_HZ_THRESHOLD) return true;
  return knobs(eff.effectId).some((d) => /^(low|high) cut$/i.test(d.name.trim()) && outOfRange(d, eff.params[d.idx] ?? 0));
}

function hasEqSignature(eff: EffectSlot): boolean {
  const vol = byName(eff.effectId, 'volume');
  return vol !== undefined && (eff.params[vol.idx] ?? 0) === 0;
}

export function findHlxDamage(preset: GP200Preset): HlxRepair[] {
  const enabled = preset.effects
    .filter((eff) => eff.enabled && EFFECT_MAP[eff.effectId])
    .map((eff) => ({ eff, info: EFFECT_MAP[eff.effectId] }));

  const cabSig = (e: EffectSlot, module: string) => module === 'CAB' && hasCabSignature(e);
  const eqSig = (e: EffectSlot, module: string) => module === 'EQ' && hasEqSignature(e);
  const oldConverterPreset = enabled.some(({ eff, info }) => cabSig(eff, info.module) || eqSig(eff, info.module));

  const repairs: HlxRepair[] = [];
  for (const { eff, info } of enabled) {
    const defaults = defaultParamsFor(eff.effectId);
    const defs = new Map<number, EffectParam>(getEffectParams(eff.effectId).map((d) => [d.idx, d]));
    const proposals = new Map<number, number>();
    const propose = (idx: number) => {
      const current = eff.params[idx] ?? 0;
      if (current !== defaults[idx]) proposals.set(idx, defaults[idx]);
    };

    // 1. out-of-range knobs
    for (const d of knobs(eff.effectId)) {
      if (outOfRange(d, eff.params[d.idx] ?? 0)) propose(d.idx);
    }
    // 2. CAB signature: the whole area the old converter touched
    if (cabSig(eff, info.module)) {
      for (let idx = 0; idx < CAB_SIGNATURE_SLOTS; idx++) propose(idx);
    }
    // 3. EQ signature
    if (eqSig(eff, info.module)) {
      const vol = byName(eff.effectId, 'volume')!;
      propose(vol.idx);
      for (let idx = 0; idx < EQ_SIGNATURE_SLOTS; idx++) if (defs.get(idx)?.type === 'knob') propose(idx);
    }
    // 4. COMP volume
    if (isComp(info.module, info.name)) {
      const vol = byName(eff.effectId, 'volume');
      if (vol && ((eff.params[vol.idx] ?? 0) === 0 || oldConverterPreset)) propose(vol.idx);
    }

    for (const [idx, proposed] of Array.from(proposals.entries()).sort((a, b) => a[0] - b[0])) {
      repairs.push({
        slotIndex: eff.slotIndex,
        module: info.module,
        effectName: info.name,
        param: defs.get(idx)?.name.trim() ?? '(hidden)',
        idx,
        current: eff.params[idx] ?? 0,
        proposed,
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
