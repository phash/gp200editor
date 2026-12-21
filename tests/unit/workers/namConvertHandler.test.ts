// @vitest-environment node
import { describe, it, expect, vi } from 'vitest';
import { createConvertHandler, type ConvertModules } from '@/workers/namConvertHandler';

const NAM_JSON = JSON.stringify({ architecture: 'WaveNet', sample_rate: 48000 });

/** Stub modules whose first wasm call traps like a real `unreachable`. */
function trappingModules(): ConvertModules {
  const trap = () => {
    throw new WebAssembly.RuntimeError('unreachable');
  };
  return {
    nam: {
      _nam_load: trap,
      _nam_sample_rate: trap,
      _nam_prewarm: trap,
      _nam_process: trap,
      _nam_free: () => {},
      _malloc: trap,
      _free: () => {},
      HEAPU8: new Uint8Array(0),
      HEAPF32: new Float32Array(0),
      UTF8ToString: () => '',
    },
    snaptone: { stimulus: trap, fit: trap, test_di: trap, bench_esr: trap },
  };
}

describe('NAM convert worker handler', () => {
  it('turns a wasm trap (WebAssembly.RuntimeError) into {type:error, code:internal}', async () => {
    const post = vi.fn();
    await createConvertHandler(async () => trappingModules(), post)({ type: 'convert', json: NAM_JSON });
    expect(post).toHaveBeenLastCalledWith({ type: 'error', code: 'internal' });
    expect(post.mock.calls.some(([m]) => (m as { type: string }).type === 'done')).toBe(false);
  });

  it('reports a failed module load as internal', async () => {
    const post = vi.fn();
    await createConvertHandler(() => Promise.reject(new WebAssembly.CompileError('bad')), post)({
      type: 'convert',
      json: NAM_JSON,
    });
    expect(post).toHaveBeenCalledWith({ type: 'error', code: 'internal' });
  });

  it('keeps the code of a NamConvertError (invalid file)', async () => {
    const post = vi.fn();
    await createConvertHandler(async () => trappingModules(), post)({ type: 'convert', json: 'not json' });
    expect(post).toHaveBeenCalledWith({ type: 'error', code: 'invalid_file' });
  });

  it('ignores messages that are not a convert request', async () => {
    const post = vi.fn();
    const load = vi.fn(async () => trappingModules());
    const handle = createConvertHandler(load, post);
    await handle({ type: 'other' });
    await handle({ type: 'convert', json: 42 });
    await handle(null);
    expect(load).not.toHaveBeenCalled();
    expect(post).not.toHaveBeenCalled();
  });
});
