// tests/unit/useMidiDevice.test.ts
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { renderHook, act, waitFor } from '@testing-library/react';
import { useMidiDevice } from '@/hooks/useMidiDevice';
import { SysExCodec } from '@/core/SysExCodec';

const noSleep = async () => {};

// Mock Web MIDI API
type MIDIMessageHandler = (event: { data: Uint8Array }) => void;

function makeMockMidi() {
  let currentHandler: MIDIMessageHandler | null = null;
  const mockInput = {
    name: 'GP-200 MIDI 1',
    get onmidimessage() { return currentHandler; },
    set onmidimessage(handler: MIDIMessageHandler | null) {
      currentHandler = handler;
    },
  };
  const sentMessages: Uint8Array[] = [];
  const mockOutput = {
    name: 'GP-200 MIDI 1',
    send: vi.fn((data: number[] | Uint8Array) => {
      sentMessages.push(new Uint8Array(data));
    }),
  };
  const access = {
    inputs: { values: () => [mockInput] },
    outputs: { values: () => [mockOutput] },
  };
  // How the MIDI layer hands messages over. Browsers deliver one complete SysEx
  // per event; apps that add Web MIDI to iPadOS may split, join or drop them.
  const delivery: { mode: 'whole' | 'split' | 'joined' | 'no-large' } = { mode: 'whole' };
  let pending: number[] = [];
  function emit(data: Uint8Array) {
    if (delivery.mode === 'split') {
      for (let i = 0; i < data.length; i += 100) currentHandler?.({ data: data.slice(i, i + 100) });
    } else if (delivery.mode === 'joined') {
      if (pending.length === 0) {
        setTimeout(() => { const all = new Uint8Array(pending); pending = []; currentHandler?.({ data: all }); }, 5);
      }
      pending.push(...data);
    } else if (delivery.mode === 'whole' || data.length < 256) {
      currentHandler?.({ data });
    }
  }
  return { access, mockInput, mockOutput, sentMessages, emit, delivery };
}

function enableAutoHandshake(mock: ReturnType<typeof makeMockMidi>) {
  const origSend = mock.mockOutput.send.getMockImplementation()!;
  mock.mockOutput.send = vi.fn((data: number[] | Uint8Array) => {
    origSend(data);
    const d = new Uint8Array(data);
    // Identity query → identity response
    if (d[8] === 0x11 && d[9] === 0x04 && d[14] === 0x01) {
      setTimeout(() => mock.emit(new Uint8Array([
        0xF0,0x21,0x25,0x7E,0x47,0x50,0x2D,0x32,0x12,0x08,
        0x00,0x00,0x00,0x00,0x01,0x02,0x00,0x00,0x04,0x00,
        0x00,0x00,0x01,0x00,0x00,0x00,0x02,0x00,0x00,0xF7,
      ])), 1);
    }
    // State dump request → 5 minimal 0x4E chunks
    if (d[8] === 0x11 && d[9] === 0x04 && d[14] === 0x06) {
      setTimeout(() => {
        for (const off of [0, 313, 626, 1067]) {
          mock.emit(new Uint8Array([
            0xF0,0x21,0x25,0x7E,0x47,0x50,0x2D,0x32,0x12,0x4E,
            0x09, off & 0xFF, (off >> 8) & 0xFF,
            ...new Array(370).fill(0), 0xF7,
          ]));
        }
        mock.emit(new Uint8Array([
          0xF0,0x21,0x25,0x7E,0x47,0x50,0x2D,0x32,0x12,0x4E,
          0x09, 0x64, 0x05,
          ...new Array(212).fill(0), 0xF7,
        ]));
      }, 1);
    }
    // Version check → accepted
    if (d[8] === 0x11 && d[9] === 0x0A) {
      setTimeout(() => mock.emit(new Uint8Array([
        0xF0,0x21,0x25,0x7E,0x47,0x50,0x2D,0x32,0x12,0x0A,
        0x00,0x00,0x00,0x00,0x00,0x01,0x00,0x00,0x06,0x00,0x00,
        0x00,0x00,0x00,0x00,0x00,0x00,0x00,0x00,0x00,0x00,0x00,0x00,
        0xF7,
      ])), 1);
    }
    // Preset read request (sub=0x10) → 7 minimal 0x18 chunks
    // Extract slot from request nibble at [25-26]: slot = (d[25] << 4) | d[26]
    if (d[8] === 0x11 && d[9] === 0x10) {
      const reqSlot = ((d[25] & 0x0F) << 4) | (d[26] & 0x0F);
      setTimeout(() => {
        const CHUNK_OFFSETS = [0, 313, 626, 1067, 1380, 1821, 2134];
        const CHUNK_SIZES = [370, 370, 370, 370, 370, 370, 172];
        for (let i = 0; i < 7; i++) {
          mock.emit(new Uint8Array([
            0xF0,0x21,0x25,0x7E,0x47,0x50,0x2D,0x32,0x12,0x18,
            reqSlot, CHUNK_OFFSETS[i] & 0xFF, (CHUNK_OFFSETS[i] >> 8) & 0xFF,
            ...new Array(CHUNK_SIZES[i]).fill(0), 0xF7,
          ]));
        }
      }, 1);
    }
    // Assignment query → empty response
    if (d[8] === 0x11 && d[9] === 0x1C) {
      setTimeout(() => mock.emit(new Uint8Array([
        0xF0,0x21,0x25,0x7E,0x47,0x50,0x2D,0x32,0x12,0x1C,
        ...new Array(59).fill(0), 0xF7,
      ])), 1);
    }
  });
}

/** A device report: the bare record, nibble-encoded, its length in byte 9. */
function deviceReport(record: number[]): Uint8Array {
  return new Uint8Array([
    0xF0, 0x21, 0x25, 0x7E, 0x47, 0x50, 0x2D, 0x32, 0x12, record.length, 0, 0, 0,
    ...record.flatMap((b) => [b >> 4, b & 0x0F]), 0xF7,
  ]);
}

describe('useMidiDevice', () => {
  let mockMidi: ReturnType<typeof makeMockMidi>;

  beforeEach(() => {
    mockMidi = makeMockMidi();
    enableAutoHandshake(mockMidi);
    vi.stubGlobal('navigator', {
      requestMIDIAccess: vi.fn().mockResolvedValue(mockMidi.access),
    });
  });

  afterEach(() => {
    vi.unstubAllGlobals();
    vi.clearAllMocks();
  });

  it('initial status is disconnected', () => {
    const { result } = renderHook(() => useMidiDevice());
    expect(result.current.status).toBe('disconnected');
    expect(result.current.currentSlot).toBeNull();
    expect(result.current.deviceName).toBeNull();
    expect(result.current.deviceInfo).toBeNull();
    expect(result.current.currentPreset).toBeNull();
    expect(result.current.cabIrNames).toEqual([]);
  });

  it('connect() sets status to connecting then handshaking then connected', async () => {
    const { result } = renderHook(() => useMidiDevice());
    await act(async () => {
      result.current.connect();
    });
    await waitFor(() => expect(result.current.status).toBe('connected'));
    expect(result.current.deviceName).toContain('GP-200');
  });

  it.each(['split', 'joined'] as const)('connects and reads complete presets when messages arrive %s', async (mode) => {
    mockMidi.delivery.mode = mode;
    const parse = vi.spyOn(SysExCodec, 'parseReadChunks');
    const { result } = renderHook(() => useMidiDevice());
    await act(async () => { result.current.connect(); });
    await waitFor(() => expect(result.current.status).toBe('connected'), { timeout: 5000 });
    expect(parse.mock.calls[0][0].map((c) => c.length)).toEqual([384, 384, 384, 384, 384, 384, 186]);
    expect(result.current.connectionReport).toBeNull();
    parse.mockRestore();
  }, 10000);

  it('offers a report of what arrived when the handshake fails', async () => {
    mockMidi.delivery.mode = 'no-large';
    const { result } = renderHook(() => useMidiDevice());
    await act(async () => { result.current.connect(); });
    await waitFor(() => expect(result.current.status).toBe('error'), { timeout: 5000 });
    expect(result.current.errorMessage).toBe('Chunk collection timeout');
    expect(result.current.connectionReport).toContain('State Dump');
    expect(result.current.connectionReport).toMatch(/30 bytes {2}f0 21 25/);
  }, 10000);

  it('connect() fails when no GP-200 found', async () => {
    vi.stubGlobal('navigator', {
      requestMIDIAccess: vi.fn().mockResolvedValue({
        inputs: { values: () => [] },
        outputs: { values: () => [] },
      }),
    });
    const { result } = renderHook(() => useMidiDevice());
    await act(async () => { result.current.connect(); });
    await waitFor(() => expect(result.current.status).toBe('error'));
    expect(result.current.errorMessage).toContain('GP-200');
  });

  it('connect() sets error when requestMIDIAccess is denied', async () => {
    vi.stubGlobal('navigator', {
      requestMIDIAccess: vi.fn().mockRejectedValue(new DOMException('Permission denied')),
    });
    const { result } = renderHook(() => useMidiDevice());
    await act(async () => { result.current.connect(); });
    await waitFor(() => expect(result.current.status).toBe('error'));
  });

  it('stays disconnected after disconnect()', async () => {
    const { result } = renderHook(() => useMidiDevice());
    await act(async () => { result.current.connect(); });
    await waitFor(() => expect(result.current.status).toBe('connected'));
    vi.useFakeTimers();
    try {
      act(() => { result.current.disconnect(); });
      await act(async () => { await vi.advanceTimersByTimeAsync(10_000); });
      expect(result.current.status).toBe('disconnected');
    } finally { vi.useRealTimers(); }
  });

  it('disconnect() resets to disconnected', async () => {
    const { result } = renderHook(() => useMidiDevice());
    await act(async () => { result.current.connect(); });
    await waitFor(() => expect(result.current.status).toBe('connected'));
    act(() => { result.current.disconnect(); });
    expect(result.current.status).toBe('disconnected');
    expect(result.current.deviceInfo).toBeNull();
    expect(result.current.currentPreset).toBeNull();
    expect(result.current.cabIrNames).toEqual([]);
  });

  it('handshake sets currentSlot from state dump decoded[8:10] LE16', async () => {
    const { result } = renderHook(() => useMidiDevice());
    await act(async () => { result.current.connect(); });
    await waitFor(() => expect(result.current.status).toBe('connected'));
    expect(result.current.currentSlot).toBe(0); // mock state dump has all-zero nibble data → slot 0
  });

  it('connect sends identity query as first handshake message', async () => {
    const { result } = renderHook(() => useMidiDevice());
    await act(async () => { result.current.connect(); });
    await waitFor(() => expect(result.current.status).toBe('connected'));
    const first = mockMidi.sentMessages[0];
    expect(first[8]).toBe(0x11);
    expect(first[9]).toBe(0x04); // identity query
  });

  it('handshake sets deviceInfo after connect', async () => {
    const { result } = renderHook(() => useMidiDevice());
    await act(async () => { result.current.connect(); });
    await waitFor(() => expect(result.current.status).toBe('connected'));
    expect(result.current.deviceInfo).not.toBeNull();
    expect(result.current.deviceInfo!.deviceType).toBe(0x04);
    expect(result.current.deviceInfo!.versionAccepted).toBe(true);
  });

  it('pullPreset sends a read request after handshake', async () => {
    const { result } = renderHook(() => useMidiDevice());
    await act(async () => { result.current.connect(); });
    await waitFor(() => expect(result.current.status).toBe('connected'));

    const SYSEX_HEADER = [0xF0, 0x21, 0x25, 0x7E, 0x47, 0x50, 0x2D, 0x32, 0x11, 0x10];
    let pullPromise: Promise<unknown>;
    act(() => {
      pullPromise = result.current.pullPreset(5);
    });
    await waitFor(() => {
      const sent = mockMidi.sentMessages;
      // Find the read request for slot 5 (sub=0x10, slot nibble at [25-26] = 0x00 0x05)
      const readReq = sent.find(m => m[8] === 0x11 && m[9] === 0x10 && m[25] === 0x00 && m[26] === 0x05);
      expect(readReq).toBeDefined();
      SYSEX_HEADER.forEach((b, i) => expect(readReq![i]).toBe(b));
    });
    // Clean up by aborting the pull (no chunks sent)
    pullPromise!.catch(() => {}); // ignore timeout error
  });

  it('dispatches onDeviceParamChange for knob notifications (sub=0x10, zeros at [29:37])', async () => {
    const { result } = renderHook(() => useMidiDevice());
    await act(async () => { result.current.connect(); });
    await waitFor(() => expect(result.current.status).toBe('connected'));

    const paramChanges: { block: number; param: number; value: number }[] = [];
    act(() => {
      result.current.setOnDeviceParamChange((block, param, value) => {
        paramChanges.push({ block, param, value });
      });
    });

    // AMP Gain = 100.0 → float32 LE = 00 00 C8 42
    // Nibble-encoded at [37:45]: 00 00 00 00 0C 08 04 02
    // Real capture: F0 21 25 7E 47 50 2D 32 12 10 00 00 00 00 05 00
    //              00 00 0C 00 00 00 03 00 00 02 00 00 00 00 00 00
    //              00 00 00 00 00 00 00 00 00 0C 08 04 02 F7
    const knobMsg = new Uint8Array([
      0xF0, 0x21, 0x25, 0x7E, 0x47, 0x50, 0x2D, 0x32, 0x12, 0x10, // [0-9]
      0x00, 0x00, 0x00, 0x00, 0x05, 0x00, 0x00, 0x00, 0x0C, 0x00, // [10-19]
      0x00, 0x00, 0x03, 0x00, 0x00, 0x02, 0x00, 0x00, 0x00,       // [20-28]
      0x00, 0x00, 0x00, 0x00, 0x00, 0x00, 0x00, 0x00,             // [29-36] zeros
      0x00, 0x00, 0x00, 0x00, 0x0C, 0x08, 0x04, 0x02,             // [37-44] nibble float
      0xF7,                                                         // [45]
    ]);
    act(() => { mockMidi.emit(knobMsg); });

    expect(paramChanges).toHaveLength(1);
    expect(paramChanges[0].block).toBe(3);
    expect(paramChanges[0].param).toBe(0);
    expect(paramChanges[0].value).toBeCloseTo(100.0, 1);
  });

  it('dispatches onDeviceToggle for toggle notifications (sub=0x10, non-zero [29:37])', async () => {
    const { result } = renderHook(() => useMidiDevice());
    await act(async () => { result.current.connect(); });
    await waitFor(() => expect(result.current.status).toBe('connected'));

    const toggles: { block: number; enabled: boolean }[] = [];
    act(() => {
      result.current.setOnDeviceToggle((block, enabled) => {
        toggles.push({ block, enabled });
      });
    });

    // Toggle notification: non-zero at [29:37], block at [38], state at [40]
    // 46 bytes total
    const toggleMsg = new Uint8Array([
      0xF0, 0x21, 0x25, 0x7E, 0x47, 0x50, 0x2D, 0x32, 0x12, 0x10, // [0-9]
      0x00, 0x00, 0x00, 0x00, 0x00, 0x00, 0x00, 0x00, 0x04, 0x00, // [10-19]
      0x00, 0x00, 0x00, 0x00, 0x00, 0x00, 0x00, 0x00, 0x00,       // [20-28]
      0x01, 0x00, 0x00, 0x00, 0x00, 0x00, 0x00, 0x00,             // [29-36] NOT all zeros
      0x00,                                                         // [37]
      0x07,                                                         // [38] block 7 (MOD)
      0x00,                                                         // [39]
      0x01,                                                         // [40] state ON
      0x09, 0x0C, 0x00, 0x00,                                      // [41-44]
      0xF7,                                                         // [45]
    ]);
    act(() => { mockMidi.emit(toggleMsg); });

    expect(toggles).toHaveLength(1);
    expect(toggles[0].block).toBe(7);
    expect(toggles[0].enabled).toBe(true);
  });

  // Device reports share their message sizes with the toggle notification. Read
  // by size alone, each of these used to switch a block in the editor.
  it.each([
    ['patch volume', [0x06, 0x00, 0x04, 0x00, 0x00, 0x00, 0x33, 0x00]],
    ['tempo after a slot change', [0x01, 0x10, 0x04, 0x00, 0x01, 0x00, 0x62, 0x00]],
    ['quick knob assignment', [0x10, 0x00, 0x04, 0x00, 0x02, 0x0B, 0x00, 0x00]],
    ['EXP assignment', [0x0C, 0x00, 0x0C, 0x00, 0x00, 0x01, 0x00, 0x00, 0x00, 0x00, 0xC8, 0x42, 0x00, 0x00, 0x00, 0x00]],
  ])('does not read a %s report as a block toggle', async (_name, record) => {
    const { result } = renderHook(() => useMidiDevice());
    await act(async () => { result.current.connect(); });
    await waitFor(() => expect(result.current.status).toBe('connected'));
    const onToggle = vi.fn();
    const onParam = vi.fn();
    act(() => { result.current.setOnDeviceToggle(onToggle); result.current.setOnDeviceParamChange(onParam); });
    act(() => { mockMidi.emit(deviceReport(record)); });
    expect(onToggle).not.toHaveBeenCalled();
    expect(onParam).not.toHaveBeenCalled();
  });

  it('still reads the block state report (record 0x0015) as a toggle', async () => {
    const { result } = renderHook(() => useMidiDevice());
    await act(async () => { result.current.connect(); });
    await waitFor(() => expect(result.current.status).toBe('connected'));
    const onToggle = vi.fn();
    act(() => { result.current.setOnDeviceToggle(onToggle); });
    act(() => { mockMidi.emit(deviceReport([0x15, 0x00, 0x04, 0x00, 0x08, 0x01, 0x3D, 0x80])); });
    expect(onToggle).toHaveBeenCalledWith(8, true);
  });

  it('saveToSlot stops the name loader before the commit and sends nothing during the flash write', async () => {
    const logSpy = vi.spyOn(console, 'log').mockImplementation(() => {});
    const { result } = renderHook(() => useMidiDevice());
    await act(async () => { await result.current.connect(); });
    await waitFor(() => expect(result.current.status).toBe('connected'));
    let loading!: Promise<void>;
    act(() => { loading = result.current.loadPresetNames(); });
    await waitFor(() => expect(mockMidi.sentMessages.filter((m) => m[8] === 0x11 && m[9] === 0x10).length).toBeGreaterThan(0));
    await act(async () => { await result.current.saveToSlot('Saved', 7); await loading; });
    const commit = mockMidi.sentMessages.findIndex((m) => m[8] === 0x12 && m[9] === 0x18 && m[14] === 0x03 && m[15] === 0x02);
    expect(commit).toBeGreaterThan(0);
    expect(mockMidi.sentMessages.slice(commit + 1)).toEqual([]);
    logSpy.mockRestore();
  }, 10000);

  // Regression for #80: loading/saving a preset must set each block's effect
  // TYPE (sub=0x14), otherwise toggles + params land on whatever effect the
  // device already had loaded and nothing transfers.
  it('writePresetToSlot sends an effect-change (sub=0x14) for every block (#80)', async () => {
    const { result } = renderHook(() => useMidiDevice());
    await act(async () => { result.current.connect(); });
    await waitFor(() => expect(result.current.status).toBe('connected'));

    const preset = {
      version: '1',
      patchName: 'LoadTest',
      author: 'Tester',
      effects: Array.from({ length: 11 }, (_, i) => ({
        slotIndex: i,
        effectId: 0x07000055, // AMP Mess4 LD — module byte 0x07
        enabled: true,
        params: [50, 50],
      })),
      checksum: 0,
      fxLoopSend: 4,
      fxLoopReturn: 4,
    };

    const before = mockMidi.sentMessages.length;
    await act(async () => { await result.current.writePresetToSlot(preset, 5, { sleep: noSleep }); });

    const sent = mockMidi.sentMessages.slice(before);
    // Effect-change = CMD=0x12, sub=0x14, 54 bytes, block at [38], module at [52].
    // Within writePresetToSlot this sub/length is unique to buildEffectChange.
    const effectChanges = sent.filter(m => m.length === 54 && m[8] === 0x12 && m[9] === 0x14);
    const blocks = effectChanges.map(m => m[38]).sort((a, b) => a - b);
    expect(blocks).toEqual([0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10]);
    expect(effectChanges.every(m => m[52] === 0x07)).toBe(true);
  });

  // Diagnostic instrumentation for #80: sendParamChange was the ONLY send helper
  // without a console.log, so when a loaded preset's params failed to land the
  // console showed effect-change + toggle but nothing for params — making it
  // impossible to tell "not sent" from "sent but ignored by device". Guard the
  // log so it can't silently regress again.
  it('sendParamChange logs a [GP-200] param line (#80 diagnostic)', async () => {
    const logSpy = vi.spyOn(console, 'log').mockImplementation(() => {});
    const { result } = renderHook(() => useMidiDevice());
    await act(async () => { result.current.connect(); });
    await waitFor(() => expect(result.current.status).toBe('connected'));

    logSpy.mockClear();
    act(() => { result.current.sendParamChange(8, 0, 0x0B000004, 50.0); });

    const paramLogs = logSpy.mock.calls
      .map((c) => String(c[0]))
      .filter((s) => s.includes('[GP-200] param'));
    expect(paramLogs).toHaveLength(1);
    expect(paramLogs[0]).toContain('block=8');
    expect(paramLogs[0]).toContain('param=0');
    logSpy.mockRestore();
  });

  // #90: writePresetToSlot addresses blocks by array position, so saving a
  // reordered preset writes each effect to the wrong physical block and never
  // mirrors the chain order. A reordered preset here has playback position 0
  // holding block-identity 3 and position 1 holding identity 0.
  it('writePresetToSlot addresses each effect by its slotIndex and sends the routing order (#90)', async () => {
    const logSpy = vi.spyOn(console, 'log').mockImplementation(() => {});
    const { result } = renderHook(() => useMidiDevice());
    await act(async () => { result.current.connect(); });
    await waitFor(() => expect(result.current.status).toBe('connected'));

    const reordered = {
      version: '1',
      patchName: 'RO',
      effects: [
        { slotIndex: 3, enabled: true, effectId: 0x11, params: [5] },
        { slotIndex: 0, enabled: false, effectId: 0x22, params: [] },
      ],
      fxLoopSend: 4,
      fxLoopReturn: 4,
      checksum: 0,
    } as unknown as import('@/core/types').GP200Preset;

    mockMidi.sentMessages.length = 0;
    await act(async () => { await result.current.writePresetToSlot(reordered, 0, { sleep: noSleep }); });

    // Effect-change messages (sub=0x14): block byte at raw[38] must follow the
    // effects' slotIndex order [3, 0], NOT the array position [0, 1].
    const effectChangeBlocks = mockMidi.sentMessages
      .filter((m) => m[8] === 0x12 && m[9] === 0x14)
      .map((m) => m[38]);
    expect(effectChangeBlocks).toEqual([3, 0]);

    // Toggle messages (sub=0x10 with the toggle constant at [29:31]=0x01,0x05):
    // block byte at raw[38] must also be [3, 0].
    const toggleBlocks = mockMidi.sentMessages
      .filter((m) => m[8] === 0x12 && m[9] === 0x10 && m[29] === 0x01 && m[30] === 0x05)
      .map((m) => m[38]);
    expect(toggleBlocks).toEqual([3, 0]);

    // Defect B: exactly one reorder message (sub=0x20) mirrors the chain order.
    const reorderMsgs = mockMidi.sentMessages.filter((m) => m[8] === 0x12 && m[9] === 0x20);
    expect(reorderMsgs).toHaveLength(1);

    logSpy.mockRestore();
  });
  // Silent-presets: "Push to slot" / bank save used its own pre-#80 timing
  // (one pass, 8ms bursts) and never re-sent params, so the device dropped
  // writes. It now runs the shared #80 sequence: every param goes out in two
  // passes, and the slot is committed exactly once at the end.
  it('writePresetToSlot sends params in two passes and save-commits once at the end', async () => {
    const logSpy = vi.spyOn(console, 'log').mockImplementation(() => {});
    const { result } = renderHook(() => useMidiDevice());
    await act(async () => { result.current.connect(); });
    await waitFor(() => expect(result.current.status).toBe('connected'));

    const preset = {
      version: '1', patchName: 'TwoPass', author: '',
      effects: [{ slotIndex: 8, effectId: 0x0B000000, enabled: true, params: [20, 500, 50] }],
      checksum: 0, fxLoopSend: 4, fxLoopReturn: 4,
    };
    mockMidi.sentMessages.length = 0;
    let committed: boolean | undefined;
    await act(async () => { committed = await result.current.writePresetToSlot(preset, 7, { sleep: noSleep }); });

    const sent = mockMidi.sentMessages;
    const commit = SysExCodec.buildSaveCommit('TwoPass', 7);
    const isCommit = (m: Uint8Array) => m.length === commit.length && m.every((b, i) => b === commit[i]);
    const commitIdx = sent.findIndex(isCommit);
    expect(committed).toBe(true);
    expect(sent.filter(isCommit)).toHaveLength(1);
    expect(commitIdx).toBe(sent.length - 1);

    // param 1 (Time) of the DLY block: exactly once per pass → 2 sends
    const p1 = SysExCodec.buildParamChange(8, 1, 0x0B000000, 500);
    const sameAs = (a: Uint8Array, b: Uint8Array) => a.length === b.length && a.every((x, i) => x === b[i]);
    expect(sent.filter((m) => sameAs(m, p1))).toHaveLength(2);
    // param 0 is re-sent at the end of each block burst → 4 sends
    const p0 = SysExCodec.buildParamChange(8, 0, 0x0B000000, 20);
    expect(sent.filter((m) => sameAs(m, p0))).toHaveLength(4);
    logSpy.mockRestore();
  });

  it('writePresetToSlot does not save-commit when aborted mid-write', async () => {
    const logSpy = vi.spyOn(console, 'log').mockImplementation(() => {});
    const { result } = renderHook(() => useMidiDevice());
    await act(async () => { result.current.connect(); });
    await waitFor(() => expect(result.current.status).toBe('connected'));

    const preset = {
      version: '1', patchName: 'Aborted', author: '',
      effects: Array.from({ length: 11 }, (_, i) => ({ slotIndex: i, effectId: 0x07000055, enabled: true, params: [50, 50] })),
      checksum: 0, fxLoopSend: 4, fxLoopReturn: 4,
    };
    const ac = new AbortController();
    let n = 0;
    const sleep = async () => { if (++n === 5) ac.abort(); };
    mockMidi.sentMessages.length = 0;
    let committed: boolean | undefined;
    await act(async () => { committed = await result.current.writePresetToSlot(preset, 3, { sleep, signal: ac.signal }); });

    const commit = SysExCodec.buildSaveCommit('Aborted', 3);
    const isCommit = (m: Uint8Array) => m.length === commit.length && m.every((b, i) => b === commit[i]);
    expect(committed).toBe(false);
    expect(mockMidi.sentMessages.some(isCommit)).toBe(false);
    // slot names are only updated after a real commit
    expect(result.current.presetNames[3]).not.toBe('Aborted');
    logSpy.mockRestore();
  });

  it('pauseNameLoading stops a running preset-name load (no further read requests)', async () => {
    const logSpy = vi.spyOn(console, 'log').mockImplementation(() => {});
    const { result } = renderHook(() => useMidiDevice());
    await act(async () => { await result.current.connect(); });
    await waitFor(() => expect(result.current.status).toBe('connected'));
    const reads = () => mockMidi.sentMessages.filter((m) => m[8] === 0x11 && m[9] === 0x10).length;
    let loading!: Promise<void>;
    act(() => { loading = result.current.loadPresetNames(); });
    await waitFor(() => expect(reads()).toBeGreaterThan(0));
    await act(async () => { await result.current.pauseNameLoading(); });
    const after = reads();
    await act(async () => { await new Promise((r) => setTimeout(r, 700)); await loading; });
    expect(reads()).toBe(after);
    logSpy.mockRestore();
  }, 10000);

  describe('raw SysEx send and listener', () => {
    it('sendRawSysEx throws Not connected before connect', () => {
      const { result } = renderHook(() => useMidiDevice());
      expect(() => result.current.sendRawSysEx(new Uint8Array([0xF0, 0xF7]))).toThrow('Not connected');
    });

    it('sendRawSysEx sends the bytes and addRawListener sees messages until unsubscribed', async () => {
      const { result } = renderHook(() => useMidiDevice());
      await act(async () => { await result.current.connect(); });
      await waitFor(() => expect(result.current.status).toBe('connected'));
      const seen: Uint8Array[] = [];
      let unsub!: () => void;
      act(() => { unsub = result.current.addRawListener((d) => seen.push(d)); });
      const msg = new Uint8Array([0xF0, 1, 2, 0xF7]);
      act(() => result.current.sendRawSysEx(msg));
      expect(mockMidi.sentMessages.at(-1)).toEqual(msg);
      act(() => mockMidi.emit(new Uint8Array([0xF0, 9, 0xF7])));
      expect(seen).toHaveLength(1);
      unsub();
      act(() => mockMidi.emit(new Uint8Array([0xF0, 8, 0xF7])));
      expect(seen).toHaveLength(1);
    });
  });
});
