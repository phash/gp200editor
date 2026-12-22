import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { renderHook, act } from '@testing-library/react';

const ctx = {
  status: 'connected' as string,
  sendRawSysEx: vi.fn(),
  addRawListener: vi.fn(),
  pauseNameLoading: vi.fn(async () => {}),
};
let listener: ((d: Uint8Array) => void) | null = null;
const unsub = vi.fn(() => { listener = null; });

vi.mock('@/contexts/MidiDeviceContext', () => ({
  useMidiDeviceContext: () => ctx,
}));

import { SNAPTONE_VTSI_SIZE } from '@/core/SnapToneCodec';
import { useSnapToneUpload, snapToneUploadTimeoutMs } from '@/hooks/useSnapToneUpload';

/** Fake device: collects stream chunks apart from slot queries and answers the queries. */
const chunkSend = vi.fn<(m: Uint8Array) => void>();
let slotName = '';          // what the slot lists now
let savedName: string | null = 'x'; // listed once all 45 chunks arrived; null = never saved
let answers = true;
function slotReply(query: Uint8Array): Uint8Array {
  const m = query.slice();
  m[8] = 0x12;
  const put = (i: number, b: number) => { m[13 + i * 2] = b >> 4; m[14 + i * 2] = b & 0x0f; };
  put(6, slotName ? 0 : 1);
  [...slotName].forEach((ch, i) => put(12 + i, ch.charCodeAt(0)));
  return m;
}
function deviceReceives(m: Uint8Array) {
  if (m[8] === 0x11) {
    const reply = slotReply(m);
    if (answers) queueMicrotask(() => listener?.(reply));
    return;
  }
  chunkSend(m);
  if (chunkSend.mock.calls.length === 45 && savedName !== null) slotName = savedName;
}

const VTSI = new Uint8Array(SNAPTONE_VTSI_SIZE).fill(1);

beforeEach(() => {
  vi.useRealTimers();
  ctx.status = 'connected';
  ctx.sendRawSysEx = vi.fn(deviceReceives);
  chunkSend.mockReset();
  slotName = '';
  savedName = 'x';
  answers = true;
  listener = null;
  unsub.mockClear();
  ctx.addRawListener = vi.fn((cb) => { listener = cb; return unsub; });
  ctx.pauseNameLoading = vi.fn(async () => {});
});

describe('useSnapToneUpload', () => {
  it('rejects with not_connected and sends nothing', async () => {
    ctx.status = 'disconnected';
    const { result } = renderHook(() => useSnapToneUpload());
    await act(async () => { await result.current.upload(VTSI, 'x', 0); });
    expect(result.current.state).toBe('error');
    expect(result.current.errorCode).toBe('not_connected');
    expect(ctx.sendRawSysEx).not.toHaveBeenCalled();
  });

  it('sends 45 chunks in order and ends sent with progress 1', async () => {
    const { result } = renderHook(() => useSnapToneUpload());
    await act(async () => { await result.current.upload(VTSI, 'x', 0); });
    expect(chunkSend).toHaveBeenCalledTimes(45);
    expect(result.current.state).toBe('sent');
    expect(result.current.progress).toBe(1);
    expect(result.current.errorCode).toBeNull();
  });

  it('aborts with disconnected when status flips mid-upload', async () => {
    const { result, rerender } = renderHook(() => useSnapToneUpload());
    chunkSend.mockImplementation(() => {
      if (chunkSend.mock.calls.length === 10) ctx.status = 'disconnected';
    });
    let p!: Promise<void>;
    act(() => { p = result.current.upload(VTSI, 'x', 1); });
    // status is read via ref; re-render to let the hook observe it
    for (let i = 0; i < 30; i++) {
      await act(async () => { await new Promise((r) => setTimeout(r, 25)); rerender(); });
      if (ctx.status === 'disconnected') break;
    }
    await act(async () => { await p; });
    expect(result.current.errorCode).toBe('disconnected');
    expect(chunkSend).toHaveBeenCalledTimes(10);
  });

  it('logs incoming SysEx as hex and unsubscribes at the end', async () => {
    const { result } = renderHook(() => useSnapToneUpload());
    chunkSend.mockImplementation((m: Uint8Array) => {
      if (chunkSend.mock.calls.length === 2) listener?.(new Uint8Array([0xf0, 0x01, 0xab, 0xf7]));
      void m;
    });
    await act(async () => { await result.current.upload(VTSI, 'x', 0); });
    expect(result.current.replyLog).toContain('f0 01 ab f7');
    await act(async () => { await new Promise((r) => setTimeout(r, 3100)); });
    expect(unsub).toHaveBeenCalled();
  }, 10000);

  it('maps a throwing send to send_failed', async () => {
    chunkSend.mockImplementation(() => { throw new Error('boom'); });
    const { result } = renderHook(() => useSnapToneUpload());
    await act(async () => { await result.current.upload(VTSI, 'x', 0); });
    expect(result.current.errorCode).toBe('send_failed');
  });

  it("maps 'Not connected' thrown mid-upload to disconnected", async () => {
    chunkSend.mockImplementation(() => { throw new Error('Not connected'); });
    const { result } = renderHook(() => useSnapToneUpload());
    await act(async () => { await result.current.upload(VTSI, 'x', 0); });
    expect(result.current.errorCode).toBe('disconnected');
  });

  it('maps InvalidStateError (USB unplugged mid-send) to disconnected', async () => {
    chunkSend.mockImplementation(() => { throw new DOMException('port closed', 'InvalidStateError'); });
    const { result } = renderHook(() => useSnapToneUpload());
    await act(async () => { await result.current.upload(VTSI, 'x', 0); });
    expect(result.current.errorCode).toBe('disconnected');
  });

  it('stops a running preset-name load before the first chunk', async () => {
    let release!: () => void;
    ctx.pauseNameLoading = vi.fn(() => new Promise<void>((r) => { release = r; }));
    const { result } = renderHook(() => useSnapToneUpload());
    let p!: Promise<void>;
    act(() => { p = result.current.upload(VTSI, 'x', 0); });
    await act(async () => { await new Promise((r) => setTimeout(r, 30)); });
    expect(ctx.pauseNameLoading).toHaveBeenCalledTimes(1);
    expect(ctx.sendRawSysEx).not.toHaveBeenCalled();
    await act(async () => { release(); await p; });
    expect(chunkSend).toHaveBeenCalledTimes(45);
    expect(ctx.pauseNameLoading.mock.invocationCallOrder[0]).toBeLessThan(ctx.sendRawSysEx.mock.invocationCallOrder[0]);
  });

  it.each([
    ['confirmed', '', 'x', true],
    ['same_name', 'x', 'x', true],
  ] as const)('reports %s from the slot query', async (expected, before, saved, on) => {
    slotName = before; savedName = saved; answers = on;
    const { result } = renderHook(() => useSnapToneUpload());
    await act(async () => { await result.current.upload(VTSI, 'x', 7); });
    expect(result.current.state).toBe('sent');
    expect(result.current.confirmation).toBe(expected);
  });

  it('sizes the timeout for background-tab timer throttling (~1 s per gap)', () => {
    expect(snapToneUploadTimeoutMs(45)).toBeGreaterThanOrEqual(45 * 1000 + 5000);
  });

  it('abort() yields aborted', async () => {
    const { result } = renderHook(() => useSnapToneUpload());
    let p!: Promise<void>;
    act(() => { p = result.current.upload(VTSI, 'x', 0); });
    act(() => result.current.abort());
    await act(async () => { await p; });
    expect(result.current.errorCode).toBe('aborted');
  });

  describe('with fake timers', () => {
    beforeEach(() => { vi.useFakeTimers(); });
    afterEach(() => { vi.useRealTimers(); });

    it('status flip while sleeping between chunks aborts via the effect path', async () => {
      const { result, rerender } = renderHook(() => useSnapToneUpload());
      let p!: Promise<void>;
      act(() => { p = result.current.upload(VTSI, 'x', 0); });
      // chunk 1 is sent synchronously; let a few more go out
      await act(async () => { await vi.advanceTimersByTimeAsync(5 * 20 + 5); });
      const sentBefore = chunkSend.mock.calls.length;
      expect(sentBefore).toBeGreaterThan(1);
      expect(sentBefore).toBeLessThan(45);
      // flip mid-sleep (no timer advance): only the effect can notice
      ctx.status = 'disconnected';
      act(() => { rerender(); });
      await act(async () => { await p; });
      expect(chunkSend).toHaveBeenCalledTimes(sentBefore);
      expect(result.current.errorCode).toBe('disconnected');
    });

    it.each([
      ['the device never answers', false, 'x'],
      ['the slot stays empty', true, null],
    ] as const)('ends sent but unconfirmed when %s', async (_case, on, saved) => {
      answers = on; savedName = saved;
      const { result } = renderHook(() => useSnapToneUpload());
      let p!: Promise<void>;
      act(() => { p = result.current.upload(VTSI, 'x', 0); });
      await act(async () => { await vi.advanceTimersByTimeAsync(2000); });
      expect(result.current.state).toBe('confirming');
      await act(async () => { await vi.advanceTimersByTimeAsync(6000); await p; });
      expect(result.current.state).toBe('sent');
      expect(result.current.confirmation).toBe('none');
      expect(result.current.errorCode).toBeNull();
    });

    it('a lost connection while checking ends the check, not the upload', async () => {
      savedName = null;
      const { result, rerender } = renderHook(() => useSnapToneUpload());
      let p!: Promise<void>;
      act(() => { p = result.current.upload(VTSI, 'x', 0); });
      await act(async () => { await vi.advanceTimersByTimeAsync(2000); });
      ctx.status = 'disconnected';
      act(() => { rerender(); });
      await act(async () => { await vi.advanceTimersByTimeAsync(300); await p; });
      expect(result.current.state).toBe('sent');
      expect(result.current.confirmation).toBe('none');
    });

    it('records a reply ~1 s after the last chunk but not after 3 s', async () => {
      const { result } = renderHook(() => useSnapToneUpload());
      let p!: Promise<void>;
      act(() => { p = result.current.upload(VTSI, 'x', 0); });
      await act(async () => { await vi.advanceTimersByTimeAsync(45 * 20 + 350); await p; });
      expect(result.current.state).toBe('sent');
      await act(async () => { await vi.advanceTimersByTimeAsync(1000); });
      // capture the listener while the window is open, so the late call below really reaches the hook
      const captured = listener!;
      expect(captured).toBeTypeOf('function');
      act(() => captured(new Uint8Array([0xf0, 0x11, 0xf7])));
      await act(async () => { await vi.advanceTimersByTimeAsync(2100); });
      expect(unsub).toHaveBeenCalledTimes(1);
      expect(result.current.replyLog).toContain('f0 11 f7');
      // after the window: a late delivery through the old callback must not be logged
      act(() => captured(new Uint8Array([0xf0, 0x22, 0xf7])));
      expect(result.current.replyLog).not.toContain('f0 22 f7');
    });

    it('finishes a throttled stream (1 s per gap, as in a background tab) without timing out', async () => {
      chunkSend.mockImplementation(() => { vi.setSystemTime(Date.now() + 1000); });
      const { result } = renderHook(() => useSnapToneUpload());
      let p!: Promise<void>;
      act(() => { p = result.current.upload(VTSI, 'x', 0); });
      await act(async () => { await vi.advanceTimersByTimeAsync(45 * 20 + 350); await p; });
      expect(chunkSend).toHaveBeenCalledTimes(45);
      expect(result.current.errorCode).toBeNull();
      expect(result.current.state).toBe('sent');
    });

    it('arms nothing after unmount mid-upload', async () => {
      const { result, unmount } = renderHook(() => useSnapToneUpload());
      let p!: Promise<void>;
      act(() => { p = result.current.upload(VTSI, 'x', 0); });
      await act(async () => { await vi.advanceTimersByTimeAsync(3 * 20); });
      unmount();
      await act(async () => { await vi.advanceTimersByTimeAsync(100); await p; });
      expect(unsub).toHaveBeenCalledTimes(1);
      expect(vi.getTimerCount()).toBe(0);
    });
  });
});
