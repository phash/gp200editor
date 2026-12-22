'use client';
import { Knob } from '@/components/Knob';
import { getEffectParams, type EffectParam } from '@/core/effectParams';
import { getEffectName } from '@/core/effectNames';
import { EFFECT_DESCRIPTIONS } from '@/core/effectDescriptions';
import type { GP200Preset } from '@/core/types';

interface AmpHeadPanelProps {
  preset: GP200Preset;
  onParamChange: (blockIndex: number, paramIndex: number, value: number) => void;
}

export function AmpHeadPanel({ preset, onParamChange }: AmpHeadPanelProps) {
  // Find the AMP effect (module high byte 0x07 or 0x08) and its block index
  const ampBlockIndex = preset.effects.findIndex(e => {
    const mod = (e.effectId >>> 24) & 0xFF;
    return mod === 0x07 || mod === 0x08;
  });
  if (ampBlockIndex === -1) return null;
  const ampEffect = preset.effects[ampBlockIndex];

  const paramDefs = getEffectParams(ampEffect.effectId);
  const ampName = getEffectName(ampEffect.effectId) ?? 'AMP';

  // Param order varies by amp model, so use the actual defs (first 6 knobs)
  const knobParams = paramDefs
    .filter((p): p is Extract<EffectParam, { type: 'knob' }> => p.type === 'knob')
    .slice(0, 6);
  const description = EFFECT_DESCRIPTIONS[ampName];

  return (
    <div className="mb-4 rounded-xl p-4" style={{ border: '1px solid var(--border-subtle)', background: 'var(--bg-surface)' }}>
      <div className="flex items-baseline gap-3 flex-wrap">
        <span className="font-stencil text-2xl" style={{ color: 'var(--accent-bone)' }}>{ampName}</span>
        {description && <span className="text-sm" style={{ color: 'var(--text-secondary)' }}>{description}</span>}
        {!ampEffect.enabled && <span className="text-sm" style={{ color: 'var(--text-muted)' }}>(bypass)</span>}
      </div>
      <div className="amp-plate">
        <div className="params flex-1">
          {knobParams.map((p) => (
            <Knob
              key={p.idx}
              id={`amp-head-param-${p.idx}`}
              label={p.name}
              min={p.min}
              max={p.max}
              step={p.step}
              value={ampEffect.params[p.idx] ?? 0}
              onChange={(v) => onParamChange(ampEffect.slotIndex, p.idx, v)}
            />
          ))}
        </div>
      </div>
    </div>
  );
}
