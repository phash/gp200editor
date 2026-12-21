import { test, expect } from '@playwright/test';
import { readFile } from 'node:fs/promises';
import path from 'node:path';

// /nam: unlisted beta page that converts a .nam model to a SnapTone VTSI in a Web Worker.
// First real-browser proof that the worker loads the content-hashed wasm assets under the CSP.
// Prints NAM_TOTAL_MS=<n> per model (file selected → result shown) for the runtime check.

const TESTDATA = path.join(__dirname, '..', '..', 'wasm', 'nam', 'testdata');
const BUDGET_MS = 30_000;
const VTSI_SIZE = 8192;

test.describe('/nam beta page', () => {
  test('is unlisted: beta warning, noindex, no navbar link', async ({ page }) => {
    await page.goto('/nam', { waitUntil: 'domcontentloaded' });
    await expect(page.getByTestId('nam-beta-warning')).toBeVisible();
    await expect(page.locator('meta[name="robots"]')).toHaveAttribute('content', /noindex/);

    const navPaths = await page.locator('nav a[href]').evaluateAll((links) =>
      links.map((a) => new URL((a as HTMLAnchorElement).href).pathname),
    );
    expect(navPaths.length).toBeGreaterThan(0);
    expect(navPaths.filter((p) => /\/nam\/?$/.test(p))).toEqual([]);
  });

  for (const model of ['wavenet.nam', 'lstm.nam', 'A2.nam']) {
    test(`converts ${model} in the browser and downloads an 8192-byte VTSI`, async ({ page }) => {
      test.setTimeout(120_000);
      const wasmResponses: { url: string; type: string | undefined; status: number }[] = [];
      page.on('response', (res) => {
        if (res.url().endsWith('.wasm')) {
          wasmResponses.push({ url: res.url(), type: res.headers()['content-type'], status: res.status() });
        }
      });

      await page.goto('/nam', { waitUntil: 'domcontentloaded' });
      const input = page.getByTestId('nam-dropzone').locator('input[type="file"]');
      // Hydration: a file selected before React attaches onChange would be ignored.
      // 'load' can hang on Matomo, so it is only waited for with a cap.
      await page.waitForLoadState('load', { timeout: 15_000 }).catch(() => undefined);

      const started = Date.now();
      await input.setInputFiles(path.join(TESTDATA, model));
      await expect(page.getByTestId('nam-result')).toBeVisible({ timeout: 60_000 });
      const totalMs = Date.now() - started;
      console.log(`NAM_TOTAL_MS=${totalMs} model=${model}`);
      await expect(page.getByTestId('nam-error')).toHaveCount(0);

      const downloadPromise = page.waitForEvent('download');
      await page.getByTestId('nam-download').click();
      const download = await downloadPromise;
      const file = await download.path();
      expect(file).toBeTruthy();
      const bytes = await readFile(file!);
      expect(bytes.length).toBe(VTSI_SIZE);

      // Both wasm modules come from /_next/static/media with the wasm MIME type
      // (required for WebAssembly.instantiateStreaming).
      expect(wasmResponses.length).toBeGreaterThanOrEqual(2);
      for (const r of wasmResponses) {
        expect(r.url).toContain('/_next/static/media/');
        expect(r.status).toBe(200);
        expect(r.type).toBe('application/wasm');
      }
      console.log(`NAM_WASM=${wasmResponses.map((r) => `${path.basename(r.url)}:${r.type}`).join(',')}`);

      expect(totalMs).toBeLessThan(BUDGET_MS);
    });
  }
});
