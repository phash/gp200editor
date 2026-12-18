import { describe, it, expect, vi } from 'vitest';
import { render, screen, fireEvent, within } from '@testing-library/react';
import type { GP200Preset } from '@/core/types';

vi.mock('next-intl', () => ({
  useTranslations: () => (key: string, vals?: Record<string, unknown>) => (vals ? `${key}:${JSON.stringify(vals)}` : key),
}));

import { ControllerPanel } from '@/components/ControllerPanel';

function preset(): GP200Preset {
  const effects = Array.from({ length: 11 }, (_, slotIndex) => ({
    slotIndex,
    enabled: false,
    effectId: [0, 0x05000001, 0x03000014, 0x07000001, 27, 0x0A000000, 0x01000035, 0x04000000, 0x0B000000, 0x0C000000, 0x06000003][slotIndex],
    params: Array(15).fill(0),
  }));
  return { version: '1', patchName: 'T', effects, checksum: 0, fxLoopSend: 4, fxLoopReturn: 4 };
}

describe('ControllerPanel', () => {
  it('addresses EXP params by block (slotIndex), not array position, after a reorder', () => {
    const p = preset();
    // Move the DST block (slotIndex 2, Penesas) to the front of the chain
    p.effects = [p.effects[2], ...p.effects.filter((s) => s.slotIndex !== 2)];
    const onParamSelect = vi.fn();
    render(<ControllerPanel preset={p} connected onParamSelect={onParamSelect} onMinMax={vi.fn()} />);
    fireEvent.click(screen.getByRole('button', { name: 'controllersCollapse' }));

    const select = screen.getAllByRole('combobox')[0];
    const option = within(select).getAllByRole('option').find((o) => o.textContent?.startsWith('DST-Penesas-'));
    expect(option).toBeDefined();
    fireEvent.change(select, { target: { value: (option as HTMLOptionElement).value } });

    expect(onParamSelect).toHaveBeenCalledWith(0, 0, 2, 0);
  });

  it('labels a shared effect with the module of its block', () => {
    render(<ControllerPanel preset={preset()} connected onParamSelect={vi.fn()} onMinMax={vi.fn()} />);
    fireEvent.click(screen.getByRole('button', { name: 'controllersCollapse' }));
    const labels = within(screen.getAllByRole('combobox')[0]).getAllByRole('option').map((o) => o.textContent ?? '');
    expect(labels.some((l) => l.startsWith('DST-Penesas-'))).toBe(true);
    expect(labels.some((l) => l.startsWith('PRE-Penesas-'))).toBe(false);
  });

  it('sends the device slot (idx) of a parameter, not its screen position', () => {
    const p = preset();
    p.effects[0] = { ...p.effects[0], effectId: 0x01000023 }; // Pitch: Hi Vol is 4th on screen, slot 4
    const onParamSelect = vi.fn();
    render(<ControllerPanel preset={p} connected onParamSelect={onParamSelect} onMinMax={vi.fn()} />);
    fireEvent.click(screen.getByRole('button', { name: 'controllersCollapse' }));

    const select = screen.getAllByRole('combobox')[0];
    const option = within(select).getAllByRole('option').find((o) => o.textContent === 'PRE-Pitch-Hi Vol');
    expect(option).toBeDefined();
    fireEvent.change(select, { target: { value: (option as HTMLOptionElement).value } });

    expect(onParamSelect).toHaveBeenCalledWith(0, 0, 0, 4);
  });
});
