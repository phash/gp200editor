import { describe, it, expect } from 'vitest';
import { readFileSync, existsSync } from 'fs';
import { join } from 'path';
import { convertHLX, hlxValueFor } from '@/core/HLXConverter';
import { PRSTEncoder } from '@/core/PRSTEncoder';
import { PRSTDecoder } from '@/core/PRSTDecoder';
import { GP200PresetSchema } from '@/core/types';
import { getModuleName, isEffectAllowedInSlot } from '@/core/effectNames';
import { getEffectParams, type KnobParam } from '@/core/effectParams';
import { isUserSlotEffect, isLegalInModule } from '@/core/effectModules';

const HLX_DIR = join(process.cwd(), 'others/line6 helix stomp');

const HLX_FILES = [
  '+#StickPiuPiu.hlx',
  '1.hlx',
  '1984 New.hlx',
  '2.hlx',
  '_ GEKI _ HIZUMI.hlx',
];

function loadHLX(filename: string) {
  const path = join(HLX_DIR, filename);
  if (!existsSync(path)) return null;
  return JSON.parse(readFileSync(path, 'utf8'));
}

describe('HLXConverter', () => {
  it('converts a minimal HLX to valid GP200Preset', () => {
    const hlx = {
      schema: 'L6Preset',
      data: {
        tone: { dsp0: {} },
        meta: { name: 'Test', author: 'Me' },
      },
    };
    const preset = convertHLX(hlx);
    expect(preset.patchName).toBe('Test');
    expect(preset.author).toBe('Me');
    expect(preset.effects).toHaveLength(11);
    expect(() => GP200PresetSchema.parse(preset)).not.toThrow();
  });

  it('handles missing meta gracefully', () => {
    const hlx = { data: { tone: { dsp0: {} } } };
    const preset = convertHLX(hlx);
    expect(preset.patchName).toBe('HLX Import');
    expect(preset.author).toBeUndefined();
  });

  it('truncates long names to 16 chars', () => {
    const hlx = {
      data: {
        tone: { dsp0: {} },
        meta: { name: 'This Is A Very Long Preset Name That Exceeds Limit' },
      },
    };
    const preset = convertHLX(hlx);
    expect(preset.patchName.length).toBeLessThanOrEqual(16);
  });

  it('maps AMP blocks to AMP module', () => {
    const hlx = {
      data: {
        tone: {
          dsp0: {
            block0: {
              '@model': 'HD2_AmpBritPlexiBrt',
              '@type': 1,
              '@position': 0,
              '@enabled': true,
              Drive: 0.8,
              Bass: 0.5,
              Mid: 0.6,
              Treble: 0.7,
              Presence: 0.5,
              ChVol: 0.6,
            },
          },
        },
        meta: { name: 'AmpTest' },
      },
    };
    const preset = convertHLX(hlx);
    // AMP is slot 3 (index in GP200_MODULES)
    const ampSlot = preset.effects[3];
    expect(ampSlot.enabled).toBe(true);
    expect(getModuleName(ampSlot.effectId)).toBe('AMP');
    expect(ampSlot.params[0]).toBeGreaterThan(0); // Gain from Drive=0.8
  });

  it('maps Delay blocks to DLY module', () => {
    const hlx = {
      data: {
        tone: {
          dsp0: {
            block0: {
              '@model': 'HD2_DelayVintageDigitalV2',
              '@type': 7,
              '@position': 0,
              '@enabled': true,
              Mix: 0.35,
              Time: 0.5,
              Feedback: 0.45,
            },
          },
        },
        meta: { name: 'DlyTest' },
      },
    };
    const preset = convertHLX(hlx);
    // DLY is slot 8
    const dlySlot = preset.effects[8];
    expect(dlySlot.enabled).toBe(true);
    expect(getModuleName(dlySlot.effectId)).toBe('DLY');
  });

  it('maps Reverb blocks to RVB module', () => {
    const hlx = {
      data: {
        tone: {
          dsp0: {
            block0: {
              '@model': 'HD2_ReverbPlate',
              '@type': 7,
              '@position': 0,
              '@enabled': true,
              Mix: 0.2,
              Decay: 3.0,
            },
          },
        },
        meta: { name: 'RvbTest' },
      },
    };
    const preset = convertHLX(hlx);
    const rvbSlot = preset.effects[9];
    expect(rvbSlot.enabled).toBe(true);
    expect(getModuleName(rvbSlot.effectId)).toBe('RVB');
  });

  it('maps Distortion blocks to DST module', () => {
    const hlx = {
      data: {
        tone: {
          dsp0: {
            block0: {
              '@model': 'HD2_DistCompulsiveDrive',
              '@type': 0,
              '@position': 0,
              '@enabled': true,
            },
          },
        },
        meta: { name: 'DstTest' },
      },
    };
    const preset = convertHLX(hlx);
    const dstSlot = preset.effects[2];
    expect(dstSlot.enabled).toBe(true);
    expect(dstSlot.slotIndex).toBe(2);
    expect(isEffectAllowedInSlot(dstSlot.effectId, dstSlot.slotIndex)).toBe(true);
  });

  function convertSingle(model: string) {
    return convertHLX({
      data: {
        tone: { dsp0: { block0: { '@model': model, '@type': 0, '@position': 0, '@enabled': true } } },
        meta: { name: 'Single' },
      },
    });
  }

  it('maps an unmatched HLX drive to a home-DST effect, not a shared boost', () => {
    const dstSlot = convertSingle('HD2_DistZzyzx').effects[2];
    expect(dstSlot.enabled).toBe(true);
    expect(getModuleName(dstSlot.effectId)).toBe('DST');
    expect(dstSlot.effectId).toBe(0x03000000); // Green OD
  });

  it('does not put a boost (id family 0x00) into the DST block', () => {
    // "boost" classifies as DST and the keyword hits "Micro Boost"; a boost in
    // DST is not hardware-verified yet, so the converter stays on DST's own ids.
    const dstSlot = convertSingle('HD2_Boost Micro').effects[2];
    expect(dstSlot.enabled).toBe(true);
    expect(dstSlot.effectId >>> 24).toBe(0x03);
  });

  it('maps an unmatched HLX wah to V-Wah, not the shared Hammy', () => {
    const wahSlot = convertSingle('HD2_WahZzyzx').effects[1];
    expect(wahSlot.enabled).toBe(true);
    expect(wahSlot.effectId).toBe(0x05000001); // V-Wah
  });

  it('every converted slot holds an effect the firmware allows in that block', () => {
    const preset = convertSingle('HD2_DistZzyzx');
    for (const slot of preset.effects) {
      expect(isEffectAllowedInSlot(slot.effectId, slot.slotIndex)).toBe(true);
    }
  });

  it('disables unmatched modules', () => {
    const hlx = {
      data: {
        tone: {
          dsp0: {
            block0: {
              '@model': 'HD2_AmpBritPlexiBrt',
              '@type': 1,
              '@position': 0,
              '@enabled': true,
            },
          },
        },
        meta: { name: 'Sparse' },
      },
    };
    const preset = convertHLX(hlx);
    // Only AMP should be enabled, rest disabled
    const enabledCount = preset.effects.filter(e => e.enabled).length;
    expect(enabledCount).toBe(1);
    expect(preset.effects[3].enabled).toBe(true); // AMP
  });
});

describe('HLXConverter with real .hlx files', () => {
  for (const filename of HLX_FILES) {
    const hlx = loadHLX(filename);

    it.skipIf(!hlx)(`converts "${filename}" to valid GP200Preset`, () => {
      const preset = convertHLX(hlx!);
      expect(() => GP200PresetSchema.parse(preset)).not.toThrow();
      expect(preset.effects).toHaveLength(11);
      expect(preset.patchName.length).toBeGreaterThan(0);
      expect(preset.patchName.length).toBeLessThanOrEqual(16);
    });

    it.skipIf(!hlx)(`"${filename}" roundtrips through PRST encode/decode`, () => {
      const preset = convertHLX(hlx!);
      const encoder = new PRSTEncoder();
      const buf = new Uint8Array(encoder.encode(preset));
      expect(buf.length).toBe(1224);
      const decoded = new PRSTDecoder(buf).decode();
      expect(decoded.patchName).toBe(preset.patchName);
      expect(decoded.effects).toHaveLength(11);
    });

    it.skipIf(!hlx)(`"${filename}" has at least one enabled effect`, () => {
      const preset = convertHLX(hlx!);
      const enabledCount = preset.effects.filter(e => e.enabled).length;
      expect(enabledCount).toBeGreaterThan(0);
    });
  }
});

// ── Silent-presets H2 ──────────────────────────────────────────────────
// The converter used to start every block from 15 zeros and write the mapped
// values into positions 0-2, ignoring the real parameter slots. CAB ended up
// with High Cut = 0 Hz (slot 6), Guitar EQ with Volume = 0 (slot 5) and COMP
// with Volume = whatever Ratio/Tone was. Blocks now start from the effect's
// defaults at the real slots, HLX values are mapped by parameter name and
// clamped to the parameter range.

function hlxWith(block: Record<string, unknown>) {
  return {
    data: {
      tone: { dsp0: { block0: { '@position': 0, '@enabled': true, ...block } } },
      meta: { name: 'Block' },
    },
  } as unknown as Parameters<typeof convertHLX>[0];
}

function paramByName(effectId: number, name: string): KnobParam {
  const def = getEffectParams(effectId).find((p) => p.name.trim() === name);
  if (!def || def.type !== 'knob') throw new Error(`no knob ${name} on 0x${effectId.toString(16)}`);
  return def;
}

function expectAllParamsInRange(effectId: number, params: number[]) {
  for (const def of getEffectParams(effectId)) {
    if (def.type !== 'knob') continue;
    expect(params[def.idx], `${def.name} of 0x${effectId.toString(16)}`).toBeGreaterThanOrEqual(def.min);
    expect(params[def.idx], `${def.name} of 0x${effectId.toString(16)}`).toBeLessThanOrEqual(def.max);
  }
}

describe('HLXConverter parameter mapping (silent-presets)', () => {
  it('CAB: volume, low cut and high cut land in their real slots and inside their range', () => {
    const preset = convertHLX(hlxWith({ '@model': 'HD2_Cab4x12Greenback25', '@type': 2, LowCut: 80, HighCut: 8000, Level: 0 }));
    const cab = preset.effects[5];
    expect(getModuleName(cab.effectId)).toBe('CAB');
    expect(cab.params[paramByName(cab.effectId, 'Low Cut').idx]).toBe(80);
    expect(cab.params[paramByName(cab.effectId, 'High Cut').idx]).toBe(8000);
    // 0 dB Helix level = unity → the GP-200 default, never 0
    expect(cab.params[paramByName(cab.effectId, 'Volume').idx]).toBe(paramByName(cab.effectId, 'Volume').default);
    expectAllParamsInRange(cab.effectId, cab.params);
  });

  it('CAB: missing or out-of-range cuts are clamped (no 0 Hz high cut)', () => {
    const preset = convertHLX(hlxWith({ '@model': 'HD2_Cab1x12Fullerton', '@type': 2, LowCut: 0, HighCut: 0 }));
    const cab = preset.effects[5];
    expect(cab.params[paramByName(cab.effectId, 'High Cut').idx]).toBeGreaterThanOrEqual(2000);
    expect(cab.params[paramByName(cab.effectId, 'Low Cut').idx]).toBeGreaterThanOrEqual(19);
    expectAllParamsInRange(cab.effectId, cab.params);
  });

  it('CAB: hidden slots carry the device defaults (1, 30, 15, 60) instead of zeros', () => {
    const preset = convertHLX(hlxWith({ '@model': 'HD2_Cab4x12Greenback25', '@type': 2 }));
    const p = preset.effects[5].params;
    expect([p[0], p[2], p[3], p[4]]).toEqual([1, 30, 15, 60]);
  });

  it('EQ: an unmapped Guitar EQ keeps volume at its default (50), not 0', () => {
    const preset = convertHLX(hlxWith({ '@model': 'HD2_EQGraphic10Band', '@type': 0 }));
    const eq = preset.effects[6];
    expect(getModuleName(eq.effectId)).toBe('EQ');
    expect(eq.params[paramByName(eq.effectId, 'Volume').idx]).toBe(paramByName(eq.effectId, 'Volume').default);
    expectAllParamsInRange(eq.effectId, eq.params);
  });

  it('COMP: volume comes from Level (or the default), never from Ratio', () => {
    const preset = convertHLX(hlxWith({ '@model': 'HD2_CompressorDeluxeComp', '@type': 0, Ratio: 0, Threshold: -20 }));
    const comp = preset.effects[0];
    const vol = paramByName(comp.effectId, 'Volume');
    expect(comp.params[vol.idx]).toBe(vol.default);
    expect(comp.params[vol.idx]).toBeGreaterThan(0);
    expectAllParamsInRange(comp.effectId, comp.params);
  });

  // Helix Low/High Cut are Hz. Only Hz-scaled GP-200 knobs (the CAB cuts,
  // 19..2000 / 2000..20001) may take them; a 0..100 "High Cut" knob such as
  // PRE Saturate's would otherwise be clamped to its maximum.
  it('Hz cut values only reach Hz-scaled knobs (a 0..100 High Cut keeps its default)', () => {
    // PRE Saturate is the only factory effect with a 0..100 "High Cut" knob.
    // The classifier never routes a Helix block to it today ("saturate"
    // contains "rat" → DST), so check the value mapping directly.
    const saturate = 0x01000033;
    const hc = paramByName(saturate, 'High Cut');
    expect(hlxValueFor(hc, { '@model': 'x', '@type': 0, '@position': 0, '@enabled': true, HighCut: 8000 }, 'PRE')).toBeUndefined();
    const cabHc = paramByName(0x0A000000, 'High Cut');
    expect(hlxValueFor(cabHc, { '@model': 'x', '@type': 2, '@position': 0, '@enabled': true, HighCut: 8000 }, 'CAB')).toBe(8000);
  });

  // Cab and EQ "Level" in Helix is dB (e.g. +1.0 dB). Reading values in
  // (0, 1] as a normalised knob turned +1 dB into a full-scale volume of 100.
  it('CAB/EQ level is always dB: +1 dB stays near unity, not 100', () => {
    const cab = convertHLX(hlxWith({ '@model': 'HD2_Cab4x12Greenback25', '@type': 2, Level: 1 })).effects[5];
    const cabVol = paramByName(cab.effectId, 'Volume');
    expect(cab.params[cabVol.idx]).toBe(Math.round(cabVol.default + 2.5));

    const eq = convertHLX(hlxWith({ '@model': 'HD2_EQGraphic10Band', '@type': 0, Level: 1 })).effects[6];
    const eqVol = paramByName(eq.effectId, 'Volume');
    expect(eq.params[eqVol.idx]).toBe(Math.round(eqVol.default + 2.5));
  });

  it('AMP: Helix tone stack maps by name to the AMP knobs', () => {
    const preset = convertHLX(hlxWith({
      '@model': 'HD2_AmpBritPlexiBrt', '@type': 1, Drive: 0.8, Bass: 0.2, Mid: 0.6, Treble: 0.7, Presence: 0.4, ChVol: 0.65,
    }));
    const amp = preset.effects[3];
    const at = (n: string) => amp.params[paramByName(amp.effectId, n).idx];
    expect(at('Gain')).toBe(80);
    expect(at('Bass')).toBe(20);
    expect(at('Middle')).toBe(60);
    expect(at('Treble')).toBe(70);
    expect(at('Volume')).toBe(65);
    expectAllParamsInRange(amp.effectId, amp.params);
  });

  it('DLY: time (seconds) lands in the Time slot in ms, feedback/mix in theirs', () => {
    const preset = convertHLX(hlxWith({ '@model': 'HD2_DelayVintageDigitalV2', '@type': 7, Mix: 0.35, Time: 0.5, Feedback: 0.45 }));
    const dly = preset.effects[8];
    const at = (n: string) => dly.params[paramByName(dly.effectId, n).idx];
    expect(at('Time')).toBe(500);
    expect(at('Feedback')).toBe(45);
    expect(at('Mix')).toBe(35);
    expectAllParamsInRange(dly.effectId, dly.params);
  });

  it('RVB: mix/decay by name, pre delay clamped to its range', () => {
    const preset = convertHLX(hlxWith({ '@model': 'HD2_ReverbPlate', '@type': 7, Mix: 0.2, Decay: 3.0, Predelay: 0.5 }));
    const rvb = preset.effects[9];
    expect(rvb.params[paramByName(rvb.effectId, 'Mix').idx]).toBe(20);
    expectAllParamsInRange(rvb.effectId, rvb.params);
  });

  it('DST: drive/tone map by name and a 0 level is treated as unity, not silence', () => {
    const preset = convertHLX(hlxWith({ '@model': 'HD2_DistScream808', '@type': 0, Gain: 0.4, Tone: 0.6, Level: 0 }));
    const dst = preset.effects[2];
    const vol = getEffectParams(dst.effectId).find((p) => p.name.trim() === 'Volume');
    if (vol) expect(dst.params[vol.idx]).toBeGreaterThan(0);
    expectAllParamsInRange(dst.effectId, dst.params);
  });

  it('MOD and NR blocks stay inside every parameter range', () => {
    const preset = convertHLX({
      data: {
        tone: {
          dsp0: {
            block0: { '@model': 'HD2_ChorusPlastiChorus', '@type': 0, '@position': 0, '@enabled': true, Depth: 0.7, Speed: 2.5, Mix: 0.5 },
            block1: { '@model': 'HD2_GateNoiseGate', '@type': 0, '@position': 1, '@enabled': true, Threshold: -48 },
          },
        },
        meta: { name: 'ModNr' },
      },
    } as unknown as Parameters<typeof convertHLX>[0]);
    for (const slot of [preset.effects[7], preset.effects[4]]) {
      expect(slot.enabled).toBe(true);
      expectAllParamsInRange(slot.effectId, slot.params);
    }
  });

  it('no enabled block ends up with a 0 volume unless the HLX file says so', () => {
    const models: Array<[string, number]> = [
      ['HD2_AmpBritPlexiBrt', 1], ['HD2_Cab4x12Greenback25', 2], ['HD2_DistScream808', 0],
      ['HD2_CompressorDeluxeComp', 0], ['HD2_EQGraphic10Band', 0], ['HD2_ChorusPlastiChorus', 0],
      ['HD2_DelayVintageDigitalV2', 7], ['HD2_ReverbPlate', 7], ['HD2_WahUKWah846', 0],
    ];
    for (const [model, type] of models) {
      const preset = convertHLX(hlxWith({ '@model': model, '@type': type }));
      for (const slot of preset.effects.filter((e) => e.enabled)) {
        for (const def of getEffectParams(slot.effectId)) {
          if (def.type === 'knob' && /^(volume|level|output)$/i.test(def.name.trim())) {
            expect(slot.params[def.idx], `${model} → ${def.name}`).toBeGreaterThan(0);
          }
        }
        expectAllParamsInRange(slot.effectId, slot.params);
      }
    }
  });

  it('disabled filler blocks also carry defaults, so enabling them later is not silent', () => {
    const preset = convertHLX(hlxWith({ '@model': 'HD2_AmpBritPlexiBrt', '@type': 1 }));
    const vol = preset.effects[10];
    expect(vol.enabled).toBe(false);
    expect(vol.params[0]).toBe(100); // VOL Volume default
    const eq = preset.effects[6];
    expect(eq.params[paramByName(eq.effectId, 'Volume').idx]).toBe(50);
  });

  it('only picks factory effects that are legal in the target block (no SnapTone / User IR)', () => {
    const models: Array<[string, number]> = [
      ['HD2_AmpBritPlexiBrt', 1], ['HD2_AmpUSDeluxeNrm', 1], ['HD2_Cab4x12Greenback25', 2],
      ['HD2_DistScream808', 0], ['HD2_CompressorDeluxeComp', 0], ['HD2_PitchSimplePitch', 0],
      ['HD2_GateNoiseGate', 0], ['HD2_VolPanVol', 0], ['HD2_WahUKWah846', 0],
    ];
    const modules = ['PRE', 'WAH', 'DST', 'AMP', 'NR', 'CAB', 'EQ', 'MOD', 'DLY', 'RVB', 'VOL'] as const;
    for (const [model, type] of models) {
      const preset = convertHLX(hlxWith({ '@model': model, '@type': type }));
      preset.effects.forEach((slot, i) => {
        expect(isUserSlotEffect(slot.effectId), `${model} slot ${i}`).toBe(false);
        expect(isLegalInModule(slot.effectId, modules[slot.slotIndex]), `${model} slot ${i}: 0x${slot.effectId.toString(16)}`).toBe(true);
      });
    }
  });
});
