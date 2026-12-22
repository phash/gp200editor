'use client';
import { useTranslations } from 'next-intl';
import type { EffectSlot as EffectSlotType } from '@/core/types';
import { getEffectName, getSlotModule, getSelectableEffectsByModule, MODULE_COLORS } from '@/core/effectNames';
import { EFFECT_DESCRIPTIONS } from '@/core/effectDescriptions';
import { EffectParams } from '@/components/EffectParams';
import { PedalWear } from '@/components/PedalWear';

interface EffectSlotCardProps {
  slot: EffectSlotType;
  index: number;
  onToggle: (index: number) => void;
  onChangeEffect: (blockIndex: number, effectId: number) => void;
  onParamChange: (blockIndex: number, paramIdx: number, value: number) => void;
  onDragStart: (index: number) => void;
  onDragOver: (e: React.DragEvent, index: number) => void;
  onDrop: (index: number) => void;
  isDragOver: boolean;
}

/** Enclosure per module; everything else is a standard stompbox. */
const SHAPES: Record<string, 'amp' | 'cab' | 'wah' | 'eq' | undefined> = { AMP: 'amp', CAB: 'cab', WAH: 'wah', EQ: 'eq' };
const SCREWS = ['tl', 'tr', 'bl', 'br'];

export function EffectSlotCard({ slot, index, onToggle, onChangeEffect, onParamChange, onDragStart, onDragOver, onDrop, isDragOver }: EffectSlotCardProps) {
  const t = useTranslations('editor');
  const effectName = getEffectName(slot.effectId);
  // The block decides the module (badge, colour, effect list), not the
  // effect id: e.g. Penesas or a boost can sit in PRE or DST.
  const moduleName = getSlotModule(slot.slotIndex);
  const colors = MODULE_COLORS[moduleName] ?? MODULE_COLORS.VOL;
  const effects = getSelectableEffectsByModule(moduleName);
  const shape: 'amp' | 'cab' | 'wah' | 'eq' | 'box' = SHAPES[moduleName] ?? 'box';
  const isCabinet = shape === 'amp' || shape === 'cab';
  const description = EFFECT_DESCRIPTIONS[effectName];

  const nameplate = (
    <div className="pedal-name">
      <div className="pedal-select">
        <select
          value={slot.effectId}
          onChange={(e) => onChangeEffect(index, Number(e.target.value))}
          aria-label={`${moduleName} ${index + 1}`}
          data-testid={`effect-select-${index}`}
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
        <span aria-hidden="true">▾</span>
      </div>
      {description && <p title={description}>{description}</p>}
    </div>
  );

  // Not draggable, so turning a knob never picks up the pedal
  const params = (
    <div className="pedal-params" draggable onDragStart={(e) => { e.preventDefault(); e.stopPropagation(); }}>
      <EffectParams
        effectId={slot.effectId}
        params={slot.params}
        onParamChange={(paramIdx, value) => onParamChange(index, paramIdx, value)}
        layout={shape === 'eq' ? 'eq' : 'default'}
        slotIndex={index}
      />
    </div>
  );

  const toggle = (
    <button
      type="button"
      onClick={(e) => { e.stopPropagation(); onToggle(index); }}
      aria-pressed={slot.enabled}
      aria-label={`${effectName} ${slot.enabled ? t('effectEnabled') : t('effectDisabled')}`}
      data-testid={`effect-slot-toggle-${index}`}
      className={isCabinet ? 'rocker' : 'stomp'}
    />
  );

  const footswitch = (
    <div className="pedal-foot">
      <span className="led" data-on={slot.enabled} aria-hidden="true" />
      {toggle}
    </div>
  );

  return (
    <div
      draggable
      onDragStart={() => onDragStart(index)}
      onDragOver={(e) => onDragOver(e, index)}
      onDrop={() => onDrop(index)}
      className={`pedal pedal-${shape}`}
      // Amp and cab wear black tolex instead of enamel (see pedals.css)
      style={isCabinet ? undefined : { '--paint': colors.paint, '--pedal-ink': colors.ink } as React.CSSProperties}
      data-on={slot.enabled}
      data-drag-over={isDragOver}
      data-pedal
      data-testid={`effect-slot-${index}`}
    >
      {!isCabinet && (
        <>
          <PedalWear seed={slot.slotIndex} />
          {SCREWS.map((pos) => <span key={pos} className={`screw screw-${pos}`} aria-hidden="true" />)}
        </>
      )}
      <span className="jack jack-in" aria-hidden="true" />
      <span className="jack jack-out" aria-hidden="true" />
      <span className="pedal-module">{moduleName}</span>

      {shape === 'amp' && (
        <>
          <span className="amp-handle" aria-hidden="true" />
          <div className="amp-grille">
            {nameplate}
            <span className="jewel" data-on={slot.enabled} aria-hidden="true" />
          </div>
          <div className="amp-plate">{params}{toggle}</div>
        </>
      )}
      {shape === 'cab' && (
        <>
          {nameplate}
          <div className="cab-grille" aria-hidden="true" />
          <div className="cab-controls">{params}{toggle}</div>
        </>
      )}
      {shape === 'wah' && (
        <>
          {nameplate}
          <div className="treadle" aria-hidden="true" />
          {params}
          {footswitch}
        </>
      )}
      {shape === 'eq' && <>{nameplate}{params}{footswitch}</>}
      {shape === 'box' && <>{params}{nameplate}{footswitch}</>}
    </div>
  );
}
