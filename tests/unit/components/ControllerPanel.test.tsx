import { describe, it, expect, vi } from 'vitest';
import { render, screen, fireEvent, within } from '@testing-library/react';
import type { GP200Preset } from '@/core/types';

vi.mock('next-intl', () => ({
  useTranslations: () => (key: string, vals?: Record<string, unknown>) => (vals ? `${key}:${JSON.stringify(vals)}` : key),
}));

import { ControllerPanel } from '@/components/ControllerPanel';
import { withAssignment } from '@/core/controllerAssignments';

function preset(): GP200Preset {
  const effects = Array.from({ length: 11 }, (_, slotIndex) => ({
    slotIndex,
    enabled: false,
    effectId: [0, 0x05000001, 0x03000014, 0x07000001, 27, 0x0A000000, 0x01000035, 0x04000000, 0x0B000000, 0x0C000000, 0x06000003][slotIndex],
    params: Array(15).fill(0),
  }));
  return { version: '1', patchName: 'T', effects, checksum: 0, fxLoopSend: 4, fxLoopReturn: 4 };
}

const EXP_LABELS = ['exp1ModeA', 'exp1ModeB', 'exp2'];
const expSelect = (page: number, para: number) =>
  screen.getByRole('combobox', { name: `${EXP_LABELS[page]} para:{"n":${para}}` });

function open(p: GP200Preset) {
  const onAssign = vi.fn();
  const onExpRange = vi.fn();
  render(<ControllerPanel preset={p} connected onAssign={onAssign} onExpRange={onExpRange} />);
  fireEvent.click(screen.getByRole('button', { name: 'controllersCollapse' }));
  return { onAssign, onExpRange };
}

describe('ControllerPanel', () => {
  it('shows the assignments stored in the preset', () => {
    const p = withAssignment(
      withAssignment(preset(), { kind: 'exp', page: 1, item: 0, target: { block: 2, param: 0, min: 10, max: 90 } }),
      { kind: 'ctrl', index: 4, blocks: [2] },
    );
    open(p);
    expect(expSelect(1, 1)).toHaveValue('2-0');
    expect(screen.getByRole('spinbutton', { name: 'exp1ModeB para:{"n":1} minLabel' })).toHaveValue(10);
    const ctrl5 = screen.getByRole('group', { name: 'CTRL 5' });
    expect(within(ctrl5).getByRole('button', { name: 'DST' })).toHaveAttribute('aria-pressed', 'true');
    expect(within(ctrl5).getByRole('button', { name: 'AMP' })).toHaveAttribute('aria-pressed', 'false');
    expect(screen.getByRole('combobox', { name: 'quickKnob:{"n":3}' })).toHaveValue('11-0');
  });

  it('adds and removes a block of a CTRL switch', () => {
    const { onAssign } = open(withAssignment(preset(), { kind: 'ctrl', index: 0, blocks: [2] }));
    const ctrl1 = within(screen.getByRole('group', { name: 'CTRL 1' }));
    fireEvent.click(ctrl1.getByRole('button', { name: 'AMP' }));
    expect(onAssign).toHaveBeenLastCalledWith({ kind: 'ctrl', index: 0, blocks: [2, 3] });
    fireEvent.click(ctrl1.getByRole('button', { name: 'DST' }));
    expect(onAssign).toHaveBeenLastCalledWith({ kind: 'ctrl', index: 0, blocks: [] });
  });

  it('clears an EXP target and a quick knob', () => {
    const { onAssign } = open(preset());
    fireEvent.change(expSelect(0, 1), { target: { value: '' } });
    expect(onAssign).toHaveBeenLastCalledWith({ kind: 'exp', page: 0, item: 0, target: null });
    fireEvent.change(screen.getByRole('combobox', { name: 'quickKnob:{"n":3}' }), { target: { value: '' } });
    expect(onAssign).toHaveBeenLastCalledWith({ kind: 'knob', index: 2, target: null });
  });

  it('reports a new range for the assigned EXP target', () => {
    const { onExpRange } = open(preset());
    fireEvent.change(screen.getByRole('spinbutton', { name: 'exp1ModeA para:{"n":1} maxLabel' }), { target: { value: '70' } });
    expect(onExpRange).toHaveBeenCalledWith(0, 0, { block: 10, param: 0, min: 0, max: 70 });
  });

  it('addresses EXP params by block (slotIndex), not array position, after a reorder', () => {
    const p = preset();
    // Move the DST block (slotIndex 2, Penesas) to the front of the chain
    p.effects = [p.effects[2], ...p.effects.filter((s) => s.slotIndex !== 2)];
    const onAssign = vi.fn();
    render(<ControllerPanel preset={p} connected onAssign={onAssign} onExpRange={vi.fn()} />);
    fireEvent.click(screen.getByRole('button', { name: 'controllersCollapse' }));

    const select = expSelect(0, 1);
    const option = within(select).getAllByRole('option').find((o) => o.textContent?.startsWith('DST-Penesas-'));
    expect(option).toBeDefined();
    fireEvent.change(select, { target: { value: (option as HTMLOptionElement).value } });

    expect(onAssign).toHaveBeenCalledWith({ kind: 'exp', page: 0, item: 0, target: { block: 2, param: 0, min: 0, max: 100 } });
  });

  it('labels a shared effect with the module of its block', () => {
    render(<ControllerPanel preset={preset()} connected onAssign={vi.fn()} onExpRange={vi.fn()} />);
    fireEvent.click(screen.getByRole('button', { name: 'controllersCollapse' }));
    const labels = within(expSelect(0, 1)).getAllByRole('option').map((o) => o.textContent ?? '');
    expect(labels.some((l) => l.startsWith('DST-Penesas-'))).toBe(true);
    expect(labels.some((l) => l.startsWith('PRE-Penesas-'))).toBe(false);
  });

  it('sends the device slot (idx) of a parameter, not its screen position', () => {
    const p = preset();
    p.effects[0] = { ...p.effects[0], effectId: 0x01000023 }; // Pitch: Hi Vol is 4th on screen, slot 4
    const onAssign = vi.fn();
    render(<ControllerPanel preset={p} connected onAssign={onAssign} onExpRange={vi.fn()} />);
    fireEvent.click(screen.getByRole('button', { name: 'controllersCollapse' }));

    const select = expSelect(0, 1);
    const option = within(select).getAllByRole('option').find((o) => o.textContent === 'PRE-Pitch-Hi Vol');
    expect(option).toBeDefined();
    fireEvent.change(select, { target: { value: (option as HTMLOptionElement).value } });

    expect(onAssign).toHaveBeenCalledWith({ kind: 'exp', page: 0, item: 0, target: { block: 0, param: 4, min: 0, max: 100 } });
  });
});
