/**
 * NAM model metadata and the shared error type of the in-browser NAM -> SnapTone conversion.
 * Pure TypeScript: no wasm, no DOM, safe to import from page code and the worker alike.
 */

export type ConvertPhase = 'load' | 'inference' | 'fit';

export type ConvertErrorCode =
  | 'invalid_file'
  | 'unsupported_rate'
  | 'model_error'
  | 'silent'
  | 'fit_failed'
  | 'internal'
  | 'aborted';

export const CONVERT_ERROR_CODES: readonly ConvertErrorCode[] = [
  'invalid_file',
  'unsupported_rate',
  'model_error',
  'silent',
  'fit_failed',
  'internal',
  'aborted',
];

export function isConvertErrorCode(v: unknown): v is ConvertErrorCode {
  return typeof v === 'string' && (CONVERT_ERROR_CODES as readonly string[]).includes(v);
}

export class NamConvertError extends Error {
  readonly code: ConvertErrorCode;

  constructor(code: ConvertErrorCode, detail?: string) {
    super(detail ? `${code}: ${detail}` : code);
    this.name = 'NamConvertError';
    this.code = code;
  }
}

/** Model rates the SnapTone fit supports (same set as nam_load and snaptone::resample). */
export const SUPPORTED_SAMPLE_RATES: readonly number[] = [44100, 48000, 96000];

/** Rate NAM assumes when the file does not say (same as nam_sample_rate). */
export const DEFAULT_SAMPLE_RATE = 48000;

/** Longest name the device accepts for a SnapTone slot. */
export const SNAPTONE_NAME_MAX = 16;

export interface NamMeta {
  architecture: string;
  sampleRate: number;
  name: string | null;
}

function isRecord(v: unknown): v is Record<string, unknown> {
  return typeof v === 'object' && v !== null && !Array.isArray(v);
}

/** Read architecture, sample rate and display name from a `.nam` JSON text. */
export function parseNamMeta(json: string): NamMeta {
  let doc: unknown;
  try {
    doc = JSON.parse(json);
  } catch {
    throw new NamConvertError('invalid_file', 'not JSON');
  }
  if (!isRecord(doc) || typeof doc.architecture !== 'string' || doc.architecture === '') {
    throw new NamConvertError('invalid_file', 'missing architecture');
  }
  // Mirrors nam_wrapper.cpp: a missing key or a value <= 0 means the 48 kHz default. A present
  // but non-numeric value (including null) is unreadable for NAM core (json type_error).
  let sampleRate = DEFAULT_SAMPLE_RATE;
  if (doc.sample_rate !== undefined) {
    if (typeof doc.sample_rate !== 'number' || !Number.isFinite(doc.sample_rate)) {
      throw new NamConvertError('invalid_file', 'bad sample_rate');
    }
    if (doc.sample_rate > 0) sampleRate = doc.sample_rate;
  }
  const meta = doc.metadata;
  const name = isRecord(meta) && typeof meta.name === 'string' ? meta.name : null;
  return { architecture: doc.architecture, sampleRate, name };
}

/** Keep printable ASCII (0x20-0x7E) only, at most 16 characters. The UI filters typed input the same way. */
export function filterSnapToneName(s: string): string {
  let out = '';
  for (const ch of s) {
    const c = ch.codePointAt(0)!;
    if (c >= 0x20 && c <= 0x7e) {
      out += ch;
      if (out.length === SNAPTONE_NAME_MAX) break;
    }
  }
  return out;
}
