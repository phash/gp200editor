import { describe, it, expect } from 'vitest';
import { EFFECT_PARAMS, getEffectParams } from '@/core/effectParams';

describe('EFFECT_PARAMS', () => {
  it('contains a large number of effects', () => {
    const codes = Object.keys(EFFECT_PARAMS);
    expect(codes.length).toBeGreaterThan(100);
  });

  it('COMP (code 0) has 2 knob params', () => {
    const params = EFFECT_PARAMS[0];
    expect(params).toHaveLength(2);
    expect(params[0]).toMatchObject({ type: 'knob', name: 'Sustain', idx: 0 });
    expect(params[1]).toMatchObject({ type: 'knob', name: 'Volume', idx: 1 });
  });

  it('AC Sim (code 16777217) has Combox param', () => {
    const params = EFFECT_PARAMS[16777217];
    expect(params).toBeDefined();
    const combox = params.find(p => p.type === 'combox');
    expect(combox).toBeDefined();
    expect(combox!.name).toBe('Mode');
    if (combox!.type === 'combox') {
      expect(combox!.options.length).toBeGreaterThan(0);
    }
  });

  it('FAT BB (code 25) has Switch param', () => {
    const params = EFFECT_PARAMS[25];
    expect(params).toBeDefined();
    const sw = params.find(p => p.type === 'switch');
    expect(sw).toBeDefined();
    expect(sw!.name).toBe('Low Cut');
    if (sw!.type === 'switch') {
      expect(sw!.options).toEqual([
        { name: 'OFF', id: 0 },
        { name: 'ON', id: 1 },
      ]);
    }
  });

  // Array order is screen order; idx is the preset slot and may be out of
  // order (Ping Pong: Time is slot 2 but shown before Feedback in slot 1).
  it('param slots fit the 15-value preset array', () => {
    for (const [, params] of Object.entries(EFFECT_PARAMS)) {
      for (const p of params) {
        expect(p.idx).toBeGreaterThanOrEqual(0);
        expect(p.idx).toBeLessThan(15);
      }
    }
  });
});

describe('getEffectParams', () => {
  it('returns params for a known effect', () => {
    const params = getEffectParams(0);
    expect(params).toHaveLength(2);
  });

  it('returns empty array for unknown effect', () => {
    const params = getEffectParams(999999999);
    expect(params).toEqual([]);
  });
});

// Slot numbers cross-checked against the GP-200 firmware effect descriptors
// (record slot byte) and algorithm.xml `ID`. `idx` is the slot in the preset's
// 15-value array; array order is screen order.
describe('EFFECT_PARAMS slots match the device', () => {
  const PING_PONG = 184549380;
  const SLAPBACK = 184549381;
  const EMPIRE_OD = 50331728;
  const TAPE_DELAY_S = 184549409;

  it('Ping Pong stores Time in slot 2 and Feedback in slot 1, in screen order', () => {
    const params = EFFECT_PARAMS[PING_PONG];
    expect(params.map(p => [p.name, p.idx])).toEqual([
      ['Mix', 0], ['Time', 2], ['Feedback', 1], ['Sync', 3], ['Trail', 4],
    ]);
  });

  it('skips parameters that are commented out in the source XML (Slapback has no Sync)', () => {
    expect(EFFECT_PARAMS[SLAPBACK].map(p => p.name)).not.toContain('Sync');
  });

  it('never assigns two parameters of one effect to the same slot', () => {
    for (const [code, params] of Object.entries(EFFECT_PARAMS)) {
      const slots = params.map(p => p.idx);
      expect(new Set(slots).size, `effect ${code}`).toBe(slots.length);
    }
  });

  it('uses the device value (TrueID) for Empire OD Mode options', () => {
    const mode = EFFECT_PARAMS[EMPIRE_OD].find(p => p.name === 'Mode');
    expect(mode && mode.type === 'combox' ? mode.options : null).toEqual([
      { name: 'Clean', id: 1 }, { name: 'OD', id: 2 }, { name: 'Dist', id: 3 },
    ]);
    expect(mode?.default).toBe(1);
  });

  it('decodes XML entities in parameter names', () => {
    expect(EFFECT_PARAMS[TAPE_DELAY_S].map(p => p.name)).toContain('Wow &');
  });
});
