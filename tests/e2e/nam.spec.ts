import { test, expect } from '@playwright/test';
import { readFile } from 'node:fs/promises';
import path from 'node:path';
import AxeBuilder from '@axe-core/playwright';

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

  test('writes to DST SnapTone 3 and reports what the slot lists (simulated GP-200)', async ({ page }) => {
    test.setTimeout(120_000);
    // Simulated device: answers the handshake, keeps slot names from the uploaded stream itself.
    await page.addInitScript(() => {
      const HEAD = [0xf0, 0x21, 0x25, 0x7e, 0x47, 0x50, 0x2d, 0x32];
      const names: Record<number, number[]> = {};
      let stream: number[] = [];
      const input = { name: 'GP-200 (simulated)', onmidimessage: null as null | ((e: { data: Uint8Array }) => void) };
      const reply = (m: Uint8Array, ms = 5) => setTimeout(() => input.onmidimessage?.({ data: m }), ms);
      const blank = (sub: number, len: number) => {
        const m = new Uint8Array(len);
        m.set([...HEAD, 0x12, sub]);
        m[len - 1] = 0xf7;
        return m;
      };
      const unpack = (m: Uint8Array) => {
        const out: number[] = [];
        for (let i = 13; i + 1 < m.length - 1; i += 2) out.push((m[i] << 4) | m[i + 1]);
        return out;
      };
      let small = 0;
      const send = (raw: Uint8Array | number[]) => {
        const m = new Uint8Array(raw);
        const data = unpack(m);
        if (m[8] === 0x12 && m[9] === 0x1c && m[10] === 0x40) {
          stream = m[11] === 0 && m[12] === 0 ? data : stream.concat(data);
          if (stream.length === 8220) names[stream[4]] = stream.slice(12, 28);
          return;
        }
        if (m[8] !== 0x11) return;
        if (m[9] === 0x1c && data[0] === 0x12 && data[1] === 0x10) {
          const name = names[data[4]] ?? [];
          const rec = [0x12, 0x10, 0x18, 0, data[4], 0, name.length ? 0 : 1, 0, 0, 0, 0, 0, ...name];
          const r = blank(0x1c, 70);
          rec.forEach((b, i) => { r[13 + i * 2] = b >> 4; r[14 + i * 2] = b & 0x0f; });
          reply(r);
        } else if (m[9] === 0x04) {
          if (++small === 1) reply(blank(0x08, 31));
          else for (let i = 0; i < 5; i++) reply(blank(0x4e, 100), 5 * (i + 1));
        } else if (m[9] === 0x0a) reply(blank(0x0a, 34));
        else if (m[9] === 0x1c) reply(blank(0x1c, 80));
        else if (m[9] === 0x10) for (let i = 0; i < 7; i++) reply(blank(0x18, 62), 5 * (i + 1));
      };
      Object.defineProperty(navigator, 'requestMIDIAccess', {
        configurable: true,
        value: async () => ({
          inputs: new Map([['i', input]]),
          outputs: new Map([['o', { name: input.name, send }]]),
        }),
      });
    });
    await page.goto('/nam', { waitUntil: 'domcontentloaded' });
    await page.waitForLoadState('load', { timeout: 15_000 }).catch(() => undefined);
    await page.getByTestId('nam-dropzone').locator('input[type="file"]').setInputFiles(path.join(TESTDATA, 'wavenet.nam'));
    await expect(page.getByTestId('nam-result')).toBeVisible({ timeout: 60_000 });

    await page.getByRole('button', { name: /connect/i }).first().click();
    await expect(page.getByTestId('nam-upload')).toBeEnabled({ timeout: 20_000 });
    await expect(page.getByRole('radio')).toHaveCount(10);
    await page.getByRole('radio', { name: 'DST SnapTone 3' }).check();
    await page.getByTestId('nam-name-input').fill('Test Amp');

    const status = page.getByTestId('nam-upload-status');
    await page.getByTestId('nam-upload').click();
    await expect(status).toContainText('Sent to DST SnapTone 3.', { timeout: 20_000 });
    await expect(status).toContainText('now lists “Test Amp”');

    const axe = await new AxeBuilder({ page }).include('[data-testid="nam-result"]').analyze();
    expect(axe.violations).toEqual([]);
    if (process.env.NAM_SHOT) {
      await page.getByTestId('nam-result').screenshot({ path: `${process.env.NAM_SHOT}-desktop.png` });
      await page.setViewportSize({ width: 375, height: 800 });
      await page.getByTestId('nam-result').screenshot({ path: `${process.env.NAM_SHOT}-mobile.png` });
    }

    // Same name again: the slot already listed it, so the page must not claim success.
    await page.getByTestId('nam-upload').click();
    await expect(status).toContainText('may have held that name before', { timeout: 20_000 });
  });
});
