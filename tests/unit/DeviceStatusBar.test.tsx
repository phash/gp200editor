import { describe, it, expect, vi } from 'vitest';
import { render, screen, fireEvent } from '@testing-library/react';
import { DeviceStatusBar } from '@/components/DeviceStatusBar';
import type { UseMidiDeviceReturn } from '@/hooks/useMidiDevice';
import type { PushProgress } from '@/core/devicePush';
import { NextIntlClientProvider } from 'next-intl';
import messages from '@/../messages/en.json';

// Minimal connected device — only the fields DeviceStatusBar reads on the
// 'connected' render path. Cast keeps the test from enumerating the whole hook.
function connectedDevice(): UseMidiDeviceReturn {
  return {
    status: 'connected',
    errorMessage: null,
    currentSlot: 0,
    presetNames: Array(256).fill(''),
    namesLoadProgress: 256,
    deviceInfo: null,
    handshakeStep: null,
    connect: vi.fn(),
    disconnect: vi.fn(),
  } as unknown as UseMidiDeviceReturn;
}

function wrap(pushProgress: PushProgress | null) {
  return render(
    <NextIntlClientProvider locale="en" messages={messages}>
      <DeviceStatusBar
        midiDevice={connectedDevice()}
        currentPresetName="Test"
        hasPreset
        onPullRequest={() => {}}
        onPushRequest={() => {}}
        pushProgress={pushProgress}
      />
    </NextIntlClientProvider>,
  );
}

describe('DeviceStatusBar push indicator', () => {
  it('shows nothing when no push is in flight', () => {
    wrap(null);
    expect(screen.queryByTestId('push-progress')).toBeNull();
  });

  it('shows the sending label and block count while configuring', () => {
    wrap({ completed: 3, total: 22, phase: 'configuring' });
    const el = screen.getByTestId('push-progress');
    expect(el.textContent).toContain('Sending to device');
    expect(el.textContent).toContain('3/22');
  });

  it('shows the done label when the push finishes', () => {
    wrap({ completed: 22, total: 22, phase: 'done' });
    const el = screen.getByTestId('push-progress');
    expect(el.textContent).toContain('Sent to device');
  });
});

// A slot write (Push to slot / bank save) takes ~19 s per slot with the #80
// timing. While it runs, the editing buffer holds a half-written preset:
// "Save to active slot" would commit it, Pull/Push would start name reads
// that interleave with the write. The bar must lock those actions and offer
// a cancel instead.
describe('DeviceStatusBar during a slot write', () => {
  function wrapBusy(props: { onSave: () => Promise<void>; onPull: () => void; onPush: () => void; onCancel: () => void }) {
    return render(
      <NextIntlClientProvider locale="en" messages={messages}>
        <DeviceStatusBar
          midiDevice={connectedDevice()}
          currentPresetName="Test"
          hasPreset
          onPullRequest={props.onPull}
          onPushRequest={props.onPush}
          onSaveToActiveSlot={props.onSave}
          pushProgress={{ completed: 3, total: 22, phase: 'configuring' }}
          slotWriteBusy
          onCancelSlotWrite={props.onCancel}
        />
      </NextIntlClientProvider>,
    );
  }

  it('disables Load, Save and Save-to-slot so nothing commits or reads mid-write', () => {
    const onSave = vi.fn(async () => {});
    const onPull = vi.fn();
    const onPush = vi.fn();
    wrapBusy({ onSave, onPull, onPush, onCancel: vi.fn() });

    const load = screen.getByRole('button', { name: messages.device.pull });
    const push = screen.getByRole('button', { name: messages.device.push });
    const saveActive = screen.getByRole('button', { name: /Save to/ });
    for (const b of [load, push, saveActive]) expect(b).toHaveProperty('disabled', true);

    fireEvent.click(saveActive);
    fireEvent.click(load);
    fireEvent.click(push);
    // No confirm dialog, no commit, no browser (→ no loadPresetNames)
    expect(screen.queryByText(/»Test« to slot/)).toBeNull();
    expect(onSave).not.toHaveBeenCalled();
    expect(onPull).not.toHaveBeenCalled();
    expect(onPush).not.toHaveBeenCalled();
  });

  it('offers a cancel button that aborts the write', () => {
    const onCancel = vi.fn();
    wrapBusy({ onSave: vi.fn(async () => {}), onPull: vi.fn(), onPush: vi.fn(), onCancel });
    fireEvent.click(screen.getByRole('button', { name: messages.device.cancelSlotWrite }));
    expect(onCancel).toHaveBeenCalledTimes(1);
  });

  it('shows no cancel button when no slot write runs', () => {
    wrap({ completed: 3, total: 22, phase: 'configuring' });
    expect(screen.queryByRole('button', { name: messages.device.cancelSlotWrite })).toBeNull();
  });
});

describe('DeviceStatusBar connection report', () => {
  const failed = (connectionReport: string | null) => render(
    <NextIntlClientProvider locale="en" messages={messages}>
      <DeviceStatusBar
        midiDevice={{ ...connectedDevice(), status: 'error', errorMessage: 'Chunk collection timeout', connectionReport }}
        currentPresetName={null}
        hasPreset={false}
      />
    </NextIntlClientProvider>,
  );

  it('shows the report on request, ready to copy', () => {
    failed('REPORT TEXT');
    expect(screen.queryByRole('textbox')).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: 'Show diagnostics' }));
    expect(screen.getByRole('textbox', { name: 'Diagnostics' })).toHaveValue('REPORT TEXT');
  });

  it('offers nothing when there is no report', () => {
    failed(null);
    expect(screen.queryByRole('button', { name: 'Show diagnostics' })).toBeNull();
  });
});
