import { describe, it, expect, vi } from 'vitest';
import { render, screen, within } from '@testing-library/react';
import type { EffectSlot as EffectSlotType } from '@/core/types';

vi.mock('next-intl', () => ({ useTranslations: () => (key: string) => key }));

import { EffectSlot } from '@/components/EffectSlot';
import { EffectSlotCard } from '@/components/EffectSlotCard';

const PENESAS = 0x03000014;
const DETUNE = 0x01000029;

function slot(slotIndex: number, effectId: number): EffectSlotType {
  return { slotIndex, effectId, enabled: true, params: Array(15).fill(0) };
}

const noop = () => {};
const baseProps = {
  index: 0,
  onToggle: noop,
  onChangeEffect: noop,
  onParamChange: noop,
  onDragStart: noop,
  onDragOver: noop,
  onDrop: noop,
  isDragOver: false,
};

const variants = [
  ['EffectSlot', (s: EffectSlotType) => render(
    <EffectSlot {...baseProps} slot={s} onMoveUp={noop} onMoveDown={noop} canMoveUp={false} canMoveDown={false} />,
  )],
  ['EffectSlotCard', (s: EffectSlotType) => render(<EffectSlotCard {...baseProps} slot={s} />)],
] as const;

describe.each(variants)('%s module follows the block, not the effect id', (_name, renderSlot) => {
  it('shows a DST badge and the DST list for Penesas in the DST block', () => {
    renderSlot(slot(2, PENESAS));
    expect(screen.getByText('DST')).toBeInTheDocument();
    expect(screen.queryByText('PRE')).toBeNull();

    const select = screen.getByTestId('effect-select-0') as HTMLSelectElement;
    expect(select.value).toBe(String(PENESAS));
    const options = within(select).getAllByRole('option').map((o) => o.textContent);
    expect(options).toContain('Green OD');
    expect(options).toContain('Penesas');
    expect(options).toContain('OD 9');
    expect(options).not.toContain('COMP');
    // Penesas is listed once, not again as a foreign fallback option
    expect(options.filter((o) => o === 'Penesas')).toHaveLength(1);
    expect(options).toHaveLength(43);
  });

  it('keeps the PRE list for Penesas in the PRE block', () => {
    renderSlot(slot(0, PENESAS));
    expect(screen.getByText('PRE')).toBeInTheDocument();
    const select = screen.getByTestId('effect-select-0') as HTMLSelectElement;
    const options = within(select).getAllByRole('option').map((o) => o.textContent);
    expect(options).toContain('COMP');
    expect(options).not.toContain('Green OD');
  });

  it('shows the slot module plus a fallback option for an effect illegal in that block', () => {
    renderSlot(slot(6, DETUNE)); // Detune in the EQ block
    expect(screen.getByText('EQ')).toBeInTheDocument();
    const select = screen.getByTestId('effect-select-0') as HTMLSelectElement;
    expect(select.value).toBe(String(DETUNE));
    const options = within(select).getAllByRole('option').map((o) => o.textContent);
    expect(options).toContain('Detune');
    expect(options).toContain('Guitar EQ 1');
    expect(options).toHaveLength(6 + 1);
  });
});
