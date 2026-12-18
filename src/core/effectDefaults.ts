/**
 * Device-like starting values for an effect block's 15 parameter floats.
 *
 * Every documented parameter gets its default at its real slot (effectParams
 * idx, checked against the firmware tables in #114). The CAB block also has
 * four slots the parameter tables do not describe (0, 2, 3, 4); the device
 * writes 1, 30, 15, 60 there for an untouched cab (see prst/63-C, prst/63-D),
 * so we do the same instead of leaving zeros the device never produces.
 */
import { getEffectParams, type EffectParam } from './effectParams';

const PARAM_SLOTS = 15;

const CAB_MODULE = 0x0A;
const CAB_HIDDEN_DEFAULTS: ReadonlyArray<readonly [number, number]> = [[0, 1], [2, 30], [3, 15], [4, 60]];

export function defaultParamsFor(effectId: number): number[] {
  const params = Array<number>(PARAM_SLOTS).fill(0);
  if (((effectId >>> 24) & 0xFF) === CAB_MODULE) {
    for (const [idx, value] of CAB_HIDDEN_DEFAULTS) params[idx] = value;
  }
  for (const def of getEffectParams(effectId)) {
    if (def.idx >= 0 && def.idx < PARAM_SLOTS) params[def.idx] = def.default;
  }
  return params;
}

/** Clamp a value into a knob's range; switch/combox values pass through. */
export function clampToParam(def: EffectParam, value: number): number {
  if (def.type !== 'knob') return value;
  return Math.min(def.max, Math.max(def.min, value));
}
