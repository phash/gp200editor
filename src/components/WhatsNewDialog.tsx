'use client';

import { useCallback, useEffect, useId, useRef, useState } from 'react';
import { useTranslations } from 'next-intl';
import { Link, usePathname } from '@/i18n/routing';
import { trackEvent } from '@/lib/analytics';
import { DISCORD_INVITE_URL, GITHUB_ISSUES_URL } from '@/lib/externalLinks';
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
  'text-[var(--accent-amber)] underline underline-offset-2 decoration-[var(--accent-amber-dim)] hover:decoration-[var(--accent-amber)] hover:text-[var(--text-primary)] transition-colors';

/**
 * One-time announcement dialog: what's new, how to test it, where to give
 * feedback. Renders nothing on the server; the show/dismiss rules live in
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
      // No "Shown" event: Matomo counts events as actions, which would hide bounces.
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
      trackEvent('Announcement', dontShowAgain ? 'DismissPermanently' : 'Dismiss', WHATS_NEW_ID);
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
  // Already in the editor: the "open editor" button would go nowhere.
  const onEditor = pathname === '/editor';

  const steps = [t('testStep1'), t('testStep2'), t('testStep3'), t('testStep4'), t('testStep5')];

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
        className="relative w-full max-w-lg max-h-[90vh] overflow-y-auto rounded-xl p-6 focus:outline-none"
        style={{
          background: 'var(--bg-surface)',
          border: '1px solid var(--accent-amber-dim)',
          boxShadow: '0 8px 32px rgba(0,0,0,0.6), 0 0 0 1px rgba(212,162,78,0.08)',
        }}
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
            style={{ background: 'var(--accent-amber)', boxShadow: '0 0 8px var(--accent-amber)' }}
          />
          <h2 id={titleId} className="font-mono-display text-lg font-bold" style={{ color: 'var(--accent-amber)' }}>
            {t('title')}
          </h2>
        </div>

        <p id={descId} className="mb-5 text-sm leading-relaxed" style={{ color: 'var(--text-primary)' }}>
          {t('intro')}
        </p>

        <section className="mb-5">
          <h3 className="mb-2 font-mono-display text-xs font-semibold uppercase tracking-wider" style={{ color: 'var(--text-secondary)' }}>
            {t('newHeading')}
          </h3>
          <ul className="space-y-2 text-sm leading-relaxed" style={{ color: 'var(--text-primary)' }}>
            <li>
              <strong style={{ color: 'var(--accent-amber)' }}>{t('paramsTitle')}.</strong> {t('paramsBody')}
            </li>
            <li style={{ color: 'var(--text-secondary)' }}>{t('fixesBody')}</li>
            <li>
              <strong style={{ color: 'var(--accent-amber)' }}>{t('namTitle')}.</strong>{' '}
              <span style={{ color: 'var(--text-secondary)' }}>{t('namBody')}</span>
            </li>
          </ul>
        </section>

        <section className="mb-5">
          <h3 className="mb-2 font-mono-display text-xs font-semibold uppercase tracking-wider" style={{ color: 'var(--text-secondary)' }}>
            {t('testHeading')}
          </h3>
          <ol className="list-decimal space-y-1 pl-5 text-sm leading-relaxed marker:text-[var(--accent-amber)]" style={{ color: 'var(--text-primary)' }}>
            {steps.map((step, i) => (
              <li key={i}>{step}</li>
            ))}
          </ol>
        </section>

        <section className="mb-5">
          <h3 className="mb-2 font-mono-display text-xs font-semibold uppercase tracking-wider" style={{ color: 'var(--text-secondary)' }}>
            {t('feedbackHeading')}
          </h3>
          <p className="mb-2 text-sm leading-relaxed" style={{ color: 'var(--text-primary)' }}>
            {t('feedbackBody')}
          </p>
          <ul className="mb-2 space-y-1 text-sm" style={{ color: 'var(--text-secondary)' }}>
            <li>
              <Link href="/feedback" onClick={closeForNavigation} className={linkClass}>
                {t('feedbackForm')}
              </Link>{' '}
              <span className="text-xs">{t('feedbackFormHint')}</span>
            </li>
            <li>
              <a href={DISCORD_INVITE_URL} target="_blank" rel="noopener noreferrer" className={linkClass}>
                {t('feedbackDiscord')}
              </a>
            </li>
            <li>
              <a href={GITHUB_ISSUES_URL} target="_blank" rel="noopener noreferrer" className={linkClass}>
                {t('feedbackGithub')}
              </a>
            </li>
          </ul>
          <p className="text-xs leading-relaxed" style={{ color: 'var(--text-secondary)' }}>
            {t('feedbackInfo')}
          </p>
        </section>

        <div className="flex flex-col-reverse gap-3 border-t pt-4 sm:flex-row sm:items-center sm:justify-between" style={{ borderColor: 'var(--border-subtle)' }}>
          <label className="flex cursor-pointer items-center gap-2 text-sm" style={{ color: 'var(--text-secondary)' }}>
            <input
              type="checkbox"
              checked={dontShowAgain}
              onChange={(e) => setDontShowAgain(e.target.checked)}
              className="h-4 w-4 accent-[var(--accent-amber)]"
            />
            {t('dontShowAgain')}
          </label>
          <div className="flex justify-end gap-3">
            <button
              type="button"
              onClick={() => close()}
              className="rounded-lg px-4 py-2 font-mono-display text-sm text-[var(--text-secondary)] transition-colors hover:bg-[var(--bg-hover)] hover:text-[var(--text-primary)]"
              style={{ border: '1px solid var(--border-active)' }}
            >
              {t('close')}
            </button>
            {!onEditor && (
              <Link
                href="/editor"
                onClick={closeForNavigation}
                className="rounded-lg px-4 py-2 font-mono-display text-sm font-bold no-underline transition-all hover:brightness-110 hover:shadow-[0_0_10px_rgba(212,162,78,0.4)]"
                style={{ background: 'var(--accent-amber)', color: 'var(--bg-deep)' }}
              >
                {t('openEditor')}
              </Link>
            )}
          </div>
        </div>
      </div>
    </div>
  );
}
