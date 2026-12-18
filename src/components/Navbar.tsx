'use client';

import { useEffect, useState } from 'react';
import { useTranslations, useLocale } from 'next-intl';
import { Link, useRouter, usePathname } from '@/i18n/routing';
import { LOCALES, LOCALE_META } from '@/lib/hreflang';
import { LocaleSwitcher } from './LocaleSwitcher';
import { trackAttrs } from '@/lib/analytics';
import {
  BUY_ME_A_COFFEE_URL,
  DISCORD_INVITE_URL,
  EXTERNAL_LINK_ATTRS,
  PAYPAL_ME_URL,
} from '@/lib/externalLinks';

// PayPal blue, shared by every PayPal button/pill in the bar and the menu.
const PAYPAL_STYLE = { border: '1px solid rgba(0,156,222,0.4)', color: '#4cc2ff', textDecoration: 'none' } as const;
// Buy-Me-a-Coffee yellow for the 🎸 pills.
const BMC_PILL_STYLE = { border: '1px solid rgba(255,221,51,0.3)', color: '#ffdd33', textDecoration: 'none' } as const;

/**
 * Compact PayPal mark for pills too narrow for the word: two offset italic
 * P's, like PayPal's own logo, so it reads as PayPal without the tooltip
 * (touch devices never show one). The second P is a pseudo-element, so the
 * pill's text stays a single "P". Decorative — the link's aria-label carries
 * the name, and it starts with "PayPal" (WCAG 2.5.3 Label in Name).
 */
function PayPalMark() {
  return (
    <span
      aria-hidden="true"
      className="relative inline-block italic pr-[3px] after:content-['P'] after:absolute after:left-[3px] after:top-[2px] after:opacity-50"
    >
      P
    </span>
  );
}

export function Navbar() {
  const t = useTranslations('nav');
  const tAuth = useTranslations('auth');
  const locale = useLocale();
  const router = useRouter();
  const pathname = usePathname();
  const [username, setUsername] = useState<string | null>(null);
  const [mobileOpen, setMobileOpen] = useState(false);
  const [role, setRole] = useState<string | null>(null);
  const [unresolvedCritical, setUnresolvedCritical] = useState(0);
  const [unresolvedError, setUnresolvedError] = useState(0);
  const [newFeedback, setNewFeedback] = useState(0);

  useEffect(() => {
    fetch('/api/profile')
      .then((r) => (r.ok ? r.json() : null))
      .then((data: { username?: string; role?: string } | null) => {
        setUsername(data?.username ?? null);
        setRole(data?.role ?? null);
        if (data?.role === 'ADMIN') {
          fetch('/api/admin/stats')
            .then((r) => (r.ok ? r.json() : null))
            .then((stats: { unresolvedCritical?: number; unresolvedError?: number; newFeedback?: number } | null) => {
              setUnresolvedCritical(stats?.unresolvedCritical ?? 0);
              setUnresolvedError(stats?.unresolvedError ?? 0);
              setNewFeedback(stats?.newFeedback ?? 0);
            })
            .catch(() => { setUnresolvedCritical(0); setUnresolvedError(0); setNewFeedback(0); });
        }
      })
      .catch(() => { setUsername(null); setRole(null); });
  }, [pathname]);

  // Critical wins visually — red dot with the critical count if any exist,
  // otherwise an amber dot with the error count. Nothing when both are zero.
  const badgeCount = unresolvedCritical > 0 ? unresolvedCritical : unresolvedError;
  const badgeColor = unresolvedCritical > 0 ? '#ef4444' : '#f97316';

  // Pass the current page along so bug reports carry their context —
  // document.referrer does not change on client-side navigation.
  const feedbackHref = pathname === '/feedback' ? '/feedback' : `/feedback?from=${encodeURIComponent(pathname)}`;

  async function handleLogout() {
    await fetch('/api/auth/logout', { method: 'POST' });
    setUsername(null);
    router.push('/');
    router.refresh();
  }

  return (
    <nav
      role="navigation"
      aria-label={t('title')}
      className="relative flex items-center justify-between px-4 sm:px-6 py-3 border-b"
      style={{ background: 'var(--bg-surface)', borderColor: 'var(--border-subtle)' }}
    >
      <div className="flex items-center gap-3">
        <Link href="/" className="font-mono-display text-base sm:text-lg font-bold tracking-tight whitespace-nowrap" data-testid="nav-home-link"
          style={{ color: 'var(--accent-amber)' }}>
          {t('title')}
        </Link>
        {/* FW badge steps aside at xl–2xl: the full link row plus both donation pills needs the room at 1280px */}
        <span className="hidden lg:inline xl:hidden 2xl:inline whitespace-nowrap font-mono-display text-[10px] tracking-wider uppercase px-1.5 py-0.5 rounded"
          style={{ color: 'var(--text-muted)', border: '1px solid var(--border-subtle)' }}>
          FW 1.8.0
        </span>
      </div>
      {/* Support CTAs (2xl+) — sit centered between logo and links via justify-between; in-flow, so they can never overlap the nav links */}
      <div className="hidden 2xl:flex items-center gap-2">
        <a
          href={BUY_ME_A_COFFEE_URL}
          {...EXTERNAL_LINK_ATTRS}
          data-testid="nav-support-cta"
          {...trackAttrs('Support', 'BuyMeACoffee', 'nav')}
          className="flex items-center gap-2 whitespace-nowrap font-mono-display text-sm font-bold px-4 py-1.5 rounded transition-all bg-[rgba(255,221,51,0.08)] hover:bg-[rgba(255,221,51,0.2)] hover:shadow-[0_0_12px_rgba(255,221,51,0.4)]"
          style={{
            border: '1px solid rgba(255,221,51,0.4)',
            color: '#ffdd33',
            textDecoration: 'none',
          }}
        >
          <span aria-hidden="true">🎸</span>
          {t('supportCta')}
          <span className="sr-only">{` ${t('opensNewTab')}`}</span>
        </a>
        <a
          href={PAYPAL_ME_URL}
          {...EXTERNAL_LINK_ATTRS}
          aria-label={`${t('paypalTitle')} ${t('opensNewTab')}`}
          title={t('paypalTitle')}
          data-testid="nav-paypal-cta"
          {...trackAttrs('Support', 'PayPal', 'nav')}
          className="flex items-center whitespace-nowrap font-mono-display text-sm font-bold px-4 py-1.5 rounded transition-all bg-[rgba(0,156,222,0.08)] hover:bg-[rgba(0,156,222,0.2)] hover:shadow-[0_0_12px_rgba(0,156,222,0.4)]"
          style={PAYPAL_STYLE}
        >
          {t('paypalCta')}
        </a>
      </div>
      {/* Below xl: feedback + PayPal (+ 🎸 from 640px) stay visible next to the hamburger.
          Under 640px the guitar pill would not fit beside logo + feedback + PayPal in every locale;
          it stays reachable in the hamburger menu there. */}
      <div className="xl:hidden ml-auto mr-2 sm:mr-3 flex items-center gap-1.5">
        <Link href={feedbackHref} title={t('feedbackTitle')} data-testid="nav-feedback-cta-mobile"
          className="flex items-center gap-1 whitespace-nowrap font-mono-display text-xs font-bold px-2 sm:px-2.5 py-1 rounded"
          style={{
            border: '1px solid var(--accent-amber)',
            color: 'var(--accent-amber)',
            background: 'rgba(212,162,78,0.12)',
            textDecoration: 'none',
          }}>
          <span aria-hidden="true">💬</span>
          {t('feedback')}
        </Link>
        {/* Under 360px the word "PayPal" does not fit beside logo + feedback — the PayPal mark takes its place */}
        <a
          href={PAYPAL_ME_URL}
          {...EXTERNAL_LINK_ATTRS}
          aria-label={`${t('paypalTitle')} ${t('opensNewTab')}`}
          title={t('paypalTitle')}
          data-testid="nav-paypal-cta-mobile"
          {...trackAttrs('Support', 'PayPal', 'nav-mobile')}
          className="flex items-center whitespace-nowrap font-mono-display text-xs font-bold px-2 sm:px-2.5 py-1 rounded transition-all bg-[rgba(0,156,222,0.08)] hover:bg-[rgba(0,156,222,0.2)]"
          style={PAYPAL_STYLE}
        >
          <span className="min-[360px]:hidden"><PayPalMark /></span>
          <span aria-hidden="true" className="hidden min-[360px]:inline">{t('paypalCta')}</span>
        </a>
        <a
          href={BUY_ME_A_COFFEE_URL}
          {...EXTERNAL_LINK_ATTRS}
          aria-label={`${t('supportCta')} ${t('opensNewTab')}`}
          title={t('supportCta')}
          data-testid="nav-support-cta-mobile"
          {...trackAttrs('Support', 'BuyMeACoffee', 'nav-mobile')}
          className="hidden sm:flex items-center font-mono-display text-xs px-2.5 py-1 rounded transition-all bg-[rgba(255,221,51,0.08)] hover:bg-[rgba(255,221,51,0.2)]"
          style={BMC_PILL_STYLE}
        >
          <span aria-hidden="true">🎸</span>
        </a>
      </div>
      {/* Hamburger button — below xl (the full link row needs ~1200px) */}
      <button
        className="xl:hidden flex flex-col gap-1 p-1"
        onClick={() => setMobileOpen(!mobileOpen)}
        aria-label={t('menuAria')}
        style={{ color: 'var(--text-secondary)' }}
      >
        <span className="block w-5 h-0.5" style={{ background: 'currentColor' }} />
        <span className="block w-5 h-0.5" style={{ background: 'currentColor' }} />
        <span className="block w-5 h-0.5" style={{ background: 'currentColor' }} />
      </button>

      {/* Desktop nav links. The 1280px budget is tight (≈17px spare for a logged-in admin in fr,
          which is why the FW badge hides at xl–2xl) — tests/e2e/nav-donate.spec.ts enforces it.
          Re-run that spec when adding a link or lengthening a nav string. */}
      <div className="hidden xl:flex gap-5 items-center text-sm whitespace-nowrap">
        <Link href="/" className="transition-colors hover:text-[var(--accent-amber)]"
          style={{ color: pathname === '/' ? 'var(--accent-amber)' : 'var(--text-secondary)' }}
          data-testid="nav-link-home">
          {t('home')}
        </Link>
        <Link href="/editor" className="transition-colors hover:text-[var(--accent-amber)]"
          style={{ color: pathname === '/editor' ? 'var(--accent-amber)' : 'var(--text-secondary)' }}
          data-testid="nav-link-editor">
          {t('editor')}
        </Link>
        <Link href="/playlists" className="transition-colors hover:text-[var(--accent-amber)]"
          style={{ color: pathname === '/playlists' ? 'var(--accent-amber)' : 'var(--text-secondary)' }}
          data-testid="nav-link-playlists">
          {t('playlists')}
        </Link>
        <Link href="/gallery" className="transition-colors hover:text-[var(--accent-amber)]"
          style={{ color: pathname === '/gallery' ? 'var(--accent-amber)' : 'var(--text-secondary)' }}
          data-testid="nav-link-gallery">
          {t('gallery')}
        </Link>
        <Link href="/help" className="transition-colors hover:text-[var(--accent-amber)]"
          style={{ color: pathname === '/help' ? 'var(--accent-amber)' : 'var(--text-secondary)' }}
          data-testid="nav-link-help">
          {t('help')}
        </Link>
        <Link href="/changelog" className="transition-colors hover:text-[var(--accent-amber)]"
          style={{ color: pathname === '/changelog' ? 'var(--accent-amber)' : 'var(--text-secondary)' }}
          data-testid="nav-link-changelog">
          {t('changelog')}
        </Link>
        <Link href={feedbackHref} title={t('feedbackTitle')} data-testid="nav-feedback-cta"
          className="flex items-center gap-1.5 whitespace-nowrap font-mono-display text-sm font-bold px-3.5 py-1.5 rounded transition-all hover:bg-[rgba(212,162,78,0.28)] hover:shadow-[0_0_12px_rgba(212,162,78,0.45)]"
          style={{
            border: '1px solid var(--accent-amber)',
            color: 'var(--accent-amber)',
            background: pathname === '/feedback' ? 'rgba(212,162,78,0.28)' : 'rgba(212,162,78,0.12)',
            textDecoration: 'none',
          }}>
          <span aria-hidden="true">💬</span>
          {t('feedback')}
        </Link>
        {username ? (
          <>
            <Link href="/profile" className="transition-colors hover:text-[var(--accent-amber)]"
              style={{ color: 'var(--text-secondary)' }} data-testid="nav-link-profile">
              {t('profile')}
            </Link>
            <Link href="/presets" className="transition-colors hover:text-[var(--accent-amber)]"
              style={{ color: 'var(--text-secondary)' }} data-testid="nav-link-presets">
              {t('presets')}
            </Link>
            <button onClick={handleLogout} data-testid="nav-logout"
              className="transition-colors hover:text-[var(--accent-amber)]"
              style={{ color: 'var(--text-secondary)' }}>
              {t('logout')}
            </button>
          </>
        ) : (
          <Link href="/auth/login" className="transition-colors hover:text-[var(--accent-amber)]"
            style={{ color: 'var(--text-secondary)' }} data-testid="nav-link-login">
            {tAuth('login')}
          </Link>
        )}
        <a
          href={DISCORD_INVITE_URL}
          {...EXTERNAL_LINK_ATTRS}
          aria-label={`${t('discordTitle')} ${t('opensNewTab')}`}
          title={t('discordTitle')}
          className="font-mono-display text-xs px-2.5 py-1 rounded transition-all flex items-center gap-1 bg-[rgba(88,101,242,0.08)] hover:bg-[rgba(88,101,242,0.2)] hover:shadow-[0_0_8px_rgba(88,101,242,0.3)]"
          style={{
            border: '1px solid rgba(88,101,242,0.3)',
            color: '#5865F2',
            textDecoration: 'none',
          }}
        >
          <svg width="16" height="12" viewBox="0 0 127.14 96.36" fill="currentColor" aria-hidden="true">
            <path d="M107.7,8.07A105.15,105.15,0,0,0,81.47,0a72.06,72.06,0,0,0-3.36,6.83A97.68,97.68,0,0,0,49,6.83,72.37,72.37,0,0,0,45.64,0,105.89,105.89,0,0,0,19.39,8.09C2.79,32.65-1.71,56.6.54,80.21h0A105.73,105.73,0,0,0,32.71,96.36,77.7,77.7,0,0,0,39.6,85.25a68.42,68.42,0,0,1-10.85-5.18c.91-.66,1.8-1.34,2.66-2a75.57,75.57,0,0,0,64.32,0c.87.71,1.76,1.39,2.66,2a68.68,68.68,0,0,1-10.87,5.19,77,77,0,0,0,6.89,11.1A105.25,105.25,0,0,0,126.6,80.22h0C129.24,52.84,122.09,29.11,107.7,8.07ZM42.45,65.69C36.18,65.69,31,60,31,53.19s5-12.5,11.45-12.5S54,46.36,53.89,53.19,48.84,65.69,42.45,65.69Zm42.24,0C78.41,65.69,73.25,60,73.25,53.19s5-12.5,11.44-12.5S96.23,46.36,96.12,53.19,91.08,65.69,84.69,65.69Z"/>
          </svg>
        </a>
        <a
          href={BUY_ME_A_COFFEE_URL}
          {...EXTERNAL_LINK_ATTRS}
          aria-label={`${t('supportCta')} ${t('opensNewTab')}`}
          title={t('supportCta')}
          data-testid="nav-support-cta-compact"
          {...trackAttrs('Support', 'BuyMeACoffee', 'nav-compact')}
          className="2xl:hidden font-mono-display text-xs px-2.5 py-1 rounded transition-all bg-[rgba(255,221,51,0.08)] hover:bg-[rgba(255,221,51,0.2)] hover:shadow-[0_0_8px_rgba(255,221,51,0.3)]"
          style={BMC_PILL_STYLE}
        >
          <span aria-hidden="true">🎸</span>
        </a>
        <a
          href={PAYPAL_ME_URL}
          {...EXTERNAL_LINK_ATTRS}
          aria-label={`${t('paypalTitle')} ${t('opensNewTab')}`}
          title={t('paypalTitle')}
          data-testid="nav-paypal-cta-compact"
          {...trackAttrs('Support', 'PayPal', 'nav-compact')}
          className="2xl:hidden font-mono-display text-xs font-bold px-2.5 py-1 rounded transition-all bg-[rgba(0,156,222,0.08)] hover:bg-[rgba(0,156,222,0.2)] hover:shadow-[0_0_8px_rgba(0,156,222,0.3)]"
          style={PAYPAL_STYLE}
        >
          {/* PayPal mark like the 🎸 pill beside it — the word would overflow the row at 1280px when logged in */}
          <PayPalMark />
        </a>
        <LocaleSwitcher />
        {role === 'ADMIN' && (
          <Link href="/admin" className="font-mono-display text-xs px-2.5 py-1 rounded transition-all relative"
            style={{
              border: '1px solid rgba(245,158,11,0.3)',
              color: 'var(--accent-amber)',
              background: pathname === '/admin' ? 'rgba(245,158,11,0.15)' : 'transparent',
            }}
            data-testid="nav-link-admin">
            {t('admin')}
            {newFeedback > 0 && (
              <span
                className="absolute -top-1.5 -left-1.5 min-w-[16px] h-4 px-1 rounded-full flex items-center justify-center font-mono-display text-[9px] font-bold leading-none"
                style={{ background: 'var(--accent-amber)', color: '#111' }}
                title={t('newFeedback', { count: newFeedback })}
                data-testid="nav-admin-feedback-badge"
              >
                💬{newFeedback > 99 ? '99+' : newFeedback}
              </span>
            )}
            {badgeCount > 0 && (
              <span
                className="absolute -top-1.5 -right-1.5 min-w-[16px] h-4 px-1 rounded-full flex items-center justify-center font-mono-display text-[9px] font-bold leading-none"
                style={{ background: badgeColor, color: '#fff' }}
                title={`${unresolvedCritical} critical · ${unresolvedError} error (unresolved)`}
              >
                {badgeCount > 99 ? '99+' : badgeCount}
              </span>
            )}
          </Link>
        )}
      </div>

      {/* Mobile nav menu */}
      {mobileOpen && (
        <div
          data-testid="nav-mobile-menu"
          className="xl:hidden absolute top-full left-0 right-0 flex flex-col gap-3 px-6 py-4 text-sm z-40"
          style={{ background: 'var(--bg-surface)', borderBottom: '1px solid var(--border-subtle)' }}
        >
          <Link href="/" onClick={() => setMobileOpen(false)} className="transition-colors hover:text-[var(--accent-amber)]"
            style={{ color: pathname === '/' ? 'var(--accent-amber)' : 'var(--text-secondary)' }}>
            {t('home')}
          </Link>
          <Link href="/editor" onClick={() => setMobileOpen(false)} className="transition-colors hover:text-[var(--accent-amber)]"
            style={{ color: pathname === '/editor' ? 'var(--accent-amber)' : 'var(--text-secondary)' }}>
            {t('editor')}
          </Link>
          <Link href="/playlists" onClick={() => setMobileOpen(false)} className="transition-colors hover:text-[var(--accent-amber)]"
            style={{ color: pathname === '/playlists' ? 'var(--accent-amber)' : 'var(--text-secondary)' }}>
            {t('playlists')}
          </Link>
          <Link href="/gallery" onClick={() => setMobileOpen(false)} className="transition-colors hover:text-[var(--accent-amber)]"
            style={{ color: pathname === '/gallery' ? 'var(--accent-amber)' : 'var(--text-secondary)' }}>
            {t('gallery')}
          </Link>
          <Link href="/help" onClick={() => setMobileOpen(false)} className="transition-colors hover:text-[var(--accent-amber)]"
            style={{ color: pathname === '/help' ? 'var(--accent-amber)' : 'var(--text-secondary)' }}>
            {t('help')}
          </Link>
          <Link href="/changelog" onClick={() => setMobileOpen(false)} className="transition-colors hover:text-[var(--accent-amber)]"
            style={{ color: pathname === '/changelog' ? 'var(--accent-amber)' : 'var(--text-secondary)' }}>
            {t('changelog')}
          </Link>
          {role === 'ADMIN' && (
            <Link href="/admin" onClick={() => setMobileOpen(false)}
              className="transition-colors hover:text-[var(--accent-amber)] relative"
              style={{ color: pathname === '/admin' ? 'var(--accent-amber)' : 'var(--text-secondary)' }}>
              {t('admin')}
              {newFeedback > 0 && (
                <span
                  className="inline-block min-w-[16px] h-4 px-1 rounded-full ml-2 font-mono-display text-[9px] font-bold leading-none text-center"
                  style={{ background: 'var(--accent-amber)', color: '#111', lineHeight: '16px' }}
                >
                  💬{newFeedback > 99 ? '99+' : newFeedback}
                </span>
              )}
              {badgeCount > 0 && (
                <span
                  className="inline-block min-w-[16px] h-4 px-1 rounded-full ml-2 font-mono-display text-[9px] font-bold leading-none text-center"
                  style={{ background: badgeColor, color: '#fff', lineHeight: '16px' }}
                >
                  {badgeCount > 99 ? '99+' : badgeCount}
                </span>
              )}
            </Link>
          )}
          {username ? (
            <>
              <Link href="/profile" onClick={() => setMobileOpen(false)} className="transition-colors hover:text-[var(--accent-amber)]"
                style={{ color: 'var(--text-secondary)' }}>
                {t('profile')}
              </Link>
              <Link href="/presets" onClick={() => setMobileOpen(false)} className="transition-colors hover:text-[var(--accent-amber)]"
                style={{ color: 'var(--text-secondary)' }}>
                {t('presets')}
              </Link>
              <button onClick={() => { setMobileOpen(false); handleLogout(); }}
                className="text-left transition-colors hover:text-[var(--accent-amber)]"
                style={{ color: 'var(--text-secondary)' }}>
                {t('logout')}
              </button>
            </>
          ) : (
            <Link href="/auth/login" onClick={() => setMobileOpen(false)} className="transition-colors hover:text-[var(--accent-amber)]"
              style={{ color: 'var(--text-secondary)' }}>
              {tAuth('login')}
            </Link>
          )}
          <a
            href={BUY_ME_A_COFFEE_URL}
            {...EXTERNAL_LINK_ATTRS}
            className="font-mono-display text-sm font-bold px-3 py-2 rounded text-center bg-[rgba(255,221,51,0.08)]"
            style={{
              border: '1px solid rgba(255,221,51,0.4)',
              color: '#ffdd33',
              textDecoration: 'none',
            }}
          >
            <span aria-hidden="true">🎸</span> {t('supportCta')}
            <span className="sr-only">{` ${t('opensNewTab')}`}</span>
          </a>
          <a
            href={PAYPAL_ME_URL}
            {...EXTERNAL_LINK_ATTRS}
            className="font-mono-display text-sm font-bold px-3 py-2 rounded text-center bg-[rgba(0,156,222,0.08)]"
            style={PAYPAL_STYLE}
          >
            {t('paypalCta')}
            <span className="sr-only">{` ${t('opensNewTab')}`}</span>
          </a>
          <div
            className="flex gap-2 items-center pt-3 flex-wrap"
            style={{ borderTop: '1px solid var(--border-subtle)' }}
          >
            {LOCALES.map((l) => {
              const meta = LOCALE_META[l];
              return (
                <button
                  key={l}
                  onClick={() => {
                    setMobileOpen(false);
                    router.replace(pathname, { locale: l });
                  }}
                  aria-label={meta.code}
                  className="font-mono-display text-xs px-2 py-1 rounded flex items-center gap-1"
                  style={{
                    border: locale === l ? '1px solid var(--accent-amber)' : '1px solid var(--border-subtle)',
                    color: locale === l ? 'var(--accent-amber)' : 'var(--text-secondary)',
                  }}
                >
                  <span aria-hidden="true">{meta.flag}</span>
                  <span>{meta.code}</span>
                </button>
              );
            })}
          </div>
        </div>
      )}
    </nav>
  );
}
