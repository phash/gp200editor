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
vi.mock('next-intl', () => ({ useTranslations: () => (key: string) => `whatsNew.${key}` }));

import { WhatsNewDialog, WHATS_NEW_SHOW_DELAY_MS } from '@/components/WhatsNewDialog';
import { WHATS_NEW_ID, WHATS_NEW_DISMISSED_KEY, WHATS_NEW_SESSION_KEY } from '@/lib/whatsNew';
import { installMemoryStorage } from '../memoryStorage';

function setWebdriver(value: boolean) {
  Object.defineProperty(window.navigator, 'webdriver', { value, configurable: true });
}

function renderAndOpen() {
  const utils = render(<WhatsNewDialog />);
  act(() => {
    vi.advanceTimersByTime(WHATS_NEW_SHOW_DELAY_MS);
  });
  return utils;
}

beforeEach(() => {
  installMemoryStorage();
  vi.useFakeTimers();
  window.localStorage.clear();
  window.sessionStorage.clear();
  delete window._paq;
  pathname = '/';
  setWebdriver(false);
});
afterEach(() => vi.useRealTimers());

describe('WhatsNewDialog', () => {
  it('renders nothing on the server (no content for crawlers, no hydration mismatch)', () => {
    expect(renderToString(<WhatsNewDialog />)).toBe('');
  });

  it('opens after hydration as an accessible modal dialog', () => {
    renderAndOpen();
    const dialog = screen.getByRole('dialog');
    expect(dialog).toHaveAttribute('aria-modal', 'true');
    const labelId = dialog.getAttribute('aria-labelledby')!;
    expect(document.getElementById(labelId)).toHaveTextContent('whatsNew.title');
    const descId = dialog.getAttribute('aria-describedby')!;
    expect(document.getElementById(descId)).toHaveTextContent('whatsNew.intro');
  });

  it('is not open before the delay', () => {
    render(<WhatsNewDialog />);
    expect(screen.queryByRole('dialog')).toBeNull();
  });

  it('links the feedback form (as NAM feedback), the converter and Discord', () => {
    renderAndOpen();
    expect(screen.getByText('whatsNew.feedbackCta').closest('a')).toHaveAttribute(
      'href',
      '/feedback?category=GENERAL&from=/nam',
    );
    expect(screen.getByText('whatsNew.namCta').closest('a')).toHaveAttribute('href', '/nam');
    expect(screen.getByText('whatsNew.discordCta').closest('a')).toHaveAttribute(
      'href',
      expect.stringMatching(/^https:\/\/discord\.gg\//),
    );
  });

  it('moves focus into the dialog', () => {
    renderAndOpen();
    expect(screen.getByRole('dialog').contains(document.activeElement)).toBe(true);
  });

  it('traps Tab focus inside the dialog', () => {
    renderAndOpen();
    const dialog = screen.getByRole('dialog');
    const focusables = dialog.querySelectorAll<HTMLElement>('a[href], button, input');
    const first = focusables[0];
    const last = focusables[focusables.length - 1];
    last.focus();
    fireEvent.keyDown(document, { key: 'Tab' });
    expect(document.activeElement).toBe(first);
    first.focus();
    fireEvent.keyDown(document, { key: 'Tab', shiftKey: true });
    expect(document.activeElement).toBe(last);
  });

  it('Escape closes it for this session only', () => {
    renderAndOpen();
    fireEvent.keyDown(document, { key: 'Escape' });
    expect(screen.queryByRole('dialog')).toBeNull();
    expect(window.sessionStorage.getItem(WHATS_NEW_SESSION_KEY)).toBe(WHATS_NEW_ID);
    expect(window.localStorage.getItem(WHATS_NEW_DISMISSED_KEY)).toBeNull();
  });

  it('backdrop click closes it, a click inside does not', () => {
    renderAndOpen();
    fireEvent.click(screen.getByRole('dialog'));
    expect(screen.queryByRole('dialog')).not.toBeNull();
    fireEvent.click(screen.getByTestId('whats-new-backdrop'));
    expect(screen.queryByRole('dialog')).toBeNull();
  });

  it('"don\'t show again" is unchecked by default and dismisses permanently when ticked', () => {
    renderAndOpen();
    const box = screen.getByRole('checkbox', { name: 'whatsNew.dontShowAgain' });
    expect(box).not.toBeChecked();
    fireEvent.click(box);
    fireEvent.click(screen.getByRole('button', { name: 'whatsNew.closeLabel' }));
    expect(screen.queryByRole('dialog')).toBeNull();
    expect(window.localStorage.getItem(WHATS_NEW_DISMISSED_KEY)).toBe(WHATS_NEW_ID);
  });

  it('returns focus to the previously focused element on close', () => {
    const outside = document.createElement('button');
    document.body.appendChild(outside);
    outside.focus();
    renderAndOpen();
    fireEvent.click(screen.getByRole('button', { name: 'whatsNew.closeLabel' }));
    expect(document.activeElement).toBe(outside);
    outside.remove();
  });

  it('closes when following the in-app feedback link', () => {
    renderAndOpen();
    fireEvent.click(screen.getByText('whatsNew.feedbackCta'));
    expect(screen.queryByRole('dialog')).toBeNull();
    expect(window.sessionStorage.getItem(WHATS_NEW_SESSION_KEY)).toBe(WHATS_NEW_ID);
  });

  it('stays hidden after a permanent dismissal', () => {
    window.localStorage.setItem(WHATS_NEW_DISMISSED_KEY, WHATS_NEW_ID);
    renderAndOpen();
    expect(screen.queryByRole('dialog')).toBeNull();
  });

  it('stays hidden for WebDriver-controlled browsers (Playwright E2E)', () => {
    setWebdriver(true);
    renderAndOpen();
    expect(screen.queryByRole('dialog')).toBeNull();
  });

  it('stays hidden on auth and admin pages', () => {
    pathname = '/auth/login';
    renderAndOpen();
    expect(screen.queryByRole('dialog')).toBeNull();
  });

  it('stays hidden on the playlist player (live use, arrow keys switch presets)', () => {
    pathname = '/playlists';
    renderAndOpen();
    expect(screen.queryByRole('dialog')).toBeNull();
  });

  it('does not stack on top of another open dialog', () => {
    const other = document.createElement('div');
    other.setAttribute('role', 'dialog');
    other.setAttribute('aria-modal', 'true');
    document.body.appendChild(other);
    try {
      renderAndOpen();
      expect(screen.queryByTestId('whats-new-backdrop')).toBeNull();
      expect(window.sessionStorage.getItem(WHATS_NEW_SESSION_KEY)).toBeNull();
    } finally {
      other.remove();
    }
  });

  it('keeps keys from reaching window-level shortcuts of the page behind', () => {
    const onWindowKey = vi.fn();
    window.addEventListener('keydown', onWindowKey);
    renderAndOpen();
    fireEvent.keyDown(screen.getByRole('checkbox'), { key: 'ArrowRight' });
    fireEvent.keyDown(document, { key: 'Escape' });
    expect(onWindowKey).not.toHaveBeenCalled();
    expect(screen.queryByRole('dialog')).toBeNull();
    fireEvent.keyDown(document, { key: 'ArrowRight' });
    expect(onWindowKey).toHaveBeenCalledTimes(1);
    window.removeEventListener('keydown', onWindowKey);
  });

  it('hides the converter link when already on /nam', () => {
    pathname = '/nam';
    renderAndOpen();
    expect(screen.getByRole('dialog')).toBeInTheDocument();
    expect(screen.queryByText('whatsNew.namCta')).toBeNull();
  });

  it('tracks a click on the feedback button', () => {
    renderAndOpen();
    fireEvent.click(screen.getByText('whatsNew.feedbackCta'));
    expect(window._paq).toEqual([['trackEvent', 'Announcement', 'Click', WHATS_NEW_ID]]);
  });

  // Matomo counts every event as an action, so a "Shown" or "Dismiss" event turns
  // single-page visits into non-bounces and breaks the bounce rate.
  it.each([false, true])('sends nothing to Matomo on show or close (dont show again: %s)', (permanent) => {
    renderAndOpen();
    if (permanent) fireEvent.click(screen.getByRole('checkbox'));
    fireEvent.click(screen.getByRole('button', { name: 'whatsNew.closeLabel' }));
    expect(screen.queryByRole('dialog')).toBeNull();
    expect(window._paq ?? []).toEqual([]);
  });
});
