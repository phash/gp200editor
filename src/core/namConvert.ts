/**
 * NAM -> SnapTone conversion pipeline over the two wasm modules (nam.wasm via Emscripten,
 * snaptone_web via wasm-bindgen). Pure TypeScript: the modules are injected, so the same code
 * runs in the worker and in Node tests.
 */
import {
  NamConvertError,
  SUPPORTED_SAMPLE_RATES,
  filterSnapToneName,
  parseNamMeta,
  type ConvertErrorCode,
  type ConvertPhase,
} from './namMeta';

export { NamConvertError, type ConvertErrorCode, type ConvertPhase } from './namMeta';

/** The subset of the Emscripten module (src/wasm-dist/nam.mjs) this pipeline uses. */
export interface NamModule {
  _nam_load(json: number, len: number, err: number, errlen: number): number;
  _nam_sample_rate(m: number): number;
  _nam_prewarm(m: number): number;
  _nam_process(m: number, inp: number, out: number, n: number): number;
  _nam_free(m: number): void;
  _malloc(n: number): number;
  _free(p: number): void;
  /** Re-assigned by Emscripten on memory growth: always read through the module. */
  HEAPU8: Uint8Array;
  HEAPF32: Float32Array;
  UTF8ToString(ptr: number, maxBytes?: number): string;
}

/** The subset of the wasm-bindgen module (src/wasm-dist/snaptone_web.js) this pipeline uses. */
export interface SnaptoneWeb {
  stimulus(sr: number): Float32Array;
  fit(namOut: Float32Array, sr: number, onProgress: (f: number) => void): { readonly vtsi: Uint8Array; readonly train_esr: number };
  test_di(sr: number): Float32Array;
  bench_esr(vtsi: Uint8Array, namDiOut: Float32Array, sr: number): number;
}

export interface ConvertResult {
  vtsi: Uint8Array;
  trainEsr: number;
  architecture: string;
  sampleRate: number;
  suggestedName: string;
  timings: { loadMs: number; inferenceMs: number; fitMs: number };
}

export type ProgressFn = (phase: ConvertPhase, fraction: number) => void;

const ERR_LEN = 512;

function malloc(nam: NamModule, bytes: number): number {
  const p = nam._malloc(bytes);
  if (!p) throw new NamConvertError('internal', 'out of memory');
  return p;
}

/** nam_load on a JSON text; returns the handle. Caller frees with `_nam_free`. */
export function loadModel(nam: NamModule, json: string): number {
  const bytes = new TextEncoder().encode(json);
  const jsonPtr = malloc(nam, bytes.length + 1);
  let errPtr = 0;
  try {
    errPtr = malloc(nam, ERR_LEN);
    nam.HEAPU8.set(bytes, jsonPtr);
    nam.HEAPU8[jsonPtr + bytes.length] = 0;
    nam.HEAPU8[errPtr] = 0;
    const handle = nam._nam_load(jsonPtr, bytes.length, errPtr, ERR_LEN);
    if (!handle) {
      const msg = nam.UTF8ToString(errPtr, ERR_LEN);
      throw new NamConvertError(/unsupported sample rate/i.test(msg) ? 'unsupported_rate' : 'model_error', msg);
    }
    return handle;
  } finally {
    if (errPtr) nam._free(errPtr);
    nam._free(jsonPtr);
  }
}

/**
 * Run `x` through a loaded model in blocks of `blockLen` samples. The wasm buffers are allocated
 * once per call; HEAPF32 is re-read after every wasm call because memory growth detaches views.
 */
export function processModel(
  nam: NamModule,
  handle: number,
  x: Float32Array,
  blockLen: number,
  onFraction: (f: number) => void = () => {},
): Float32Array {
  const out = new Float32Array(x.length);
  const block = Math.max(1, Math.min(blockLen, x.length));
  const inPtr = malloc(nam, block * 4);
  let outPtr = 0;
  try {
    outPtr = malloc(nam, block * 4);
    for (let off = 0; off < x.length; off += block) {
      const n = Math.min(block, x.length - off);
      nam.HEAPF32.set(x.subarray(off, off + n), inPtr >> 2);
      if (nam._nam_process(handle, inPtr, outPtr, n) !== 0) {
        throw new NamConvertError('model_error', 'nam_process failed');
      }
      out.set(nam.HEAPF32.subarray(outPtr >> 2, (outPtr >> 2) + n), off);
      onFraction((off + n) / x.length);
    }
  } finally {
    if (outPtr) nam._free(outPtr);
    nam._free(inPtr);
  }
  return out;
}

function prewarm(nam: NamModule, handle: number): void {
  if (nam._nam_prewarm(handle) !== 0) throw new NamConvertError('model_error', 'nam_prewarm failed');
}

/** Load, prewarm, render `x` and free: used for the test DI in the wasm regression test. */
export function renderModel(nam: NamModule, json: string, x: Float32Array): Float32Array {
  const handle = loadModel(nam, json);
  try {
    prewarm(nam, handle);
    return processModel(nam, handle, x, nam._nam_sample_rate(handle));
  } finally {
    nam._nam_free(handle);
  }
}

/** Ruling P1: silent / unsupported_rate / internal pass through, every other fit error is fit_failed. */
function fitErrorCode(e: unknown): ConvertErrorCode {
  const msg = e instanceof Error ? e.message : String(e);
  if (msg === 'silent' || msg === 'unsupported_rate' || msg === 'internal') return msg;
  if (e instanceof WebAssembly.RuntimeError) return 'internal';
  return 'fit_failed';
}

const now = () => performance.now();

export async function runConversion(
  mods: { nam: NamModule; snaptone: SnaptoneWeb },
  json: string,
  onProgress: ProgressFn,
): Promise<ConvertResult> {
  const { nam, snaptone } = mods;
  const meta = parseNamMeta(json);
  if (!SUPPORTED_SAMPLE_RATES.includes(meta.sampleRate)) {
    throw new NamConvertError('unsupported_rate', String(meta.sampleRate));
  }

  // fractions never go backwards within a phase, whatever the callee reports
  let current: ConvertPhase | null = null;
  let last = 0;
  const report = (phase: ConvertPhase, f: number) => {
    const clamped = Math.min(1, Math.max(0, Number.isFinite(f) ? f : 0));
    if (phase !== current) {
      current = phase;
      last = clamped;
    } else if (clamped < last) {
      return;
    } else {
      last = clamped;
    }
    onProgress(phase, clamped);
  };

  const t0 = now();
  report('load', 0);
  const handle = loadModel(nam, json);
  try {
    prewarm(nam, handle);
    const sr = nam._nam_sample_rate(handle);
    if (!SUPPORTED_SAMPLE_RATES.includes(sr)) throw new NamConvertError('unsupported_rate', String(sr));
    report('load', 1);
    const t1 = now();

    let x: Float32Array;
    try {
      x = snaptone.stimulus(sr);
    } catch (e) {
      throw new NamConvertError(fitErrorCode(e), 'stimulus');
    }
    report('inference', 0);
    const namOut = processModel(nam, handle, x, sr, (f) => report('inference', f));
    const t2 = now();

    report('fit', 0);
    let fitted: { readonly vtsi: Uint8Array; readonly train_esr: number };
    try {
      fitted = snaptone.fit(namOut, sr, (f) => report('fit', f));
    } catch (e) {
      throw new NamConvertError(fitErrorCode(e), e instanceof Error ? e.message : undefined);
    }
    const vtsi = new Uint8Array(fitted.vtsi);
    const trainEsr = fitted.train_esr;
    (fitted as { free?: () => void }).free?.();
    report('fit', 1);
    const t3 = now();

    return {
      vtsi,
      trainEsr,
      architecture: meta.architecture,
      sampleRate: sr,
      suggestedName: filterSnapToneName(meta.name ?? ''),
      timings: { loadMs: t1 - t0, inferenceMs: t2 - t1, fitMs: t3 - t2 },
    };
  } finally {
    nam._nam_free(handle);
  }
}
