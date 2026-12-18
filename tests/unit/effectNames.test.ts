import { describe, it, expect } from 'vitest';
import { EFFECT_MAP, getEffectName, getModuleName, getEffectsByModule, getEffectModules, getSlotModule, isEffectAllowedInSlot, MODULE_COLORS, SLOT_MODULES } from '@/core/effectNames';

describe('EFFECT_MAP', () => {
  it('contains 305 unique effect codes', () => {
    expect(Object.keys(EFFECT_MAP)).toHaveLength(305);
  });

  it('maps COMP to code 0 (PRE)', () => {
    expect(EFFECT_MAP[0]).toEqual({ name: 'COMP', module: 'PRE' });
  });

  it('maps UK 800 to code 117440565 / 0x07000035 (AMP)', () => {
    expect(EFFECT_MAP[117440565]).toEqual({ name: 'UK 800', module: 'AMP' });
  });

  it('maps Room to code 201326592 / 0x0C000000 (RVB)', () => {
    expect(EFFECT_MAP[201326592]).toEqual({ name: 'Room', module: 'RVB' });
  });

  it('maps Hall to code 201326593 / 0x0C000001 (RVB)', () => {
    expect(EFFECT_MAP[201326593]).toEqual({ name: 'Hall', module: 'RVB' });
  });

  it('maps Pure to code 184549376 / 0x0B000000 (DLY)', () => {
    expect(EFFECT_MAP[184549376]).toEqual({ name: 'Pure', module: 'DLY' });
  });

  it('maps Volume to code 100663299 / 0x06000003 (VOL)', () => {
    expect(EFFECT_MAP[100663299]).toEqual({ name: 'Volume', module: 'VOL' });
  });

  it('maps Green OD to code 50331648 / 0x03000000 (DST)', () => {
    expect(EFFECT_MAP[50331648]).toEqual({ name: 'Green OD', module: 'DST' });
  });

  it('maps V-Wah to code 83886081 / 0x05000001 (WAH)', () => {
    expect(EFFECT_MAP[83886081]).toEqual({ name: 'V-Wah', module: 'WAH' });
  });

  it('maps Guitar EQ 1 to code 16777269 / 0x01000035 (EQ)', () => {
    expect(EFFECT_MAP[16777269]).toEqual({ name: 'Guitar EQ 1', module: 'EQ' });
  });

  it('maps A-Chorus to code 67108864 / 0x04000000 (MOD)', () => {
    expect(EFFECT_MAP[67108864]).toEqual({ name: 'A-Chorus', module: 'MOD' });
  });

  it('maps Gate 1 to code 27 (NR)', () => {
    expect(EFFECT_MAP[27]).toEqual({ name: 'Gate 1', module: 'NR' });
  });

  it('maps SnapTone AMP to code 251658240 / 0x0F000000', () => {
    expect(EFFECT_MAP[251658240]).toEqual({ name: 'SnapTone', module: 'AMP' });
  });

  it('maps User IR to code 168820736 / 0x0A100000 (CAB)', () => {
    expect(EFFECT_MAP[168820736]).toEqual({ name: 'User IR', module: 'CAB' });
  });
});

describe('getEffectName', () => {
  it('returns name for known effect codes', () => {
    expect(getEffectName(0)).toBe('COMP');
    expect(getEffectName(117440565)).toBe('UK 800');
    expect(getEffectName(201326592)).toBe('Room');
    expect(getEffectName(184549376)).toBe('Pure');
  });

  it('returns "Unknown (0xHEX)" for unmapped codes', () => {
    expect(getEffectName(0x99999999)).toBe('Unknown (0x99999999)');
  });

  it('formats unknown codes with zero-padded uppercase hex', () => {
    expect(getEffectName(255)).toBe('Unknown (0x000000FF)');
    expect(getEffectName(0xABCD1234)).toBe('Unknown (0xABCD1234)');
  });
});

describe('getModuleName', () => {
  it('returns module for known effect codes', () => {
    expect(getModuleName(0)).toBe('PRE');
    expect(getModuleName(117440565)).toBe('AMP');
    expect(getModuleName(201326592)).toBe('RVB');
    expect(getModuleName(100663299)).toBe('VOL');
    expect(getModuleName(83886081)).toBe('WAH');
    expect(getModuleName(16777269)).toBe('EQ');
    expect(getModuleName(67108864)).toBe('MOD');
    expect(getModuleName(27)).toBe('NR');
    expect(getModuleName(167772160)).toBe('CAB');
    expect(getModuleName(184549376)).toBe('DLY');
    expect(getModuleName(50331648)).toBe('DST');
  });

  it('returns "Unknown" for unmapped codes', () => {
    expect(getModuleName(0x99999999)).toBe('Unknown');
    expect(getModuleName(0xFFFFFFFF)).toBe('Unknown');
  });
});

describe('getEffectsByModule', () => {
  it('returns DST effects sorted by name', () => {
    const dstEffects = getEffectsByModule('DST');
    expect(dstEffects.length).toBeGreaterThan(5);
    expect(dstEffects.find(e => e.name === 'Green OD')).toBeDefined();
    // Check sorted
    for (let i = 1; i < dstEffects.length; i++) {
      expect(dstEffects[i].name.localeCompare(dstEffects[i - 1].name)).toBeGreaterThanOrEqual(0);
    }
  });

  it('returns AMP effects', () => {
    const ampEffects = getEffectsByModule('AMP');
    expect(ampEffects.length).toBeGreaterThan(10);
    expect(ampEffects.find(e => e.name === 'UK 800')).toBeDefined();
  });

  it('returns empty array for unknown module', () => {
    expect(getEffectsByModule('NONEXISTENT')).toEqual([]);
  });

  it('each effect has effectId and name', () => {
    const cabEffects = getEffectsByModule('CAB');
    for (const e of cabEffects) {
      expect(typeof e.effectId).toBe('number');
      expect(typeof e.name).toBe('string');
      expect(e.name.length).toBeGreaterThan(0);
    }
  });
});

describe('MODULE_COLORS', () => {
  const expectedModules = ['PRE', 'WAH', 'DST', 'AMP', 'NR', 'CAB', 'EQ', 'MOD', 'DLY', 'RVB', 'VOL'];

  it('has colors for all 11 module types', () => {
    for (const mod of expectedModules) {
      expect(MODULE_COLORS[mod]).toBeDefined();
    }
  });

  it('each module color has accent, accentDim, glow', () => {
    for (const mod of expectedModules) {
      const colors = MODULE_COLORS[mod];
      expect(colors.accent).toMatch(/^#[0-9a-f]{6}$/i);
      expect(colors.accentDim).toMatch(/^#[0-9a-f]{6}$/i);
      expect(colors.glow).toMatch(/^rgba\(/);
    }
  });
});

// ── Multi-module membership (bug "dst-pre") ─────────────────────────────
// Facts checked against the GP-200 firmware 1.8.2 module catalogue: these 16
// ids are offered in more than one module. Everything else has exactly one.
const SHARED_IDS: Array<[number, string, string[]]> = [
  [0x0000000A, 'AC Boost',    ['PRE', 'DST']],
  [0x0000000B, 'B-Boost',     ['PRE', 'DST']],
  [0x0000000C, 'P-Boost',     ['PRE', 'DST']],
  [0x0000000E, '14 Boost',    ['PRE', 'DST']],
  [0x00000014, 'Micro Boost', ['PRE', 'DST']],
  [0x00000019, 'FAT BB',      ['PRE', 'DST']],
  [0x0000001A, 'Boost',       ['PRE', 'DST']],
  [0x03000001, 'OD 9',        ['PRE', 'DST']],
  [0x03000002, 'Yellow OD',   ['PRE', 'DST']],
  [0x03000006, 'Super OD',    ['PRE', 'DST']],
  [0x03000009, 'Blues OD',    ['PRE', 'DST']],
  [0x03000014, 'Penesas',     ['PRE', 'DST']],
  [0x01000049, 'Hammy',       ['PRE', 'WAH']],
  [0x0400002D, 'Auto Swell',  ['PRE', 'MOD', 'NR']],
  [0x0400002F, 'Hold',        ['PRE', 'MOD']],
  [0x04000030, 'Freeze',      ['PRE', 'MOD']],
];

describe('SLOT_MODULES / getSlotModule', () => {
  it('lists the 11 fixed blocks in device order', () => {
    expect([...SLOT_MODULES]).toEqual(['PRE', 'WAH', 'DST', 'AMP', 'NR', 'CAB', 'EQ', 'MOD', 'DLY', 'RVB', 'VOL']);
  });

  it('maps a slotIndex to its module', () => {
    expect(getSlotModule(0)).toBe('PRE');
    expect(getSlotModule(2)).toBe('DST');
    expect(getSlotModule(10)).toBe('VOL');
  });

  it('returns "Unknown" for out-of-range slot indices', () => {
    expect(getSlotModule(-1)).toBe('Unknown');
    expect(getSlotModule(11)).toBe('Unknown');
  });
});

describe('shared effect ids (multi-module membership)', () => {
  it.each(SHARED_IDS)('id %i (%s) is offered in exactly its firmware modules', (id, name, modules) => {
    expect(getEffectName(id)).toBe(name);
    expect([...getEffectModules(id)].sort()).toEqual([...modules].sort());
    for (const m of SLOT_MODULES) {
      expect(getEffectsByModule(m).some((e) => e.effectId === id)).toBe(modules.includes(m));
    }
  });

  it('keeps PRE as the home module of every shared id', () => {
    for (const [id] of SHARED_IDS) expect(getModuleName(id)).toBe('PRE');
  });

  it('every other id belongs to exactly one module', () => {
    const shared = new Set(SHARED_IDS.map(([id]) => id));
    for (const id of Object.keys(EFFECT_MAP).map(Number)) {
      if (shared.has(id)) continue;
      expect(getEffectModules(id)).toEqual([getModuleName(id)]);
    }
  });

  it('has the firmware module sizes', () => {
    expect(getEffectsByModule('PRE')).toHaveLength(31);
    expect(getEffectsByModule('DST')).toHaveLength(43);
    expect(getEffectsByModule('WAH')).toHaveLength(6);
    expect(getEffectsByModule('NR')).toHaveLength(4);
    expect(getEffectsByModule('MOD')).toHaveLength(28);
    expect(getEffectsByModule('EQ')).toHaveLength(6);
    expect(getEffectsByModule('DLY')).toHaveLength(22);
    expect(getEffectsByModule('RVB')).toHaveLength(15);
    expect(getEffectsByModule('AMP')).toHaveLength(76);
    expect(getEffectsByModule('VOL')).toHaveLength(1);
  });

  it('still has 305 effect ids', () => {
    expect(Object.keys(EFFECT_MAP)).toHaveLength(305);
  });

  it('lists each effect once per module and stays sorted by name', () => {
    for (const m of SLOT_MODULES) {
      const list = getEffectsByModule(m);
      expect(new Set(list.map((e) => e.effectId)).size).toBe(list.length);
      for (let i = 1; i < list.length; i++) {
        expect(list[i].name.localeCompare(list[i - 1].name)).toBeGreaterThanOrEqual(0);
      }
    }
  });
});

describe('isEffectAllowedInSlot', () => {
  it('allows shared ids in every firmware module', () => {
    expect(isEffectAllowedInSlot(0x03000014, 2)).toBe(true); // Penesas in DST
    expect(isEffectAllowedInSlot(0x03000014, 0)).toBe(true); // Penesas in PRE
    expect(isEffectAllowedInSlot(0x01000049, 1)).toBe(true); // Hammy in WAH
    expect(isEffectAllowedInSlot(0x0400002D, 4)).toBe(true); // Auto Swell in NR
  });

  it('rejects ids the firmware does not offer in that block', () => {
    expect(isEffectAllowedInSlot(0, 2)).toBe(false);          // COMP in DST
    expect(isEffectAllowedInSlot(0x01000029, 6)).toBe(false); // Detune in EQ
    expect(isEffectAllowedInSlot(0x03000014, 3)).toBe(false); // Penesas in AMP
    expect(isEffectAllowedInSlot(0xFFFFFFFF, 0)).toBe(false); // unknown id
  });
});
