/* tslint:disable */
/* eslint-disable */

export class FitResult {
    private constructor();
    free(): void;
    [Symbol.dispose](): void;
    readonly train_esr: number;
    readonly vtsi: Uint8Array;
}

export function bench_esr(vtsi: Uint8Array | number[], nam_di_out: Float32Array | number[], sr: number): number;

export function fit(nam_out: Float32Array | number[], sr: number, on_progress: Function): FitResult;

export function start(): void;

export function stimulus(sr: number): Float32Array;

export function test_di(sr: number): Float32Array;

export type InitInput = RequestInfo | URL | Response | BufferSource | WebAssembly.Module;

export interface InitOutput {
    readonly memory: WebAssembly.Memory;
    readonly __wbg_fitresult_free: (a: number, b: number) => void;
    readonly bench_esr: (a: number, b: number, c: number, d: number, e: number) => [number, number, number];
    readonly fit: (a: number, b: number, c: number, d: any) => [number, number, number];
    readonly fitresult_train_esr: (a: number) => number;
    readonly fitresult_vtsi: (a: number) => any;
    readonly start: () => void;
    readonly stimulus: (a: number) => [number, number, number, number];
    readonly test_di: (a: number) => [number, number, number, number];
    readonly __wbindgen_exn_store: (a: number) => void;
    readonly __externref_table_alloc: () => number;
    readonly __wbindgen_externrefs: WebAssembly.Table;
    readonly __wbindgen_free: (a: number, b: number, c: number) => void;
    readonly __wbindgen_malloc: (a: number, b: number) => number;
    readonly __wbindgen_realloc: (a: number, b: number, c: number, d: number) => number;
    readonly __externref_table_dealloc: (a: number) => void;
    readonly __wbindgen_start: () => void;
}

export type SyncInitInput = BufferSource | WebAssembly.Module;

/**
 * Instantiates the given `module`, which can either be bytes or
 * a precompiled `WebAssembly.Module`.
 *
 * @param {{ module: SyncInitInput }} module - Passing `SyncInitInput` directly is deprecated.
 *
 * @returns {InitOutput}
 */
export function initSync(module: { module: SyncInitInput } | SyncInitInput): InitOutput;

/**
 * If `module_or_path` is {RequestInfo} or {URL}, makes a request and
 * for everything else, calls `WebAssembly.instantiate` directly.
 *
 * @param {{ module_or_path: InitInput | Promise<InitInput> }} module_or_path - Passing `InitInput` directly is deprecated.
 *
 * @returns {Promise<InitOutput>}
 */
export default function __wbg_init (module_or_path?: { module_or_path: InitInput | Promise<InitInput> } | InitInput | Promise<InitInput>): Promise<InitOutput>;
