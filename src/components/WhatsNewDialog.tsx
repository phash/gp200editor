'use client';

import { useCallback, useEffect, useId, useRef, useState } from 'react';
import { useTranslations } from 'next-intl';
import { Link, usePathname } from '@/i18n/routing';
import { trackEvent } from '@/lib/analytics';
import { DISCORD_INVITE_URL } from '@/lib/externalLinks';
import {
  WHATS_NEW_ID,
  isOtherModalOpen,
  recordWhatsNewClosed,
  safeStorage,
  shouldShowWhatsNew,
} from '@/lib/whatsNew';

/** Wait a moment after hydration so the page paints before the dialog appears. */
export const WHATS_NEW_SHOW_DELAY_MS = 1200;

const FOCUSABLE = 'a[href], button:not([disabled]), input:not([disabled]), [tabindex]:not([tabindex="-1"])';

const linkClass =
  'text-[var(--accent-bone)] underline underline-offset-2 decoration-[var(--accent-bone-dim)] hover:decoration-[var(--accent-bone)] hover:text-[var(--text-primary)] transition-colors';

/**
 * Small announcement dialog: asks for feedback on the NAM converter. Renders nothing on the server; the show/dismiss rules live in
 * `@/lib/whatsNew`.
 */
export function WhatsNewDialog() {
  const t = useTranslations('whatsNew');
  const pathname = usePathname();
  const [open, setOpen] = useState(false);
  const [dontShowAgain, setDontShowAgain] = useState(false);
  const panelRef = useRef<HTMLDivElement>(null);
  const returnFocusRef = useRef<HTMLElement | null>(null);
  const shownRef = useRef(false);
  const titleId = useId();
  const descId = useId();

  useEffect(() => {
    if (shownRef.current) return;
    const timer = window.setTimeout(() => {
      const show = shouldShowWhatsNew(WHATS_NEW_ID, {
        local: safeStorage(() => window.localStorage),
        session: safeStorage(() => window.sessionStorage),
        pathname,
        webdriver: navigator.webdriver,
        userAgent: navigator.userAgent,
      });
      // Never stack on another dialog: both would react to Escape and fight over focus.
      if (!show || isOtherModalOpen(document)) return;
      shownRef.current = true;
      returnFocusRef.current = document.activeElement instanceof HTMLElement ? document.activeElement : null;
      setOpen(true);
      // No "Shown" or "Dismiss" event: Matomo counts events as actions, which would hide bounces.
    }, WHATS_NEW_SHOW_DELAY_MS);
    return () => window.clearTimeout(timer);
  }, [pathname]);

  const close = useCallback(
    (restoreFocus = true) => {
      recordWhatsNewClosed(
        WHATS_NEW_ID,
        dontShowAgain,
        safeStorage(() => window.localStorage),
        safeStorage(() => window.sessionStorage),
      );
      setOpen(false);
      if (restoreFocus) returnFocusRef.current?.focus();
    },
    [dontShowAgain],
  );

  // Move focus into the dialog and lock page scroll while it is open.
  useEffect(() => {
    if (!open) return;
    panelRef.current?.focus();
    const prevOverflow = document.body.style.overflow;
    document.body.style.overflow = 'hidden';
    return () => {
      document.body.style.overflow = prevOverflow;
    };
  }, [open]);

  // Escape closes; Tab / Shift+Tab cycle inside the dialog. Keys stop here, so
  // window-level shortcuts of the page behind (other dialogs' Escape, player
  // arrow keys) do not fire while the dialog is open. Default actions (typing,
  // activating buttons) are unaffected.
  useEffect(() => {
    if (!open) return;
    const onKeyDown = (e: KeyboardEvent) => {
      e.stopPropagation();
      if (e.key === 'Escape') {
        e.preventDefault();
        close();
        return;
      }
      if (e.key !== 'Tab' || !panelRef.current) return;
      const items = Array.from(panelRef.current.querySelectorAll<HTMLElement>(FOCUSABLE));
      if (items.length === 0) return;
      const first = items[0];
      const last = items[items.length - 1];
      const active = document.activeElement;
      const inside = active instanceof Node && panelRef.current.contains(active) && active !== panelRef.current;
      if (e.shiftKey && (!inside || active === first)) {
        e.preventDefault();
        last.focus();
      } else if (!e.shiftKey && (!inside || active === last)) {
        e.preventDefault();
        first.focus();
      }
    };
    document.addEventListener('keydown', onKeyDown);
    return () => document.removeEventListener('keydown', onKeyDown);
  }, [open, close]);

  if (!open) return null;

  // In-app links navigate away in this tab: close first, focus goes to the new page.
  const closeForNavigation = () => close(false);
  // Already on the converter page: the link would go nowhere.
  const onNam = pathname === '/nam';

  return (
    <div
      data-testid="whats-new-backdrop"
      className="fixed inset-0 z-[60] flex items-center justify-center p-4"
      style={{ background: 'rgba(0,0,0,0.7)' }}
      onClick={(e) => e.target === e.currentTarget && close()}
    >
      <div
        ref={panelRef}
        role="dialog"
        aria-modal="true"
        aria-labelledby={titleId}
        aria-describedby={descId}
        tabIndex={-1}
        className="relative w-full max-w-sm max-h-[90vh] overflow-y-auto case-panel p-5 focus:outline-none"
      >
        <button
          type="button"
          onClick={() => close()}
          aria-label={t('closeLabel')}
          className="absolute right-3 top-3 flex h-8 w-8 items-center justify-center rounded-md text-lg leading-none text-[var(--text-secondary)] transition-colors hover:bg-[var(--bg-hover)] hover:text-[var(--text-primary)]"
        >
          <span aria-hidden="true">×</span>
        </button>

        <div className="mb-3 flex items-center gap-2 pr-8">
          <span
            aria-hidden="true"
            className="inline-block h-2.5 w-2.5 rounded-full"
            style={{ background: 'var(--accent-bone)', boxShadow: '0 0 8px var(--accent-bone)' }}
          />
          <h2 id={titleId} className="font-label text-lg font-bold" style={{ color: 'var(--accent-bone)' }}>
            {t('title')}
          </h2>
        </div>

        <p id={descId} className="mb-4 text-sm leading-relaxed" style={{ color: 'var(--text-primary)' }}>
          {t('intro')}
        </p>

        <Link
          href="/feedback?category=GENERAL&from=/nam"
          onClick={() => {
            trackEvent('Announcement', 'Click', WHATS_NEW_ID);
            closeForNavigation();
          }}
          className="block rounded-lg px-4 py-2 text-center font-label text-sm font-bold no-underline transition-all hover:brightness-110 hover:shadow-[0_0_10px_rgba(232,220,192,0.4)]"
          style={{ background: 'var(--brand)', color: 'var(--brand-ink)' }}
        >
          {t('feedbackCta')}
        </Link>

        <div className="mt-3 flex flex-wrap justify-between gap-x-4 gap-y-1 text-sm">
          {!onNam && (
            <Link href="/nam" onClick={closeForNavigation} className={linkClass}>
              {t('namCta')}
            </Link>
          )}
          <a href={DISCORD_INVITE_URL} target="_blank" rel="noopener noreferrer" className={linkClass}>
            {t('discordCta')}
          </a>
        </div>

        <label className="mt-4 flex cursor-pointer items-center gap-2 text-xs" style={{ color: 'var(--text-secondary)' }}>
          <input
            type="checkbox"
            checked={dontShowAgain}
            onChange={(e) => setDontShowAgain(e.target.checked)}
            className="h-4 w-4 accent-[var(--accent-bone)]"
          />
          {t('dontShowAgain')}
        </label>
      </div>
    </div>
  );
}
