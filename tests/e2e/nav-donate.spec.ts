import { test, expect, type Page } from '@playwright/test';

// The top bar carries the donation buttons at every width. These checks make
// sure the PayPal button is on screen and that nothing in the bar overflows
// or overlaps — logged out and in the widest state (admin, all links shown).

const WIDTHS = [320, 360, 375, 390, 768, 1024, 1279, 1280, 1535, 1536, 1920];
// /help in every locale, plus /editor (different active-link styling, same budget).
const LOCALE_PATHS = ['/help', '/de/help', '/es/help', '/fr/help', '/it/help', '/pt/help', '/pt-BR/help', '/editor', '/fr/editor'];

async function mockAdmin(page: Page) {
  await page.route('**/api/profile', (r) =>
    r.fulfill({ json: { username: 'a-rather-long-username', role: 'ADMIN' } }));
  await page.route('**/api/admin/stats', (r) =>
    r.fulfill({ json: { unresolvedCritical: 120, unresolvedError: 3, newFeedback: 150 } }));
}

/** Visible links/buttons of the bar itself (the hamburger menu is not open). */
async function barLayout(page: Page) {
  return page.locator('nav[role="navigation"]').first().evaluate((nav) => {
    const items = Array.from(nav.querySelectorAll<HTMLElement>('a, button'))
      .filter((el) => el.offsetParent !== null && el.getBoundingClientRect().width > 0)
      .map((el) => {
        const r = el.getBoundingClientRect();
        return { id: el.dataset.testid ?? el.textContent?.trim() ?? '', left: r.left, right: r.right, top: r.top, bottom: r.bottom };
      });
    return {
      viewport: window.innerWidth,
      navScroll: nav.scrollWidth,
      navClient: nav.clientWidth,
      items,
    };
  });
}

for (const admin of [false, true]) {
  for (const path of LOCALE_PATHS) {
    test(`donation buttons fit the top bar on ${path}${admin ? ' (admin)' : ''}`, async ({ page }) => {
      if (admin) await mockAdmin(page);
      await page.setViewportSize({ width: 1280, height: 800 });
      await page.goto(path, { waitUntil: 'domcontentloaded' });
      if (admin) await expect(page.getByTestId('nav-link-admin')).toBeAttached();
      await page.evaluate(() => document.fonts.ready);

      for (const width of WIDTHS) {
        await page.setViewportSize({ width, height: 800 });
        const layout = await barLayout(page);
        const where = `${path} @ ${width}px${admin ? ' admin' : ''}`;

        expect(layout.navScroll, `nav overflows ${where}`).toBeLessThanOrEqual(layout.navClient);

        const paypal = layout.items.filter((i) => i.id.startsWith('nav-paypal-cta'));
        expect(paypal.length, `exactly one PayPal button ${where}`).toBe(1);
        const bmc = layout.items.filter((i) => i.id.startsWith('nav-support-cta'));
        // The guitar button sits beside PayPal from 640px; below that only in the hamburger menu.
        expect(bmc.length, `BMC button ${where}`).toBe(width >= 640 ? 1 : 0);

        for (const it of layout.items) {
          expect(it.left, `${it.id} cut off left ${where}`).toBeGreaterThanOrEqual(0);
          expect(it.right, `${it.id} cut off right ${where}`).toBeLessThanOrEqual(layout.viewport);
        }
        const row = [...layout.items].sort((a, b) => a.left - b.left);
        for (let i = 1; i < row.length; i++) {
          const a = row[i - 1], b = row[i];
          const sameLine = a.top < b.bottom && b.top < a.bottom;
          if (sameLine) expect(b.left, `${a.id} overlaps ${b.id} ${where}`).toBeGreaterThanOrEqual(a.right - 0.5);
        }
      }
    });
  }
}

test('compact PayPal pill in the desktop row shows the PayPal mark next to the guitar pill', async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 800 });
  await page.goto('/help', { waitUntil: 'domcontentloaded' });
  const pill = page.getByTestId('nav-paypal-cta-compact');
  await expect(pill).toBeVisible();
  await expect(pill).toHaveAccessibleName(/^PayPal/);
  await expect(pill).toHaveText('P', { useInnerText: true });
  await expect(page.getByTestId('nav-support-cta-compact')).toBeVisible();
  await page.setViewportSize({ width: 1536, height: 800 });
  await expect(pill).toBeHidden();
  await expect(page.getByTestId('nav-paypal-cta')).toBeVisible();
  await expect(page.getByTestId('nav-support-cta')).toBeVisible();
});

test('PayPal pill in the mobile bar shows the word from 360px and a mark below', async ({ page }) => {
  await page.setViewportSize({ width: 320, height: 700 });
  await page.goto('/help', { waitUntil: 'domcontentloaded' });
  const pill = page.getByTestId('nav-paypal-cta-mobile');
  await expect(pill).toBeVisible();
  await expect(pill).toHaveAttribute('href', 'https://paypal.me/mroedig');
  await expect(pill).toHaveAccessibleName(/^PayPal/);
  await expect(pill).toHaveText('P', { useInnerText: true });
  await expect(page.getByTestId('nav-support-cta-mobile')).toBeHidden();
  await page.setViewportSize({ width: 390, height: 700 });
  await expect(pill).toHaveText('PayPal', { useInnerText: true });
  await page.setViewportSize({ width: 768, height: 700 });
  await expect(page.getByTestId('nav-support-cta-mobile')).toBeVisible();
  await expect(page.getByTestId('nav-support-cta-mobile')).toHaveAttribute('href', 'https://buymeacoffee.com/phash');
});
