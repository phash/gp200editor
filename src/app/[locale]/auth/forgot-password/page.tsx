'use client';

import { useEffect, useState } from 'react';
import { useTranslations } from 'next-intl';
import { Link } from '@/i18n/routing';

export default function ForgotPasswordPage() {
  const t = useTranslations('auth');
  // Until React hydrates, a click would submit the native form as GET.
  const [hydrated, setHydrated] = useState(false);
  useEffect(() => setHydrated(true), []);
  const [email, setEmail] = useState('');
  const [sent, setSent] = useState(false);
  const [loading, setLoading] = useState(false);

  async function handleSubmit(e: React.FormEvent) {
    e.preventDefault();
    setLoading(true);
    try {
      await fetch('/api/auth/forgot-password', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ email }),
      });
    } finally {
      setLoading(false);
      setSent(true);
    }
  }

  return (
    <div className="flex items-center justify-center flex-1 px-4 py-16">
      <div
        className="w-full max-w-sm rounded-lg p-6"
        style={{
          background: 'var(--bg-surface)',
          border: '1px solid var(--border-subtle)',
          boxShadow: '0 4px 24px rgba(0,0,0,0.4), inset 0 1px 0 rgba(255,255,255,0.03)',
        }}
      >
        <h1
          className="font-label text-xl font-bold tracking-tight mb-6"
          style={{ color: 'var(--accent-bone)' }}
        >
          {t('forgotPasswordTitle')}
        </h1>
        {sent ? (
          <div>
            <p
              className="text-sm mb-4 rounded px-3 py-2"
              data-testid="forgot-password-sent"
              style={{
                color: 'var(--accent-green)',
                background: 'var(--glow-green)',
                border: '1px solid rgba(78, 196, 106, 0.25)',
              }}
            >
              {t('forgotPasswordSent')}
            </p>
            <Link
              href="/auth/login"
              className="text-sm transition-colors text-accent-bone hover:text-text-primary"
            >
              {t('backToLogin')}
            </Link>
          </div>
        ) : (
          <form method="post" onSubmit={handleSubmit} className="flex flex-col gap-4">
            <div>
              <label
                className="block font-label text-[11px] font-medium tracking-wider uppercase mb-1.5"
                htmlFor="email"
                style={{ color: 'var(--text-secondary)' }}
              >
                {t('email')}
              </label>
              <input
                id="email"
                name="email"
                type="email"
                value={email}
                onChange={(e) => setEmail(e.target.value)}
                required
                className="w-full rounded px-3 py-2 text-sm focus:outline-none transition-shadow"
                style={{
                  background: 'var(--bg-elevated)',
                  border: '1px solid var(--border-active)',
                  color: 'var(--text-primary)',
                }}
                onFocus={(e) => {
                  e.currentTarget.style.borderColor = 'var(--accent-bone)';
                  e.currentTarget.style.boxShadow = '0 0 0 2px var(--glow-bone)';
                }}
                onBlur={(e) => {
                  e.currentTarget.style.borderColor = 'var(--border-active)';
                  e.currentTarget.style.boxShadow = 'none';
                }}
              />
            </div>
            <button
              type="submit"
              disabled={!hydrated || loading}
              className="w-full font-label text-sm font-bold tracking-wider uppercase rounded py-2.5 transition-all duration-150 disabled:opacity-50 bg-brand border border-brand text-brand-ink hover:bg-brand-hover hover:shadow-[0_0_20px_var(--glow-bone)] disabled:hover:bg-[var(--glow-bone)] disabled:hover:text-accent-bone disabled:hover:shadow-glow-bone"
            >
              {loading ? t('loading') : t('sendResetButton')}
            </button>
          </form>
        )}
      </div>
    </div>
  );
}
