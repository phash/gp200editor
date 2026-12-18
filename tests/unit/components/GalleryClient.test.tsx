import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { render, screen, fireEvent, waitFor } from '@testing-library/react';

vi.mock('next-intl', () => ({ useTranslations: () => (key: string) => key }));
vi.mock('@/i18n/routing', () => ({
  Link: ({ href, children }: { href: string; children: React.ReactNode }) => <a href={href}>{children}</a>,
}));
vi.mock('@/components/RateableGuitarRating', () => ({ RateableGuitarRating: () => null }));
vi.mock('@/components/AdminActions', () => ({ AdminActions: () => null }));
vi.mock('@/components/audio/AudioPlayer', () => ({ AudioPlayer: () => null }));

import { GalleryClient } from '@/app/[locale]/gallery/GalleryClient';

const fetchMock = vi.fn();

beforeEach(() => {
  fetchMock.mockReset();
  fetchMock.mockImplementation(async (url: string) => ({
    ok: url.startsWith('/api/gallery'),
    json: async () => ({ presets: [], total: 0 }),
  }));
  vi.stubGlobal('fetch', fetchMock);
});

afterEach(() => {
  vi.unstubAllGlobals();
});

const chip = (mod: string) => screen.getByRole('button', { name: new RegExp(`^${mod}\\b`) });

describe('GalleryClient effect picker', () => {
  it('highlights only the module chip a shared effect was picked from', async () => {
    render(<GalleryClient />);
    // Open the DST picker and pick OD 9 (offered in PRE and DST)
    fireEvent.click(chip('DST'));
    fireEvent.click(await screen.findByRole('button', { name: 'OD 9' }));

    await waitFor(() =>
      expect(fetchMock.mock.calls.some(([u]) => String(u).includes('effects=OD+9'))).toBe(true),
    );
    // The DST chip carries the filter; the PRE chip must not light up too
    expect(chip('DST').textContent).toContain('▾');
    expect(chip('PRE').textContent?.trim()).toBe('PRE');

    // Collapsing DST keeps its own marker
    fireEvent.click(chip('DST'));
    expect(chip('DST').textContent).toContain('▸');
    expect(chip('PRE').textContent?.trim()).toBe('PRE');
  });
});
