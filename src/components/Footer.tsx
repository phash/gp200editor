import { useTranslations } from 'next-intl';
import { Link } from '@/i18n/routing';
import { BUY_ME_A_COFFEE_URL, PAYPAL_ME_URL, EXTERNAL_LINK_ATTRS } from '@/lib/externalLinks';
import { trackAttrs } from '@/lib/analytics';

export function Footer() {
  const t = useTranslations('footer');
  const tNav = useTranslations('nav');
  const newTab = <span className="sr-only">{` ${tNav('opensNewTab')}`}</span>;
  return (
    <footer
      role="contentinfo"
      className="px-6 py-4 text-xs text-center"
      style={{ color: 'var(--text-muted)', borderTop: '1px solid var(--border-subtle)', background: 'var(--bg-surface)' }}
      data-testid="footer"
    >
      <p className="mb-2 text-sm" style={{ color: 'var(--text-secondary)' }} data-testid="footer-donate-text">
        {t('donateText')}
      </p>
      <div className="mb-3 flex flex-wrap items-center justify-center gap-3">
        <a
          href={BUY_ME_A_COFFEE_URL}
          {...EXTERNAL_LINK_ATTRS}
          data-testid="footer-support-cta"
          {...trackAttrs('Support', 'BuyMeACoffee', 'footer')}
          className="inline-flex items-center gap-2 font-mono-display text-sm font-bold px-5 py-2 rounded transition-all bg-[rgba(255,221,51,0.08)] hover:bg-[rgba(255,221,51,0.2)] hover:shadow-[0_0_12px_rgba(255,221,51,0.4)]"
          style={{
            border: '1px solid rgba(255,221,51,0.4)',
            color: '#ffdd33',
            textDecoration: 'none',
          }}
        >
          <span aria-hidden="true">🎸</span>
          {t('supportCta')}
          {newTab}
        </a>
        <a
          href={PAYPAL_ME_URL}
          {...EXTERNAL_LINK_ATTRS}
          data-testid="footer-paypal-cta"
          {...trackAttrs('Support', 'PayPal', 'footer')}
          className="inline-flex items-center gap-2 font-mono-display text-sm font-bold px-5 py-2 rounded transition-all bg-[rgba(0,156,222,0.08)] hover:bg-[rgba(0,156,222,0.2)] hover:shadow-[0_0_12px_rgba(0,156,222,0.4)]"
          style={{
            border: '1px solid rgba(0,156,222,0.4)',
            color: '#4cc2ff',
            textDecoration: 'none',
          }}
        >
          {t('paypalCta')}
          {newTab}
        </a>
      </div>
      {t('disclaimer')}
      <span style={{ margin: '0 8px' }}>·</span>
      <Link
        href="/legal"
        style={{ color: 'var(--text-secondary)', textDecoration: 'underline' }}
      >
        {t('legal')}
      </Link>
      <span style={{ margin: '0 8px' }}>·</span>
      <Link
        href="/guides"
        style={{ color: 'var(--text-secondary)', textDecoration: 'underline' }}
      >
        {t('guides')}
      </Link>
      <span style={{ margin: '0 8px' }}>·</span>
      <Link
        href="/feedback"
        style={{ color: 'var(--accent-amber)', textDecoration: 'underline' }}
        data-testid="footer-feedback-link"
      >
        {t('feedback')}
      </Link>
      <span style={{ margin: '0 8px' }}>·</span>
      {t('poweredBy')}{' '}
      <a
        href="https://phash.de"
        {...EXTERNAL_LINK_ATTRS}
        style={{ color: 'var(--accent-amber)', textDecoration: 'underline' }}
      >
        phash.de
        {newTab}
      </a>
      <span style={{ margin: '0 8px' }}>·</span>
      <a
        href="mailto:phash@phash.de"
        style={{ color: 'var(--text-muted)', textDecoration: 'none' }}
      >
        Contact
      </a>
    </footer>
  );
}
