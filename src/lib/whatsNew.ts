/**
 * Show/dismiss logic for the one-time "What's new — please try it" dialog.
 *
 * - A plain close (button, Esc, backdrop) is remembered in sessionStorage, so
 *   the dialog stays away for the rest of the session and returns on the next
 *   visit.
 * - "Don't show again" is remembered in localStorage — per announcement id, so
 *   the next announcement (new id) is shown again.
 * - Automated clients (Playwright/WebDriver, crawlers, Lighthouse) never see it:
 *   E2E tests are not blocked and the rendered page crawlers see stays clean.
 *
 * Pure functions with injected storage so the rules are unit-testable.
 */

/** Bump this for every new announcement (and update the `whatsNew` messages). */
export const WHATS_NEW_ID = 'whatsnew-2026-12-18';

/** localStorage: id of the announcement the user ticked "don't show again" for. */
export const WHATS_NEW_DISMISSED_KEY = 'pf.whatsNew.dismissed';
/** sessionStorage: id of the announcement closed in this session. */
export const WHATS_NEW_SESSION_KEY = 'pf.whatsNew.closed';

const EXCLUDED_PREFIXES = ['/admin', '/auth', '/feedback'];

const AUTOMATED_UA = /bot|crawl|spider|slurp|lighthouse|headless|pagespeed|preview/i;

export interface WhatsNewEnv {
  local: Storage | null;
  session: Storage | null;
  /** Locale-less pathname as returned by `usePathname()` from `@/i18n/routing`. */
  pathname: string;
  webdriver?: boolean;
  userAgent?: string;
}

export function isExcludedPath(pathname: string): boolean {
  return EXCLUDED_PREFIXES.some((p) => pathname === p || pathname.startsWith(`${p}/`));
}

export function isAutomatedClient(webdriver: boolean | undefined, userAgent: string | undefined): boolean {
  return webdriver === true || AUTOMATED_UA.test(userAgent ?? '');
}

/** Access window.localStorage/sessionStorage without throwing (blocked storage, sandboxed iframes). */
export function safeStorage(get: () => Storage): Storage | null {
  try {
    return get() ?? null;
  } catch {
    return null;
  }
}

export function shouldShowWhatsNew(id: string, env: WhatsNewEnv): boolean {
  if (isExcludedPath(env.pathname)) return false;
  if (isAutomatedClient(env.webdriver, env.userAgent)) return false;
  // Without storage the dialog could never be dismissed and would nag on every load.
  if (!env.local || !env.session) return false;
  try {
    if (env.local.getItem(WHATS_NEW_DISMISSED_KEY) === id) return false;
    if (env.session.getItem(WHATS_NEW_SESSION_KEY) === id) return false;
  } catch {
    return false;
  }
  return true;
}

export function recordWhatsNewClosed(
  id: string,
  dontShowAgain: boolean,
  local: Storage | null,
  session: Storage | null,
): void {
  try {
    session?.setItem(WHATS_NEW_SESSION_KEY, id);
  } catch {
    // Storage full or blocked — the in-memory state still closes the dialog.
  }
  if (!dontShowAgain) return;
  try {
    local?.setItem(WHATS_NEW_DISMISSED_KEY, id);
  } catch {
    // see above
  }
}
