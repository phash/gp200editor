import { useTranslations } from 'next-intl';

/** Always-visible beta notice above the /nam converter. */
export function NamBetaWarning() {
  const t = useTranslations('namConvert');
  const points = [t('betaUnofficial'), t('betaPowerCycle'), t('betaBackup'), t('betaBrowser')];
  return (
    <section
      data-testid="nam-beta-warning"
      aria-labelledby="nam-beta-title"
      className="rounded-lg px-4 py-3 mb-6"
      style={{
        border: '1px solid rgba(212,162,78,0.45)',
        background: 'linear-gradient(180deg, rgba(212,162,78,0.10), rgba(212,162,78,0.03))',
      }}
    >
      <h2 id="nam-beta-title" className="flex items-center gap-2 font-mono-display text-sm font-bold uppercase tracking-wider mb-2" style={{ color: 'var(--accent-amber)' }}>
        <span
          aria-hidden
          style={{
            width: 8, height: 8, borderRadius: '50%', background: 'var(--accent-amber)',
            boxShadow: '0 0 6px var(--accent-amber)', flexShrink: 0,
          }}
        />
        {t('betaTitle')}
      </h2>
      <ul className="list-disc pl-5 space-y-1 text-sm" style={{ color: 'var(--text-primary)' }}>
        {points.map((p) => <li key={p}>{p}</li>)}
      </ul>
      <p className="text-xs mt-2" style={{ color: 'var(--text-secondary)' }}>{t('privacyNote')}</p>
    </section>
  );
}
