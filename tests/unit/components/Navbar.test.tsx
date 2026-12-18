import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen, fireEvent, within } from '@testing-library/react';
import { Navbar } from '@/components/Navbar';
import { BUY_ME_A_COFFEE_URL, PAYPAL_ME_URL } from '@/lib/externalLinks';
import en from '../../../messages/en.json';

// Real English strings, so a renamed or missing key fails instead of
// silently rendering the key name.
vi.mock('next-intl', () => ({
  useLocale: () => 'en',
  useTranslations: (ns: 'nav' | 'auth') => (key: string) => {
    const table = (en as unknown as Record<string, Record<string, string>>)[ns];
    return table?.[key] ?? `MISSING:${ns}.${key}`;
  },
}));
vi.mock('@/i18n/routing', () => ({
  Link: ({ href, children, ...rest }: { href: string; children: React.ReactNode }) => (
    <a href={href} {...rest}>{children}</a>
  ),
  useRouter: () => ({ push: vi.fn(), replace: vi.fn(), refresh: vi.fn() }),
  usePathname: () => '/editor',
  LOCALES: ['de', 'en', 'es', 'fr', 'it', 'pt', 'pt-BR'] as const,
}));
vi.mock('@/components/LocaleSwitcher', () => ({ LocaleSwitcher: () => null }));

const NEW_TAB = en.nav.opensNewTab;
const PAYPAL_NAME = `${en.nav.paypalTitle} ${NEW_TAB}`;

function expectExternalDonationLink(el: HTMLElement, href: string) {
  expect(el.tagName).toBe('A');
  expect(el.getAttribute('href')).toBe(href);
  expect(el.getAttribute('target')).toBe('_blank');
  expect(el.getAttribute('rel')).toBe('noopener noreferrer');
}

describe('Navbar donation links', () => {
  beforeEach(() => {
    vi.stubGlobal('fetch', vi.fn(() => Promise.resolve({ ok: false, json: () => Promise.resolve(null) })));
  });

  it('keeps the full Buy-Me-a-Coffee button', () => {
    render(<Navbar />);
    expectExternalDonationLink(screen.getByTestId('nav-support-cta'), BUY_ME_A_COFFEE_URL);
  });

  it('shows a full PayPal button next to Buy Me a Coffee (wide screens)', () => {
    render(<Navbar />);
    const paypal = screen.getByTestId('nav-paypal-cta');
    expectExternalDonationLink(paypal, PAYPAL_ME_URL);
    expect(paypal.textContent).toContain(en.nav.paypalCta);
    // Donation context in the name at every width, visible word first (WCAG 2.5.3).
    expect(paypal.getAttribute('aria-label')).toBe(PAYPAL_NAME);
    expect(en.nav.paypalTitle.startsWith(en.nav.paypalCta)).toBe(true);
    // Same wrapper as the BMC button, so both appear and hide together.
    expect(paypal.parentElement).toBe(screen.getByTestId('nav-support-cta').parentElement);
  });

  it('shows a compact PayPal pill in the desktop link row next to the guitar pill', () => {
    render(<Navbar />);
    const pill = screen.getByTestId('nav-paypal-cta-compact');
    expectExternalDonationLink(pill, PAYPAL_ME_URL);
    expect(pill.getAttribute('aria-label')).toBe(PAYPAL_NAME);
    // Visible mark is a single "P" (the second P of the logo is a pseudo-element).
    expect(pill.textContent).toBe('P');
    const bmcPill = screen.getByTestId('nav-support-cta-compact');
    expectExternalDonationLink(bmcPill, BUY_ME_A_COFFEE_URL);
    expect(bmcPill.getAttribute('aria-label')).toBe(`${en.nav.supportCta} ${NEW_TAB}`);
  });

  it('shows a PayPal pill in the always-visible mobile top bar, next to feedback', () => {
    render(<Navbar />);
    const pill = screen.getByTestId('nav-paypal-cta-mobile');
    expectExternalDonationLink(pill, PAYPAL_ME_URL);
    expect(pill.getAttribute('aria-label')).toBe(PAYPAL_NAME);
    expect(pill.parentElement).toBe(screen.getByTestId('nav-feedback-cta-mobile').parentElement);
  });

  it('shows the guitar pill beside the mobile PayPal pill from 640px', () => {
    render(<Navbar />);
    const bmc = screen.getByTestId('nav-support-cta-mobile');
    expectExternalDonationLink(bmc, BUY_ME_A_COFFEE_URL);
    expect(bmc.getAttribute('aria-label')).toBe(`${en.nav.supportCta} ${NEW_TAB}`);
    expect(bmc.className).toMatch(/(^| )hidden( |$)/);
    expect(bmc.className).toContain('sm:flex');
    expect(bmc.parentElement).toBe(screen.getByTestId('nav-paypal-cta-mobile').parentElement);
  });

  it('tells screen readers that every external link opens a new tab', () => {
    render(<Navbar />);
    fireEvent.click(screen.getByRole('button', { name: en.nav.menuAria }));
    const external = screen.getAllByRole('link').filter((l) => l.getAttribute('target') === '_blank');
    expect(external.length).toBeGreaterThanOrEqual(8);
    external.forEach((l) => {
      const name = l.getAttribute('aria-label') ?? l.textContent ?? '';
      expect(name, l.getAttribute('href') ?? '').toContain(NEW_TAB);
    });
  });

  it('every PayPal link has an accessible name mentioning PayPal', () => {
    render(<Navbar />);
    const links = screen.getAllByRole('link', { name: /paypal/i });
    expect(links.length).toBeGreaterThanOrEqual(3);
    links.forEach((l) => {
      expect(l.getAttribute('href')).toBe(PAYPAL_ME_URL);
      expect(l.getAttribute('aria-label') ?? l.textContent).toMatch(/^PayPal/);
    });
  });

  it('still lists both donation links in the hamburger menu', () => {
    render(<Navbar />);
    fireEvent.click(screen.getByRole('button', { name: en.nav.menuAria }));
    const menu = screen.getByTestId('nav-mobile-menu');
    expectExternalDonationLink(within(menu).getByRole('link', { name: /PayPal/ }), PAYPAL_ME_URL);
    expectExternalDonationLink(within(menu).getByRole('link', { name: /^Buy me a guitar\s*\(opens in new tab\)$/ }), BUY_ME_A_COFFEE_URL);
  });
});
