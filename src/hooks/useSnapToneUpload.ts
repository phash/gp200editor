'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import { useMidiDeviceContext } from '@/contexts/MidiDeviceContext';
import { buildSnapToneStream, buildSnapToneChunks } from '@/core/SnapToneCodec';
import { uploadSnapTone, SNAPTONE_INTER_CHUNK_DELAY_MS } from '@/core/snapToneUpload';

export type SnapToneUploadState = 'idle' | 'sending' | 'sent' | 'error';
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

function toHex(data: Uint8Array): string {
  return Array.from(data, (b) => b.toString(16).padStart(2, '0')).join(' ');
}

/**
 * Writes a VTSI to the device as a SnapTone stream. Pure upload: no effect
 * change, no ack read. 'sent' means "handed to MIDI", never "saved on device".
 * Every incoming SysEx is logged (hex) from start until 3 s after the last chunk.
 */
export function useSnapToneUpload() {
  const midi = useMidiDeviceContext();
  const [state, setState] = useState<SnapToneUploadState>('idle');
  const [progress, setProgress] = useState(0);
  const [errorCode, setErrorCode] = useState<SnapToneUploadError | null>(null);
  const [replyLog, setReplyLog] = useState<string[]>([]);

  const midiRef = useRef(midi);
  midiRef.current = midi;
  const controllerRef = useRef<AbortController | null>(null);
  const reasonRef = useRef<SnapToneUploadError | null>(null);
  const tailTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const unsubRef = useRef<(() => void) | null>(null);
  const unmountedRef = useRef(false);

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

  const upload = useCallback(async (vtsi: Uint8Array, name: string, slot: 0 | 1) => {
    if (controllerRef.current) return; // one upload at a time
    stopListening();
    setReplyLog([]);
    setProgress(0);
    setErrorCode(null);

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
    });
    unsubRef.current = () => {
      listening = false;
      unsubscribe();
    };

    try {
      // The background preset-name loader must not interleave its read requests with the stream.
      await midiRef.current.pauseNameLoading();
      const chunks = buildSnapToneChunks(buildSnapToneStream(vtsi, name, slot));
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
  }, [stopListening]);

  return { state, progress, errorCode, replyLog, upload, abort };
}
