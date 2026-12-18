import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import {
  WHATS_NEW_ID,
  WHATS_NEW_DISMISSED_KEY,
  WHATS_NEW_SESSION_KEY,
  isExcludedPath,
  isAutomatedClient,
  isOtherModalOpen,
  shouldShowWhatsNew,
  recordWhatsNewClosed,
  safeStorage,
} from '@/lib/whatsNew';
import { installMemoryStorage } from '../memoryStorage';

const CHROME_UA =
  'Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36';

function env(overrides: Partial<Parameters<typeof shouldShowWhatsNew>[1]> = {}) {
  return {
    local: window.localStorage as Storage | null,
    session: window.sessionStorage as Storage | null,
    pathname: '/',
    webdriver: false,
    userAgent: CHROME_UA,
    ...overrides,
  };
}

beforeEach(() => {
  installMemoryStorage();
  window.localStorage.clear();
  window.sessionStorage.clear();
});

describe('WHATS_NEW_ID', () => {
  it('is a dated announcement id, so the next announcement shows again', () => {
    expect(WHATS_NEW_ID).toMatch(/^whatsnew-\d{4}-\d{2}-\d{2}$/);
  });
});

describe('isExcludedPath', () => {
  it.each([
    '/admin',
    '/admin/users',
    '/auth/login',
    '/auth/register',
    '/auth/verify-email',
    '/feedback',
    '/playlists',
    '/playlists/abc',
  ])(
    'excludes %s',
    (p) => expect(isExcludedPath(p)).toBe(true),
  );

  it.each(['/', '/editor', '/gallery', '/help', '/share/abc', '/administrator-guide', '/authors'])(
    'allows %s',
    (p) => expect(isExcludedPath(p)).toBe(false),
  );
});

describe('isAutomatedClient', () => {
  it('flags WebDriver-controlled browsers (Playwright, Selenium)', () => {
    expect(isAutomatedClient(true, CHROME_UA)).toBe(true);
  });

  it.each([
    'Mozilla/5.0 (compatible; Googlebot/2.1; +http://www.google.com/bot.html)',
    'Mozilla/5.0 (compatible; bingbot/2.0; +http://www.bing.com/bingbot.htm)',
    'Mozilla/5.0 (Linux; Android 11) AppleWebKit/537.36 Chrome-Lighthouse',
    'Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 HeadlessChrome/131.0.0.0',
  ])('flags crawler/audit user agent %s', (ua) => {
    expect(isAutomatedClient(false, ua)).toBe(true);
  });

  it('lets a normal browser through', () => {
    expect(isAutomatedClient(false, CHROME_UA)).toBe(false);
  });

  it.each([
    'Mozilla/5.0 (Linux; Android 10; CUBOT X30) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Mobile Safari/537.36',
    'Mozilla/5.0 (Linux; Android 13; KINGKONG POWER Build/TP1A; CUBOT) AppleWebKit/537.36 Chrome/131.0.0.0 Mobile Safari/537.36',
  ])('does not mistake a Cubot phone for a bot: %s', (ua) => {
    expect(isAutomatedClient(false, ua)).toBe(false);
  });
});

describe('isOtherModalOpen', () => {
  afterEach(() => {
    document.body.innerHTML = '';
  });

  it('is false on a plain page', () => {
    document.body.innerHTML = '<main><button>x</button></main>';
    expect(isOtherModalOpen(document)).toBe(false);
  });

  it.each([
    '<div role="dialog" aria-modal="true"></div>',
    '<div role="alertdialog"></div>',
    '<div class="fixed inset-0 z-50"></div>',
  ])('detects an open overlay: %s', (html) => {
    document.body.innerHTML = html;
    expect(isOtherModalOpen(document)).toBe(true);
  });
});

describe('shouldShowWhatsNew', () => {
  it('shows on a fresh visit to a normal page', () => {
    expect(shouldShowWhatsNew(WHATS_NEW_ID, env())).toBe(true);
  });

  it('does not show after "don\'t show again" for this announcement', () => {
    window.localStorage.setItem(WHATS_NEW_DISMISSED_KEY, WHATS_NEW_ID);
    expect(shouldShowWhatsNew(WHATS_NEW_ID, env())).toBe(false);
  });

  it('shows a newer announcement even if an older one was dismissed for good', () => {
    window.localStorage.setItem(WHATS_NEW_DISMISSED_KEY, 'whatsnew-2026-01-01');
    expect(shouldShowWhatsNew(WHATS_NEW_ID, env())).toBe(true);
  });

  it('does not show again in the same session after a plain close', () => {
    window.sessionStorage.setItem(WHATS_NEW_SESSION_KEY, WHATS_NEW_ID);
    expect(shouldShowWhatsNew(WHATS_NEW_ID, env())).toBe(false);
  });

  it('does not show on excluded pages', () => {
    expect(shouldShowWhatsNew(WHATS_NEW_ID, env({ pathname: '/auth/login' }))).toBe(false);
    expect(shouldShowWhatsNew(WHATS_NEW_ID, env({ pathname: '/admin' }))).toBe(false);
  });

  it('does not show to automated clients (E2E, crawlers)', () => {
    expect(shouldShowWhatsNew(WHATS_NEW_ID, env({ webdriver: true }))).toBe(false);
    expect(shouldShowWhatsNew(WHATS_NEW_ID, env({ userAgent: 'Googlebot/2.1' }))).toBe(false);
  });

  it('does not show when storage is unavailable — it could never be dismissed', () => {
    expect(shouldShowWhatsNew(WHATS_NEW_ID, env({ local: null }))).toBe(false);
    expect(shouldShowWhatsNew(WHATS_NEW_ID, env({ session: null }))).toBe(false);
  });

  it('does not show when reading storage throws', () => {
    const throwing = {
      getItem: () => {
        throw new Error('SecurityError');
      },
    } as unknown as Storage;
    expect(shouldShowWhatsNew(WHATS_NEW_ID, env({ local: throwing }))).toBe(false);
  });
});

describe('recordWhatsNewClosed', () => {
  it('plain close: remembered for the session only', () => {
    recordWhatsNewClosed(WHATS_NEW_ID, false, window.localStorage, window.sessionStorage);
    expect(window.sessionStorage.getItem(WHATS_NEW_SESSION_KEY)).toBe(WHATS_NEW_ID);
    expect(window.localStorage.getItem(WHATS_NEW_DISMISSED_KEY)).toBeNull();
  });

  it('plain close shows again in a new session', () => {
    recordWhatsNewClosed(WHATS_NEW_ID, false, window.localStorage, window.sessionStorage);
    window.sessionStorage.clear(); // new browser session
    expect(shouldShowWhatsNew(WHATS_NEW_ID, env())).toBe(true);
  });

  it('"don\'t show again": remembered permanently', () => {
    recordWhatsNewClosed(WHATS_NEW_ID, true, window.localStorage, window.sessionStorage);
    expect(window.localStorage.getItem(WHATS_NEW_DISMISSED_KEY)).toBe(WHATS_NEW_ID);
    window.sessionStorage.clear();
    expect(shouldShowWhatsNew(WHATS_NEW_ID, env())).toBe(false);
  });

  it('swallows storage write errors (quota, private mode)', () => {
    const throwing = {
      setItem: () => {
        throw new Error('QuotaExceededError');
      },
    } as unknown as Storage;
    expect(() => recordWhatsNewClosed(WHATS_NEW_ID, true, throwing, throwing)).not.toThrow();
    expect(() => recordWhatsNewClosed(WHATS_NEW_ID, true, null, null)).not.toThrow();
  });
});

describe('safeStorage', () => {
  it('returns the storage when accessible', () => {
    expect(safeStorage(() => window.localStorage)).toBe(window.localStorage);
  });

  it('returns null when access throws', () => {
    expect(
      safeStorage(() => {
        throw new Error('SecurityError');
      }),
    ).toBeNull();
  });
});
