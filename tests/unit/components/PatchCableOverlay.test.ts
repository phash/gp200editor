import { describe, it, expect } from 'vitest';
import { routeCables } from '@/components/PatchCableOverlay';

const box = (left: number, top: number) => ({ left, top, width: 200 });

describe('routeCables', () => {
  it('draws nothing without pedals', () => {
    expect(routeCables([], 1000)).toEqual({ cables: [], plugs: [] });
  });

  it('links n pedals with n-1 patch cables plus input and output lead', () => {
    const { cables, plugs } = routeCables([box(74, 46), box(336, 46), box(598, 46)], 1000);
    expect(cables).toHaveLength(4);
    expect(plugs).toHaveLength(6);
  });

  it('routes a row change through the alley above the next row', () => {
    const { cables } = routeCables([box(74, 46), box(74, 500)], 1000);
    const ys = [...cables[1].d.matchAll(/,(-?[\d.]+)/g)].map((m) => Number(m[1]));
    expect(ys.some((y) => y > 416 && y < 500)).toBe(true);
  });
});
