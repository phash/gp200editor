import { describe, it, expect, vi, beforeEach } from 'vitest';
import { renderHook, act } from '@testing-library/react';

const ctx = {
  status: 'connected' as string,
  sendRawSysEx: vi.fn(),
  addRawListener: vi.fn(),
};
let listener: ((d: Uint8Array) => void) | null = null;
const unsub = vi.fn();

vi.mock('@/contexts/MidiDeviceContext', () => ({
  useMidiDeviceContext: () => ctx,
}));

import { SNAPTONE_VTSI_SIZE } from '@/core/SnapToneCodec';
import { useSnapToneUpload } from '@/hooks/useSnapToneUpload';

const VTSI = new Uint8Array(SNAPTONE_VTSI_SIZE).fill(1);

beforeEach(() => {
  vi.useRealTimers();
  ctx.status = 'connected';
  ctx.sendRawSysEx = vi.fn();
  listener = null;
  unsub.mockClear();
  ctx.addRawListener = vi.fn((cb) => { listener = cb; return unsub; });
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
    expect(ctx.sendRawSysEx).toHaveBeenCalledTimes(45);
    expect(result.current.state).toBe('sent');
    expect(result.current.progress).toBe(1);
    expect(result.current.errorCode).toBeNull();
  });

  it('aborts with disconnected when status flips mid-upload', async () => {
    const { result, rerender } = renderHook(() => useSnapToneUpload());
    ctx.sendRawSysEx = vi.fn(() => {
      if (ctx.sendRawSysEx.mock.calls.length === 10) ctx.status = 'disconnected';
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
    expect(ctx.sendRawSysEx.mock.calls.length).toBeLessThan(45);
    expect(ctx.sendRawSysEx.mock.calls.length).toBeGreaterThanOrEqual(10);
  });

  it('logs incoming SysEx as hex and unsubscribes at the end', async () => {
    const { result } = renderHook(() => useSnapToneUpload());
    ctx.sendRawSysEx = vi.fn((m: Uint8Array) => {
      if (ctx.sendRawSysEx.mock.calls.length === 2) listener?.(new Uint8Array([0xf0, 0x01, 0xab, 0xf7]));
      void m;
    });
    await act(async () => { await result.current.upload(VTSI, 'x', 0); });
    expect(result.current.replyLog).toContain('f0 01 ab f7');
    await act(async () => { await new Promise((r) => setTimeout(r, 3100)); });
    expect(unsub).toHaveBeenCalled();
  }, 10000);

  it('maps a throwing send to send_failed', async () => {
    ctx.sendRawSysEx = vi.fn(() => { throw new Error('Not connected'); });
    const { result } = renderHook(() => useSnapToneUpload());
    await act(async () => { await result.current.upload(VTSI, 'x', 0); });
    expect(result.current.errorCode).toBe('send_failed');
  });

  it('abort() yields aborted', async () => {
    const { result } = renderHook(() => useSnapToneUpload());
    let p!: Promise<void>;
    act(() => { p = result.current.upload(VTSI, 'x', 0); });
    act(() => result.current.abort());
    await act(async () => { await p; });
    expect(result.current.errorCode).toBe('aborted');
  });
});
