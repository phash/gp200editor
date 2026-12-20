/**
 * Web Worker running the NAM -> SnapTone pipeline. The `.nam` JSON stays in this worker; only
 * progress, the VTSI and an error code leave it. The wasm modules load once, lazily.
 */
import createNamModule from '../wasm-dist/nam.mjs';
import initSnaptone, * as snaptone from '../wasm-dist/snaptone_web.js';
import { runConversion, type NamModule, type SnaptoneWeb } from '../core/namConvert';
import { NamConvertError, type ConvertPhase } from '../core/namMeta';

interface WorkerScope {
  postMessage(msg: unknown, transfer?: Transferable[]): void;
  addEventListener(type: 'message', fn: (ev: MessageEvent<{ type: string; json?: unknown }>) => void): void;
}
const scope = self as unknown as WorkerScope;

let modules: Promise<{ nam: NamModule; snaptone: SnaptoneWeb }> | null = null;

function loadModules() {
  modules ??= (async () => {
    const [nam] = await Promise.all([
      createNamModule({
        // explicit URL so webpack emits a content-hashed asset next to this worker
        locateFile: () => new URL('../wasm-dist/nam.wasm', import.meta.url).href,
      }) as unknown as Promise<NamModule>,
      initSnaptone({ module_or_path: new URL('../wasm-dist/snaptone_web_bg.wasm', import.meta.url) }),
    ]);
    return { nam, snaptone: snaptone as SnaptoneWeb };
  })();
  modules.catch(() => {
    modules = null;
  });
  return modules;
}

scope.addEventListener('message', async (ev) => {
  const msg = ev.data;
  if (msg?.type !== 'convert' || typeof msg.json !== 'string') return;
  try {
    const mods = await loadModules();
    const result = await runConversion(mods, msg.json, (phase: ConvertPhase, fraction: number) =>
      scope.postMessage({ type: 'progress', phase, fraction }),
    );
    scope.postMessage({ type: 'done', result }, [result.vtsi.buffer]);
  } catch (e) {
    scope.postMessage({ type: 'error', code: e instanceof NamConvertError ? e.code : 'internal' });
  }
});
