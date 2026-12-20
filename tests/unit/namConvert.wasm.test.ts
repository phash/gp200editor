// @vitest-environment node
import { describe, it, expect, beforeAll, vi } from 'vitest';
import { readFileSync } from 'node:fs';
import path from 'node:path';
import createNamModule from '@/wasm-dist/nam.mjs';
import initSnaptone, * as snaptoneExports from '@/wasm-dist/snaptone_web.js';
import { runConversion, renderModel, type NamModule, type SnaptoneWeb, type ConvertPhase } from '@/core/namConvert';
import { NamConvertError } from '@/core/namMeta';

const ROOT = path.resolve(__dirname, '../..');
const DIST = path.join(ROOT, 'src/wasm-dist');
const testdata = (name: string) => readFileSync(path.join(ROOT, `wasm/nam/testdata/${name}.nam`), 'utf8');

/** Same limits as `LIMITS` in wasm/snaptone/tests/fit_regression.rs (native gate). */
const LIMITS: Record<string, number> = { wavenet: 0.04, lstm: 0.15 };

let nam: NamModule;
let snaptone: SnaptoneWeb;

beforeAll(async () => {
  const namWasm = readFileSync(path.join(DIST, 'nam.wasm'));
  nam = (await createNamModule({ wasmBinary: new Uint8Array(namWasm) })) as unknown as NamModule;
  await initSnaptone({ module_or_path: readFileSync(path.join(DIST, 'snaptone_web_bg.wasm')) });
  snaptone = snaptoneExports;
}, 60_000);

async function codeOf(p: Promise<unknown>): Promise<string> {
  try {
    await p;
  } catch (e) {
    return e instanceof NamConvertError ? e.code : `not NamConvertError: ${String(e)}`;
  }
  return 'resolved';
}

describe('runConversion (real wasm)', () => {
  for (const model of ['wavenet', 'lstm'] as const) {
    it(
      `${model}: 8192-byte VTSI within the native ESR limit, phases in order`,
      async () => {
        const json = testdata(model);
        const events: [ConvertPhase, number][] = [];
        const r = await runConversion({ nam, snaptone }, json, (ph, f) => events.push([ph, f]));

        expect(r.vtsi).toBeInstanceOf(Uint8Array);
        expect(r.vtsi.length).toBe(8192);
        expect(r.sampleRate).toBe(48000);
        expect(r.architecture).toBe(model === 'wavenet' ? 'WaveNet' : 'LSTM');
        expect(r.suggestedName).toBe(model === 'wavenet' ? 'Test Model' : 'Test LSTM');
        expect(Number.isFinite(r.trainEsr)).toBe(true);

        // phases strictly in order load -> inference -> fit, fractions non-decreasing per phase, ends at fit 1
        const order: ConvertPhase[] = ['load', 'inference', 'fit'];
        let lastPhase = 0;
        let lastFraction = -1;
        for (const [ph, f] of events) {
          const idx = order.indexOf(ph);
          expect(idx).toBeGreaterThanOrEqual(lastPhase);
          if (idx > lastPhase) {
            lastPhase = idx;
            lastFraction = -1;
          }
          expect(f).toBeGreaterThanOrEqual(lastFraction);
          expect(f).toBeLessThanOrEqual(1);
          lastFraction = f;
        }
        expect(new Set(events.map(([ph]) => ph))).toEqual(new Set(order));
        expect(events.at(-1)).toEqual(['fit', 1]);

        // bench ESR on the public test DI, rendered through the same nam.wasm
        const di = snaptone.test_di(r.sampleRate);
        const out = renderModel(nam, json, di);
        const esr = snaptone.bench_esr(r.vtsi, out, r.sampleRate);
        console.log(
          `[namConvert.wasm] ${model}\tesr=${esr.toFixed(4)}\tlimit=${LIMITS[model]}\ttrain_esr=${r.trainEsr.toFixed(4)}` +
            `\tload=${r.timings.loadMs.toFixed(0)}ms\tinference=${r.timings.inferenceMs.toFixed(0)}ms\tfit=${r.timings.fitMs.toFixed(0)}ms`,
        );
        expect(Number.isFinite(esr)).toBe(true);
        expect(esr).toBeLessThanOrEqual(LIMITS[model]);
      },
      120_000,
    );
  }

  it('rejects an unsupported sample rate before nam_load', async () => {
    const json = testdata('wavenet').replace('"sample_rate": 48000', '"sample_rate": 22050');
    expect(json).toContain('"sample_rate": 22050');
    const spy = vi.spyOn(nam, '_nam_load');
    try {
      expect(await codeOf(runConversion({ nam, snaptone }, json, () => {}))).toBe('unsupported_rate');
      expect(spy).not.toHaveBeenCalled();
    } finally {
      spy.mockRestore();
    }
  });

  it('rejects "{}" with invalid_file', async () => {
    expect(await codeOf(runConversion({ nam, snaptone }, '{}', () => {}))).toBe('invalid_file');
  });

  it('maps a nam_load failure to model_error', async () => {
    const json = '{"architecture":"WaveNet","sample_rate":48000,"config":{},"weights":[]}';
    expect(await codeOf(runConversion({ nam, snaptone }, json, () => {}))).toBe('model_error');
  });

  it('maps fit error codes (silent, unsupported_rate, internal kept; others fit_failed) and frees the model', async () => {
    const json = testdata('lstm');
    const freeSpy = vi.spyOn(nam, '_nam_free');
    try {
      for (const [thrown, expected] of [
        ['silent', 'silent'],
        ['unsupported_rate', 'unsupported_rate'],
        ['internal', 'internal'],
        ['length_mismatch', 'fit_failed'],
        ['non_finite', 'fit_failed'],
        ['out_of_range', 'fit_failed'],
      ] as const) {
        const fake: SnaptoneWeb = {
          ...snaptone,
          stimulus: (sr: number) => snaptone.stimulus(sr).subarray(0, sr / 2),
          fit: () => {
            throw new Error(thrown);
          },
        };
        expect(await codeOf(runConversion({ nam, snaptone: fake }, json, () => {}))).toBe(expected);
      }
      expect(freeSpy).toHaveBeenCalledTimes(6);
    } finally {
      freeSpy.mockRestore();
    }
  });
});
