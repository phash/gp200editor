import { describe, it, expect } from 'vitest';
import { uploadSnapTone, SNAPTONE_INTER_CHUNK_DELAY_MS } from '@/core/snapToneUpload';

const chunks = Array.from({ length: 45 }, (_, i) => new Uint8Array([i]));

function fakeSender(onSend?: (n: number) => void) {
  const sent: Uint8Array[] = [];
  return {
    sent,
    sendChunk(c: Uint8Array) {
      sent.push(c);
      onSend?.(sent.length);
    },
  };
}

describe('uploadSnapTone', () => {
  it('sends all chunks in order and reports progress', async () => {
    const s = fakeSender();
    const progress: Array<[number, number]> = [];
    await uploadSnapTone(s, chunks, {
      sleep: async () => {},
      onProgress: (a, b) => progress.push([a, b]),
    });
    expect(s.sent).toEqual(chunks);
    expect(progress[progress.length - 1]).toEqual([45, 45]);
  });

  it('waits interChunkDelayMs between chunks, not after the last', async () => {
    const s = fakeSender();
    const sleeps: number[] = [];
    await uploadSnapTone(s, chunks, { sleep: async (ms) => { sleeps.push(ms); } });
    expect(sleeps).toHaveLength(44);
    expect(new Set(sleeps)).toEqual(new Set([SNAPTONE_INTER_CHUNK_DELAY_MS]));
  });

  it('stops immediately on abort', async () => {
    const ac = new AbortController();
    const s = fakeSender((n) => { if (n === 10) ac.abort(); });
    const err = await uploadSnapTone(s, chunks, { sleep: async () => {}, signal: ac.signal }).catch((e) => e);
    expect(err.name).toBe('AbortError');
    expect(s.sent).toHaveLength(10);
  });

  it('rejects with TimeoutError when timeoutMs is exceeded', async () => {
    let t = 0;
    const s = fakeSender();
    const err = await uploadSnapTone(s, chunks, {
      timeoutMs: 100,
      now: () => t,
      sleep: async (ms) => { t += ms; },
      interChunkDelayMs: 30,
    }).catch((e) => e);
    expect(err.name).toBe('TimeoutError');
    expect(s.sent.length).toBeGreaterThan(0);
    expect(s.sent.length).toBeLessThan(45);
    const n = s.sent.length;
    await new Promise((r) => setTimeout(r, 5));
    expect(s.sent).toHaveLength(n);
  });

  it('aborts promptly during a never-resolving sleep', async () => {
    const ac = new AbortController();
    const s = fakeSender();
    const p = uploadSnapTone(s, chunks, { sleep: () => new Promise<void>(() => {}), signal: ac.signal }).catch((e) => e);
    await Promise.resolve();
    ac.abort();
    const err = await p;
    expect(err.name).toBe('AbortError');
    expect(s.sent).toHaveLength(1);
  });

  it('enforces timeoutMs during sleeps by capping them', async () => {
    let t = 0;
    const s = fakeSender();
    const sleeps: number[] = [];
    const err = await uploadSnapTone(s, chunks, {
      interChunkDelayMs: 500,
      timeoutMs: 100,
      now: () => t,
      sleep: async (ms) => { sleeps.push(ms); t += ms; },
    }).catch((e) => e);
    expect(err.name).toBe('TimeoutError');
    expect(sleeps).toEqual([100]);
    expect(s.sent).toHaveLength(1);
  });

  it('sends nothing when already aborted', async () => {
    const ac = new AbortController();
    ac.abort();
    const s = fakeSender();
    const err = await uploadSnapTone(s, chunks, { signal: ac.signal }).catch((e) => e);
    expect(err.name).toBe('AbortError');
    expect(s.sent).toHaveLength(0);
  });
});
