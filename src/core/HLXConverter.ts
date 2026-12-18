/**
 * HLX → GP200Preset Converter (Experimental)
 *
 * Converts Line6 HX Stomp .hlx presets (JSON) to GP-200 .prst format.
 * Best-effort mapping — different devices, different effects, approximate results.
 */

import type { GP200Preset, EffectSlot } from './types';
import { EFFECT_MAP, SLOT_MODULES, getSelectableEffectsByModule } from './effectNames';
import { getEffectParams, type EffectParam } from './effectParams';
import { defaultParamsFor, clampToParam } from './effectDefaults';
import { isUserSlotEffect, type GP200Module } from './effectModules';

// ── Default effect per GP-200 module (used when no better match found) ─
const MODULE_DEFAULTS: Record<string, number> = {
  PRE: 0,           // COMP
  WAH: 0x05000001,  // V-Wah
  DST: 0x03000000,  // Green OD
  AMP: 0x07000001,  // Tweedy
  NR:  27,          // Gate 1
  CAB: 0x0A000000,  // SUP ZEP
  EQ:  0x01000035,  // Guitar EQ 1
  MOD: 0x01000029,  // Detune
  DLY: 0x0B000000,  // Pure
  RVB: 0x0C000000,  // Room
  VOL: 0x06000003,  // Volume
};

// ── HLX model → GP-200 module classification ──────────────────────────
export interface HLXBlock {
  '@model': string;
  '@type': number;
  '@position': number;
  '@enabled': boolean;
  '@path'?: number;
  [key: string]: unknown;
}

function classifyHLXBlock(block: HLXBlock): GP200Module | null {
  const model = block['@model'] ?? '';
  const type = block['@type'];
  const m = model.toLowerCase();

  // Type-based classification (reliable)
  if (type === 1 || type === 3) return 'AMP';
  if (type === 2 || type === 4) return 'CAB';

  // Type 7: Delay or Reverb — distinguish by model name
  if (type === 7) {
    if (m.includes('delay') || m.includes('echo') || m.includes('dl4')) return 'DLY';
    return 'RVB';
  }

  // Type 0: Everything else — classify by model name keywords
  // Check dist/drive BEFORE comp (e.g. "CompulsiveDrive" contains "comp" but is a distortion)
  if (m.includes('dist') || m.includes('drive') || m.includes('boost') || m.includes('fuzz') || m.includes('scream') || m.includes('rat')) return 'DST';
  if (m.includes('compressor') || m.includes('squeeze') || m.includes('lacomp') || m.includes('redcomp') || /\bcomp\b/.test(m)) return 'PRE';
  if (m.includes('eq') || m.includes('graphic') || m.includes('parametric')) return 'EQ';
  if (m.includes('chorus') || m.includes('flanger') || m.includes('phaser') || m.includes('trem') || m.includes('vibe') || m.includes('vibrato') || m.includes('roto')) return 'MOD';
  if (m.includes('wah') || m.includes('filter') || m.includes('mutant')) return 'WAH';
  if (m.includes('pitch') || m.includes('octav') || m.includes('harmony') || m.includes('swell')) return 'PRE';
  if (m.includes('gate') || m.includes('noise')) return 'NR';
  if (m.includes('vol')) return 'VOL';

  // Fallback: put unknowns in MOD
  return 'MOD';
}

// ── Find closest GP-200 effect by module + keyword matching ────────────
function findBestEffect(module: GP200Module, hlxModel: string): number {
  const m = hlxModel.toLowerCase();
  // Every effect the editor offers in this module (firmware membership minus
  // hardware-unverified placements such as boosts in DST). Home-module
  // effects come first so an unmatched model (and a score tie) lands on the
  // module's own effects — Green OD / V-Wah, not a shared overdrive.
  // Never a SnapTone or User IR slot: they play the owner's own captures/IRs.
  const candidates = getSelectableEffectsByModule(module)
    .filter(({ effectId }) => !isUserSlotEffect(effectId))
    .map(({ effectId, name }) => ({ id: effectId, name: name.toLowerCase(), home: EFFECT_MAP[effectId].module === module }))
    .sort((a, b) => Number(b.home) - Number(a.home) || a.id - b.id);

  if (candidates.length === 0) return MODULE_DEFAULTS[module] ?? 0;

  // Try keyword matching
  const keywords = m.replace(/[^a-z0-9]/g, ' ').split(/\s+/).filter(k => k.length > 2);
  let bestScore = 0;
  let bestId = candidates[0].id;

  for (const c of candidates) {
    let score = 0;
    for (const kw of keywords) {
      if (c.name.includes(kw)) score += kw.length;
    }
    // Bonus for specific well-known mappings
    if (m.includes('plexi') && c.name.includes('uk')) score += 5;
    if (m.includes('marshall') && c.name.includes('uk')) score += 5;
    if (m.includes('fender') && (c.name.includes('dark') || c.name.includes('twin') || c.name.includes('tweedy'))) score += 5;
    if (m.includes('mesa') && c.name.includes('mess')) score += 5;
    if (m.includes('bogner') && c.name.includes('bog')) score += 5;
    if (m.includes('vox') && c.name.includes('match')) score += 5;
    if (m.includes('orange') && c.name.includes('knights')) score += 5;
    if (m.includes('ubersonic') && c.name.includes('dizz')) score += 5;
    if (m.includes('greenback') && c.name.includes('uk gr')) score += 5;
    if (m.includes('caliv30') && c.name.includes('mess')) score += 5;
    if (m.includes('analog') && c.name.includes('analog')) score += 5;
    if (m.includes('tape') && c.name.includes('tape')) score += 5;
    if (m.includes('plate') && c.name.includes('plate')) score += 5;
    if (m.includes('room') && c.name.includes('room')) score += 5;
    if (m.includes('hall') && c.name.includes('hall')) score += 5;
    if (m.includes('spring') && c.name.includes('spring')) score += 5;
    if (m.includes('shimmer') && c.name.includes('shimmer')) score += 5;
    if (m.includes('chorus') && c.name.includes('chorus')) score += 5;
    if (m.includes('flanger') && c.name.includes('jet')) score += 3;
    if (m.includes('phaser') && c.name.includes('phase')) score += 5;
    if (m.includes('tremolo') && c.name.includes('trem')) score += 5;

    if (score > bestScore) {
      bestScore = score;
      bestId = c.id;
    }
  }

  return bestId;
}

// ── HLX value → GP-200 parameter value ─────────────────────────────────
// Helix stores most knobs normalised 0..1, levels in dB, times in seconds and
// cut filters in Hz. Each GP-200 parameter is looked up by NAME on the chosen
// effect (its real slot comes from effectParams), so a value can never land in
// an unrelated slot. Unmapped parameters keep the effect's default.

function num(block: HLXBlock, ...keys: string[]): number | undefined {
  for (const k of keys) {
    const v = block[k];
    if (typeof v === 'number' && Number.isFinite(v)) return v;
  }
  return undefined;
}

/** 0..1 → 0..100 */
function unit(v: number | undefined): number | undefined {
  if (v === undefined) return undefined;
  return Math.max(0, Math.min(1, v)) * 100;
}

/** lo..hi → 0..100 */
function scaled(v: number | undefined, lo: number, hi: number): number | undefined {
  if (v === undefined) return undefined;
  return ((Math.max(lo, Math.min(hi, v)) - lo) / (hi - lo)) * 100;
}

/**
 * Helix output level → GP-200 volume knob, as dB around the GP-200 default as
 * unity (±20 dB spans the knob). For blocks whose Level may also be a
 * normalised knob (drives, comps, …) values in (0, 1] are read as that knob;
 * Cab and EQ levels are always dB, so +1.0 dB stays near unity there instead
 * of becoming full scale. Exactly 0 is ambiguous (0 dB = unity vs. a knob at
 * zero) — it is read as unity, because a silent block is the worse failure.
 */
function level(v: number | undefined, unity: number, alwaysDb: boolean): number | undefined {
  if (v === undefined) return undefined;
  if (!alwaysDb && v > 0 && v <= 1) return v * 100;
  return unity + v * 2.5;
}

/** Helix modules whose "Level" is always in dB. */
const DB_LEVEL_MODULES: ReadonlySet<GP200Module> = new Set<GP200Module>(['CAB', 'EQ']);

/** GP-200 cut knobs in Hz (CAB 19..2000 / 2000..20001); 0..100 cut knobs are not Hz. */
const isHzKnob = (def: EffectParam) => def.type === 'knob' && def.max >= 1000;

/** Seconds (Helix) or already-ms values → ms. */
function ms(v: number | undefined): number | undefined {
  if (v === undefined) return undefined;
  return v <= 10 ? v * 1000 : v;
}

/** Exported for tests only. */
export function hlxValueFor(def: EffectParam, block: HLXBlock, module: GP200Module): number | undefined {
  switch (def.name.trim().toLowerCase()) {
    case 'gain':
    case 'drive':
    case 'fuzz':
      return unit(num(block, 'Drive', 'Gain'));
    case 'sustain': {
      if (module !== 'PRE') return unit(num(block, 'Sustain', 'Drive', 'Gain'));
      // Compressor sustain: Helix sensitivity, else a lower threshold = more sustain.
      const threshold = num(block, 'Threshold');
      return unit(num(block, 'Sensitivity', 'Sustain'))
        ?? (threshold === undefined ? undefined : scaled(-threshold, 0, 60));
    }
    case 'tone':
      return unit(num(block, 'Tone'));
    case 'presence':
      return unit(num(block, 'Presence'));
    case 'bass':
      return unit(num(block, 'Bass'));
    case 'middle':
    case 'mid':
      return unit(num(block, 'Mid', 'Middle'));
    case 'treble':
      return unit(num(block, 'Treble'));
    case 'volume':
    case 'level':
    case 'output':
      return module === 'AMP'
        ? unit(num(block, 'ChVol', 'Master'))
        : level(num(block, 'Level', 'Volume'), def.default, DB_LEVEL_MODULES.has(module));
    case 'mix':
      return unit(num(block, 'Mix'));
    case 'feedback':
      return unit(num(block, 'Feedback'));
    case 'time':
      return ms(num(block, 'Time'));
    case 'pre delay':
      return ms(num(block, 'Predelay', 'PreDelay'));
    case 'decay':
      return scaled(num(block, 'Decay'), 0, 10);
    case 'depth':
      return unit(num(block, 'Depth'));
    case 'rate':
      return scaled(num(block, 'Rate', 'Speed'), 0, 10);
    case 'threshold':
      return module === 'NR'
        ? scaled(num(block, 'Threshold'), -96, 0)
        : scaled(num(block, 'Threshold'), -60, 0);
    case 'ratio':
      return scaled(num(block, 'Ratio'), 1, 20);
    case 'low cut':
      return isHzKnob(def) ? num(block, 'LowCut') : undefined;
    case 'high cut':
      return isHzKnob(def) ? num(block, 'HighCut') : undefined;
    default:
      return undefined;
  }
}

// ── Extract params from HLX block → 15 float32 array ──────────────────
function extractParams(block: HLXBlock, module: GP200Module, effectId: number): number[] {
  const params = defaultParamsFor(effectId);
  for (const def of getEffectParams(effectId)) {
    if (def.type !== 'knob' || def.idx < 0 || def.idx >= params.length) continue;
    const value = hlxValueFor(def, block, module);
    if (value === undefined || !Number.isFinite(value)) continue;
    params[def.idx] = clampToParam(def, Math.round(value));
  }
  return params;
}

// ── Main converter ─────────────────────────────────────────────────────
export interface HLXPreset {
  schema?: string;
  data?: {
    tone?: {
      dsp0?: Record<string, HLXBlock>;
      dsp1?: Record<string, HLXBlock>;
      global?: Record<string, unknown>;
      [key: string]: unknown;
    };
    meta?: {
      name?: string;
      author?: string;
      band?: string;
      song?: string;
    };
    [key: string]: unknown;
  };
  [key: string]: unknown;
}

export function convertHLX(hlx: HLXPreset): GP200Preset {
  const meta = hlx.data?.meta ?? {};
  const dsp0 = hlx.data?.tone?.dsp0 ?? {};

  // Extract blocks sorted by position
  const blocks: { key: string; block: HLXBlock }[] = [];
  for (const [key, value] of Object.entries(dsp0)) {
    if (key.startsWith('block') && value && typeof value === 'object' && '@model' in value) {
      blocks.push({ key, block: value as HLXBlock });
    }
  }
  blocks.sort((a, b) => (a.block['@position'] ?? 0) - (b.block['@position'] ?? 0));

  // Classify each block → GP-200 module
  const classified = blocks.map(({ block }) => ({
    block,
    module: classifyHLXBlock(block),
  })).filter(({ module }) => module !== null) as { block: HLXBlock; module: GP200Module }[];

  // Build 11 GP-200 effect slots — one per module, in fixed order
  const effects: EffectSlot[] = SLOT_MODULES.map((module, slotIndex) => {
    // Find first HLX block that maps to this module
    const match = classified.find(c => c.module === module);

    if (match) {
      const effectId = findBestEffect(module, match.block['@model']);
      const enabled = match.block['@enabled'] !== false;
      const params = extractParams(match.block, module, effectId);
      return { slotIndex, effectId, enabled, params };
    }

    // No match — default effect, disabled, but with its default parameters so
    // switching it on later is not silent.
    const effectId = MODULE_DEFAULTS[module] ?? 0;
    return {
      slotIndex,
      effectId,
      enabled: false,
      params: defaultParamsFor(effectId),
    };
  });

  // Build preset name (max 16 chars for GP-200)
  const rawName = meta.name ?? 'HLX Import';
  const patchName = rawName.slice(0, 16);
  const author = (meta.author ?? '').slice(0, 16) || undefined;

  return {
    version: '1',
    patchName,
    author,
    effects,
    checksum: 0,
    fxLoopSend: 4,
    fxLoopReturn: 4,
  };
}
