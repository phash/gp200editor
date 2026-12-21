/**
 * Main-thread client for the NAM -> SnapTone worker. One worker per conversion: it is
 * terminated on done, error and abort, so a stale run can never deliver a result.
 */
import { NamConvertError, isConvertErrorCode, type ConvertPhase } from '@/core/namMeta';
import type { ConvertResult } from '@/core/namConvert';

export type { ConvertResult } from '@/core/namConvert';

type WorkerReply =
  | { type: 'progress'; phase: ConvertPhase; fraction: number }
  | { type: 'done'; result: ConvertResult }
  | { type: 'error'; code: unknown };

export function convertNam(
  json: string,
  onProgress: (phase: ConvertPhase, fraction: number) => void,
  signal?: AbortSignal,
): Promise<ConvertResult> {
  return new Promise<ConvertResult>((resolve, reject) => {
    if (signal?.aborted) {
      reject(new NamConvertError('aborted'));
      return;
    }
    const worker = new Worker(new URL('../workers/namConvert.worker.ts', import.meta.url), { type: 'module' });
    let settled = false;

    const finish = (fn: () => void) => {
      if (settled) return;
      settled = true;
      worker.removeEventListener('message', onMessage);
      worker.removeEventListener('error', onError);
      signal?.removeEventListener('abort', onAbort);
      worker.terminate();
      fn();
    };
    const onMessage = (ev: MessageEvent<WorkerReply>) => {
      if (settled) return;
      const msg = ev.data;
      if (msg?.type === 'progress') onProgress(msg.phase, msg.fraction);
      else if (msg?.type === 'done') finish(() => resolve(msg.result));
      else if (msg?.type === 'error') {
        const code = isConvertErrorCode(msg.code) ? msg.code : 'internal';
        finish(() => reject(new NamConvertError(code)));
      }
    };
    const onError = () => finish(() => reject(new NamConvertError('internal', 'worker error')));
    const onAbort = () => finish(() => reject(new NamConvertError('aborted')));

    worker.addEventListener('message', onMessage);
    worker.addEventListener('error', onError);
    signal?.addEventListener('abort', onAbort);
    worker.postMessage({ type: 'convert', json });
  });
}
