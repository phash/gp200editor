'use client';

import { useEffect, useState } from 'react';
import { useTranslations } from 'next-intl';
import { Link, usePathname } from '@/i18n/routing';
import { trackEvent } from '@/lib/analytics';
import {
  BETA_BANNER_DISMISSED_KEY,
  BETA_BANNER_ID,
  shouldShowBetaBanner,
} from '@/lib/betaBanner';
import { isOtherModalOpen, safeStorage } from '@/lib/whatsNew';

/** Later than WhatsNewDialog (1200 ms) so it can see that dialog and stay away. */
export const BETA_BANNER_SHOW_DELAY_MS = 1800;

/**
 * Slim invitation to beta-test the unlisted /nam page. Client-only: renders
 * nothing on the server, for automated clients, or while a dialog is open.
 */
export function BetaTesterBanner() {
  const t = useTranslations('betaBanner');
  const pathname = usePathname();
  const [visible, setVisible] = useState(false);

  useEffect(() => {
    const timer = window.setTimeout(() => {
      const local = safeStorage(() => window.localStorage);
      let dismissed: string | null = null;
      try {
        dismissed = local?.getItem(BETA_BANNER_DISMISSED_KEY) ?? null;
      } catch {
        dismissed = null;
      }
      setVisible(
        // Without storage a dismissal could not stick — do not nag.
        local !== null &&
          shouldShowBetaBanner(pathname, {
            webdriver: navigator.webdriver === true,
            ua: navigator.userAgent,
            dismissed,
            modalOpen: isOtherModalOpen(document),
          }),
      );
    }, BETA_BANNER_SHOW_DELAY_MS);
    return () => window.clearTimeout(timer);
  }, [pathname]);

  if (!visible) return null;

  const dismiss = () => {
    try {
      safeStorage(() => window.localStorage)?.setItem(BETA_BANNER_DISMISSED_KEY, BETA_BANNER_ID);
    } catch {
      // Storage full/blocked — the banner still closes for this page view.
    }
    trackEvent('Announcement', 'Dismiss', BETA_BANNER_ID);
    setVisible(false);
  };

  // No "Shown" event: Matomo counts events as actions, which would hide bounces.
  return (
    <section
      aria-label={t('label')}
      className="flex flex-wrap items-center justify-center gap-x-4 gap-y-2 px-4 py-2 text-sm"
      style={{
        background: 'var(--bg-surface)',
        borderBottom: '1px solid var(--accent-amber-dim)',
        color: 'var(--text-primary)',
      }}
    >
      <p>{t('text')}</p>
      <Link
        href="/nam"
        onClick={() => trackEvent('Announcement', 'Click', BETA_BANNER_ID)}
        className="rounded-md px-3 py-1 font-mono-display text-xs font-bold no-underline transition-all hover:brightness-110"
        style={{ background: 'var(--accent-amber)', color: 'var(--bg-deep)' }}
      >
        {t('cta')}
      </Link>
      <button
        type="button"
        onClick={dismiss}
        aria-label={t('dismiss')}
        className="flex h-7 w-7 items-center justify-center rounded-md text-lg leading-none text-[var(--text-secondary)] transition-colors hover:bg-[var(--bg-hover)] hover:text-[var(--text-primary)]"
      >
        <span aria-hidden="true">×</span>
      </button>
    </section>
  );
}
