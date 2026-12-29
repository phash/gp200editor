'use client';
import { useTranslations } from 'next-intl';
import type { UseMidiDeviceReturn } from '@/hooks/useMidiDevice';
import type { PushProgress } from '@/core/devicePush';
import { SysExCodec } from '@/core/SysExCodec';
// Firmware compat uses versionAccepted from handshake, not string matching
import { useState, useEffect } from 'react';

interface DeviceStatusBarProps {
  midiDevice: UseMidiDeviceReturn;
  currentPresetName: string | null;
  hasPreset: boolean;
  /** Omit on pages without a preset (e.g. /nam): hides the Pull button. */
  onPullRequest?: () => void;
  /** Omit on pages without a preset (e.g. /nam): hides the Push button. */
  onPushRequest?: () => void;
  onSaveToActiveSlot?: () => Promise<void>;
  onPresetNameChange?: (name: string) => void;
  /** Live-push progress while a freshly loaded preset is sent to the device. */
  pushProgress?: PushProgress | null;
  /**
   * A slot write (Push to slot / bank save) is in flight. Load, Save and
   * Save-to-slot are locked meanwhile: the device's editing buffer holds a
   * half-written preset that a save-commit would persist, and the name reads
   * behind Load/Save would interleave with the write.
   */
  slotWriteBusy?: boolean;
  /** Abort the running slot write (nothing is committed). */
  onCancelSlotWrite?: () => void;
}

export function DeviceStatusBar({
  midiDevice,
  currentPresetName,
  hasPreset,
  onPullRequest,
  onPushRequest,
  onSaveToActiveSlot,
  onPresetNameChange,
  pushProgress,
  slotWriteBusy = false,
  onCancelSlotWrite,
}: DeviceStatusBarProps) {
  const t = useTranslations('device');
  const { status, errorMessage, connectionReport, currentSlot, connect, disconnect } = midiDevice;
  const [webMidiSupported, setWebMidiSupported] = useState(false);
  const [editingName, setEditingName] = useState(false);
  const [nameInput, setNameInput] = useState('');
  const [saveConfirm, setSaveConfirm] = useState(false);
  const [saving, setSaving] = useState(false);
  const [showReport, setShowReport] = useState(false);

  useEffect(() => {
    setWebMidiSupported('requestMIDIAccess' in navigator);
  }, []);

  const ledColor =
    status === 'connected'    ? 'var(--accent-green)' :
    status === 'connecting'   ? 'var(--accent-bone)' :
    status === 'handshaking'  ? 'var(--accent-bone)' :
    status === 'error'        ? 'var(--accent-red)'   :
    '#555';

  const slotLabel = currentSlot !== null ? SysExCodec.slotToLabel(currentSlot) : '—';
  // currentPresetName (from editor) takes priority over cached presetNames (from loadPresetNames)
  const displayName = currentPresetName || (currentSlot !== null ? midiDevice.presetNames[currentSlot] : null);
  const slotName = displayName ? ` »${displayName}«` : '';

  return (
    <div
      className="flex flex-wrap items-center gap-3 px-3 py-2 rounded-lg text-sm"
      style={{
        border: `1px solid ${status === 'connected' ? 'rgba(74,222,128,0.25)' : 'rgba(255,255,255,0.08)'}`,
        background: status === 'connected' ? 'rgba(74,222,128,0.04)' : 'rgba(255,255,255,0.02)',
      }}
      data-testid="device-status-bar"
    >
      {/* LED */}
      <span
        style={{
          width: 8, height: 8, borderRadius: '50%', flexShrink: 0,
          background: ledColor,
          boxShadow: (status === 'connected') ? `0 0 6px ${ledColor}` :
                     (status === 'connecting' || status === 'handshaking') ? `0 0 6px ${ledColor}` : 'none',
          animation: (status === 'connecting' || status === 'handshaking') ? 'pulse 1s infinite' : 'none',
        }}
      />

      {/* Status text */}
      {status === 'disconnected' && (
        <span className="font-label" style={{ color: 'var(--text-muted)' }}>
          {t('noDevice')}
        </span>
      )}
      {status === 'connecting' && (
        <span className="font-label" style={{ color: 'var(--accent-bone)' }}>
          {t('connecting')}
        </span>
      )}
      {status === 'handshaking' && (
        <span className="font-label" style={{ color: 'var(--accent-bone)' }}>
          {t('handshaking')}
          {midiDevice.handshakeStep && (
            <span style={{ color: 'var(--text-muted)', marginLeft: 8, fontSize: '0.85em' }}>
              {midiDevice.handshakeStep}
            </span>
          )}
        </span>
      )}
      {status === 'connected' && (
        <span className="font-label" style={{ color: 'var(--accent-green)', fontSize: '0.8em' }}>
          GP-200
          {midiDevice.deviceInfo && (
            <span style={{ color: 'var(--text-muted)', marginLeft: 4, fontSize: '0.9em' }}>
              {t('firmware', { version: midiDevice.deviceInfo.firmwareValues.join('.') })}
            </span>
          )}
          {midiDevice.deviceInfo && !midiDevice.deviceInfo.versionAccepted && (
            <span style={{ color: 'var(--accent-red)', marginLeft: 8, fontSize: '0.85em' }} title={t('versionWarning')}>
              ⚠
            </span>
          )}
          <span style={{ color: 'var(--text-muted)', marginLeft: 8 }}>
            · {t('loadSlot')} <strong style={{ color: 'var(--accent-bone)' }}>{slotLabel}</strong>
            {editingName ? (
              <input
                autoFocus
                value={nameInput}
                onChange={(e) => setNameInput(e.target.value.slice(0, 16))}
                onBlur={() => { if (onPresetNameChange && nameInput) onPresetNameChange(nameInput); setEditingName(false); }}
                onKeyDown={(e) => {
                  if (e.key === 'Enter') { if (onPresetNameChange && nameInput) onPresetNameChange(nameInput); setEditingName(false); }
                  if (e.key === 'Escape') setEditingName(false);
                }}
                maxLength={16}
                className="font-label text-sm bg-transparent border-b outline-none ml-2"
                style={{ color: 'var(--accent-bone)', borderColor: 'var(--accent-bone)', width: `${Math.max(nameInput.length, 4)}ch` }}
              />
            ) : (
              <span
                onDoubleClick={() => {
                  if (!onPresetNameChange) return;
                  const name = currentPresetName || midiDevice.presetNames[currentSlot!] || '';
                  setNameInput(name);
                  setEditingName(true);
                }}
                style={{ cursor: onPresetNameChange ? 'text' : 'default' }}
                title={onPresetNameChange ? t('loadSlot') : undefined}
              >
                {slotName}
              </span>
            )}
          </span>
        </span>
      )}
      {status === 'error' && (
        <span className="font-label" style={{ color: 'var(--accent-red)', fontSize: '0.8em' }}>
          {errorMessage ?? t('error')}
        </span>
      )}

      {/* Live-push progress (non-blocking — user can keep editing) */}
      {pushProgress && (
        <div
          className="flex items-center gap-2 font-label"
          style={{ fontSize: '0.75em', color: pushProgress.phase === 'done' ? 'var(--accent-green)' : 'var(--accent-bone)' }}
          data-testid="push-progress"
          role="status"
          aria-live="polite"
        >
          {pushProgress.phase === 'done' ? (
            <span>✓ {t('pushDone')}</span>
          ) : (
            <>
              <span>{t('pushing')}</span>
              <span
                aria-hidden
                style={{ position: 'relative', width: 56, height: 4, borderRadius: 2, background: 'rgba(255,255,255,0.1)', overflow: 'hidden' }}
              >
                <span
                  style={{
                    position: 'absolute', insetBlock: 0, left: 0,
                    width: `${pushProgress.total > 0 ? Math.round((pushProgress.completed / pushProgress.total) * 100) : 0}%`,
                    background: 'var(--accent-bone)', transition: 'width 0.2s linear',
                  }}
                />
              </span>
              <span style={{ color: 'var(--text-muted)' }}>{pushProgress.completed}/{pushProgress.total}</span>
            </>
          )}
        </div>
      )}

      {/* Actions */}
      <div className="ml-auto flex gap-2">
        {status === 'disconnected' && !webMidiSupported && (
          <span className="font-label" style={{ color: 'var(--text-muted)', fontSize: '0.75em' }}>
            {t('chromeOnly')}
          </span>
        )}
        {status === 'disconnected' && webMidiSupported && (
          <button
            onClick={connect}
            className="font-label text-sm font-bold px-4 py-1.5 rounded bg-brand text-brand-ink border border-brand hover:bg-brand-hover transition-colors"
          >
            {t('connect')}
          </button>
        )}
        {status === 'error' && connectionReport && !showReport && (
          <button
            onClick={() => setShowReport(true)}
            className="font-label text-xs font-bold px-3 py-1 rounded"
            style={{ border: '1px solid rgba(232,220,192,0.4)', color: 'var(--accent-bone)', background: 'transparent' }}
          >
            {t('showDiagnostics')}
          </button>
        )}
        {status === 'error' && (
          <button
            onClick={connect}
            className="font-label text-xs font-bold uppercase px-3 py-1 rounded"
            style={{ border: '1px solid rgba(255,80,80,0.4)', color: 'var(--accent-red)', background: 'transparent' }}
          >
            {t('retry')}
          </button>
        )}
        {status === 'connected' && (
          <>
            {slotWriteBusy && onCancelSlotWrite && (
              <button
                onClick={onCancelSlotWrite}
                className="font-label text-xs font-bold px-3 py-1 rounded"
                style={{ border: '1px solid rgba(255,80,80,0.4)', color: 'var(--accent-red)', background: 'transparent' }}
              >
                {t('cancelSlotWrite')}
              </button>
            )}
            {onPullRequest && (
            <button
              onClick={onPullRequest}
              disabled={slotWriteBusy}
              className="font-label text-xs font-bold px-3 py-1 rounded disabled:opacity-40"
              style={{ border: '1px solid rgba(232,220,192,0.4)', color: 'var(--accent-bone)', background: 'rgba(232,220,192,0.06)' }}
            >
              {t('pull')}
            </button>
            )}
            {onSaveToActiveSlot && currentSlot !== null && hasPreset && (
              <button
                onClick={() => setSaveConfirm(true)}
                disabled={slotWriteBusy}
                className="font-label text-xs font-bold px-3 py-1 rounded disabled:opacity-40"
                style={{ border: '1px solid rgba(74,222,128,0.4)', color: 'var(--accent-green)', background: 'rgba(74,222,128,0.06)' }}
              >
                {t('saveToActiveSlot', { slot: slotLabel })}
              </button>
            )}
            {onPushRequest && (
            <button
              onClick={onPushRequest}
              disabled={!hasPreset || slotWriteBusy}
              className="font-label text-xs font-bold px-3 py-1 rounded disabled:opacity-40"
              style={{ border: '1px solid rgba(232,220,192,0.4)', color: 'var(--accent-bone)', background: 'rgba(232,220,192,0.06)' }}
            >
              {t('push')}
            </button>
            )}
            <button
              onClick={disconnect}
              className="font-label text-xs px-2 py-1 rounded"
              style={{ color: 'var(--text-muted)', opacity: 0.5 }}
            >
              ×
            </button>
          </>
        )}
      </div>

      {status === 'error' && connectionReport && showReport && (
        <div className="basis-full">
          <p className="text-xs mb-1" style={{ color: 'var(--text-secondary)' }}>{t('diagnosticsHint')}</p>
          <textarea
            readOnly
            rows={8}
            aria-label={t('diagnostics')}
            value={connectionReport}
            onFocus={(e) => e.currentTarget.select()}
            className="w-full rounded p-2 font-mono text-xs"
            style={{ background: 'var(--bg-input)', border: '1px solid var(--border-subtle)', color: 'var(--text-primary)' }}
          />
        </div>
      )}

      {/* Save confirm overlay */}
      {saveConfirm && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/60" onClick={() => { if (!saving) setSaveConfirm(false); }}>
          <div
            className="case-panel p-6 max-w-sm w-full mx-4"
            onClick={(e) => e.stopPropagation()}
          >
            {saving ? (
              <div className="flex flex-col items-center gap-4 py-4">
                <div className="w-8 h-8 border-2 rounded-full animate-spin"
                  style={{ borderColor: 'var(--accent-green)', borderTopColor: 'transparent' }} />
                <p className="text-sm font-label" style={{ color: 'var(--accent-green)' }}>
                  {t('savingToSlot', { slot: slotLabel })}
                </p>
              </div>
            ) : (
              <>
                <p className="text-sm mb-6" style={{ color: 'var(--text-primary)' }}>
                  {t('confirmSaveToSlot', { slot: slotLabel, name: currentPresetName || '?' })}
                </p>
                <div className="flex gap-3 justify-end">
                  <button
                    onClick={() => setSaveConfirm(false)}
                    className="px-4 py-2 rounded-lg text-sm transition-colors"
                    style={{ border: '1px solid var(--border-subtle)', color: 'var(--text-secondary)' }}
                  >
                    {t('cancelSave')}
                  </button>
                  <button
                    onClick={async () => {
                      setSaving(true);
                      try {
                        await onSaveToActiveSlot!();
                      } finally {
                        setSaving(false);
                        setSaveConfirm(false);
                      }
                    }}
                    className="px-4 py-2 rounded-lg text-sm font-semibold transition-colors"
                    style={{ background: 'var(--accent-green)', color: '#000' }}
                  >
                    {t('confirmSave')}
                  </button>
                </div>
              </>
            )}
          </div>
        </div>
      )}
    </div>
  );
}
