import type { Metadata } from 'next';
import { getTranslations } from 'next-intl/server';
import { buildAlternates, type Locale } from '@/lib/hreflang';
import { NamConverter } from '@/components/nam/NamConverter';
import { NamLicenses } from '@/components/nam/NamLicenses';

type Props = { params: Promise<{ locale: Locale }> };

export async function generateMetadata({ params }: Props): Promise<Metadata> {
  const { locale } = await params;
  const t = await getTranslations({ locale, namespace: 'namConvert' });
  return {
    title: t('metaTitle'),
    description: t('metaDescription'),
    // Public but unlisted beta (Manuel 2026-12-20): reachable by direct link only —
    // not in sitemap, navbar or help, and no SEO goal until the device listening test.
    robots: { index: false, follow: false },
    alternates: buildAlternates('/nam', locale),
  };
}

export default async function NamPage() {
  const t = await getTranslations('namConvert');
  return (
    <main className="max-w-3xl mx-auto px-4 py-10 w-full">
      <h1
        className="font-mono-display text-3xl font-bold tracking-tight mb-3"
        style={{ color: 'var(--accent-amber)' }}
      >
        {t('title')}
      </h1>
      <p className="text-sm md:text-base mb-6" style={{ color: 'var(--text-secondary)' }}>
        {t('intro')}
      </p>
      <NamConverter />
      <NamLicenses />
    </main>
  );
}
