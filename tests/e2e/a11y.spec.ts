import { test, expect } from '@playwright/test';
import { AxeBuilder } from '@axe-core/playwright';

test.describe('A11y: Home Page', () => {
  test('hat keine kritischen Accessibility-Verstöße', async ({ page }) => {
    await page.goto('/de');
    const results = await new AxeBuilder({ page })
      .withTags(['wcag2a', 'wcag2aa'])
      .analyze();
    expect(results.violations).toHaveLength(0);
  });
});

test.describe('A11y: Editor Page', () => {
  test('hat keine kritischen Accessibility-Verstöße', async ({ page }) => {
    await page.goto('/de/editor');
    const results = await new AxeBuilder({ page })
      .withTags(['wcag2a', 'wcag2aa'])
      .analyze();
    expect(results.violations).toHaveLength(0);
  });
});

test.describe('A11y: NAM Beta Page', () => {
  test('hat keine kritischen Accessibility-Verstöße', async ({ page }) => {
    await page.goto('/de/nam', { waitUntil: 'domcontentloaded' });
    await expect(page.getByTestId('nam-dropzone')).toBeVisible();
    const results = await new AxeBuilder({ page })
      .withTags(['wcag2a', 'wcag2aa'])
      .analyze();
    expect(results.violations).toHaveLength(0);
  });

  test('Fehlerzustand (ungültige Datei) hat keine Accessibility-Verstöße', async ({ page }) => {
    await page.goto('/de/nam', { waitUntil: 'domcontentloaded' });
    // Hydration: a file chosen before React attaches onChange would be ignored ('load' capped: Matomo).
    await page.waitForLoadState('load', { timeout: 15_000 }).catch(() => undefined);
    await page.getByTestId('nam-dropzone').locator('input[type="file"]').setInputFiles({
      name: 'broken.nam',
      mimeType: 'application/json',
      buffer: Buffer.from('not json'),
    });
    await expect(page.getByTestId('nam-error')).toBeVisible();
    const results = await new AxeBuilder({ page })
      .withTags(['wcag2a', 'wcag2aa'])
      .analyze();
    expect(results.violations).toHaveLength(0);
  });
});
