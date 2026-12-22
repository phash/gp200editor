'use client';
import { useState } from 'react';
import { useTranslations } from 'next-intl';
import type { EffectSlot as EffectSlotType } from '@/core/types';
import { getEffectName, getSlotModule, getSelectableEffectsByModule, MODULE_COLORS } from '@/core/effectNames';
import { EFFECT_DESCRIPTIONS } from '@/core/effectDescriptions';
import { EffectParams } from '@/components/EffectParams';

interface EffectSlotProps {
  slot: EffectSlotType;
  index: number;
  onToggle: (index: number) => void;
  onChangeEffect: (blockIndex: number, effectId: number) => void;
  onParamChange: (blockIndex: number, paramIdx: number, value: number) => void;
  onDragStart: (index: number) => void;
  onDragOver: (e: React.DragEvent, index: number) => void;
  onDrop: (index: number) => void;
  isDragOver: boolean;
  onMoveUp: (index: number) => void;
  onMoveDown: (index: number) => void;
  canMoveUp: boolean;
  canMoveDown: boolean;
}

export function EffectSlot({ slot, index, onToggle, onChangeEffect, onParamChange, onDragStart, onDragOver, onDrop, isDragOver, onMoveUp, onMoveDown, canMoveUp, canMoveDown }: EffectSlotProps) {
  const t = useTranslations('editor');
  const [expanded, setExpanded] = useState(false);
  const effectName = getEffectName(slot.effectId);
  // The block decides the module (badge, colour, effect list), not the
  // effect id: e.g. Penesas or a boost can sit in PRE or DST.
  const moduleName = getSlotModule(slot.slotIndex);
  const colors = MODULE_COLORS[moduleName] ?? MODULE_COLORS.VOL;
  const effects = getSelectableEffectsByModule(moduleName);

  return (
    <div
      draggable
      onDragStart={() => onDragStart(index)}
      onDragOver={(e) => onDragOver(e, index)}
      onDrop={() => onDrop(index)}
      className="slot-enter rounded overflow-hidden transition-all duration-200 active:cursor-grabbing"
      style={{
        animationDelay: `${index * 40}ms`,
        background: 'var(--bg-surface)',
        border: `1px solid ${isDragOver ? 'var(--accent-bone)' : 'var(--border-subtle)'}`,
        opacity: isDragOver ? 0.7 : 1,
      }}
      data-testid={`effect-slot-${index}`}
    >
      {/* Header row */}
      <div
        className="flex items-center justify-between gap-3 pr-4 cursor-pointer select-none"
        onClick={() => setExpanded(!expanded)}
        role="button"
        tabIndex={0}
        onKeyDown={(e) => {
          if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); setExpanded(!expanded); }
          else if (e.key === 'ArrowUp' && canMoveUp) { e.preventDefault(); onMoveUp(index); }
          else if (e.key === 'ArrowDown' && canMoveDown) { e.preventDefault(); onMoveDown(index); }
        }}
        aria-expanded={expanded}
        aria-keyshortcuts="ArrowUp ArrowDown"
        aria-label={`${effectName} ${t('parameters')}`}
        data-testid={`effect-slot-header-${index}`}
      >
        <div className="flex items-center gap-3 min-w-0 self-stretch">
          {/* Module badge — a slab of the pedal's enamel */}
          <span className="w-14 sm:w-[74px] min-h-[52px] self-stretch grid place-items-center flex-shrink-0 font-bold"
            style={{ color: colors.ink, background: colors.paint }}>
            {moduleName}
          </span>

          {/* Drag handle */}
          <span className="cursor-grab flex-shrink-0 text-sm leading-none"
            style={{ color: 'var(--text-muted)' }}
            aria-hidden="true"
            onMouseDown={(e) => e.stopPropagation()}>
            &#x2630;
          </span>

          {/* Effect selector */}
          <select
            value={slot.effectId}
            onChange={(e) => onChangeEffect(index, Number(e.target.value))}
            onClick={(e) => e.stopPropagation()}
            aria-label={`${moduleName} ${index + 1}`}
            data-testid={`effect-select-${index}`}
            className="text-lg font-semibold bg-transparent border-none cursor-pointer truncate min-w-0 focus:outline-none rounded"
            style={{ color: 'var(--text-primary)' }}
          >
            {effects.map((eff) => (
              <option key={eff.effectId} value={eff.effectId}>
                {eff.name}
              </option>
            ))}
            {!effects.some(e => e.effectId === slot.effectId) && (
              <option value={slot.effectId}>{effectName}</option>
            )}
          </select>

          {/* Description subtitle */}
          {EFFECT_DESCRIPTIONS[effectName] && (
            <span className="text-sm truncate max-w-[200px] hidden sm:inline"
              style={{ color: 'var(--text-secondary)' }}
              title={EFFECT_DESCRIPTIONS[effectName]}>
              {EFFECT_DESCRIPTIONS[effectName]}
            </span>
          )}

          {/* Expand arrow */}
          <span className="text-xs transition-transform duration-200"
            style={{
              color: 'var(--text-muted)',
              transform: expanded ? 'rotate(180deg)' : 'rotate(0deg)',
            }}
            aria-hidden="true">
            &#x25BE;
          </span>
        </div>

        <button
          onClick={(e) => { e.stopPropagation(); onToggle(index); }}
          aria-pressed={slot.enabled}
          aria-label={`${effectName} ${slot.enabled ? t('effectEnabled') : t('effectDisabled')}`}
          data-testid={`effect-slot-toggle-${index}`}
          className="flex items-center gap-2.5 py-1.5 pl-2 rounded text-sm font-semibold flex-shrink-0"
          style={{ color: slot.enabled ? 'var(--text-primary)' : 'var(--text-muted)' }}
        >
          <span className="led" data-on={slot.enabled} aria-hidden="true" />
          <span className="min-w-[2rem] text-left">{slot.enabled ? t('effectOn') : t('effectOff')}</span>
        </button>
      </div>

      {/* Expanded params — stop drag so sliders work */}
      {expanded && (
        <div className="px-4 py-4" draggable onDragStart={(e) => { e.preventDefault(); e.stopPropagation(); }}>
          <EffectParams
            effectId={slot.effectId}
            params={slot.params}
            onParamChange={(paramIdx, value) => onParamChange(index, paramIdx, value)}
            slotIndex={index}
          />
        </div>
      )}
    </div>
  );
}
