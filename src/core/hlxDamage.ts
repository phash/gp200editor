/**
 * Detects the parameter damage the pre-2026-12-18 HLXConverter left in
 * presets: it started every block from 15 zeros and wrote the mapped values
 * into slots 0-2, so the real slots of these parameters stayed 0 in enabled
 * blocks (silent-presets H2):
 *
 *   CAB   High Cut 0 Hz (min 2000) / Low Cut 0 Hz (min 19)
 *   EQ    Volume 0
 *   COMP  Volume 0
 *
 * Pure functions — used by scripts/repair-hlx-presets.ts (dry run) and tests.
 */
import type { GP200Preset } from './types';
import { getEffectParams, type KnobParam } from './effectParams';
import { EFFECT_MAP } from './effectNames';

export interface HlxRepair {
  slotIndex: number;
  module: string;
  effectName: string;
  param: string;
  idx: number;
  current: number;
  proposed: number;
}

const CAB_CUTS = new Set(['low cut', 'high cut']);

function knob(effectId: number, name: string): KnobParam | undefined {
  const def = getEffectParams(effectId).find((p) => p.name.trim().toLowerCase() === name);
  return def?.type === 'knob' ? def : undefined;
}

export function findHlxDamage(preset: GP200Preset): HlxRepair[] {
  const repairs: HlxRepair[] = [];
  for (const eff of preset.effects) {
    if (!eff.enabled) continue;
    const info = EFFECT_MAP[eff.effectId];
    if (!info) continue;
    const push = (def: KnobParam) => repairs.push({
      slotIndex: eff.slotIndex,
      module: info.module,
      effectName: info.name,
      param: def.name.trim(),
      idx: def.idx,
      current: eff.params[def.idx] ?? 0,
      proposed: def.default,
    });

    if (info.module === 'CAB') {
      for (const def of getEffectParams(eff.effectId)) {
        if (def.type !== 'knob' || !CAB_CUTS.has(def.name.trim().toLowerCase())) continue;
        const v = eff.params[def.idx] ?? 0;
        if (v < def.min || v > def.max) push(def);
      }
    } else if (info.module === 'EQ' || (info.module === 'PRE' && /comp/i.test(info.name))) {
      const vol = knob(eff.effectId, 'volume');
      if (vol && (eff.params[vol.idx] ?? 0) === 0) push(vol);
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
