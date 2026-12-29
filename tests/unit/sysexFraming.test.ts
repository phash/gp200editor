import { describe, it, expect } from 'vitest';
import { createSysExFramer, buildConnectionReport } from '@/core/sysexFraming';

const A = [0xf0, 0x21, 0x25, 0xf7];
const B = [0xf0, 0x21, 0x26, 0x01, 0xf7];

function frame(...events: number[][]): number[][] {
  const out: number[][] = [];
  const push = createSysExFramer((m) => out.push(Array.from(m)));
  for (const e of events) push(new Uint8Array(e));
  return out;
}

describe('createSysExFramer', () => {
  it('passes a complete message through', () => {
    expect(frame(A)).toEqual([A]);
  });

  it('separates messages that arrive in one event', () => {
    expect(frame([...A, ...B])).toEqual([A, B]);
  });

  it('joins a message that arrives in pieces', () => {
    expect(frame(B.slice(0, 2), B.slice(2, 4), B.slice(4))).toEqual([B]);
  });

  it('handles an end and a new start in the same event', () => {
    expect(frame(A.slice(0, 2), [...A.slice(2), ...B.slice(0, 3)], B.slice(3))).toEqual([A, B]);
  });

  it('drops a message whose end got lost instead of merging it with the next', () => {
    expect(frame([0xf0, 0x21, 0x25], B)).toEqual([B]);
  });

  it('keeps real-time bytes out of a message', () => {
    expect(frame([0xf0, 0x21, 0xf8, 0x25, 0xfe, 0xf7])).toEqual([A]);
  });

  it('ignores bytes outside a message', () => {
    expect(frame([0xf8], [0x90, 0x40, 0x7f], A, [0xf7])).toEqual([A]);
  });
});

describe('buildConnectionReport', () => {
  const report = (events: { ms: number; data: number[] }[]) => buildConnectionReport({
    step: 'State Dump…', error: 'Chunk collection timeout', userAgent: 'TestBrowser/1',
    events: events.map((e) => ({ ms: e.ms, data: new Uint8Array(e.data) })),
  });

  it('names step, error, browser and the shape of each event', () => {
    const head = [0xf0, 0x21, 0x25, 0x7e, 0x47, 0x50, 0x2d, 0x32, 0x12, 0x4e, 0x06, 0x00, 0x00];
    const text = report([{ ms: 12, data: [...head, 0x05, 0x0c, 0xf7] }]);
    expect(text).toContain('State Dump…');
    expect(text).toContain('Chunk collection timeout');
    expect(text).toContain('TestBrowser/1');
    expect(text).toContain('+12 ms  16 bytes  f0 21 25 7e 47 50 2d 32 12 4e 06 00 00 .. f7');
  });

  it('shows no payload: a preset name must not end up in the report', () => {
    const text = report([{ ms: 1, data: [0x05, 0x0c, 0x06, 0x01, 0x03] }]);
    expect(text).toContain('+1 ms  5 bytes  (no message start) .. 03');
    expect(text).not.toContain('05 0c');
  });

  it('says so when nothing arrived', () => {
    expect(report([])).toContain('nothing received');
  });
});
