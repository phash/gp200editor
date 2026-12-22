import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { render, screen, fireEvent, waitFor, act, within } from '@testing-library/react';
import type { ReactNode } from 'react';

vi.mock('next-intl', () => ({
  useTranslations: () => (key: string, values?: Record<string, unknown>) =>
    `namConvert.${key}${values ? ` ${JSON.stringify(values)}` : ''}`,
}));

vi.mock('@/i18n/routing', () => ({
  Link: ({ href, children, ...rest }: { href: string; children: ReactNode }) => (
    <a href={href} {...rest}>{children}</a>
  ),
}));

vi.mock('@/components/DeviceStatusBar', () => ({
  DeviceStatusBar: () => <div data-testid="device-status-bar" />,
}));

const midi = {
  status: 'disconnected' as string,
  deviceInfo: null as null | { deviceType: number; firmwareValues: number[]; versionAccepted: boolean },
};
vi.mock('@/contexts/MidiDeviceContext', () => ({
  useMidiDeviceContext: () => midi,
}));

const uploadMock = vi.fn();
const abortUploadMock = vi.fn();
const uploadState = {
  state: 'idle' as 'idle' | 'sending' | 'confirming' | 'sent' | 'error',
  confirmation: 'none' as 'confirmed' | 'same_name' | 'none',
  progress: 0,
  errorCode: null as null | string,
  replyLog: [] as string[],
};
vi.mock('@/hooks/useSnapToneUpload', () => ({
  useSnapToneUpload: () => ({ ...uploadState, upload: uploadMock, abort: abortUploadMock }),
}));

const trackEvent = vi.fn();
vi.mock('@/lib/analytics', () => ({
  trackEvent: (...args: unknown[]) => trackEvent(...args),
}));

type Progress = (phase: 'load' | 'inference' | 'fit', fraction: number) => void;
const convertNam = vi.fn<(json: string, onProgress: Progress, signal?: AbortSignal) => Promise<unknown>>();
vi.mock('@/lib/namConvertClient', () => ({
  convertNam: (json: string, onProgress: Progress, signal?: AbortSignal) => convertNam(json, onProgress, signal),
}));

import { NamConverter } from '@/components/nam/NamConverter';
import { NamConvertError } from '@/core/namMeta';

const NAM_JSON = JSON.stringify({
  architecture: 'WaveNet',
  sample_rate: 48000,
  metadata: { name: 'Metallica 84' },
});

function namFile(name = 'model.nam', body = NAM_JSON): File {
  return new File([body], name, { type: 'application/json' });
}

function result(overrides: Partial<Record<string, unknown>> = {}) {
  return {
    vtsi: new Uint8Array(8192).fill(7),
    trainEsr: 0.0123,
    architecture: 'WaveNet',
    sampleRate: 48000,
    suggestedName: 'Metallica 84',
    timings: { loadMs: 1, inferenceMs: 2, fitMs: 3 },
    ...overrides,
  };
}

function drop(file: File) {
  fireEvent.drop(screen.getByTestId('nam-dropzone'), { dataTransfer: { files: [file], types: ['Files'] } });
}

async function convertOnce() {
  convertNam.mockResolvedValueOnce(result());
  render(<NamConverter />);
  drop(namFile());
  await screen.findByTestId('nam-result');
}

beforeEach(() => {
  convertNam.mockReset();
  uploadMock.mockReset();
  abortUploadMock.mockReset();
  trackEvent.mockReset();
  midi.status = 'disconnected';
  midi.deviceInfo = null;
  uploadState.state = 'idle';
  uploadState.progress = 0;
  uploadState.confirmation = 'none';
  uploadState.errorCode = null;
  uploadState.replyLog = [];
});

afterEach(() => {
  vi.restoreAllMocks();
});

describe('NamConverter', () => {
  it('always shows the beta warning', () => {
    render(<NamConverter />);
    expect(screen.getByTestId('nam-beta-warning')).toBeInTheDocument();
  });

  it('rejects a file over 20 MB without starting a conversion', async () => {
    render(<NamConverter />);
    const big = namFile('huge.nam');
    Object.defineProperty(big, 'size', { value: 20 * 1024 * 1024 + 1 });
    drop(big);
    const err = await screen.findByTestId('nam-error');
    expect(err.textContent).toContain('namConvert.errors.invalid_file');
    expect(convertNam).not.toHaveBeenCalled();
  });

  it('rejects a non-JSON file before any wasm work', async () => {
    render(<NamConverter />);
    drop(namFile('broken.nam', 'not json'));
    const err = await screen.findByTestId('nam-error');
    expect(err.textContent).toContain('namConvert.errors.invalid_file');
    expect(convertNam).not.toHaveBeenCalled();
  });

  it('shows the model line and the phase label with a percentage while converting', async () => {
    let report: Progress = () => {};
    convertNam.mockImplementationOnce((_json, onProgress) => {
      report = onProgress;
      return new Promise(() => {});
    });
    render(<NamConverter />);
    drop(namFile());
    await waitFor(() => expect(convertNam).toHaveBeenCalled());
    act(() => report('fit', 0.62));
    const progress = screen.getByTestId('nam-progress');
    expect(progress.textContent).toContain('namConvert.phase.fit');
    expect(progress.textContent).toContain('62');
    expect(screen.getByTestId('nam-model').textContent).toContain('Metallica 84');
    expect(screen.getByTestId('nam-model').textContent).toContain('WaveNet');
  });

  it('prefills the name from the model and filters typed input to 16 printable ASCII chars', async () => {
    await convertOnce();
    const input = screen.getByTestId('nam-name-input') as HTMLInputElement;
    expect(input.value).toBe('Metallica 84');
    fireEvent.change(input, { target: { value: 'Ä!x' } });
    expect(input.value).toBe('!x');
    fireEvent.change(input, { target: { value: 'abcdefghijklmnopqrstuvwxyz' } });
    expect(input.value).toBe('abcdefghijklmnop');
    expect(trackEvent).toHaveBeenCalledWith('SnapTone', 'Convert', 'WaveNet');
  });

  it('downloads an 8192-byte VTSI named after the slot name and tracks it', async () => {
    const blobs: Blob[] = [];
    const createObjectURL = vi.fn((b: Blob) => {
      blobs.push(b);
      return 'blob:mock';
    });
    Object.assign(URL, { createObjectURL, revokeObjectURL: vi.fn() });
    const downloads: string[] = [];
    vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(function (this: HTMLAnchorElement) {
      downloads.push(this.download);
    });

    await convertOnce();
    fireEvent.change(screen.getByTestId('nam-name-input'), { target: { value: 'Lead' } });
    fireEvent.click(screen.getByTestId('nam-download'));
    expect(blobs).toHaveLength(1);
    expect(blobs[0].size).toBe(8192);
    expect(downloads).toEqual(['Lead.vtsi']);
    expect(trackEvent).toHaveBeenCalledWith('SnapTone', 'Download', 'WaveNet');

    fireEvent.change(screen.getByTestId('nam-name-input'), { target: { value: '' } });
    fireEvent.click(screen.getByTestId('nam-download'));
    expect(downloads[1]).toBe('snaptone.vtsi');
  });

  it('enables upload only while a device is connected and sends name and slot', async () => {
    const { rerender } = render(<NamConverter />);
    convertNam.mockResolvedValueOnce(result());
    drop(namFile());
    await screen.findByTestId('nam-result');
    expect(screen.getByTestId('nam-upload')).toBeDisabled();

    midi.status = 'connected';
    rerender(<NamConverter />);
    expect(screen.getByTestId('nam-upload')).toBeEnabled();
    fireEvent.click(screen.getByTestId('nam-slot-dst-3'));
    fireEvent.click(screen.getByTestId('nam-upload'));
    expect(uploadMock).toHaveBeenCalledWith(expect.any(Uint8Array), 'Metallica 84', 7);
  });

  it('shows the error with the power-cycle hint after a failed upload and keeps the download', async () => {
    midi.status = 'connected';
    await convertOnce();
    fireEvent.click(screen.getByTestId('nam-upload'));
    uploadState.state = 'error';
    uploadState.errorCode = 'timeout';
    // trigger a re-render through a name change
    fireEvent.change(screen.getByTestId('nam-name-input'), { target: { value: 'X' } });
    const err = await screen.findByTestId('nam-error');
    expect(err.textContent).toContain('namConvert.uploadErrors.timeout');
    expect(err.textContent).toContain('namConvert.powerCycleHint');
    expect(screen.getByTestId('nam-download')).toBeEnabled();
    expect(trackEvent).toHaveBeenCalledWith('SnapTone', 'Error', 'timeout');
  });

  it('shows the static firmware note next to the upload controls with the real deviceInfo shape', async () => {
    midi.status = 'connected';
    // parseIdentityResponse never carries the firmware version: firmwareValues is always []
    midi.deviceInfo = { deviceType: 0, firmwareValues: [], versionAccepted: true };
    await convertOnce();
    expect(screen.getByTestId('nam-firmware-hint').textContent).toBe('namConvert.firmwareHint');
    expect(screen.getByTestId('nam-upload')).toBeEnabled();
  });

  it('shows the firmware note without a device too', async () => {
    await convertOnce();
    expect(screen.getByTestId('nam-firmware-hint')).toBeInTheDocument();
  });

  it('asks to keep the tab in the foreground next to the upload button', async () => {
    await convertOnce();
    expect(screen.getByTestId('nam-tab-hint').textContent).toBe('namConvert.keepTabVisible');
  });

  it('keeps the upload status live region mounted and fills it once sent', async () => {
    midi.status = 'connected';
    await convertOnce();
    const live = screen.getByTestId('nam-upload-status');
    expect(live.getAttribute('role')).toBe('status');
    expect(live.textContent).toBe('');
    // in the a11y tree while empty: no display:none utility, no hidden/aria-hidden, no empty-gap margin
    expect(live.className).not.toMatch(/\b(hidden|empty:hidden|sr-only)\b/);
    expect(live.hasAttribute('hidden')).toBe(false);
    expect(live.hasAttribute('aria-hidden')).toBe(false);
    expect(live.className).not.toMatch(/\bmt-/);
    fireEvent.click(screen.getByTestId('nam-upload'));
    uploadState.state = 'sent';
    fireEvent.change(screen.getByTestId('nam-name-input'), { target: { value: 'Q' } });
    expect(screen.getByTestId('nam-upload-status')).toBe(live);
    expect(live.textContent).toContain('namConvert.uploadSent');
    expect(live.className).toMatch(/\bmt-3\b/);
  });

  it('aborts the running conversion when the page unmounts', async () => {
    let signal: AbortSignal | undefined;
    convertNam.mockImplementationOnce((_j, _p, s) => {
      signal = s;
      return new Promise(() => {});
    });
    const { unmount } = render(<NamConverter />);
    drop(namFile());
    await waitFor(() => expect(convertNam).toHaveBeenCalled());
    expect(signal?.aborted).toBe(false);
    unmount();
    expect(signal?.aborted).toBe(true);
  });

  it('recovers from an internal error: the next drop converts normally', async () => {
    convertNam.mockRejectedValueOnce(new NamConvertError('internal'));
    render(<NamConverter />);
    drop(namFile('first.nam'));
    const err = await screen.findByTestId('nam-error');
    expect(err.textContent).toContain('namConvert.errors.internal');
    convertNam.mockResolvedValueOnce(result({ suggestedName: 'Second' }));
    drop(namFile('second.nam'));
    await screen.findByTestId('nam-result');
    expect(screen.queryByTestId('nam-error')).toBeNull();
    expect((screen.getByTestId('nam-name-input') as HTMLInputElement).value).toBe('Second');
    expect(convertNam).toHaveBeenCalledTimes(2);
  });

  it('aborts the running conversion when a second file is dropped and never shows the stale result', async () => {
    let resolveFirst: (v: unknown) => void = () => {};
    let firstSignal: AbortSignal | undefined;
    convertNam.mockImplementationOnce((_j, _p, signal) => {
      firstSignal = signal;
      return new Promise((resolve) => { resolveFirst = resolve; });
    });
    let resolveSecond: (v: unknown) => void = () => {};
    convertNam.mockImplementationOnce(() => new Promise((resolve) => { resolveSecond = resolve; }));

    render(<NamConverter />);
    drop(namFile('first.nam'));
    await waitFor(() => expect(convertNam).toHaveBeenCalledTimes(1));
    const abortSpy = vi.fn();
    firstSignal!.addEventListener('abort', abortSpy);

    drop(namFile('second.nam', JSON.stringify({ architecture: 'LSTM', sample_rate: 44100 })));
    await waitFor(() => expect(convertNam).toHaveBeenCalledTimes(2));
    expect(abortSpy).toHaveBeenCalled();

    await act(async () => resolveFirst(result({ suggestedName: 'Stale' })));
    expect(screen.queryByTestId('nam-result')).toBeNull();

    await act(async () => resolveSecond(result({ suggestedName: 'Fresh', architecture: 'LSTM' })));
    expect((screen.getByTestId('nam-name-input') as HTMLInputElement).value).toBe('Fresh');
  });

  it('names the slot that was actually sent, even if the radio changes afterwards', async () => {
    midi.status = 'connected';
    await convertOnce();
    fireEvent.click(screen.getByTestId('nam-slot-dst-3'));
    fireEvent.click(screen.getByTestId('nam-upload'));
    fireEvent.click(screen.getByTestId('nam-slot-amp-1'));
    uploadState.state = 'sent';
    fireEvent.change(screen.getByTestId('nam-name-input'), { target: { value: 'Z' } });
    const sent = await screen.findByText(/namConvert\.uploadSent \{/);
    expect(sent.textContent).toMatch(/DST.*3/);
  });

  it('offers all ten slots, five per block', async () => {
    await convertOnce();
    expect(screen.getAllByRole('radio')).toHaveLength(10);
    expect(screen.getByTestId('nam-slot-amp-1')).toBeChecked();
    expect(screen.getByTestId('nam-slot-dst-5')).toBeInTheDocument();
  });

  it.each([
    ['confirmed', 'uploadConfirmed'],
    ['same_name', 'uploadSameName'],
    ['none', 'uploadUnconfirmed'],
  ] as const)('says what the slot reports after sending: %s', async (confirmation, key) => {
    midi.status = 'connected';
    await convertOnce();
    fireEvent.click(screen.getByTestId('nam-upload'));
    uploadState.state = 'confirming';
    fireEvent.change(screen.getByTestId('nam-name-input'), { target: { value: 'A' } });
    expect(screen.getByTestId('nam-upload-status').textContent).toBe('namConvert.uploadChecking');
    expect(screen.getByTestId('nam-upload')).toBeDisabled();
    uploadState.state = 'sent';
    uploadState.confirmation = confirmation;
    fireEvent.change(screen.getByTestId('nam-name-input'), { target: { value: 'B' } });
    expect(screen.getByTestId('nam-upload-status').textContent).toContain(`namConvert.${key}`);
  });

  it('aborts a running upload when a new file is dropped', async () => {
    midi.status = 'connected';
    await convertOnce();
    fireEvent.click(screen.getByTestId('nam-upload'));
    uploadState.state = 'sending';
    // the hook's state change re-renders the page; simulate that
    fireEvent.change(screen.getByTestId('nam-name-input'), { target: { value: 'W' } });
    convertNam.mockImplementationOnce(() => new Promise(() => {}));
    drop(namFile('next.nam'));
    expect(abortUploadMock).toHaveBeenCalled();
  });

  it('announces phase changes in the live region, percent only via aria-valuenow', async () => {
    let report: Progress = () => {};
    convertNam.mockImplementationOnce((_json, onProgress) => {
      report = onProgress;
      return new Promise(() => {});
    });
    render(<NamConverter />);
    drop(namFile());
    await waitFor(() => expect(convertNam).toHaveBeenCalled());
    act(() => report('inference', 0.37));
    const live = within(screen.getByTestId('nam-progress')).getByRole('status');
    expect(live.textContent).toContain('namConvert.phase.inference');
    expect(live.textContent).not.toContain('37');
    expect(screen.getByRole('progressbar').getAttribute('aria-valuenow')).toBe('37');
  });

  it('shows a translated conversion error and tracks its code', async () => {
    convertNam.mockRejectedValueOnce(new NamConvertError('unsupported_rate'));
    render(<NamConverter />);
    drop(namFile());
    const err = await screen.findByTestId('nam-error');
    expect(err.textContent).toContain('namConvert.errors.unsupported_rate');
    expect(trackEvent).toHaveBeenCalledWith('SnapTone', 'Error', 'unsupported_rate');
  });

  it('links feedback to the site form with origin and bug category', () => {
    render(<NamConverter />);
    expect(screen.getByTestId('nam-feedback-link').getAttribute('href')).toBe('/feedback?from=/nam&category=BUG');
  });

  it('shows the device reply log with a copy button after an upload', async () => {
    midi.status = 'connected';
    const writeText = vi.fn().mockResolvedValue(undefined);
    Object.defineProperty(navigator, 'clipboard', { value: { writeText }, configurable: true });
    await convertOnce();
    expect(screen.queryByTestId('nam-reply-log')).toBeNull();

    fireEvent.click(screen.getByTestId('nam-upload'));
    uploadState.state = 'sent';
    uploadState.progress = 1;
    uploadState.replyLog = ['f0 21 25 f7', 'f0 00 f7'];
    fireEvent.change(screen.getByTestId('nam-name-input'), { target: { value: 'Y' } });
    const log = await screen.findByTestId('nam-reply-log');
    expect(log.textContent).toContain('f0 21 25 f7');
    fireEvent.click(screen.getByTestId('nam-reply-copy'));
    expect(writeText).toHaveBeenCalledWith('f0 21 25 f7\nf0 00 f7');
    await screen.findByText('namConvert.replyLogCopied');
    expect(trackEvent).toHaveBeenCalledWith('SnapTone', 'Upload', 'WaveNet');
  });
});
