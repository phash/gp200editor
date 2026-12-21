import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { render, screen, fireEvent, act } from '@testing-library/react';
import { renderToString } from 'react-dom/server';
import type { ReactNode } from 'react';

let pathname = '/';
vi.mock('@/i18n/routing', () => ({
  usePathname: () => pathname,
  Link: ({ href, children, onClick, ...rest }: { href: string; children: ReactNode; onClick?: () => void }) => (
    <a href={href} onClick={(e) => { e.preventDefault(); onClick?.(); }} {...rest}>{children}</a>
  ),
}));
vi.mock('next-intl', () => ({ useTranslations: () => (key: string) => `betaBanner.${key}` }));
const trackEvent = vi.fn();
vi.mock('@/lib/analytics', () => ({ trackEvent: (...a: unknown[]) => trackEvent(...a) }));

import { BetaTesterBanner, BETA_BANNER_SHOW_DELAY_MS } from '@/components/BetaTesterBanner';
import { BETA_BANNER_ID, BETA_BANNER_DISMISSED_KEY } from '@/lib/betaBanner';
import { installMemoryStorage } from '../memoryStorage';

function setWebdriver(value: boolean) {
  Object.defineProperty(window.navigator, 'webdriver', { value, configurable: true });
}
function renderAndWait() {
  const utils = render(<BetaTesterBanner />);
  act(() => {
    vi.advanceTimersByTime(BETA_BANNER_SHOW_DELAY_MS);
  });
  return utils;
}

beforeEach(() => {
  installMemoryStorage();
  vi.useFakeTimers();
  window.localStorage.clear();
  trackEvent.mockClear();
  pathname = '/';
  setWebdriver(false);
});
afterEach(() => {
  vi.useRealTimers();
  document.body.innerHTML = '';
});

describe('BetaTesterBanner', () => {
  it('renders nothing on the server pass', () => {
    expect(renderToString(<BetaTesterBanner />)).toBe('');
  });

  it('is hidden before the delay and shown after as a labelled region', () => {
    render(<BetaTesterBanner />);
    expect(screen.queryByRole('region')).toBeNull();
    act(() => {
      vi.advanceTimersByTime(BETA_BANNER_SHOW_DELAY_MS);
    });
    expect(screen.getByRole('region', { name: 'betaBanner.label' })).toBeInTheDocument();
    expect(screen.getByText('betaBanner.text')).toBeInTheDocument();
  });

  it('links to /nam and tracks Click without a Shown event', () => {
    renderAndWait();
    const cta = screen.getByRole('link', { name: 'betaBanner.cta' });
    expect(cta).toHaveAttribute('href', '/nam');
    expect(trackEvent).not.toHaveBeenCalled();
    fireEvent.click(cta);
    expect(trackEvent).toHaveBeenCalledWith('Announcement', 'Click', BETA_BANNER_ID);
  });

  it('dismiss button has an accessible name, stores the id, hides and tracks', () => {
    renderAndWait();
    fireEvent.click(screen.getByRole('button', { name: 'betaBanner.dismiss' }));
    expect(window.localStorage.getItem(BETA_BANNER_DISMISSED_KEY)).toBe(BETA_BANNER_ID);
    expect(screen.queryByRole('region')).toBeNull();
    expect(trackEvent).toHaveBeenCalledWith('Announcement', 'Dismiss', BETA_BANNER_ID);
  });

  it('stays hidden once dismissed', () => {
    window.localStorage.setItem(BETA_BANNER_DISMISSED_KEY, BETA_BANNER_ID);
    renderAndWait();
    expect(screen.queryByRole('region')).toBeNull();
  });

  it('stays hidden on /nam and for automated clients', () => {
    pathname = '/nam';
    const first = renderAndWait();
    expect(screen.queryByRole('region')).toBeNull();
    first.unmount();
    pathname = '/';
    setWebdriver(true);
    renderAndWait();
    expect(screen.queryByRole('region')).toBeNull();
  });

  it('never shows together with an open dialog', () => {
    const dialog = document.createElement('div');
    dialog.setAttribute('role', 'dialog');
    document.body.appendChild(dialog);
    renderAndWait();
    expect(screen.queryByRole('region')).toBeNull();
  });
});
