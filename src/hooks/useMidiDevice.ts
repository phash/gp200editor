'use client';
import { useState, useRef, useCallback, useEffect } from 'react';
import { SysExCodec } from '@/core/SysExCodec';
import type { GP200Preset } from '@/core/types';
import type { AssignmentChange } from '@/core/controllerAssignments';
import { useMidiSend } from './useMidiSend';
import { trackEvent } from '@/lib/analytics';
import { buildConnectionReport, createSysExFramer, type ReceivedEvent } from '@/core/sysexFraming';
import { POST_COMMIT_SETTLE_MS, writePresetToDeviceSlot, type SlotWriteOptions } from '@/core/devicePush';

/** Events kept for the connection report; a failing handshake sees far fewer. */
const REPORT_EVENT_MAX = 60;

// Types of the records the device reports (docs/sysex-protocol.md §1.1).
const RECORD_EDIT_HEAD = 0x0000;
const RECORD_PARAM = 0x0005;
const RECORD_BLOCK_STATE = 0x0015;
const RECORD_SLOT_CHANGE = 0x1008;

const READ_TIMEOUT_MS = 3000;

// Gate the chunk-based full-preset push behind a dev-only flag. Hardware
// testing showed the payload layout is unreliable (overlapping chunk
// offsets, only partial block-10 support); the writePresetToSlot flow
// (toggle + params + save-commit) is the supported path. Remove this flag
// once the USB capture is re-analyzed and buildWriteChunks is reliable.
const ENABLE_PUSH_PRESET = process.env.NODE_ENV !== 'production';

function isSysEx(data: Uint8Array, cmd: number, sub: number): boolean {
  return (
    data.length > 10 &&
    data[0] === 0xF0 &&
    data[1] === 0x21 && data[2] === 0x25 && data[3] === 0x7E &&
    data[4] === 0x47 && data[5] === 0x50 && data[6] === 0x2D && data[7] === 0x32 &&
    data[8] === cmd && data[9] === sub
  );
}

/** Safely extract a Uint8Array from a MIDI message event's data field.
 *  The real MIDIMessageEvent.data is Uint8Array; our mock also passes a Uint8Array. */
function getBytes(data: unknown): Uint8Array {
  if (data instanceof Uint8Array) return data;
  if (data instanceof DataView) return new Uint8Array(data.buffer, data.byteOffset, data.byteLength);
  return new Uint8Array(data as ArrayBuffer);
}

export interface UseMidiDeviceReturn {
  status: 'disconnected' | 'connecting' | 'handshaking' | 'connected' | 'error';
  handshakeStep: string | null;
  errorMessage: string | null;
  /** What arrived during a failed handshake, as text for a bug report. */
  connectionReport: string | null;
  deviceName: string | null;
  currentSlot: number | null;
  presetNames: (string | null)[];
  namesLoadProgress: number;
  deviceInfo: { deviceType: number; firmwareValues: number[]; versionAccepted: boolean } | null;
  currentPreset: GP200Preset | null;
  cabIrNames: { section: number; page: number; block: number; name: string; rawData: Uint8Array }[];

  connect: () => Promise<void>;
  disconnect: () => void;
  loadPresetNames: () => Promise<void>;
  pullPreset: (slot: number) => Promise<GP200Preset>;
  pushPreset: (preset: GP200Preset, slot: number) => Promise<void>;
  /**
   * Write a preset into a device slot (Push to slot / bank save). Resolves
   * true once the save-commit went out, false if aborted before it.
   */
  writePresetToSlot: (preset: GP200Preset, slot: number, options?: SlotWriteOptions) => Promise<boolean>;
  saveToSlot: (presetName: string, slot?: number) => Promise<void>;
  sendToggle: (blockIndex: number, enabled: boolean) => void;
  sendParamChange: (blockIndex: number, paramIndex: number, effectId: number, value: number) => void;
  sendReorder: (order: number[], send: number, ret: number) => void;
  sendFxLoopMove: (order: number[], send: number, ret: number, which: 'send' | 'return') => void;
  sendSlotChange: (slot: number) => void;
  sendAuthor: (author: string) => void;
  sendNote: (note: string) => void;
  sendEffectChange: (blockIndex: number, effectId: number) => void;
  sendPatchVolume: (value: number) => void;
  sendPatchPan: (deviceValue: number) => void;
  sendPatchTempo: (bpm: number) => void;
  sendRawChunks: (chunks: Uint8Array[], delayMs: number, onProgress?: (i: number, total: number) => void) => Promise<void>;
  /** Send one raw SysEx message; throws 'Not connected' synchronously without an output. */
  sendRawSysEx: (msg: Uint8Array) => void;
  /** Observe every incoming MIDI message (before normal handling); returns unsubscribe. */
  addRawListener: (cb: (data: Uint8Array) => void) => () => void;
  /** Stop the background preset-name loader; resolves once its loop has ended (max ~1 s). */
  pauseNameLoading: () => Promise<void>;
  sendAssignment: (change: AssignmentChange) => void;
  sendExpMinMax: (page: number, item: number, min: number, max: number) => void;
  setOnDeviceChange: (cb: ((slot: number | null) => void) | null) => void;
  setOnDeviceToggle: (cb: ((blockIndex: number, enabled: boolean) => void) | null) => void;
  setOnDeviceEffectChange: (cb: ((blockIndex: number, effectId: number) => void) | null) => void;
  setOnDeviceParamChange: (cb: ((blockIndex: number, paramIndex: number, value: number) => void) | null) => void;
}

// Minimal shape we actually use — avoids conflicts with DOM's MIDIInput / MIDIOutput
interface GP200Input {
  name: string | null;
  onmidimessage: ((event: { data: unknown }) => void) | null;
}
interface GP200Output {
  send: (data: Uint8Array | number[]) => void;
}
interface GP200Access {
  inputs: { values: () => Iterable<GP200Input> };
  outputs: { values: () => Iterable<GP200Output> };
}

/**
 * The device input as the rest of this file expects it: handlers get exactly
 * one complete SysEx message per call, whatever the events look like.
 * `onRawEvent` sees the events as they came in.
 */
function framedInput(raw: GP200Input, onRawEvent: (data: Uint8Array) => void): GP200Input {
  let handler: GP200Input['onmidimessage'] = null;
  const push = createSysExFramer((message) => handler?.({ data: message }));
  return {
    name: raw.name,
    get onmidimessage() { return handler; },
    set onmidimessage(next) {
      handler = next;
      raw.onmidimessage = next && ((event) => {
        const data = getBytes(event.data);
        onRawEvent(data);
        push(data);
      });
    },
  };
}

function waitForResponse(
  input: GP200Input,
  match: (data: Uint8Array) => boolean,
  timeoutMs: number,
  baseHandler: (event: { data: unknown }) => void,
): Promise<Uint8Array> {
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => {
      input.onmidimessage = baseHandler;
      reject(new Error('Response timeout'));
    }, timeoutMs);
    input.onmidimessage = (event: { data: unknown }) => {
      const data = getBytes(event.data);
      baseHandler(event);
      if (match(data)) {
        clearTimeout(timer);
        input.onmidimessage = baseHandler;
        resolve(data);
      }
    };
  });
}

function collectChunks(
  input: GP200Input,
  cmd: number,
  sub: number,
  expectedCount: number,
  timeoutMs: number,
  baseHandler: (event: { data: unknown }) => void,
): Promise<Uint8Array[]> {
  return new Promise((resolve, reject) => {
    const chunks: Uint8Array[] = [];
    const timer = setTimeout(() => {
      input.onmidimessage = baseHandler;
      reject(new Error('Chunk collection timeout'));
    }, timeoutMs);
    input.onmidimessage = (event: { data: unknown }) => {
      const data = getBytes(event.data);
      baseHandler(event);
      if (isSysEx(data, cmd, sub)) {
        chunks.push(new Uint8Array(data));
        if (chunks.length === expectedCount) {
          clearTimeout(timer);
          input.onmidimessage = baseHandler;
          resolve(chunks);
        }
      }
    };
  });
}

export function useMidiDevice(): UseMidiDeviceReturn {
  const [status, setStatus] = useState<UseMidiDeviceReturn['status']>('disconnected');
  const [handshakeStep, setHandshakeStep] = useState<string | null>(null);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);
  const [connectionReport, setConnectionReport] = useState<string | null>(null);
  const [deviceName, setDeviceName] = useState<string | null>(null);
  const [currentSlot, setCurrentSlot] = useState<number | null>(null);
  const [presetNames, setPresetNames] = useState<(string | null)[]>(new Array(256).fill(null));
  const [namesLoadProgress, setNamesLoadProgress] = useState(0);
  const [deviceInfo, setDeviceInfo] = useState<UseMidiDeviceReturn['deviceInfo']>(null);
  const [currentPreset, setCurrentPreset] = useState<GP200Preset | null>(null);
  const wasConnectedRef = useRef(false);
  const reconnectTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const reconnectAttemptsRef = useRef(0);
  const [cabIrNames, setAssignments] = useState<UseMidiDeviceReturn['cabIrNames']>([]);

  const outputRef          = useRef<GP200Output | null>(null);
  const inputRef           = useRef<GP200Input | null>(null);
  const presetNamesRef     = useRef<(string | null)[]>(new Array(256).fill(null));
  const currentSlotRef     = useRef<number | null>(null);
  const namesLoadAbortRef  = useRef<boolean>(false);
  const namesLoadRunningRef = useRef<boolean>(false);

  // Delegate all send operations, device-initiated callback registration,
  // and FX-state echo suppression to useMidiSend. The parent hook keeps
  // connection state + preset ops; useMidiSend owns everything else we
  // send to or receive from the pedal.
  //
  // onSlotChange keeps the local currentSlot state in sync whenever the
  // user triggers a slot change via sendSlotChange — previously that was
  // done inline at the end of the send callback.
  const send = useMidiSend({
    outputRef,
    onSlotChange: (slot) => {
      setCurrentSlot(slot);
      currentSlotRef.current = slot;
    },
  });
  const {
    deviceCallbacks: {
      onDeviceChangeRef,
      onDeviceToggleRef,
      onDeviceEffectChangeRef,
      onDeviceParamChangeRef,
    },
    suppressFxCountRef,
    suppressFxFor,
  } = send;

  // Every temporary onmidimessage swap delegates to onMidiMessage, so notifying
  // raw listeners here sees all incoming messages.
  const rawListenersRef = useRef<Set<(data: Uint8Array) => void>>(new Set());
  const addRawListener = useCallback((cb: (data: Uint8Array) => void) => {
    rawListenersRef.current.add(cb);
    return () => { rawListenersRef.current.delete(cb); };
  }, []);

  const onMidiMessage = useCallback((event: { data: unknown }) => {
    const data = getBytes(event.data);
    for (const l of Array.from(rawListenersRef.current)) {
      try { l(data); } catch { /* listener errors must not break device handling */ }
    }
    // Byte 9 is a length, not a command: messages of one size carry different
    // records, so always check the record type before reading block + state.
    const recordType = data.length >= 17
      ? ((data[13] << 4) | data[14]) | (((data[15] << 4) | data[16]) << 8)
      : -1;
    // sub=0x08 D→H: slot change (0x1008) or block state (0x0015). Also seen here
    // and ignored: patch settings (0x0006), tempo (0x1001), quick knobs (0x0010).
    if (isSysEx(data, 0x12, 0x08) && data.length >= 28) {
      if (recordType === RECORD_SLOT_CHANGE) {
        // Preset change echo — slot nibble-encoded at data[25:26]
        const slot = ((data[25] & 0x0F) << 4) | (data[26] & 0x0F);
        if (slot >= 0 && slot < 256) {
          console.log(`[GP-200] device slot change: ${slot} (${SysExCodec.slotToLabel(slot)})`);
          setCurrentSlot(slot); currentSlotRef.current = slot;
          onDeviceChangeRef.current?.(slot);
        }
      } else if (recordType === RECORD_BLOCK_STATE && suppressFxCountRef.current === 0) {
        // FX state response — device reports effect toggle from hardware
        // data[22]=block_id (0=PRE..10=VOL), data[24]=state (0=OFF, non-zero=ON)
        // Suppressed during our own sends (responses are echoes, not hardware changes)
        const blockId = data[22];
        const state = data[24];
        if (blockId >= 0 && blockId <= 10) {
          console.log(`[GP-200] device FX toggle: block=${blockId} state=${state}`);
          onDeviceToggleRef.current?.(blockId, state !== 0);
        }
      }
    }
    // sub=0x0C D→H: effect change response (user changed effect type on hardware)
    // Format (38B raw): payload[12]=blockIndex, payload[19:27]=full effect id as
    // nibble pairs (incl. the User IR sub-category) — see parseEffectChangeResponse.
    const effectChange = isSysEx(data, 0x12, 0x0C) ? SysExCodec.parseEffectChangeResponse(data) : null;
    if (effectChange) {
      const { blockIndex, effectId } = effectChange;
      console.log(`[GP-200] device effect change: block=${blockIndex} effectId=0x${effectId.toString(16).padStart(8,'0')}`);
      onDeviceEffectChangeRef.current?.(blockIndex, effectId);
      // Suppress FX state responses that follow (they report stale toggle states)
      suppressFxFor(500);
    }
    // sub=0x10 D→H (46 bytes): knob notification (0x0005) or a toggle in the
    // host layout, which starts with an edit head (0x0000). EXP assignment
    // reports (0x000C) have the same size and are ignored.
    if (isSysEx(data, 0x12, 0x10) && data.length >= 45) {
      if (recordType === RECORD_PARAM) {
        // Knob notification: block at [22], param at [24], nibble float32 at [37:45]
        const blockId = data[22];
        const paramIdx = data[24];
        const hi0 = data[37], lo0 = data[38], hi1 = data[39], lo1 = data[40];
        const hi2 = data[41], lo2 = data[42], hi3 = data[43], lo3 = data[44];
        const buf = new Uint8Array([(hi0 << 4) | lo0, (hi1 << 4) | lo1, (hi2 << 4) | lo2, (hi3 << 4) | lo3]);
        const value = new DataView(buf.buffer).getFloat32(0, true);
        if (blockId >= 0 && blockId <= 10) {
          onDeviceParamChangeRef.current?.(blockId, paramIdx, value);
        }
      } else if (recordType === RECORD_EDIT_HEAD) {
        // Toggle notification: block at [38], state at [40]
        const blockId = data[38];
        const state = data[40];
        if (blockId >= 0 && blockId <= 10) {
          console.log(`[GP-200] device toggle: block=${blockId} state=${state}`);
          onDeviceToggleRef.current?.(blockId, state !== 0);
        }
      }
    }
  }, []);

  const connect = useCallback(async () => {
    setStatus('connecting');
    setErrorMessage(null);
    setConnectionReport(null);
    const startedAt = Date.now();
    const received: ReceivedEvent[] = [];
    let step: string | null = null;
    const showStep = (next: string | null) => { step = next; setHandshakeStep(next); };
    try {
      if (!('requestMIDIAccess' in navigator)) {
        throw new Error('Web MIDI API not supported in this browser');
      }
      const access = await (
        navigator as unknown as {
          requestMIDIAccess: (opts: { sysex: boolean }) => Promise<GP200Access>;
        }
      ).requestMIDIAccess({ sysex: true });

      const output = Array.from(access.outputs.values()).find(p => {
        // name can be string | null on real MIDIPort
        const n = p as unknown as { name: string | null };
        return typeof n.name === 'string' && n.name.includes('GP-200');
      }) ?? null;
      const rawInput = Array.from(access.inputs.values()).find(p => {
        const n = p as unknown as { name: string | null };
        return typeof n.name === 'string' && n.name.includes('GP-200');
      }) ?? null;

      if (!output || !rawInput) {
        throw new Error('GP-200 not found in MIDI ports');
      }
      const input = framedInput(rawInput, (data) => {
        if (received.length < REPORT_EVENT_MAX) received.push({ ms: Date.now() - startedAt, data: new Uint8Array(data) });
      });

      outputRef.current = output;
      inputRef.current  = input;
      input.onmidimessage = onMidiMessage;
      setDeviceName(input.name);
      setStatus('handshaking');
      showStep(null);

      // --- Handshake sequence ---
      try {
        // Step 1-2: Identity
        showStep('Identity…');
        output.send(SysExCodec.buildIdentityQuery());
        const identityMsg = await waitForResponse(
          input, (d) => isSysEx(d, 0x12, 0x08), READ_TIMEOUT_MS, onMidiMessage
        );
        const identity = SysExCodec.parseIdentityResponse(identityMsg);

        // Step 3-4: Enter editor mode
        showStep('Editor Mode…');
        output.send(SysExCodec.buildEnterEditorMode());
        await new Promise(r => setTimeout(r, 100));

        // Step 5-6: State dump (0x4E — current slot at decoded[8:10] LE16)
        showStep('State Dump…');
        output.send(SysExCodec.buildStateDumpRequest());
        const dumpChunks = await collectChunks(input, 0x12, 0x4E, 5, READ_TIMEOUT_MS, onMidiMessage);
        const { slot } = SysExCodec.parseStateDump(dumpChunks);
        setCurrentSlot(slot); currentSlotRef.current = slot;

        // Step 7-8: Version check
        showStep('Firmware Check…');
        output.send(SysExCodec.buildVersionCheck());
        const versionMsg = await waitForResponse(
          input, (d) => isSysEx(d, 0x12, 0x0A), READ_TIMEOUT_MS, onMidiMessage
        );
        const { accepted } = SysExCodec.parseVersionResponse(versionMsg);
        setDeviceInfo({ ...identity, versionAccepted: accepted });

        // Step 9: Assignment polling (non-critical, short timeout, bail on first failure)
        showStep('Controller…');
        const ASSIGN_TIMEOUT = 300;
        const assignmentEntries: UseMidiDeviceReturn['cabIrNames'] = [];
        const assignmentPlan = [
          { section: 0, pages: [[0, 16], [1, 4]] },
          { section: 1, pages: [[0, 10]] },
        ];
        let assignFailed = false;
        for (const { section, pages } of assignmentPlan) {
          if (assignFailed) break;
          for (const [page, blockCount] of pages) {
            if (assignFailed) break;
            for (let block = 0; block < blockCount; block++) {
              try {
                output.send(SysExCodec.buildAssignmentQuery(section, page, block));
                const resp = await waitForResponse(
                  input, (d) => isSysEx(d, 0x12, 0x1C), ASSIGN_TIMEOUT, onMidiMessage
                );
                assignmentEntries.push(SysExCodec.parseAssignmentResponse(resp, section, page));
              } catch {
                assignFailed = true; break; // bail on first failure — device unresponsive
              }
            }
          }
        }
        setAssignments(assignmentEntries);

        // Step 10: Pull current bank (4 slots)
        const bankBase = Math.floor(slot / 4) * 4;
        const bankPresets: (GP200Preset | null)[] = [null, null, null, null];
        for (let i = 0; i < 4; i++) {
          const s = bankBase + i;
          const label = SysExCodec.slotToLabel(s);
          showStep(`Slot ${label}…`);
          try {
            output.send(SysExCodec.buildReadRequest(s));
            const chunks = await collectChunks(input, 0x12, 0x18, 7, READ_TIMEOUT_MS, onMidiMessage);
            const p = SysExCodec.parseReadChunks(chunks);
            bankPresets[i] = p;
            showStep(`Slot ${label} · ${p.patchName}`);
            if (s === slot) setCurrentPreset(p);
            presetNamesRef.current[s] = p.patchName;
          } catch {
            showStep(`Slot ${label} · –`);
          }
          await new Promise(r => setTimeout(r, 20));
        }
        setPresetNames([...presetNamesRef.current]);

        // Step 11: Done
        showStep(null);
        setStatus('connected');
        trackEvent('Device', 'Connect');
      } catch (err) {
        const error = err instanceof Error ? err.message : 'Handshake failed';
        setStatus('error');
        setErrorMessage(error);
        setConnectionReport(buildConnectionReport({ step, error, userAgent: navigator.userAgent, events: received }));
      }
    } catch (err) {
      setStatus('error');
      setErrorMessage(err instanceof Error ? err.message : 'Connection failed');
    }
  }, [onMidiMessage]);

  const disconnect = useCallback(() => {
    namesLoadAbortRef.current = true;
    namesLoadRunningRef.current = false;
    if (inputRef.current) inputRef.current.onmidimessage = null;
    outputRef.current = null;
    inputRef.current  = null;
    setStatus('disconnected');
    setDeviceName(null);
    setCurrentSlot(null); currentSlotRef.current = null;
    setErrorMessage(null);
    setConnectionReport(null);
    setDeviceInfo(null);
    setCurrentPreset(null);
    setAssignments([]);
  }, []);

  /** Abort background name loading and wait for it to stop */
  const pauseNameLoading = useCallback(async () => {
    if (namesLoadRunningRef.current) {
      namesLoadAbortRef.current = true;
      // Wait for the running loop to finish (max ~600ms for one in-flight request)
      for (let i = 0; i < 20 && namesLoadRunningRef.current; i++) {
        await new Promise(r => setTimeout(r, 50));
      }
    }
  }, []);

  const pullPreset = useCallback(async (slot: number): Promise<GP200Preset> => {
    await pauseNameLoading();
    return new Promise((resolve, reject) => {
      if (!outputRef.current || !inputRef.current) {
        reject(new Error('Not connected'));
        return;
      }
      const chunks: Uint8Array[] = [];
      let attempts = 0;
      let timer: ReturnType<typeof setTimeout>;

      function tryRequest() {
        chunks.length = 0;
        timer = setTimeout(() => {
          if (attempts < 1) {
            attempts++;
            tryRequest();
          } else {
            if (inputRef.current) inputRef.current.onmidimessage = onMidiMessage;
            setStatus('error');
            setErrorMessage('Read timeout');
            reject(new Error('Read timeout'));
          }
        }, READ_TIMEOUT_MS);

        if (inputRef.current) {
          inputRef.current.onmidimessage = (event: { data: unknown }) => {
            const data = getBytes(event.data);
            console.log('[GP-200] pull rx:', Array.from(data).map(b => b.toString(16).padStart(2,'0')).join(' '));
            onMidiMessage(event);
            if (isSysEx(data, 0x12, 0x18)) {
              chunks.push(data);
              if (chunks.length === 7) {
                clearTimeout(timer);
                if (inputRef.current) inputRef.current.onmidimessage = onMidiMessage;
                try { resolve(SysExCodec.parseReadChunks(chunks)); }
                catch (e) { reject(e); }
              }
            }
          };
        }

        const req = SysExCodec.buildReadRequest(slot);
        console.log('[GP-200] pull tx:', Array.from(req).map(b => b.toString(16).padStart(2,'0')).join(' '));
        outputRef.current!.send(req);
      }

      tryRequest();
    });
  }, [onMidiMessage, pauseNameLoading]);

  const pushPreset = useCallback(async (preset: GP200Preset, slot: number): Promise<void> => {
    if (!ENABLE_PUSH_PRESET) {
      console.warn('[GP-200] pushPreset is disabled in production — use writePresetToSlot');
      return;
    }
    await pauseNameLoading();
    if (!outputRef.current) throw new Error('Not connected');
    console.log(`[GP-200] push: slot=${slot} (${SysExCodec.slotToLabel(slot)}) name="${preset.patchName}"`);

    // Step 1: Send 4 write chunks (blocks 0-8 partial, 732 bytes decoded)
    // Write chunks go directly to flash storage for the target slot.
    // Captured Valeton flow: write chunks only, NO save-commit after (save-commit
    // overwrites flash with the editing buffer, discarding write chunk data).
    const chunks = SysExCodec.buildWriteChunks(preset, slot);
    for (let i = 0; i < chunks.length; i++) {
      console.log(`[GP-200] push chunk ${i+1}/${chunks.length}: ${chunks[i].length}B`);
      outputRef.current.send(chunks[i]);
      await new Promise(r => setTimeout(r, 20));
    }

    // Step 2: Wait for device to process write chunks, then switch to the slot
    await new Promise(r => setTimeout(r, 150));
    const commitMsg = SysExCodec.buildPresetChange(slot);
    console.log(`[GP-200] push preset-change: slot=${slot}`);
    outputRef.current.send(commitMsg);

    // Update local state
    presetNamesRef.current[slot] = preset.patchName;
    setPresetNames([...presetNamesRef.current]);
    setCurrentSlot(slot); currentSlotRef.current = slot;

    console.log('[GP-200] push complete');
  }, [pauseNameLoading]);

  const saveToSlot = useCallback(async (presetName: string, slot?: number): Promise<void> => {
    // A name read still being answered must not cross the commit.
    await pauseNameLoading();
    if (!outputRef.current) return;
    // Save-commit persists the device's current editing buffer to flash.
    // Live edits (toggle, param, reorder) already updated the editing buffer.
    // Valeton flow: save-commit → preset-change (re-select slot to confirm).
    // decoded[4] is the absolute slot number (0-255).
    const targetSlot = slot ?? currentSlotRef.current ?? 0;
    const msg = SysExCodec.buildSaveCommit(presetName, targetSlot);
    console.log(`[GP-200] save-commit: name="${presetName}" slot=${targetSlot}`);
    outputRef.current.send(msg);
    await new Promise(r => setTimeout(r, POST_COMMIT_SETTLE_MS));
  }, [pauseNameLoading]);

  const writePresetToSlot = useCallback(async (
    preset: GP200Preset,
    slot: number,
    options: SlotWriteOptions = {},
  ): Promise<boolean> => {
    await pauseNameLoading();
    if (!outputRef.current) throw new Error('Not connected');
    const label = SysExCodec.slotToLabel(slot);
    console.log(`[GP-200] writeToSlot: slot=${slot} (${label}) name="${preset.patchName}"`);

    // Slot select → the hardware-verified live-push sequence (#80 timing, two
    // param passes, param-0 re-send, slotIndex addressing #90, routing,
    // author) → save-commit. One implementation for live push and slot write;
    // an abort never commits a half-written preset.
    const committed = await writePresetToDeviceSlot(preset, slot, {
      sendPresetChange: (s) => outputRef.current?.send(SysExCodec.buildPresetChange(s)),
      sendEffectChange: send.sendEffectChange,
      sendParamChange: send.sendParamChange,
      sendToggle: send.sendToggle,
      sendReorder: send.sendReorder,
      sendAuthor: send.sendAuthor,
      sendSaveCommit: (name, s) => {
        console.log(`[GP-200] save-commit: name="${name}" slot=${s}`);
        outputRef.current?.send(SysExCodec.buildSaveCommit(name, s));
      },
    }, options);

    if (!committed) {
      console.log(`[GP-200] writeToSlot aborted before commit: ${label} keeps its previous content`);
      return false;
    }
    console.log(`[GP-200] writeToSlot complete: ${label} → "${preset.patchName}"`);

    // Update local state
    presetNamesRef.current[slot] = preset.patchName;
    setPresetNames([...presetNamesRef.current]);
    setCurrentSlot(slot); currentSlotRef.current = slot;
    return true;
  }, [pauseNameLoading, send.sendEffectChange, send.sendParamChange, send.sendToggle, send.sendReorder, send.sendAuthor]);

  const loadPresetNames = useCallback(async (): Promise<void> => {
    if (!outputRef.current || !inputRef.current) return;
    if (namesLoadRunningRef.current) return; // already running
    namesLoadRunningRef.current = true;
    namesLoadAbortRef.current = false;
    const NAME_TIMEOUT = 500; // 500ms per slot (device responds in ~20ms normally)
    const BATCH_SIZE = 8;     // Update UI every 8 slots instead of every slot

    for (let s = 0; s < 256; s++) {
      if (namesLoadAbortRef.current) break;
      if (presetNamesRef.current[s] !== null) {
        setNamesLoadProgress(s + 1);
        continue;
      }
      const name = await new Promise<string | null>((resolve) => {
        const slotNum = s;
        const timer = setTimeout(() => {
          if (inputRef.current) inputRef.current.onmidimessage = onMidiMessage;
          resolve(null);
        }, NAME_TIMEOUT);
        if (inputRef.current) {
          inputRef.current.onmidimessage = (event: { data: unknown }) => {
            const data = getBytes(event.data);
            onMidiMessage(event);
            if (isSysEx(data, 0x12, 0x18)) {
              const off = data[11] | (data[12] << 8);
              if (off === 0) {
                clearTimeout(timer);
                if (inputRef.current) inputRef.current.onmidimessage = onMidiMessage;
                resolve(SysExCodec.parsePresetName(data));
              }
            }
          };
        }
        outputRef.current!.send(SysExCodec.buildReadRequest(slotNum));
      });
      if (namesLoadAbortRef.current) break;
      presetNamesRef.current[s] = name;
      // Batch UI updates: only re-render every BATCH_SIZE slots or on the last slot
      if ((s + 1) % BATCH_SIZE === 0 || s === 255) {
        setPresetNames([...presetNamesRef.current]);
      }
      setNamesLoadProgress(s + 1);
    }
    // Final flush in case we stopped mid-batch
    setPresetNames([...presetNamesRef.current]);
    if (inputRef.current) inputRef.current.onmidimessage = onMidiMessage;
    namesLoadRunningRef.current = false;
  }, [onMidiMessage]);

  // All send* helpers + device-callback setters come from useMidiSend (see
  // the top of the hook where `send` is instantiated). The return value at
  // the bottom spreads them onto the public API.

  // Track connection state for auto-reconnect
  useEffect(() => {
    if (status === 'connected') {
      wasConnectedRef.current = true;
      reconnectAttemptsRef.current = 0;
    }
  }, [status]);

  // Auto-reconnect when connection drops (USB replug, page navigation)
  useEffect(() => {
    if (status === 'disconnected' && wasConnectedRef.current && reconnectAttemptsRef.current < 3) {
      reconnectTimerRef.current = setTimeout(() => {
        reconnectAttemptsRef.current++;
        console.log(`[GP-200] auto-reconnect attempt ${reconnectAttemptsRef.current}/3`);
        connect();
      }, 2000);
    }
    return () => {
      if (reconnectTimerRef.current) clearTimeout(reconnectTimerRef.current);
    };
  }, [status, connect]);

  return {
    status, handshakeStep, errorMessage, connectionReport, deviceName, currentSlot, presetNames, namesLoadProgress,
    deviceInfo, currentPreset, cabIrNames,
    connect, disconnect, loadPresetNames, pullPreset, pushPreset, writePresetToSlot, saveToSlot,
    // Send operations + device-callback registration are owned by useMidiSend.
    sendEffectChange: send.sendEffectChange,
    sendToggle: send.sendToggle,
    sendParamChange: send.sendParamChange,
    sendReorder: send.sendReorder,
    sendFxLoopMove: send.sendFxLoopMove,
    sendSlotChange: send.sendSlotChange,
    sendAuthor: send.sendAuthor,
    sendNote: send.sendNote,
    sendPatchVolume: send.sendPatchVolume,
    sendPatchPan: send.sendPatchPan,
    sendPatchTempo: send.sendPatchTempo,
    sendAssignment: send.sendAssignment,
    sendExpMinMax: send.sendExpMinMax,
    sendRawChunks: send.sendRawChunks,
    sendRawSysEx: send.sendRawSysEx,
    addRawListener,
    pauseNameLoading,
    setOnDeviceChange: send.setOnDeviceChange,
    setOnDeviceToggle: send.setOnDeviceToggle,
    setOnDeviceEffectChange: send.setOnDeviceEffectChange,
    setOnDeviceParamChange: send.setOnDeviceParamChange,
  };
}
