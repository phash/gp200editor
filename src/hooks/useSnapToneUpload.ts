'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import { useMidiDeviceContext } from '@/contexts/MidiDeviceContext';
import {
  buildSnapToneStream,
  buildSnapToneChunks,
  buildSnapToneSlotQuery,
  parseSnapToneSlotStatus,
  snapToneSlotHolds,
  type SnapToneSlotStatus,
} from '@/core/SnapToneCodec';
import { uploadSnapTone, SNAPTONE_INTER_CHUNK_DELAY_MS } from '@/core/snapToneUpload';

export type SnapToneUploadState = 'idle' | 'sending' | 'confirming' | 'sent' | 'error';
/**
 * What the slot query says after sending. 'confirmed': the slot now lists the new name (it did not
 * before). 'same_name': it listed that name already, so the query proves nothing. 'none': no answer
 * or another name.
 */
export type SnapToneConfirmation = 'confirmed' | 'same_name' | 'none';
export type SnapToneUploadError =
  | 'not_connected'
  | 'disconnected'
  | 'timeout'
  | 'aborted'
  | 'send_failed';

/**
 * Budget for the whole send loop. Background tabs throttle the 20 ms gaps to ~1 s each, so the
 * budget allows ~1.1 s per chunk plus slack: a slow but valid stream is never cut off mid-way.
 */
export function snapToneUploadTimeoutMs(chunkCount: number): number {
  return chunkCount * 1100 + 5000;
}
const REPLY_TAIL_MS = 3_000;
const REPLY_LOG_MAX = 200;
const SLOT_REPLY_TIMEOUT_MS = 400;
const CONFIRM_POLL_MS = 250;
const CONFIRM_BUDGET_MS = 5_000;

function toHex(data: Uint8Array): string {
  return Array.from(data, (b) => b.toString(16).padStart(2, '0')).join(' ');
}

/**
 * Writes a VTSI to the device as a SnapTone stream (no effect change), then polls the target slot
 * until it lists the new name. The device sends no acknowledgement of its own. 'sent' means "handed
 * to MIDI"; see `confirmation` for what the slot reports. A missing answer never fails the upload.
 * Every incoming SysEx is logged (hex) from start until 3 s after the last chunk.
 */
export function useSnapToneUpload() {
  const midi = useMidiDeviceContext();
  const [state, setState] = useState<SnapToneUploadState>('idle');
  const [progress, setProgress] = useState(0);
  const [errorCode, setErrorCode] = useState<SnapToneUploadError | null>(null);
  const [confirmation, setConfirmation] = useState<SnapToneConfirmation>('none');
  const [replyLog, setReplyLog] = useState<string[]>([]);

  const midiRef = useRef(midi);
  midiRef.current = midi;
  const controllerRef = useRef<AbortController | null>(null);
  const reasonRef = useRef<SnapToneUploadError | null>(null);
  const tailTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const unsubRef = useRef<(() => void) | null>(null);
  const unmountedRef = useRef(false);
  const onSlotStatusRef = useRef<((s: SnapToneSlotStatus) => void) | null>(null);

  const stopListening = useCallback(() => {
    if (tailTimerRef.current) clearTimeout(tailTimerRef.current);
    tailTimerRef.current = null;
    unsubRef.current?.();
    unsubRef.current = null;
  }, []);

  // Connection lost mid-upload: abort immediately.
  useEffect(() => {
    if (midi.status !== 'connected' && controllerRef.current) {
      reasonRef.current = 'disconnected';
      controllerRef.current.abort();
    }
  }, [midi.status]);

  useEffect(() => {
    unmountedRef.current = false;
    return () => {
      unmountedRef.current = true;
      controllerRef.current?.abort();
      stopListening();
    };
  }, [stopListening]);

  const abort = useCallback(() => {
    if (!controllerRef.current) return;
    reasonRef.current = 'aborted';
    controllerRef.current.abort();
  }, []);

  /** Asks the device for one slot; null if it does not answer in time or sending fails. */
  const querySlot = useCallback((slot: number, signal: AbortSignal) =>
    new Promise<SnapToneSlotStatus | null>((resolve) => {
      const finish = (status: SnapToneSlotStatus | null) => {
        clearTimeout(timer);
        signal.removeEventListener('abort', onAbort);
        onSlotStatusRef.current = null;
        resolve(status);
      };
      const onAbort = () => finish(null);
      const timer = setTimeout(onAbort, SLOT_REPLY_TIMEOUT_MS);
      if (signal.aborted) return finish(null);
      signal.addEventListener('abort', onAbort);
      onSlotStatusRef.current = (status) => { if (status.slot === slot) finish(status); };
      try {
        midiRef.current.sendRawSysEx(buildSnapToneSlotQuery(slot));
      } catch {
        finish(null);
      }
    }), []);

  const upload = useCallback(async (vtsi: Uint8Array, name: string, slot: number) => {
    if (controllerRef.current) return; // one upload at a time
    stopListening();
    setReplyLog([]);
    setProgress(0);
    setErrorCode(null);
    setConfirmation('none');

    if (midiRef.current.status !== 'connected') {
      setErrorCode('not_connected');
      setState('error');
      return;
    }

    const controller = new AbortController();
    controllerRef.current = controller;
    reasonRef.current = null;
    setState('sending');

    // The device may still deliver a message to a callback it copied before unsubscribe:
    // the flag keeps such a late call out of the log.
    let listening = true;
    const unsubscribe = midiRef.current.addRawListener((data) => {
      if (!listening || data[0] !== 0xf0) return;
      setReplyLog((prev) => [...prev, toHex(data)].slice(-REPLY_LOG_MAX));
      const status = parseSnapToneSlotStatus(data);
      if (status) onSlotStatusRef.current?.(status);
    });
    unsubRef.current = () => {
      listening = false;
      unsubscribe();
    };

    try {
      // The background preset-name loader must not interleave its read requests with the stream.
      await midiRef.current.pauseNameLoading();
      const chunks = buildSnapToneChunks(buildSnapToneStream(vtsi, name, slot));
      const before = await querySlot(slot, controller.signal);
      await uploadSnapTone(
        {
          sendChunk: (chunk) => {
            if (midiRef.current.status !== 'connected') {
              reasonRef.current = 'disconnected';
              controller.abort();
              throw new DOMException('disconnected', 'AbortError');
            }
            midiRef.current.sendRawSysEx(chunk);
          },
        },
        chunks,
        {
          interChunkDelayMs: SNAPTONE_INTER_CHUNK_DELAY_MS,
          timeoutMs: snapToneUploadTimeoutMs(chunks.length),
          signal: controller.signal,
          onProgress: (sent, total) => setProgress(sent / total),
        },
      );
      setProgress(1);
      setState('confirming');
      // Every chunk is out: from here an abort or a lost connection only ends the check.
      let result: SnapToneConfirmation = 'none';
      const deadline = Date.now() + CONFIRM_BUDGET_MS;
      while (!controller.signal.aborted && Date.now() < deadline) {
        await new Promise((r) => setTimeout(r, CONFIRM_POLL_MS));
        const after = await querySlot(slot, controller.signal);
        if (after && snapToneSlotHolds(after, name)) {
          // Without a "before" answer an identical name could be the old SnapTone.
          result = before && !snapToneSlotHolds(before, name) ? 'confirmed' : 'same_name';
          break;
        }
      }
      if (unmountedRef.current) return;
      setConfirmation(result);
      setState('sent');
    } catch (err) {
      const errName = (err as { name?: string })?.name;
      const errMsg = (err as { message?: string })?.message;
      if (!unmountedRef.current) {
        setErrorCode(
          reasonRef.current ??
            (errName === 'AbortError' ? 'aborted'
              : errName === 'TimeoutError' ? 'timeout'
              // 'Not connected': no output port; InvalidStateError: port closed (USB unplugged)
              : errMsg === 'Not connected' || errName === 'InvalidStateError' ? 'disconnected'
              : 'send_failed'),
        );
        setState('error');
      }
    } finally {
      controllerRef.current = null;
      if (unmountedRef.current) {
        stopListening();
      } else {
        // Keep listening for late device replies, then release the listener.
        tailTimerRef.current = setTimeout(stopListening, REPLY_TAIL_MS);
      }
    }
  }, [stopListening, querySlot]);

  return { state, progress, errorCode, confirmation, replyLog, upload, abort };
}
