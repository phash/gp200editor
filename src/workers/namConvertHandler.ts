/**
 * Message handler of the NAM -> SnapTone worker, kept free of the wasm imports so it can be
 * unit-tested with stub modules. Every failure leaves as an error code only: a NamConvertError
 * keeps its code, anything else (a wasm trap, a failed module load) becomes 'internal'.
 */
import { runConversion, type NamModule, type SnaptoneWeb } from '../core/namConvert';
import { NamConvertError, type ConvertPhase } from '../core/namMeta';

export interface ConvertModules {
  nam: NamModule;
  snaptone: SnaptoneWeb;
}

export type PostFn = (msg: unknown, transfer?: Transferable[]) => void;

export function createConvertHandler(loadModules: () => Promise<ConvertModules>, post: PostFn) {
  return async (msg: { type?: string; json?: unknown } | null | undefined): Promise<void> => {
    if (msg?.type !== 'convert' || typeof msg.json !== 'string') return;
    try {
      const mods = await loadModules();
      const result = await runConversion(mods, msg.json, (phase: ConvertPhase, fraction: number) =>
        post({ type: 'progress', phase, fraction }),
      );
      post({ type: 'done', result }, [result.vtsi.buffer as ArrayBuffer]);
    } catch (e) {
      post({ type: 'error', code: e instanceof NamConvertError ? e.code : 'internal' });
    }
  };
}
