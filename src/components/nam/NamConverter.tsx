'use client';

import { useCallback, useEffect, useRef, useState, type DragEvent } from 'react';
import { useTranslations } from 'next-intl';
import { Link } from '@/i18n/routing';
import { DeviceStatusBar } from '@/components/DeviceStatusBar';
import { useMidiDeviceContext } from '@/contexts/MidiDeviceContext';
import { useSnapToneUpload } from '@/hooks/useSnapToneUpload';
import { trackEvent } from '@/lib/analytics';
import {
  NamConvertError,
  SNAPTONE_NAME_MAX,
  SUPPORTED_SAMPLE_RATES,
  filterSnapToneName,
  parseNamMeta,
  type ConvertErrorCode,
  type ConvertPhase,
} from '@/core/namMeta';
import { SNAPTONE_SLOT_COUNT, snapToneSlotInfo } from '@/core/SnapToneCodec';
import type { ConvertResult } from '@/core/namConvert';
import { NamBetaWarning } from './NamBetaWarning';
import { NamReplyLog } from './NamReplyLog';

/** Largest .nam we read. Common WaveNet captures are well under 1 MB; anything this big is not a model. */
export const NAM_MAX_FILE_BYTES = 20 * 1024 * 1024;

const SLOTS = Array.from({ length: SNAPTONE_SLOT_COUNT }, (_, slot) => ({ slot, ...snapToneSlotInfo(slot) }));
const BLOCKS = ['AMP', 'DST'] as const;

const FEEDBACK_HREF = '/feedback?from=/nam&category=BUG';

type Conversion =
  | { status: 'idle' }
  | { status: 'converting'; phase: ConvertPhase; fraction: number }
  | { status: 'done'; result: ConvertResult }
  | { status: 'error'; code: Exclude<ConvertErrorCode, 'aborted'> };

interface ModelInfo {
  name: string;
  architecture: string;
  sampleRate: number;
}

function baseName(fileName: string): string {
  return fileName.replace(/\.[^.]*$/, '');
}

function downloadName(name: string): string {
  const safe = name.trim().replace(/[\\/:*?"<>|]/g, '_');
  return `${safe || 'snaptone'}.vtsi`;
}

export function NamConverter() {
  const t = useTranslations('namConvert');
  const midi = useMidiDeviceContext();
  const upload = useSnapToneUpload();

  const [conversion, setConversion] = useState<Conversion>({ status: 'idle' });
  const [model, setModel] = useState<ModelInfo | null>(null);
  const [name, setName] = useState('');
  const [slot, setSlot] = useState(0);
  const [dragging, setDragging] = useState(false);
  /** Run id, slot and name of the last upload; upload feedback only shows for the current result and names what was sent. */
  const [uploadRun, setUploadRun] = useState<{ run: number; slot: number; name: string } | null>(null);
  const [run, setRun] = useState(0);

  const runRef = useRef(0);
  const controllerRef = useRef<AbortController | null>(null);
  const uploadRef = useRef(upload);
  uploadRef.current = upload;

  // Leaving the page terminates a running conversion (the client kills its worker on abort).
  useEffect(() => () => {
    runRef.current += 1;
    controllerRef.current?.abort();
  }, []);

  const fail = useCallback((code: ConvertErrorCode) => {
    if (code === 'aborted') {
      setConversion({ status: 'idle' });
      return;
    }
    setConversion({ status: 'error', code });
    trackEvent('SnapTone', 'Error', code);
  }, []);

  const handleFile = useCallback(async (file: File) => {
    // A new file replaces the result being uploaded: stop that upload too.
    if (uploadRef.current.state === 'sending' || uploadRef.current.state === 'confirming') uploadRef.current.abort();
    controllerRef.current?.abort();
    controllerRef.current = null;
    const myRun = ++runRef.current;
    setRun(myRun);
    setUploadRun(null);
    setModel(null);

    if (file.size > NAM_MAX_FILE_BYTES) {
      fail('invalid_file');
      return;
    }

    let text: string;
    try {
      text = await file.text();
    } catch {
      if (myRun === runRef.current) fail('invalid_file');
      return;
    }
    if (myRun !== runRef.current) return;

    // Cheap checks on the main thread first: a broken file or rate never starts the worker.
    let meta;
    try {
      meta = parseNamMeta(text);
    } catch (e) {
      fail(e instanceof NamConvertError ? e.code : 'invalid_file');
      return;
    }
    setModel({ name: meta.name || baseName(file.name), architecture: meta.architecture, sampleRate: meta.sampleRate });
    if (!SUPPORTED_SAMPLE_RATES.includes(meta.sampleRate)) {
      fail('unsupported_rate');
      return;
    }

    const controller = new AbortController();
    controllerRef.current = controller;
    setConversion({ status: 'converting', phase: 'load', fraction: 0 });

    try {
      // Lazy: keeps the worker and wasm out of the server bundle and off every other page.
      const { convertNam } = await import('@/lib/namConvertClient');
      if (myRun !== runRef.current) return;
      const result = await convertNam(
        text,
        (phase, fraction) => {
          if (myRun === runRef.current) setConversion({ status: 'converting', phase, fraction });
        },
        controller.signal,
      );
      if (myRun !== runRef.current) return;
      setConversion({ status: 'done', result });
      setName(filterSnapToneName(result.suggestedName) || filterSnapToneName(baseName(file.name)));
      trackEvent('SnapTone', 'Convert', result.architecture);
    } catch (e) {
      if (myRun !== runRef.current) return;
      fail(e instanceof NamConvertError ? e.code : 'internal');
    } finally {
      if (controllerRef.current === controller) controllerRef.current = null;
    }
  }, [fail]);

  const cancelConversion = () => {
    runRef.current += 1;
    controllerRef.current?.abort();
    controllerRef.current = null;
    setConversion({ status: 'idle' });
  };

  const onDrop = (e: DragEvent<HTMLElement>) => {
    e.preventDefault();
    setDragging(false);
    const file = e.dataTransfer?.files?.[0];
    if (file) void handleFile(file);
  };

  const result = conversion.status === 'done' ? conversion.result : null;
  const connected = midi.status === 'connected';
  const sending = upload.state === 'sending';
  const uploadIsCurrent = uploadRun !== null && uploadRun.run === run;

  // Upload outcome → analytics, once per transition.
  const prevUploadState = useRef(upload.state);
  useEffect(() => {
    const prev = prevUploadState.current;
    prevUploadState.current = upload.state;
    if (prev === upload.state || !uploadIsCurrent) return;
    if (upload.state === 'sent' && result) trackEvent('SnapTone', 'Upload', result.architecture);
    if (upload.state === 'error' && upload.errorCode && upload.errorCode !== 'aborted') {
      trackEvent('SnapTone', 'Error', upload.errorCode);
    }
  }, [upload.state, upload.errorCode, uploadIsCurrent, result]);

  const onDownload = () => {
    if (!result) return;
    const blob = new Blob([result.vtsi.slice()], { type: 'application/octet-stream' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = downloadName(name);
    document.body.appendChild(a);
    a.click();
    a.remove();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
    trackEvent('SnapTone', 'Download', result.architecture);
  };

  const onUpload = () => {
    if (!result) return;
    const sentName = name.trim() || 'snaptone';
    setUploadRun({ run, slot, name: sentName });
    void upload.upload(result.vtsi, sentName, slot);
  };

  const uploadSent = uploadIsCurrent && upload.state === 'sent';
  const confirming = uploadIsCurrent && upload.state === 'confirming';
  const uploadError = uploadIsCurrent && upload.state === 'error' && upload.errorCode ? upload.errorCode : null;
  const showReplyLog = uploadIsCurrent
    && (upload.state === 'sent' || (upload.state === 'error' && upload.errorCode !== 'not_connected'));
  const percent = conversion.status === 'converting' ? Math.round(conversion.fraction * 100) : 0;

  const boneBtn = { border: '1px solid rgba(232,220,192,0.5)', color: 'var(--accent-bone)', background: 'rgba(232,220,192,0.08)' };
  // Red only for the frame: --accent-red text on the tinted panel is 3.6:1, below WCAG AA.
  const errorBox = {
    color: 'var(--text-primary)',
    border: '1px solid rgba(196,78,78,0.5)',
    borderLeft: '3px solid var(--accent-red)',
    background: 'rgba(196,78,78,0.06)',
  };

  return (
    <div>
      <NamBetaWarning />

      <div className="mb-4">
        <DeviceStatusBar midiDevice={midi} currentPresetName={null} hasPreset={false} />
      </div>

      <section className="case-panel p-4 md:p-5">
        {/* Drop zone: label wraps a focusable file input, so keyboard users get the picker too. */}
        <label
          data-testid="nam-dropzone"
          onDragOver={(e) => { e.preventDefault(); setDragging(true); }}
          onDragLeave={() => setDragging(false)}
          onDrop={onDrop}
          className="flex flex-col items-center justify-center gap-1 rounded-lg px-4 py-8 text-center cursor-pointer transition-colors focus-within:outline focus-within:outline-2 focus-within:outline-[var(--accent-bone)] hover:bg-[rgba(232,220,192,0.05)]"
          style={{
            border: `2px dashed ${dragging ? 'var(--accent-bone)' : 'var(--border-active)'}`,
            background: dragging ? 'rgba(232,220,192,0.08)' : 'var(--bg-deep)',
          }}
        >
          <span className="font-label text-sm font-bold" style={{ color: 'var(--accent-bone)' }}>{t('dropTitle')}</span>
          <span className="text-xs" style={{ color: 'var(--text-secondary)' }}>{t('dropHint')}</span>
          <span className="mt-2 font-label text-xs font-bold uppercase px-3 py-1 rounded" style={boneBtn}>{t('dropButton')}</span>
          <input
            type="file"
            accept=".nam,application/json"
            className="sr-only"
            onChange={(e) => {
              const file = e.target.files?.[0];
              e.target.value = '';
              if (file) void handleFile(file);
            }}
          />
        </label>

        {model && (
          <p data-testid="nam-model" className="mt-4 font-label text-sm" style={{ color: 'var(--text-primary)' }}>
            <span style={{ color: 'var(--text-muted)' }}>{t('modelLabel')} </span>
            {model.name} · {model.architecture} · {t('rateKhz', { rate: model.sampleRate / 1000 })}
          </p>
        )}

        {conversion.status === 'converting' && (
          <div data-testid="nam-progress" className="mt-4">
            <div className="flex items-center justify-between font-label text-xs mb-1" style={{ color: 'var(--accent-bone)' }}>
              {/* Live region holds the phase only, so screen readers hear phase changes, not every tick;
                  the percentage is exposed through the progressbar's aria-valuenow. */}
              <span>
                <span role="status" aria-live="polite">{t(`phase.${conversion.phase}`)}</span>
                <span aria-hidden> … {percent} %</span>
              </span>
              <button type="button" onClick={cancelConversion} className="underline hover:text-[var(--text-primary)]" style={{ color: 'var(--text-muted)' }}>
                {t('cancel')}
              </button>
            </div>
            <div
              role="progressbar"
              aria-label={t('progressLabel')}
              aria-valuemin={0}
              aria-valuemax={100}
              aria-valuenow={percent}
              className="h-2 rounded overflow-hidden"
              style={{ background: 'rgba(255,255,255,0.08)' }}
            >
              <div
                className="h-full"
                style={{ width: `${percent}%`, background: 'var(--accent-bone)', boxShadow: '0 0 8px rgba(232,220,192,0.6)', transition: 'width 0.2s linear' }}
              />
            </div>
          </div>
        )}

        {conversion.status === 'error' && (
          <p data-testid="nam-error" role="alert" className="mt-4 text-sm rounded px-3 py-2" style={errorBox}>
            {t(`errors.${conversion.code}`)}
          </p>
        )}

        {result && (
          <div data-testid="nam-result" className="mt-5 pt-4" style={{ borderTop: '1px solid var(--border-subtle)' }}>
            <h2 className="font-label text-xs font-bold uppercase tracking-wider mb-3" style={{ color: 'var(--accent-green)' }}>
              ✓ {t('resultTitle')}
            </h2>
            <p className="text-xs mb-4" style={{ color: 'var(--text-secondary)' }}>
              <span className="font-label">{t('esrLabel')} {result.trainEsr.toFixed(4)}</span> — {t('esrHint')}
            </p>

            <div className="flex flex-wrap items-end gap-x-6 gap-y-3 mb-4">
              <label className="flex flex-col gap-1 text-xs" style={{ color: 'var(--text-secondary)' }}>
                {t('nameLabel')}
                <input
                  data-testid="nam-name-input"
                  value={name}
                  maxLength={SNAPTONE_NAME_MAX}
                  onChange={(e) => setName(filterSnapToneName(e.target.value))}
                  aria-describedby="nam-name-hint"
                  className="font-label text-sm px-2 py-1 rounded w-48 outline-none focus:border-[var(--accent-bone)]"
                  style={{ background: 'var(--bg-input)', color: 'var(--text-primary)', border: '1px solid var(--border-active)' }}
                />
                <span id="nam-name-hint" style={{ color: 'var(--text-muted)' }}>{t('nameHint')}</span>
              </label>

              <fieldset className="text-xs" style={{ color: 'var(--text-secondary)' }}>
                <legend className="mb-1">{t('slotLabel')}</legend>
                <div className="grid gap-1.5 font-label text-sm" style={{ color: 'var(--text-primary)' }}>
                  {BLOCKS.map((block) => (
                    <div key={block} className="flex flex-wrap items-center gap-x-4 gap-y-1">
                      <span aria-hidden className="w-8 font-bold">{block}</span>
                      {SLOTS.filter((s) => s.block === block).map(({ slot: s, number }) => (
                        <label key={s} className="flex items-center gap-1.5 cursor-pointer">
                          <input
                            type="radio"
                            name="nam-slot"
                            data-testid={`nam-slot-${block.toLowerCase()}-${number}`}
                            aria-label={t('slotName', { block, number })}
                            aria-describedby="nam-slot-hint"
                            checked={slot === s}
                            onChange={() => setSlot(s)}
                            className="accent-[var(--accent-bone)]"
                          />
                          {number}
                        </label>
                      ))}
                    </div>
                  ))}
                </div>
                <p id="nam-slot-hint" className="mt-1" style={{ color: 'var(--text-muted)' }}>{t('slotHint')}</p>
              </fieldset>
            </div>

            {/* Static: the device does not report its firmware version over SysEx. */}
            <p data-testid="nam-firmware-hint" className="text-xs mb-3" style={{ color: 'var(--accent-bone)' }}>
              {t('firmwareHint')}
            </p>

            <div className="flex flex-wrap items-center gap-3">
              <button
                type="button"
                data-testid="nam-upload"
                onClick={onUpload}
                disabled={!connected || sending || upload.state === 'confirming'}
                className="font-label text-xs font-bold uppercase px-4 py-2 rounded disabled:opacity-40 disabled:cursor-not-allowed hover:bg-[rgba(232,220,192,0.16)]"
                style={boneBtn}
              >
                {sending ? t('uploading', { percent: Math.round(upload.progress * 100) }) : t('upload')}
              </button>
              {sending && (
                <button type="button" onClick={upload.abort} className="font-label text-xs underline hover:text-[var(--text-primary)]" style={{ color: 'var(--text-muted)' }}>
                  {t('abortUpload')}
                </button>
              )}
              <button
                type="button"
                data-testid="nam-download"
                onClick={onDownload}
                className="font-label text-xs font-bold uppercase px-4 py-2 rounded hover:bg-[rgba(255,255,255,0.06)]"
                style={{ border: '1px solid var(--border-active)', color: 'var(--text-primary)', background: 'transparent' }}
              >
                {t('download')}
              </button>
            </div>
            {/* Background tabs throttle the chunk timer; the upload is slower but still completes. */}
            <p data-testid="nam-tab-hint" className="text-xs mt-2" style={{ color: 'var(--text-muted)' }}>{t('keepTabVisible')}</p>
            {!connected && (
              <p className="text-xs mt-2" style={{ color: 'var(--text-muted)' }}>{t('uploadNeedsDevice')}</p>
            )}

            {/* Always mounted and never display:none: screen readers announce a live region's text
                changes, not its insertion. The margin only applies with content (no empty gap). */}
            <p data-testid="nam-upload-status" role="status" className={`text-sm${uploadSent || confirming ? ' mt-3' : ''}`} style={{ color: 'var(--accent-green)' }}>
              {confirming && t('uploadChecking')}
              {uploadSent && uploadRun && (
                <>
                  {t('uploadSent', { slot: t('slotName', snapToneSlotInfo(uploadRun.slot)) })}{' '}
                  <span style={{ color: 'var(--text-secondary)' }}>
                    {upload.confirmation === 'confirmed'
                      ? t('uploadConfirmed', { name: uploadRun.name })
                      : upload.confirmation === 'same_name'
                        ? t('uploadSameName', { name: uploadRun.name })
                        : t('uploadUnconfirmed')}
                  </span>
                </>
              )}
            </p>
            {uploadError && (
              <p data-testid="nam-error" role="alert" className="mt-3 text-sm rounded px-3 py-2" style={errorBox}>
                {t(`uploadErrors.${uploadError}`)}{' '}
                {uploadError !== 'not_connected' && (
                  <span style={{ color: 'var(--text-primary)' }}>{t('powerCycleHint')}</span>
                )}
              </p>
            )}
            {showReplyLog && <NamReplyLog lines={upload.replyLog} />}
          </div>
        )}
      </section>

      <section className="mt-6 case-panel px-4 py-3" aria-labelledby="nam-feedback-title">
        <h2 id="nam-feedback-title" className="font-label text-sm font-bold mb-1" style={{ color: 'var(--accent-bone)' }}>
          {t('feedbackTitle')}
        </h2>
        <p className="text-sm mb-2" style={{ color: 'var(--text-secondary)' }}>{t('feedbackBody')}</p>
        <Link
          href={FEEDBACK_HREF}
          data-testid="nam-feedback-link"
          className="inline-block font-label text-xs font-bold uppercase px-3 py-1.5 rounded hover:bg-[rgba(232,220,192,0.16)]"
          style={boneBtn}
        >
          {t('feedbackLink')}
        </Link>
        <p className="text-xs mt-2" style={{ color: 'var(--text-muted)' }}>{t('feedbackLoginHint')}</p>
      </section>
    </div>
  );
}
