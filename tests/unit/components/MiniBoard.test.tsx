import { describe, it, expect } from 'vitest';
import { render, screen } from '@testing-library/react';
import { MiniBoard } from '@/components/MiniBoard';
import { MODULE_COLORS } from '@/core/effectNames';

describe('MiniBoard', () => {
  it('shows the blocks in the given chain order', () => {
    render(<MiniBoard modules={['NR', 'VOL', 'PRE', 'AMP']} />);
    expect(screen.getAllByRole('listitem').map((li) => li.textContent)).toEqual(['NR', 'VOL', 'PRE', 'AMP']);
  });

  it('paints an unknown block like VOL instead of crashing', () => {
    render(<MiniBoard modules={['XYZ']} />);
    expect(screen.getByRole('listitem').style.getPropertyValue('--paint')).toBe(MODULE_COLORS.VOL.paint);
  });

  it('renders nothing without active blocks', () => {
    const { container } = render(<MiniBoard modules={[]} />);
    expect(container.firstChild).toBeNull();
  });
});
