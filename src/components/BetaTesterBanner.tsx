'use client';

import { useEffect, useRef, useState } from 'react';
import { useTranslations } from 'next-intl';
import { Link, usePathname } from '@/i18n/routing';
import { trackEvent } from '@/lib/analytics';
import {
  BETA_BANNER_DISMISSED_KEY,
  BETA_BANNER_ID,
  shouldShowBetaBanner,
} from '@/lib/betaBanner';
import { isOtherModalOpen, safeStorage } from '@/lib/whatsNew';
import { WHATS_NEW_SHOW_DELAY_MS } from '@/components/WhatsNewDialog';

/** Later than WhatsNewDialog so it can see that dialog and stay away. */
export const BETA_BANNER_SHOW_DELAY_MS = WHATS_NEW_SHOW_DELAY_MS + 600;

/**
 * Slim invitation to beta-test the unlisted /nam page. Client-only: renders
 * nothing on the server, for automated clients, or while a dialog is open.
 */
export function BetaTesterBanner() {
  const t = useTranslations('betaBanner');
  const pathname = usePathname();
  const [visible, setVisible] = useState(false);
  const barRef = useRef<HTMLElement>(null);

  useEffect(() => {
    // A route change hides the banner at once; it re-appears only if the new page qualifies.
    setVisible(false);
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

  // The bar overlays the page bottom: while it shows, pad <body> by its height so the footer
  // (legal links) stays reachable. Bottom padding moves nothing above it (no layout shift).
  useEffect(() => {
    const bar = barRef.current;
    if (!visible || !bar) return;
    const body = document.body;
    const before = body.style.paddingBottom;
    const apply = () => {
      body.style.paddingBottom = `${bar.offsetHeight}px`;
    };
    apply();
    const observer = typeof ResizeObserver === 'undefined' ? null : new ResizeObserver(apply);
    observer?.observe(bar);
    return () => {
      observer?.disconnect();
      body.style.paddingBottom = before;
    };
  }, [visible]);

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
  // Fixed bottom overlay: appearing late must not push the page down (no layout shift).
  // z-30 stays below the mobile menu (z-40) and every dialog (z-50/60); no `inset-0`, so
  // isOtherModalOpen() does not take the bar for a modal.
  return (
    <section
      ref={barRef}
      aria-label={t('label')}
      className="fixed bottom-0 left-0 right-0 z-30 flex flex-wrap items-center justify-center gap-x-4 gap-y-2 px-4 pt-2 pb-[max(0.5rem,env(safe-area-inset-bottom))] text-sm"
      style={{
        background: 'var(--bg-surface)',
        borderTop: '1px solid var(--accent-amber-dim)',
        boxShadow: '0 -4px 16px rgba(0,0,0,0.5)',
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
