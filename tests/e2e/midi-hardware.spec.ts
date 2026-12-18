/**
 * GP-200 Hardware MIDI — Push preset via UI
 */
import { test, expect, chromium } from '@playwright/test';
import * as fs from 'fs';
import * as path from 'path';
import * as os from 'os';

const PRST_FILE = 'prst/63-B American Idiot.prst';
const TARGET_LABEL = '63C';
const SCREENSHOTS = path.join(os.tmpdir(), 'gp200-hw-test');

// A slot write uses the #80 timing (400 ms settle per effect change, >=40 ms
// between params, two passes): ~19 s for 11 blocks before the save-commit.
const SLOT_WRITE_TIMEOUT_MS = 60_000;

test('Push preset to GP-200 via UI', async () => {
  test.setTimeout(150_000);
  fs.mkdirSync(SCREENSHOTS, { recursive: true });

  const browser = await chromium.launch({ channel: 'chrome', headless: false });
  const context = await browser.newContext({ permissions: ['midi', 'midi-sysex'] });
  const page = await context.newPage();

  page.on('dialog', async d => { console.log(`DIALOG: ${d.message()}`); await d.accept(); });
  page.on('console', msg => {
    if (msg.text().includes('[GP-200]')) console.log(`  MIDI: ${msg.text()}`);
  });

  try {
    const baseURL = process.env.BASE_URL ?? 'http://localhost:3000';
    await page.goto(`${baseURL}/de/editor`);
    console.log('1. Page loaded');

    // Upload .prst
    const prstBuffer = fs.readFileSync(path.resolve(PRST_FILE));
    await page.locator('[data-testid="file-input"]').setInputFiles({
      name: 'American Idiot.prst',
      mimeType: 'application/octet-stream',
      buffer: prstBuffer,
    });
    await expect(page.getByTestId('patch-name-input')).toHaveValue('American Idiot', { timeout: 5_000 });
    console.log('2. Preset loaded');

    // Connect
    await page.getByRole('button', { name: 'Verbinden' }).click();
    await expect(
      page.getByTestId('device-status-bar').getByText('GP-200')
    ).toBeVisible({ timeout: 10_000 });
    console.log('3. Connected');

    // Click Push
    const pushBtn = page.getByTestId('device-status-bar').getByRole('button', { name: 'Speichern', exact: true });
    await expect(pushBtn).toBeEnabled({ timeout: 3_000 });
    await pushBtn.click();
    console.log('4. Clicked Push');

    // Immediate screenshot (outside project dir to avoid HMR)
    await page.screenshot({ path: path.join(SCREENSHOTS, '01-after-push-click.png') });
    console.log(`5. Screenshot: ${SCREENSHOTS}/01-after-push-click.png`);

    // Check what's on the page
    const bodyText = await page.locator('body').innerText({ timeout: 3_000 });
    const hasBrowser = bodyText.includes('Preset');
    console.log(`6. Page has "Preset": ${hasBrowser}`);
    console.log(`   First 200 chars: ${bodyText.substring(0, 200).replace(/\n/g, ' | ')}`);

    // Try to find slot browser overlay
    const overlay = page.locator('.fixed.inset-0');
    const overlayCount = await overlay.count();
    console.log(`7. .fixed.inset-0 count: ${overlayCount}`);

    if (overlayCount > 0) {
      console.log('   Slot browser found! Proceeding...');

      // Search for slot
      const input = overlay.locator('input').first();
      await input.fill(TARGET_LABEL);
      await page.waitForTimeout(500);

      // Select slot
      const slot = overlay.locator('button').filter({ hasText: TARGET_LABEL }).first();
      if (await slot.count() > 0) {
        await slot.click();
        console.log(`8. Selected ${TARGET_LABEL}`);

        // Confirm
        const confirm = overlay.locator('button').filter({ hasText: /Speichern nach/ });
        if (await confirm.count() > 0) {
          await confirm.click();
          console.log('9. Confirmed push');
          // 'done' is reported only after the save-commit went out. Closing
          // the browser earlier aborts the write and nothing is saved.
          const status = page.getByTestId('device-status-bar');
          await expect(page.getByTestId('push-progress')).toContainText('An Gerät gesendet', { timeout: SLOT_WRITE_TIMEOUT_MS });
          await expect(status).toContainText('American Idiot');
          console.log('10. Done — slot write committed');
          await page.screenshot({ path: path.join(SCREENSHOTS, '02-push-done.png') });
        } else {
          throw new Error('No confirm button found');
        }
      } else {
        throw new Error(`No slot button "${TARGET_LABEL}" found`);
      }
    } else {
      // Debug: dump all fixed/overlay elements
      const fixedEls = await page.locator('[class*="fixed"]').count();
      throw new Error(`No slot browser overlay found (elements with "fixed" class: ${fixedEls})`);
    }

  } finally {
    await context.close();
    await browser.close();
  }
});
