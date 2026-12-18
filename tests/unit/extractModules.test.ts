import { describe, it, expect } from 'vitest';
import { extractModules, extractEffects } from '@/core/extractModules';
import type { GP200Preset } from '@/core/types';

const PARAMS = Array(15).fill(0);

function makePreset(slots: { enabled: boolean; effectId: number }[]): GP200Preset {
  const effects = Array.from({ length: 11 }, (_, i) => ({
    slotIndex: i,
    enabled: slots[i]?.enabled ?? false,
    effectId: slots[i]?.effectId ?? 0,
    params: PARAMS,
  }));
  return { version: '1', patchName: 'Test', effects, checksum: 0, fxLoopSend: 4, fxLoopReturn: 4 };
}

/** Build a preset with effects placed in their real blocks (key = slotIndex). */
function makePresetAt(blocks: Record<number, { enabled: boolean; effectId: number }>): GP200Preset {
  const preset = makePreset([]);
  preset.effects = preset.effects.map((s) => (blocks[s.slotIndex] ? { ...s, ...blocks[s.slotIndex] } : s));
  return preset;
}

describe('extractModules', () => {
  it('returns unique module names for active effects', () => {
    const preset = makePresetAt({
      2: { enabled: true, effectId: 0x03000000 },   // DST (Green OD)
      3: { enabled: true, effectId: 0x07000001 },   // AMP (Tweedy)
      8: { enabled: false, effectId: 0x0B000000 },  // DLY (inactive)
      9: { enabled: true, effectId: 0x0C000000 },   // RVB (Room)
    });
    expect(extractModules(preset)).toEqual(['DST', 'AMP', 'RVB']);
  });

  it('returns empty array for no active effects', () => {
    const preset = makePreset([
      { enabled: false, effectId: 0x03000000 },
    ]);
    expect(extractModules(preset)).toEqual([]);
  });

  it('excludes slots with an unknown effect id', () => {
    const preset = makePresetAt({
      2: { enabled: true, effectId: 0xFFFFFFFF },   // Unknown
      3: { enabled: true, effectId: 0x07000001 },   // AMP
    });
    expect(extractModules(preset)).toEqual(['AMP']);
  });

  it('handles all module types', () => {
    const preset = makePresetAt({
      0: { enabled: true, effectId: 0 },             // PRE (COMP)
      1: { enabled: true, effectId: 0x05000001 },    // WAH (V-Wah)
      2: { enabled: true, effectId: 0x03000000 },    // DST
      3: { enabled: true, effectId: 0x07000001 },    // AMP (Tweedy)
      4: { enabled: true, effectId: 27 },            // NR (Gate 1)
      5: { enabled: true, effectId: 0x0A000000 },    // CAB
      6: { enabled: true, effectId: 0x01000035 },    // EQ (Guitar EQ 1)
      7: { enabled: true, effectId: 0x04000000 },    // MOD
      8: { enabled: true, effectId: 0x0B000000 },    // DLY
      9: { enabled: true, effectId: 0x0C000000 },    // RVB
      10: { enabled: true, effectId: 0x06000003 },   // VOL
    });
    expect(extractModules(preset)).toEqual(['PRE', 'WAH', 'DST', 'AMP', 'NR', 'CAB', 'EQ', 'MOD', 'DLY', 'RVB', 'VOL']);
  });
});

describe('extractModules — module comes from the block (slotIndex)', () => {
  it('tags Penesas in the DST block as DST, not PRE', () => {
    const preset = makePreset([
      { enabled: false, effectId: 0 },
      { enabled: false, effectId: 0x05000001 },
      { enabled: true, effectId: 0x03000014 },   // Penesas in DST
    ]);
    expect(extractModules(preset)).toEqual(['DST']);
  });

  it('tags OD 9 in the PRE block as PRE', () => {
    const preset = makePreset([{ enabled: true, effectId: 0x03000001 }]);
    expect(extractModules(preset)).toEqual(['PRE']);
  });

  it('tags Hammy in the WAH block as WAH and Auto Swell in NR as NR', () => {
    const preset = makePreset([
      { enabled: false, effectId: 0 },
      { enabled: true, effectId: 0x01000049 },   // Hammy in WAH
      { enabled: false, effectId: 0x03000000 },
      { enabled: false, effectId: 0x07000001 },
      { enabled: true, effectId: 0x0400002D },   // Auto Swell in NR
    ]);
    expect(extractModules(preset)).toEqual(['WAH', 'NR']);
  });

  it('uses slotIndex, not array position, after a reorder', () => {
    const preset = makePreset([]);
    // DST block (slotIndex 2) moved to the front of the array
    const dst = { ...preset.effects[2], enabled: true, effectId: 0x0000000A }; // AC Boost
    preset.effects = [dst, ...preset.effects.filter((s) => s.slotIndex !== 2)];
    expect(extractModules(preset)).toEqual(['DST']);
  });
});

describe('extractEffects', () => {
  it('returns unique effect names for active effects', () => {
    const preset = makePreset([
      { enabled: true, effectId: 0x03000000 },   // Green OD
      { enabled: true, effectId: 0x07000001 },   // Tweedy
      { enabled: false, effectId: 0x0B000000 },  // Pure (inactive)
    ]);
    const effects = extractEffects(preset);
    expect(effects).toContain('Green OD');
    expect(effects).toContain('Tweedy');
    expect(effects).not.toContain('Pure'); // inactive
  });

  it('returns empty array for no active effects', () => {
    const preset = makePreset([]);
    expect(extractEffects(preset)).toEqual([]);
  });

  it('excludes Unknown effects', () => {
    const preset = makePreset([
      { enabled: true, effectId: 0xFFFFFFFF },
      { enabled: true, effectId: 0x03000000 },
    ]);
    const effects = extractEffects(preset);
    expect(effects).not.toContain('Unknown');
    expect(effects).toContain('Green OD');
  });

  it('deduplicates effects with same name', () => {
    const preset = makePreset([
      { enabled: true, effectId: 0x03000000 },   // Green OD
      { enabled: true, effectId: 0x03000000 },   // Green OD again
    ]);
    const effects = extractEffects(preset);
    expect(effects.filter(e => e === 'Green OD')).toHaveLength(1);
  });
});
