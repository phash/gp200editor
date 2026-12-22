/**
 * Abortable SnapTone upload runner. Pure upload only: no effect change and no
 * reads from the device (spec §5.6, issue #98). The slot check around it lives
 * in useSnapToneUpload.
 */

export interface SnapToneSender {
  sendChunk(chunk: Uint8Array): void;
}

export interface SnapToneUploadOptions {
  /** ms between consecutive chunks (not after the last). */
  interChunkDelayMs?: number;
  /** Overall budget in ms; exceeding it rejects with name 'TimeoutError'. */
  timeoutMs?: number;
  /** Abort rejects with name 'AbortError'; checked before every chunk. */
  signal?: AbortSignal;
  onProgress?: (sent: number, total: number) => void;
  /** Injectable sleep for tests. */
  sleep?: (ms: number) => Promise<void>;
  /** Injectable clock (ms) used for the timeout; defaults to Date.now. */
  now?: () => number;
}

// Measured from capture IR-NAM.import/nam_import.pcap: median gap between
// host->device sub=0x1C messages is 11 ms; floored to 20 ms per the plan.
export const SNAPTONE_INTER_CHUNK_DELAY_MS = 20;

/** Sleep that rejects promptly with AbortError when the signal fires. */
async function abortableSleep(
  sleep: (ms: number) => Promise<void>,
  ms: number,
  signal?: AbortSignal,
): Promise<void> {
  if (!signal) return sleep(ms);
  let onAbort!: () => void;
  const aborted = new Promise<never>((_, reject) => {
    onAbort = () => reject(new DOMException('SnapTone upload aborted', 'AbortError'));
    signal.addEventListener('abort', onAbort, { once: true });
  });
  try {
    await Promise.race([sleep(ms), aborted]);
  } finally {
    signal.removeEventListener('abort', onAbort);
  }
  if (signal.aborted) throw new DOMException('SnapTone upload aborted', 'AbortError');
}

const defaultSleep = (ms: number) => new Promise<void>((r) => setTimeout(r, ms));

/**
 * Sends the chunks in order, spaced by `interChunkDelayMs`.
 *
 * Caveats:
 * - Abort or timeout stops sending mid-stream: chunks already sent stay on the
 *   device as a partial upload. Nothing is rolled back and no cancel message
 *   exists; the device state after a partial stream is unknown.
 * - `timeoutMs` only bounds this send loop. No device acknowledgement is read,
 *   so a resolved promise means "all chunks were handed to the sender", not
 *   "the device accepted the SnapTone".
 */
export async function uploadSnapTone(
  sender: SnapToneSender,
  chunks: Uint8Array[],
  opts: SnapToneUploadOptions = {},
): Promise<void> {
  const {
    interChunkDelayMs = SNAPTONE_INTER_CHUNK_DELAY_MS,
    timeoutMs,
    signal,
    onProgress,
    sleep = defaultSleep,
    now = Date.now,
  } = opts;
  const start = now();
  const total = chunks.length;

  for (let i = 0; i < total; i++) {
    if (signal?.aborted) throw new DOMException('SnapTone upload aborted', 'AbortError');
    if (timeoutMs !== undefined && now() - start >= timeoutMs) {
      throw new DOMException('SnapTone upload timed out', 'TimeoutError');
    }
    sender.sendChunk(chunks[i]);
    onProgress?.(i + 1, total);
    if (i < total - 1) {
      // Cap the wait at the remaining budget so timeoutMs is a hard bound.
      const wait =
        timeoutMs === undefined ? interChunkDelayMs : Math.max(0, Math.min(interChunkDelayMs, timeoutMs - (now() - start)));
      await abortableSleep(sleep, wait, signal);
    }
  }
}
