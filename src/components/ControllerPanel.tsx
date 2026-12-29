'use client';
import { useTranslations } from 'next-intl';
import { useState } from 'react';
import type { GP200Preset } from '@/core/types';
import { getSlotModule, getEffectName } from '@/core/effectNames';
import { getEffectParams } from '@/core/effectParams';
import {
  EXP_ITEM_COUNT,
  PATCH_VOLUME_BLOCK,
  readAssignments,
  type AssignmentChange,
  type AssignmentTarget,
  type ExpTarget,
} from '@/core/controllerAssignments';

/** EXP page indices matching the SysEx protocol */
const EXP_PAGES = [
  { page: 0, labelKey: 'exp1ModeA' as const },
  { page: 1, labelKey: 'exp1ModeB' as const },
  { page: 2, labelKey: 'exp2' as const },
] as const;

/** Assignable parameter option. */
interface ParamOption {
  label: string; // "WAH-V-Wah-Range"
  value: string; // "1-0" (block-param), see targetKey
}

const targetKey = ({ block, param }: AssignmentTarget) => `${block}-${param}`;

function parseTarget(value: string): AssignmentTarget | null {
  if (!value) return null;
  const [block, param] = value.split('-').map(Number);
  return { block, param };
}

const clampPercent = (value: string) => Math.max(0, Math.min(100, Number(value) || 0));

/**
 * Build a flat list of assignable parameters from the current preset's effects.
 * The device addresses the fixed block (slotIndex), never the array position —
 * after a reorder those differ (#90) — and the param's slot (`idx`).
 */
function buildParamOptions(preset: GP200Preset): ParamOption[] {
  const options: ParamOption[] = [];
  for (const slot of preset.effects) {
    const moduleName = getSlotModule(slot.slotIndex);
    const effectName = getEffectName(slot.effectId);
    const params = getEffectParams(slot.effectId);
    // Params come in screen order; the device addresses a param by its slot
    // (`idx`), which differs from the screen position for some effects.
    for (const param of params) {
      options.push({
        label: `${moduleName}-${effectName}-${param.name}`,
        value: targetKey({ block: slot.slotIndex, param: param.idx }),
      });
    }
  }
  return options;
}

const FIELD_STYLE = { background: 'rgba(255,255,255,0.05)', border: '1px solid rgba(255,255,255,0.1)' };
const ROW_CLASS = 'flex items-center gap-2 py-1 px-2 rounded';
const ROW_STYLE = { background: 'rgba(255,255,255,0.02)' };
const HEADING_CLASS = 'font-label text-[10px] font-bold tracking-wider uppercase mb-2';
const ROW_LABEL_CLASS = 'font-label text-[10px] font-medium w-12 flex-shrink-0';

interface TargetSelectProps {
  label: string;
  target: AssignmentTarget | null;
  options: ParamOption[];
  onChange: (target: AssignmentTarget | null) => void;
}

function TargetSelect({ label, target, options, onChange }: TargetSelectProps) {
  const t = useTranslations('editor');
  const value = target ? targetKey(target) : '';
  // A preset can point at a parameter the current effect does not have (the
  // factory default does); show it instead of claiming "not assigned".
  const unknown = target && !options.some((o) => o.value === value);
  return (
    <select
      aria-label={label}
      value={value}
      onChange={(e) => onChange(parseTarget(e.target.value))}
      className="flex-1 text-xs rounded px-1.5 py-1 min-w-0"
      style={{ ...FIELD_STYLE, color: target ? 'var(--text-primary)' : 'var(--text-muted)' }}
    >
      <option value="">{t('unassigned')}</option>
      {unknown && (
        <option value={value}>{`${getSlotModule(target.block)}-${t('para', { n: target.param + 1 })}`}</option>
      )}
      {options.map((o) => <option key={o.value} value={o.value}>{o.label}</option>)}
    </select>
  );
}

interface RangeInputProps {
  label: string;
  name: string;
  value: number;
  disabled: boolean;
  onChange: (value: number) => void;
}

function RangeInput({ label, name, value, disabled, onChange }: RangeInputProps) {
  return (
    <label className="flex items-center gap-1 flex-shrink-0">
      <span className="font-label text-[9px] uppercase" style={{ color: 'var(--text-muted)' }}>{name}</span>
      <input
        type="number"
        aria-label={`${label} ${name}`}
        min={0}
        max={100}
        value={value}
        onChange={(e) => onChange(clampPercent(e.target.value))}
        disabled={disabled}
        className="w-12 text-xs text-center rounded px-1 py-0.5"
        style={{ ...FIELD_STYLE, color: disabled ? 'var(--text-muted)' : 'var(--text-primary)' }}
      />
    </label>
  );
}

interface ControllerPanelProps {
  preset: GP200Preset | null;
  connected: boolean;
  onAssign: (change: AssignmentChange) => void;
  /** New min/max of an already assigned EXP parameter (own device message). */
  onExpRange: (page: number, item: number, target: ExpTarget) => void;
}

export function ControllerPanel({ preset, connected, onAssign, onExpRange }: ControllerPanelProps) {
  const t = useTranslations('editor');
  const [collapsed, setCollapsed] = useState(true);

  return (
    <div className="rounded-lg mb-4"
      style={{ border: '1px solid rgba(255,255,255,0.06)', background: 'rgba(255,255,255,0.02)', opacity: connected ? 1 : 0.5 }}>
      {/* Header / collapse toggle */}
      <button
        onClick={() => setCollapsed(!collapsed)}
        className="w-full flex items-center justify-between px-4 py-2.5 text-left"
        aria-expanded={!collapsed}
        aria-label={t('controllersCollapse')}
      >
        <span className="font-label text-xs font-bold tracking-wider uppercase"
          style={{ color: 'var(--text-muted)' }}>
          {t('controllers')}
        </span>
        <span className="text-xs" style={{ color: 'var(--text-muted)' }}>
          {collapsed ? '\u25B6' : '\u25BC'}
        </span>
      </button>

      {!collapsed && preset && (
        <Assignments preset={preset} onAssign={onAssign} onExpRange={onExpRange} />
      )}
    </div>
  );
}

function Assignments({ preset, onAssign, onExpRange }: Pick<ControllerPanelProps, 'onAssign' | 'onExpRange'> & { preset: GP200Preset }) {
  const t = useTranslations('editor');
  const { knobs, ctrl, exp } = readAssignments(preset);
  const paramOptions = buildParamOptions(preset);
  const knobOptions = [
    { label: t('patchVol'), value: targetKey({ block: PATCH_VOLUME_BLOCK, param: 0 }) },
    ...paramOptions,
  ];

  return (
    <div className="px-4 pb-4 space-y-4">
      {EXP_PAGES.map(({ page, labelKey }) => (
        <div key={page}>
          <h3 className={HEADING_CLASS} style={{ color: 'var(--accent-bone)' }}>{t(labelKey)}</h3>
          <div className="space-y-1">
            {Array.from({ length: EXP_ITEM_COUNT }, (_, item) => {
              const target = exp[page][item];
              const para = t('para', { n: item + 1 });
              const label = `${t(labelKey)} ${para}`;
              return (
                <div key={item} className={ROW_CLASS} style={ROW_STYLE}>
                  <span className={ROW_LABEL_CLASS} style={{ color: 'var(--text-muted)' }}>{para}</span>
                  {/* A new parameter starts at 0–100, as in the Valeton editor. */}
                  <TargetSelect label={label} target={target} options={paramOptions}
                    onChange={(next) => onAssign({ kind: 'exp', page, item, target: next && { ...next, min: 0, max: 100 } })} />
                  <RangeInput label={label} name={t('minLabel')} value={target?.min ?? 0} disabled={!target}
                    onChange={(min) => target && onExpRange(page, item, { ...target, min })} />
                  <RangeInput label={label} name={t('maxLabel')} value={target?.max ?? 100} disabled={!target}
                    onChange={(max) => target && onExpRange(page, item, { ...target, max })} />
                </div>
              );
            })}
          </div>
        </div>
      ))}

      <div>
        <h3 className={HEADING_CLASS} style={{ color: 'var(--accent-bone)' }}>{t('ctrlSwitches')}</h3>
        <div className="space-y-1">
          {ctrl.map((blocks, index) => (
            <div key={index} role="group" aria-label={`CTRL ${index + 1}`} className={ROW_CLASS} style={ROW_STYLE}>
              <span className={ROW_LABEL_CLASS} style={{ color: 'var(--text-muted)' }}>{`CTRL ${index + 1}`}</span>
              <div className="flex flex-wrap gap-1">
                {Array.from({ length: preset.effects.length }, (_, block) => {
                  const on = blocks.includes(block);
                  return (
                    <button
                      key={block}
                      type="button"
                      aria-pressed={on}
                      onClick={() => onAssign({ kind: 'ctrl', index, blocks: on ? blocks.filter((b) => b !== block) : [...blocks, block] })}
                      className="font-label text-[10px] font-bold px-2 py-1 rounded transition-colors"
                      style={{
                        background: on ? 'var(--accent-bone)' : 'rgba(255,255,255,0.03)',
                        border: `1px solid ${on ? 'var(--accent-bone)' : 'rgba(255,255,255,0.1)'}`,
                        color: on ? 'var(--bg-deep)' : 'var(--text-muted)',
                      }}
                    >
                      {getSlotModule(block)}
                    </button>
                  );
                })}
              </div>
            </div>
          ))}
        </div>
      </div>

      <div>
        <h3 className={HEADING_CLASS} style={{ color: 'var(--accent-bone)' }}>{t('quickKnobs')}</h3>
        <div className="space-y-1">
          {knobs.map((target, index) => (
            <div key={index} className={ROW_CLASS} style={ROW_STYLE}>
              <span className={ROW_LABEL_CLASS} style={{ color: 'var(--text-muted)' }}>{t('quickKnob', { n: index + 1 })}</span>
              <TargetSelect label={t('quickKnob', { n: index + 1 })} target={target} options={knobOptions}
                onChange={(next) => onAssign({ kind: 'knob', index, target: next })} />
            </div>
          ))}
        </div>
      </div>
    </div>
  );
}
