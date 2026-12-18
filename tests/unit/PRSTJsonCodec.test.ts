import { describe, it, expect } from 'vitest';
import type { GP200Preset } from '@/core/types';
import {
  PresetJsonSchema,
  PRESET_JSON_SCHEMA_VERSION,
  buildSignalChain,
  pickHighlights,
  generateSummary,
  encodeToJson,
  decodeFromJson,
} from '@/core/PRSTJsonCodec';
import { PRSTDecoder } from '@/core/PRSTDecoder';
import fs from 'node:fs';
import path from 'node:path';

function makeEmptyPreset(): GP200Preset {
  return {
    version: '1',
    patchName: 'Test',
    author: undefined,
    effects: Array.from({ length: 11 }, (_, slotIndex) => ({
      slotIndex,
      enabled: false,
      effectId: 0,
      params: Array(15).fill(0),
    })),
    checksum: 0,
    fxLoopSend: 4,
    fxLoopReturn: 4,
  };
}

describe('PresetJsonSchema', () => {
  it('exposes schema version 1', () => {
    expect(PRESET_JSON_SCHEMA_VERSION).toBe(1);
  });

  it('accepts a minimal valid document', () => {
    const doc = {
      schemaVersion: 1,
      name: 'Test',
      author: null,
      description: null,
      sourceUrl: null,
      sourceLabel: null,
      summary: 'Valeton GP-200 preset Test.',
      signalChain: [],
      highlights: { amp: null, cab: null, drive: null },
      raw: {
        patchName: 'Test',
        author: null,
        effects: [],
        fileSize: 1224,
        checksum: '0x0000',
      },
      urls: {
        download: '/api/share/abc/download',
        openInEditor: '/en/editor?share=abc',
        html: '/en/share/abc',
      },
    };
    const result = PresetJsonSchema.safeParse(doc);
    expect(result.success).toBe(true);
  });

  it('rejects schemaVersion 2', () => {
    const doc = { schemaVersion: 2 };
    const result = PresetJsonSchema.safeParse(doc);
    expect(result.success).toBe(false);
  });
});

describe('buildSignalChain', () => {
  it('returns all 11 slots in ascending order', () => {
    const chain = buildSignalChain(makeEmptyPreset());
    expect(chain).toHaveLength(11);
    expect(chain.map((e) => e.slot)).toEqual([0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10]);
  });

  it('maps effectId 0 to COMP with module PRE', () => {
    const chain = buildSignalChain(makeEmptyPreset());
    expect(chain[0].valetonName).toBe('COMP');
    expect(chain[0].module).toBe('PRE');
  });

  it('resolves real name via EFFECT_DESCRIPTIONS', () => {
    const chain = buildSignalChain(makeEmptyPreset());
    // COMP maps to Ross Compressor (with trademark symbol)
    expect(chain[0].realName).toContain('Ross');
  });

  it('uses placeholder name for unknown effectId', () => {
    const preset = makeEmptyPreset();
    preset.effects[0] = { slotIndex: 0, enabled: true, effectId: 999999, params: Array(15).fill(0) };
    const chain = buildSignalChain(preset);
    expect(chain[0].valetonName).toBe('Unknown #999999');
    expect(chain[0].realName).toBeNull();
    expect(chain[0].module).toBe('UNKNOWN');
  });

  it('reflects enabled state as active', () => {
    const preset = makeEmptyPreset();
    preset.effects[0].enabled = true;
    const chain = buildSignalChain(preset);
    expect(chain[0].active).toBe(true);
    expect(chain[1].active).toBe(false);
  });
});

describe('buildSignalChain — module comes from the block (slotIndex)', () => {
  it('reports OD 9 in the DST block as DST and picks it as the drive highlight', () => {
    const preset = makeEmptyPreset();
    preset.effects[2] = { slotIndex: 2, enabled: true, effectId: 0x03000001, params: Array(15).fill(0) };
    const chain = buildSignalChain(preset);
    expect(chain[2].module).toBe('DST');
    expect(chain[2].category).toBe('Overdrive / Distortion');
    expect(pickHighlights(chain).drive).toEqual({ valetonName: 'OD 9', realName: expect.stringContaining('TS9') });
    expect(generateSummary(chain, 'Test')).toContain('TS9');
  });

  it('reports OD 9 in the PRE block as PRE (not a drive highlight)', () => {
    const preset = makeEmptyPreset();
    preset.effects[0] = { slotIndex: 0, enabled: true, effectId: 0x03000001, params: Array(15).fill(0) };
    const chain = buildSignalChain(preset);
    expect(chain[0].module).toBe('PRE');
    expect(pickHighlights(chain).drive).toBeNull();
  });
});

describe('pickHighlights', () => {
  it('returns null for every role when no slot is active', () => {
    const highlights = pickHighlights(buildSignalChain(makeEmptyPreset()));
    expect(highlights).toEqual({ amp: null, cab: null, drive: null });
  });
});

describe('generateSummary', () => {
  it('is deterministic — same input, same output', () => {
    const chain = buildSignalChain(makeEmptyPreset());
    const a = generateSummary(chain, 'Test');
    const b = generateSummary(chain, 'Test');
    expect(a).toBe(b);
  });

  it('falls back when no relevant modules are active', () => {
    const chain = buildSignalChain(makeEmptyPreset());
    expect(generateSummary(chain, 'Test')).toContain('Valeton GP-200 preset');
    expect(generateSummary(chain, 'Test')).toContain('Test');
  });
});

describe('encodeToJson', () => {
  const preset = makeEmptyPreset();
  preset.patchName = 'Brit Crunch';
  preset.author = 'Galtone';
  // Pick any known AMP effect id from EFFECT_MAP; adjust if needed.
  preset.effects[2] = { slotIndex: 2, enabled: true, effectId: 1028, params: Array(15).fill(0.5) };
  preset.checksum = 0x7a3f;

  const json = encodeToJson(preset, {
    shareToken: 'abc123',
    locale: 'en',
    sourceUrl: 'https://example.com/foo.prst',
    sourceLabel: 'example.com',
    description: 'Classic British crunch.',
  });

  it('sets schema version', () => {
    expect(json.schemaVersion).toBe(1);
  });

  it('copies metadata verbatim', () => {
    expect(json.name).toBe('Brit Crunch');
    expect(json.author).toBe('Galtone');
    expect(json.description).toBe('Classic British crunch.');
    expect(json.sourceUrl).toBe('https://example.com/foo.prst');
    expect(json.sourceLabel).toBe('example.com');
  });

  it('builds signalChain with 11 entries', () => {
    expect(json.signalChain).toHaveLength(11);
  });

  it('formats checksum as hex string', () => {
    expect(json.raw.checksum).toBe('0x7a3f');
  });

  it('fileSize defaults to 1224 (user preset size)', () => {
    expect(json.raw.fileSize).toBe(1224);
  });

  it('builds unprefixed urls for the default locale', () => {
    // English is served unprefixed; /en/... only redirects there.
    expect(json.urls.download).toBe('/api/share/abc123/download');
    expect(json.urls.openInEditor).toBe('/editor?share=abc123');
    expect(json.urls.html).toBe('/share/abc123');
  });

  it('builds prefixed urls for other locales', () => {
    const de = encodeToJson(preset, {
      shareToken: 'abc123',
      locale: 'de',
      sourceUrl: null,
      sourceLabel: null,
      description: null,
    });
    expect(de.urls.openInEditor).toBe('/de/editor?share=abc123');
    expect(de.urls.html).toBe('/de/share/abc123');
  });

  it('passes Zod validation end to end', () => {
    expect(PresetJsonSchema.safeParse(json).success).toBe(true);
  });

  it('translates enabled to active in raw.effects', () => {
    expect(json.raw.effects[2].active).toBe(true);
    expect(json.raw.effects[0].active).toBe(false);
  });
});

describe('decodeFromJson round-trip', () => {
  const fixtures = [
    "63-B American Idiot.prst",
    "63-C claude1.prst",
    "63-D It's GP-200.prst",
  ];

  for (const file of fixtures) {
    it(`round-trips ${file}`, () => {
      const bytes = fs.readFileSync(path.join(process.cwd(), 'prst', file));
      const original = new PRSTDecoder(bytes).decode();
      const json = encodeToJson(original, {
        shareToken: 'tok',
        locale: 'en',
        sourceUrl: null,
        sourceLabel: null,
        description: null,
      });
      const restored = decodeFromJson(json);

      expect(restored.patchName).toBe(original.patchName);
      expect(restored.author).toBe(original.author);
      expect(restored.effects).toHaveLength(11);
      for (let i = 0; i < 11; i++) {
        expect(restored.effects[i].slotIndex).toBe(original.effects[i].slotIndex);
        expect(restored.effects[i].enabled).toBe(original.effects[i].enabled);
        expect(restored.effects[i].effectId).toBe(original.effects[i].effectId);
        expect(restored.effects[i].params).toEqual(original.effects[i].params);
      }
      expect(restored.checksum).toBe(original.checksum);
    });
  }
});
