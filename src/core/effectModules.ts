/**
 * Which effect ids may sit in which GP-200 block.
 *
 * EFFECT_MAP stores one module per id, but the firmware accepts a few effects
 * in more than one block (boosts and some overdrives in PRE *and* DST, Auto
 * Swell in PRE/NR/MOD, …). EffectInfo.alsoIn (effectNames.ts) lists those
 * additional blocks; this module only adds the user-slot helpers. Our
 * own transcription of the GP-200 1.8.x module catalogue (which effect is
 * offered in which block) — facts only, no firmware data.
 *
 * SnapTone (0x0F0000xx) and User IR (0x0A10xxxx) are "user slot" effects:
 * they play whatever capture / impulse response the owner loaded into that
 * slot on their own device, so a preset using them does not sound the same
 * (or at all) on another GP-200.
 */
import { SLOT_MODULES, getEffectsByModule, isEffectInModule, type SlotModule } from './effectNames';

export type GP200Module = SlotModule;

/** Block order of the 11 PRST effect blocks (slotIndex 0..10). */
export const BLOCK_MODULES: readonly GP200Module[] = SLOT_MODULES;

/** SnapTone capture slot (AMP or DST block). */
export function isSnapTone(effectId: number): boolean {
  return ((effectId >>> 24) & 0xFF) === 0x0F;
}

/** User IR slot in the CAB block (sub-category 0x10). */
export function isUserIr(effectId: number): boolean {
  return ((effectId >>> 16) & 0xFFFF) === 0x0A10;
}

/** Effects whose sound depends on what the owner loaded into their device. */
export function isUserSlotEffect(effectId: number): boolean {
  return isSnapTone(effectId) || isUserIr(effectId);
}

/** True when the firmware offers this effect in the given block (see EffectInfo.alsoIn). */
export function isLegalInModule(effectId: number, module: GP200Module): boolean {
  return isEffectInModule(effectId, module);
}

/** Factory effects (no SnapTone / User IR) the firmware offers in the given block. */
export function factoryEffectIdsForModule(module: GP200Module): number[] {
  return getEffectsByModule(module).map((e) => e.effectId).filter((id) => !isUserSlotEffect(id));
}
