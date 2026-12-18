import type { GP200Preset } from '@/core/types';
import { EFFECT_MAP, getEffectName, getSlotModule } from '@/core/effectNames';

/**
 * Extract unique module names from active effects in a preset. The module is
 * the block's (slotIndex), not the effect id's home module — Penesas in the
 * DST block counts as DST. Slots holding an unmapped effect id are skipped.
 */
export function extractModules(preset: GP200Preset): string[] {
  const modules = new Set<string>();
  for (const slot of preset.effects) {
    if (!slot.enabled) continue;
    if (!EFFECT_MAP[slot.effectId]) continue;
    const mod = getSlotModule(slot.slotIndex);
    if (mod !== 'Unknown') modules.add(mod);
  }
  return Array.from(modules);
}

/** Extract unique effect names from active effects in a preset. */
export function extractEffects(preset: GP200Preset): string[] {
  const effects = new Set<string>();
  for (const slot of preset.effects) {
    if (!slot.enabled) continue;
    const name = getEffectName(slot.effectId);
    if (!name.startsWith('Unknown')) effects.add(name);
  }
  return Array.from(effects);
}
