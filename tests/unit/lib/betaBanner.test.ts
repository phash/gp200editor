import { describe, it, expect } from 'vitest';
import { BETA_BANNER_ID, shouldShowBetaBanner, type BetaBannerEnv } from '@/lib/betaBanner';

const HUMAN: BetaBannerEnv = {
  webdriver: false,
  ua: 'Mozilla/5.0 (X11; Linux x86_64) Chrome/130 Safari/537.36',
  dismissed: null,
  modalOpen: false,
};

describe('shouldShowBetaBanner', () => {
  it('uses the agreed id', () => expect(BETA_BANNER_ID).toBe('nam-beta-2026-12'));
  it('shows for a normal visitor', () => expect(shouldShowBetaBanner('/', HUMAN)).toBe(true));
  it.each(['/nam', '/de/nam', '/pt-BR/nam', '/nam/'])('hides on %s', (p) =>
    expect(shouldShowBetaBanner(p, HUMAN)).toBe(false));
  it('does not treat other paths starting with nam as /nam', () =>
    expect(shouldShowBetaBanner('/namespace', HUMAN)).toBe(true));
  it.each(['/admin', '/auth/login', '/feedback', '/playlists/x', '/de/feedback'])('hides on excluded %s', (p) =>
    expect(shouldShowBetaBanner(p, HUMAN)).toBe(false));
  it('hides for webdriver', () => expect(shouldShowBetaBanner('/', { ...HUMAN, webdriver: true })).toBe(false));
  it('hides for crawlers', () =>
    expect(shouldShowBetaBanner('/', { ...HUMAN, ua: 'Googlebot/2.1' })).toBe(false));
  it('hides when dismissed with the current id', () =>
    expect(shouldShowBetaBanner('/', { ...HUMAN, dismissed: BETA_BANNER_ID })).toBe(false));
  it('shows again for a stale dismissal id', () =>
    expect(shouldShowBetaBanner('/', { ...HUMAN, dismissed: 'old' })).toBe(true));
  it('hides while another modal is open', () =>
    expect(shouldShowBetaBanner('/', { ...HUMAN, modalOpen: true })).toBe(false));
});
