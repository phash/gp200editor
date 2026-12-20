import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { convertNam } from '@/lib/namConvertClient';
import { NamConvertError } from '@/core/namMeta';

type Listener = (ev: unknown) => void;

class FakeWorker {
  static instances: FakeWorker[] = [];
  url: URL | string;
  options: unknown;
  posted: unknown[] = [];
  terminated = false;
  private listeners: Record<string, Listener[]> = {};

  constructor(url: URL | string, options?: unknown) {
    this.url = url;
    this.options = options;
    FakeWorker.instances.push(this);
  }
  addEventListener(type: string, fn: Listener) {
    (this.listeners[type] ??= []).push(fn);
  }
  removeEventListener(type: string, fn: Listener) {
    this.listeners[type] = (this.listeners[type] ?? []).filter((l) => l !== fn);
  }
  postMessage(msg: unknown) {
    this.posted.push(msg);
  }
  terminate() {
    this.terminated = true;
  }
  emit(type: string, ev: unknown) {
    for (const l of this.listeners[type] ?? []) l(ev);
  }
  message(data: unknown) {
    this.emit('message', { data });
  }
}

function result() {
  return {
    vtsi: new Uint8Array(8192),
    trainEsr: 0.01,
    architecture: 'WaveNet',
    sampleRate: 48000,
    suggestedName: 'Test Model',
    timings: { loadMs: 1, inferenceMs: 2, fitMs: 3 },
  };
}

async function rejection(p: Promise<unknown>): Promise<string> {
  try {
    await p;
  } catch (e) {
    return e instanceof NamConvertError ? e.code : `not NamConvertError: ${String(e)}`;
  }
  return 'resolved';
}

describe('convertNam', () => {
  beforeEach(() => {
    FakeWorker.instances = [];
    vi.stubGlobal('Worker', FakeWorker);
  });
  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it('starts a module worker, sends the JSON and forwards progress', async () => {
    const progress: [string, number][] = [];
    const p = convertNam('{"architecture":"WaveNet"}', (ph, f) => progress.push([ph, f]));
    const w = FakeWorker.instances[0];
    expect(w).toBeDefined();
    expect(w.options).toEqual({ type: 'module' });
    expect(String(w.url)).toMatch(/namConvert\.worker/);
    expect(w.posted).toEqual([{ type: 'convert', json: '{"architecture":"WaveNet"}' }]);

    w.message({ type: 'progress', phase: 'load', fraction: 1 });
    w.message({ type: 'progress', phase: 'inference', fraction: 0.5 });
    const r = result();
    w.message({ type: 'done', result: r });

    await expect(p).resolves.toEqual(r);
    expect(progress).toEqual([
      ['load', 1],
      ['inference', 0.5],
    ]);
    expect(w.terminated).toBe(true);
  });

  it('maps a worker error message to NamConvertError with that code and terminates', async () => {
    const p = convertNam('{}', () => {});
    const w = FakeWorker.instances[0];
    w.message({ type: 'error', code: 'unsupported_rate' });
    expect(await rejection(p)).toBe('unsupported_rate');
    expect(w.terminated).toBe(true);
  });

  it('abort() terminates the worker and rejects with aborted', async () => {
    const ac = new AbortController();
    const p = convertNam('{}', () => {}, ac.signal);
    const w = FakeWorker.instances[0];
    ac.abort();
    expect(await rejection(p)).toBe('aborted');
    expect(w.terminated).toBe(true);
  });

  it('rejects aborted without a worker when the signal is already aborted', async () => {
    const ac = new AbortController();
    ac.abort();
    expect(await rejection(convertNam('{}', () => {}, ac.signal))).toBe('aborted');
    expect(FakeWorker.instances).toHaveLength(0);
  });

  it('maps a worker error event to internal and terminates', async () => {
    const p = convertNam('{}', () => {});
    const w = FakeWorker.instances[0];
    w.emit('error', new Event('error'));
    expect(await rejection(p)).toBe('internal');
    expect(w.terminated).toBe(true);
  });

  it('ignores messages after settling (no late progress)', async () => {
    const onProgress = vi.fn();
    const ac = new AbortController();
    const p = convertNam('{}', onProgress, ac.signal);
    const w = FakeWorker.instances[0];
    ac.abort();
    await rejection(p);
    w.message({ type: 'progress', phase: 'fit', fraction: 0.5 });
    expect(onProgress).not.toHaveBeenCalled();
  });

  it('uses a new worker for a second call while the first runs', async () => {
    const p1 = convertNam('{}', () => {});
    const p2 = convertNam('{}', () => {});
    expect(FakeWorker.instances).toHaveLength(2);
    const [w1, w2] = FakeWorker.instances;
    expect(w1).not.toBe(w2);
    w2.message({ type: 'done', result: result() });
    await expect(p2).resolves.toBeDefined();
    expect(w1.terminated).toBe(false);
    w1.message({ type: 'error', code: 'fit_failed' });
    expect(await rejection(p1)).toBe('fit_failed');
  });

  it('maps an unknown error code to internal', async () => {
    const p = convertNam('{}', () => {});
    FakeWorker.instances[0].message({ type: 'error', code: 'bogus' });
    expect(await rejection(p)).toBe('internal');
  });
});
