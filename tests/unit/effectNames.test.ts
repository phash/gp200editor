import { describe, it, expect } from 'vitest';
import { EFFECT_MAP, getEffectName, getModuleName, getEffectsByModule, getEffectModules, getSelectableEffectsByModule, getSlotModule, isEffectAllowedInSlot, MODULE_COLORS, OFFER_UNVERIFIED_SHARED_EFFECTS, SLOT_MODULES } from '@/core/effectNames';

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

  it('keeps the lettering readable on the enamel (WCAG AA, 4.5:1)', () => {
    const luminance = (hex: string) => {
      const [r, g, b] = [1, 3, 5]
        .map((i) => parseInt(hex.slice(i, i + 2), 16) / 255)
        .map((c) => (c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4));
      return 0.2126 * r + 0.7152 * g + 0.0722 * b;
    };
    for (const mod of expectedModules) {
      const [hi, lo] = [luminance(MODULE_COLORS[mod].paint), luminance(MODULE_COLORS[mod].ink)].sort((a, b) => b - a);
      expect((hi + 0.05) / (lo + 0.05), mod).toBeGreaterThanOrEqual(4.5);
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

// Our own fact table: which effect ids the GP-200 firmware 1.8.2 offers in
// each module (ids only, derived once from the firmware's module catalogue).
// CAB is left out: the firmware has one CAB module, the 90 cabinet ids are
// IRs, not catalogue modules.
const FIRMWARE_MODULE_IDS: Record<string, number[]> = {
  PRE: [
    0x00000000, 0x00000001, 0x00000003, 0x0000000A, 0x0000000B, 0x0000000C, 0x0000000E, 0x00000014,
    0x00000019, 0x0000001A, 0x01000000, 0x01000001, 0x0100000F, 0x01000015, 0x01000019, 0x01000021,
    0x01000023, 0x01000024, 0x0100002F, 0x01000033, 0x01000049, 0x0100004D, 0x0100004E, 0x03000001,
    0x03000002, 0x03000006, 0x03000009, 0x03000014, 0x0400002D, 0x0400002F, 0x04000030,
  ],
  WAH: [
    0x01000049, 0x05000001, 0x05000006, 0x05000007, 0x05000008, 0x0500000A,
  ],
  DST: [
    0x0000000A, 0x0000000B, 0x0000000C, 0x0000000E, 0x00000014, 0x00000019, 0x0000001A, 0x03000000,
    0x03000001, 0x03000002, 0x03000004, 0x03000006, 0x03000008, 0x03000009, 0x0300000A, 0x0300000B,
    0x0300000E, 0x0300000F, 0x03000010, 0x03000014, 0x0300001C, 0x0300001E, 0x03000022, 0x03000024,
    0x03000026, 0x03000029, 0x0300002A, 0x0300002B, 0x0300002D, 0x0300002E, 0x03000030, 0x03000032,
    0x0300003F, 0x03000040, 0x03000044, 0x03000050, 0x03000051, 0x03000052, 0x0F000005, 0x0F000006,
    0x0F000007, 0x0F000008, 0x0F000009,
  ],
  AMP: [
    0x07000001, 0x07000003, 0x07000004, 0x07000005, 0x07000009, 0x0700000D, 0x0700000F, 0x07000010,
    0x07000011, 0x07000014, 0x07000015, 0x07000019, 0x0700001A, 0x0700001B, 0x0700001F, 0x07000022,
    0x07000023, 0x07000024, 0x07000027, 0x07000028, 0x0700002A, 0x0700002B, 0x0700002C, 0x0700002D,
    0x0700002E, 0x0700002F, 0x07000030, 0x07000035, 0x07000039, 0x0700003A, 0x0700003B, 0x0700003D,
    0x0700003E, 0x07000040, 0x07000041, 0x07000043, 0x07000044, 0x07000047, 0x07000048, 0x07000049,
    0x0700004A, 0x0700004B, 0x0700004E, 0x07000053, 0x07000055, 0x07000056, 0x07000057, 0x07000059,
    0x0700005A, 0x0700005D, 0x0700005E, 0x0700005F, 0x07000060, 0x07000063, 0x07000065, 0x07000066,
    0x07000068, 0x07000069, 0x0700006A, 0x0700006B, 0x0700006D, 0x0700006E, 0x07000073, 0x07000075,
    0x07000077, 0x0700007B, 0x0700007C, 0x08000075, 0x08000076, 0x0800007A, 0x0800007B, 0x0F000000,
    0x0F000001, 0x0F000002, 0x0F000003, 0x0F000004,
  ],
  NR: [
    0x0000001B, 0x0000001D, 0x00000021, 0x0400002D,
  ],
  EQ: [
    0x01000035, 0x01000036, 0x01000039, 0x0100003A, 0x0100003C, 0x01000043,
  ],
  MOD: [
    0x01000029, 0x0100002E, 0x04000000, 0x04000001, 0x04000002, 0x04000008, 0x0400000F, 0x04000011,
    0x04000012, 0x04000013, 0x04000014, 0x04000015, 0x04000016, 0x04000017, 0x04000018, 0x04000019,
    0x0400001A, 0x0400001B, 0x0400001E, 0x0400001F, 0x04000020, 0x04000021, 0x04000026, 0x04000027,
    0x04000028, 0x0400002D, 0x0400002F, 0x04000030,
  ],
  DLY: [
    0x0B000000, 0x0B000001, 0x0B000002, 0x0B000003, 0x0B000004, 0x0B000005, 0x0B000006, 0x0B000009,
    0x0B00000B, 0x0B00000C, 0x0B00000D, 0x0B000012, 0x0B000014, 0x0B00001D, 0x0B00001F, 0x0B000021,
    0x0B000026, 0x0B000028, 0x0B00002A, 0x0B00002E, 0x0B000032, 0x0B000033,
  ],
  RVB: [
    0x0C000000, 0x0C000001, 0x0C000002, 0x0C000003, 0x0C000004, 0x0C000006, 0x0C000007, 0x0C000008,
    0x0C000009, 0x0C00000B, 0x0C00000C, 0x0C00000D, 0x0C00000E, 0x0C000011, 0x0C000012,
  ],
  VOL: [
    0x06000003,
  ],
};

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

  it.each(Object.entries(FIRMWARE_MODULE_IDS))('%s holds exactly the firmware ids', (module, ids) => {
    const ours = getEffectsByModule(module).map((e) => e.effectId).sort((a, b) => a - b);
    expect(ours).toEqual(ids);
  });

  it('places every non-CAB id only in its firmware modules', () => {
    for (const id of Object.keys(EFFECT_MAP).map(Number)) {
      if (getModuleName(id) === 'CAB') continue;
      const expected = Object.entries(FIRMWARE_MODULE_IDS)
        .filter(([, ids]) => ids.includes(id))
        .map(([m]) => m)
        .sort();
      expect([...getEffectModules(id)].sort()).toEqual(expected);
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

// ── Live-change guard for hardware-unverified placements ────────────────
// Only PRE→DST overdrive changes (e.g. Green OD → Penesas, id family 0x03)
// are captured. A shared id whose family byte differs from the block's own
// effects (boosts 0x00 in DST, Hammy 0x01 in WAH, Auto Swell 0x04 in NR) has
// not been sent to a non-home block on hardware yet.
describe('getSelectableEffectsByModule', () => {
  const ids = (m: string) => getSelectableEffectsByModule(m).map((e) => e.effectId);
  const BOOSTS = [0x0A, 0x0B, 0x0C, 0x0E, 0x14, 0x19, 0x1A];

  it('is off by default', () => {
    expect(OFFER_UNVERIFIED_SHARED_EFFECTS).toBe(false);
  });

  it('hides the boosts from the DST picker but keeps the 0x03 overdrives', () => {
    for (const b of BOOSTS) expect(ids('DST')).not.toContain(b);
    for (const od of [0x03000001, 0x03000002, 0x03000006, 0x03000009, 0x03000014]) expect(ids('DST')).toContain(od);
    expect(ids('DST')).toHaveLength(43 - 7);
  });

  it('hides Hammy from WAH and Auto Swell from NR', () => {
    expect(ids('WAH')).not.toContain(0x01000049);
    expect(ids('WAH')).toHaveLength(5);
    expect(ids('NR')).not.toContain(0x0400002D);
    expect(ids('NR')).toHaveLength(3);
  });

  it('keeps Auto Swell, Hold and Freeze in MOD and every shared id in PRE', () => {
    for (const id of [0x0400002D, 0x0400002F, 0x04000030]) expect(ids('MOD')).toContain(id);
    expect(ids('MOD')).toHaveLength(28);
    expect(ids('PRE')).toHaveLength(31);
    for (const [id] of SHARED_IDS) expect(ids('PRE')).toContain(id);
  });

  it('leaves the full membership (display, gallery, module derivation) untouched', () => {
    expect(getEffectsByModule('DST')).toHaveLength(43);
    expect(isEffectAllowedInSlot(0x0A, 2)).toBe(true);
  });
});
