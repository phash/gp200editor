'use client';
import { useMemo } from 'react';
import { useTranslations } from 'next-intl';
import { Knob } from '@/components/Knob';
import { getEffectParams, type EffectParam } from '@/core/effectParams';

interface EffectParamsProps {
  effectId: number;
  params: number[];
  onParamChange: (idx: number, value: number) => void;
  layout?: 'default' | 'eq';
  slotIndex?: number;
}

type KnobParam = Extract<EffectParam, { type: 'knob' }>;

function SwitchControl({ param, value, onChange }: {
  param: Extract<EffectParam, { type: 'switch' }>;
  value: number;
  onChange: (value: number) => void;
}) {
  const isOn = value !== 0;
  return (
    <div className="param-field">
      <button
        type="button"
        role="switch"
        aria-checked={isOn}
        aria-label={param.name}
        onClick={() => onChange(isOn ? 0 : 1)}
        data-testid={`param-switch-${param.idx}`}
      >
        {isOn ? param.options.find(o => o.id !== 0)?.name ?? 'ON' : param.options.find(o => o.id === 0)?.name ?? 'OFF'}
      </button>
      <span aria-hidden="true">{param.name}</span>
    </div>
  );
}

function ComboxControl({ param, value, onChange, idPrefix }: {
  param: Extract<EffectParam, { type: 'combox' }>;
  value: number;
  onChange: (value: number) => void;
  idPrefix: string;
}) {
  return (
    <div className="param-field">
      <select
        id={`${idPrefix}-${param.idx}`}
        value={value}
        onChange={(e) => onChange(parseInt(e.target.value, 10))}
        data-testid={`param-combox-${param.idx}`}
      >
        {param.options.map((opt) => (
          <option key={opt.id} value={opt.id}>
            {opt.name}
          </option>
        ))}
      </select>
      <label htmlFor={`${idPrefix}-${param.idx}`}>{param.name}</label>
    </div>
  );
}

function Fader({ param, value, onChange, idPrefix }: {
  param: KnobParam;
  value: number;
  onChange: (value: number) => void;
  idPrefix: string;
}) {
  const id = `${idPrefix}-eq-${param.idx}`;
  const pos = param.max > param.min
    ? Math.min(1, Math.max(0, (value - param.min) / (param.max - param.min)))
    : 0;
  return (
    <div className="fader">
      <div className="fader-track">
        <input
          id={id}
          type="range"
          min={param.min}
          max={param.max}
          step={param.step}
          value={value}
          onChange={(e) => onChange(parseFloat(e.target.value))}
          data-testid={`param-knob-${param.idx}`}
        />
        <span className="fader-cap" style={{ bottom: `calc(${pos} * (100% - 15px))` }} />
      </div>
      <label htmlFor={id}>{param.name}</label>
      <span className="knob-value">{Math.round(value)}</span>
    </div>
  );
}

export function EffectParams({ effectId, params, onParamChange, layout, slotIndex }: EffectParamsProps) {
  const t = useTranslations('editor');
  // getEffectParams is a static lookup by id. Caching here prevents redoing
  // the object lookup on every parent re-render (slider dragging / live edits).
  const paramDefs = useMemo(() => getEffectParams(effectId), [effectId]);
  const idPrefix = `slot${slotIndex ?? 0}-param`;

  if (paramDefs.length === 0) {
    return <p className="text-sm py-3 text-center">{t('noParams')}</p>;
  }

  // EQ blocks get faders side by side (like an MXR Ten Band EQ)
  const className = layout === 'eq' ? 'faders' : `params ${paramDefs.length > 6 ? 'params-dense' : ''}`;

  return (
    <div className={className} data-testid="effect-params">
      {paramDefs.map((param) => {
        const raw = params[param.idx] ?? param.default;
        const value = (param.type === 'knob' && raw < param.min) ? param.default : raw;
        const handleChange = (v: number) => onParamChange(param.idx, v);

        switch (param.type) {
          case 'knob':
            return layout === 'eq'
              ? <Fader key={param.idx} param={param} value={value} onChange={handleChange} idPrefix={idPrefix} />
              : <Knob key={param.idx} id={`${idPrefix}-${param.idx}`} label={param.name} min={param.min} max={param.max}
                  step={param.step} value={value} onChange={handleChange} testId={`param-knob-${param.idx}`} />;
          case 'switch':
            return <SwitchControl key={param.idx} param={param} value={value} onChange={handleChange} />;
          case 'combox':
            return <ComboxControl key={param.idx} param={param} value={value} onChange={handleChange} idPrefix={idPrefix} />;
        }
      })}
    </div>
  );
}
