/**
 * Turns the byte events of a MIDI input into complete SysEx messages.
 *
 * The Web MIDI spec promises one complete SysEx message per event. Apps that
 * add Web MIDI to browsers without it (iPadOS) may not keep that promise: they
 * can split a long message or join several short ones. Everything behind this
 * framer can rely on "one call = one message from F0 to F7".
 */
const SYSEX_START = 0xF0;
const SYSEX_END = 0xF7;
const FIRST_REALTIME = 0xF8; // F8–FF may appear anywhere, even inside a SysEx

export function createSysExFramer(onMessage: (message: Uint8Array) => void): (bytes: Uint8Array) => void {
  let open: number[] | null = null;
  return (bytes) => {
    for (const byte of Array.from(bytes)) {
      if (byte >= FIRST_REALTIME) continue;
      if (byte === SYSEX_START) open = []; // an unfinished message lost its end
      if (!open) continue;
      open.push(byte);
      if (byte === SYSEX_END) {
        const message = new Uint8Array(open);
        open = null;
        onMessage(message);
      }
    }
  };
}

export interface ReceivedEvent {
  /** ms since the connection attempt started. */
  ms: number;
  data: Uint8Array;
}

export interface ConnectionReportInput {
  step: string | null;
  error: string;
  userAgent: string;
  events: ReceivedEvent[];
}

/** Header, command, length and offset of a message; the payload starts after it. */
const HEAD_LENGTH = 13;
const hex = (bytes: Uint8Array) => Array.from(bytes, (b) => b.toString(16).padStart(2, '0')).join(' ');

/**
 * Plain text for a bug report: which messages arrived, in what shape. English
 * on purpose, it goes to the developer. Payload bytes are left out.
 */
export function buildConnectionReport({ step, error, userAgent, events }: ConnectionReportInput): string {
  const lines = events.map(({ ms, data }) => {
    const head = data[0] === SYSEX_START ? hex(data.slice(0, HEAD_LENGTH)) : '(no message start)';
    return `+${ms} ms  ${data.length} bytes  ${head} .. ${hex(data.slice(-1))}`;
  });
  return [
    'Preset Forge connection report',
    `Step: ${step ?? '-'}`,
    `Error: ${error}`,
    `Browser: ${userAgent}`,
    'Received from the device:',
    ...(lines.length > 0 ? lines : ['nothing received']),
  ].join('\n');
}
