import { isAutomatedClient, isExcludedPath } from '@/lib/whatsNew';

/** Bump for every new beta call-out; a dismissal only counts for the same id. */
export const BETA_BANNER_ID = 'nam-beta-2026-12';

/** localStorage: id of the banner the visitor dismissed. */
export const BETA_BANNER_DISMISSED_KEY = 'pf.betaBanner.dismissed';

export interface BetaBannerEnv {
  webdriver: boolean;
  ua: string;
  dismissed: string | null;
  /** Another dialog/overlay (e.g. WhatsNewDialog) is open. */
  modalOpen: boolean;
}

/** `/de/nam` -> `/nam`; paths from `usePathname()` are already locale-less. */
function stripLocale(pathname: string): string {
  return pathname.replace(/^\/(?:de|en|es|fr|it|pt-BR|pt)(?=\/|$)/, '') || '/';
}

export function shouldShowBetaBanner(pathname: string, env: BetaBannerEnv): boolean {
  const path = stripLocale(pathname);
  if (path === '/nam' || path.startsWith('/nam/')) return false;
  if (isExcludedPath(path)) return false;
  if (isAutomatedClient(env.webdriver, env.ua)) return false;
  if (env.dismissed === BETA_BANNER_ID) return false;
  if (env.modalOpen) return false;
  return true;
}
