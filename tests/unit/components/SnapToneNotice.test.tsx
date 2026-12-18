import { describe, it, expect, vi } from 'vitest';
import { render, screen } from '@testing-library/react';

vi.mock('next-intl', () => ({
  useTranslations: () => (key: string, values?: Record<string, string>) =>
    `snapTone.${key}${values ? ` ${JSON.stringify(values)}` : ''}`,
}));

import { SnapToneNotice, snapToneBlocks } from '@/components/SnapToneNotice';

const fx = (slotIndex: number, effectId: number, enabled = true) => ({ slotIndex, effectId, enabled });

describe('SnapToneNotice', () => {
  it('lists the blocks that use an enabled SnapTone slot', () => {
    expect(snapToneBlocks([fx(3, 0x0F000002), fx(2, 0x0F000006), fx(5, 0x0A000000)])).toEqual(['AMP', 'DST']);
  });

  it('ignores disabled SnapTone blocks and User IRs', () => {
    expect(snapToneBlocks([fx(3, 0x0F000000, false), fx(5, 0x0A100003)])).toEqual([]);
  });

  it('renders a translated note naming the blocks', () => {
    render(<SnapToneNotice effects={[fx(3, 0x0F000001)]} />);
    const note = screen.getByRole('note');
    expect(note.textContent).toContain('snapTone.notice');
    expect(note.textContent).toContain('"blocks":"AMP"');
  });

  it('renders nothing for a preset without SnapTone', () => {
    const { container } = render(<SnapToneNotice effects={[fx(3, 0x07000001)]} />);
    expect(container.innerHTML).toBe('');
  });
});
