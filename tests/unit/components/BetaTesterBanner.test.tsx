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
import { WHATS_NEW_SHOW_DELAY_MS } from '@/components/WhatsNewDialog';
import { BETA_BANNER_ID, BETA_BANNER_DISMISSED_KEY } from '@/lib/betaBanner';
import { isOtherModalOpen } from '@/lib/whatsNew';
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

  it('hides at once when the route changes, then re-checks after the delay', () => {
    const { rerender } = renderAndWait();
    expect(screen.getByRole('region')).toBeInTheDocument();
    pathname = '/nam';
    rerender(<BetaTesterBanner />);
    expect(screen.queryByRole('region')).toBeNull();
    act(() => {
      vi.advanceTimersByTime(BETA_BANNER_SHOW_DELAY_MS);
    });
    expect(screen.queryByRole('region')).toBeNull();
    pathname = '/gallery';
    rerender(<BetaTesterBanner />);
    expect(screen.queryByRole('region')).toBeNull();
    act(() => {
      vi.advanceTimersByTime(BETA_BANNER_SHOW_DELAY_MS);
    });
    expect(screen.getByRole('region')).toBeInTheDocument();
  });

  it('waits longer than the WhatsNew dialog, so it can see that dialog first', () => {
    expect(BETA_BANNER_SHOW_DELAY_MS).toBe(WHATS_NEW_SHOW_DELAY_MS + 600);
    expect(BETA_BANNER_SHOW_DELAY_MS).toBeGreaterThan(WHATS_NEW_SHOW_DELAY_MS);
  });

  it('overlays the page as a fixed bottom bar that the modal detection does not mistake for a dialog', () => {
    renderAndWait();
    const region = screen.getByRole('region');
    expect(region.className).toMatch(/\bfixed\b/);
    expect(region.className).toMatch(/\bbottom-0\b/);
    expect(region.className).not.toMatch(/\binset-0\b/);
    expect(isOtherModalOpen(document)).toBe(false);
    // keyboard reachable: the CTA and the close button stay in the tab order
    expect(screen.getByRole('link', { name: 'betaBanner.cta' })).not.toHaveAttribute('tabindex', '-1');
    expect(screen.getByRole('button', { name: 'betaBanner.dismiss' })).not.toHaveAttribute('tabindex', '-1');
  });

  describe('reserves space at the page bottom while visible (footer stays reachable)', () => {
    beforeEach(() => {
      Object.defineProperty(HTMLElement.prototype, 'offsetHeight', { configurable: true, get: () => 48 });
      document.body.style.paddingBottom = '';
    });
    afterEach(() => {
      delete (HTMLElement.prototype as unknown as Record<string, unknown>).offsetHeight;
      document.body.style.paddingBottom = '';
    });

    it('pads the body by the banner height and releases it on dismiss', () => {
      render(<BetaTesterBanner />);
      expect(document.body.style.paddingBottom).toBe('');
      act(() => {
        vi.advanceTimersByTime(BETA_BANNER_SHOW_DELAY_MS);
      });
      expect(document.body.style.paddingBottom).toBe('48px');
      fireEvent.click(screen.getByRole('button', { name: 'betaBanner.dismiss' }));
      expect(document.body.style.paddingBottom).toBe('');
    });

    it('releases the space on route change and unmount', () => {
      const { rerender, unmount } = renderAndWait();
      expect(document.body.style.paddingBottom).toBe('48px');
      pathname = '/nam';
      rerender(<BetaTesterBanner />);
      expect(document.body.style.paddingBottom).toBe('');
      pathname = '/gallery';
      rerender(<BetaTesterBanner />);
      act(() => {
        vi.advanceTimersByTime(BETA_BANNER_SHOW_DELAY_MS);
      });
      expect(document.body.style.paddingBottom).toBe('48px');
      unmount();
      expect(document.body.style.paddingBottom).toBe('');
    });
  });
});
