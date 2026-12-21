import { describe, it, expect } from 'vitest';
import { parseNamMeta, filterSnapToneName, NamConvertError } from '@/core/namMeta';

const wavenet = JSON.stringify({
  version: '0.5.4',
  architecture: 'WaveNet',
  sample_rate: 48000,
  metadata: { name: 'Test Model' },
  config: {},
  weights: [],
});

function codeOf(fn: () => unknown): string | undefined {
  try {
    fn();
  } catch (e) {
    return e instanceof NamConvertError ? e.code : `not NamConvertError: ${String(e)}`;
  }
  return undefined;
}

describe('parseNamMeta', () => {
  it('reads architecture, sample rate and name', () => {
    expect(parseNamMeta(wavenet)).toEqual({
      architecture: 'WaveNet',
      sampleRate: 48000,
      name: 'Test Model',
    });
  });

  it('defaults a missing sample_rate to 48000 and a missing name to null', () => {
    expect(parseNamMeta(JSON.stringify({ architecture: 'LSTM' }))).toEqual({
      architecture: 'LSTM',
      sampleRate: 48000,
      name: null,
    });
  });

  it('accepts a float sample rate (A2 files write 48000.0)', () => {
    expect(parseNamMeta('{"architecture":"SlimmableContainer","sample_rate":48000.0}').sampleRate).toBe(48000);
  });

  it('rejects non-JSON with invalid_file', () => {
    expect(codeOf(() => parseNamMeta('not json'))).toBe('invalid_file');
  });

  it('rejects JSON without architecture with invalid_file', () => {
    expect(codeOf(() => parseNamMeta('{}'))).toBe('invalid_file');
    expect(codeOf(() => parseNamMeta('[]'))).toBe('invalid_file');
    expect(codeOf(() => parseNamMeta('null'))).toBe('invalid_file');
    expect(codeOf(() => parseNamMeta('{"architecture":""}'))).toBe('invalid_file');
  });

  it('rejects a non-numeric sample_rate with invalid_file', () => {
    expect(codeOf(() => parseNamMeta('{"architecture":"WaveNet","sample_rate":"fast"}'))).toBe('invalid_file');
  });

  it('rejects "sample_rate": null with invalid_file (NAM core cannot read it either)', () => {
    expect(codeOf(() => parseNamMeta('{"architecture":"WaveNet","sample_rate":null}'))).toBe('invalid_file');
  });

  it('treats a finite sample_rate <= 0 as the 48000 default, like nam_wrapper', () => {
    expect(parseNamMeta('{"architecture":"WaveNet","sample_rate":0}').sampleRate).toBe(48000);
    expect(parseNamMeta('{"architecture":"WaveNet","sample_rate":-1}').sampleRate).toBe(48000);
  });

  it('ignores a non-string metadata name', () => {
    expect(parseNamMeta('{"architecture":"WaveNet","metadata":{"name":42}}').name).toBeNull();
  });
});

describe('filterSnapToneName', () => {
  it('drops non-ASCII characters', () => {
    expect(filterSnapToneName('Bläck Amp')).toBe('Blck Amp');
  });

  it('keeps printable ASCII only and caps at 16 characters', () => {
    expect(filterSnapToneName('a\tb\nc~\u007f')).toBe('abc~');
    expect(filterSnapToneName('0123456789abcdefXYZ')).toBe('0123456789abcdef');
  });

  it('filters a NAM metadata name the same way', () => {
    expect(filterSnapToneName(parseNamMeta('{"architecture":"WaveNet","metadata":{"name":"Bläck Amp"}}').name ?? '')).toBe(
      'Blck Amp',
    );
  });
});
