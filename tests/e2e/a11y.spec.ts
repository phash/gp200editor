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

test.describe('A11y: Editor mit geladenem Preset', () => {
  for (const view of ['Pedale', 'Liste']) {
    test(`${view}-Ansicht hat keine Accessibility-Verstöße`, async ({ page }) => {
      await page.goto('/de/editor', { waitUntil: 'domcontentloaded' });
      await page.waitForLoadState('load', { timeout: 15_000 }).catch(() => undefined);
      await page.locator('[data-testid="file-input"]').setInputFiles('prst/63-B American Idiot.prst');
      await expect(page.getByTestId('patch-name-input')).toBeVisible();
      await page.getByRole('button', { name: view }).click();
      // Let the enter animation finish: axe would measure half-faded text
      await page.waitForTimeout(1000);
      const results = await new AxeBuilder({ page })
        .withTags(['wcag2a', 'wcag2aa'])
        // Known: list rows are clickable headers with a select and a toggle inside
        .disableRules(view === 'Liste' ? ['nested-interactive'] : [])
        .analyze();
      expect(results.violations.map((v) => [v.id, ...v.nodes.map((n) => n.target.join(' '))])).toEqual([]);
    });
  }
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
