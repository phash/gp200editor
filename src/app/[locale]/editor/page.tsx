'use client';
import { useTranslations } from 'next-intl';
import { FileUpload } from '@/components/FileUpload';
import { EffectSlot } from '@/components/EffectSlot';
import { EffectSlotCard } from '@/components/EffectSlotCard';
import { PatchCableOverlay } from '@/components/PatchCableOverlay';
import { usePreset } from '@/hooks/usePreset';
import { useAuthStatus } from '@/hooks/useAuthStatus';
import { PRSTDecoder } from '@/core/PRSTDecoder';
import { encodePreset as encodePresetBuffer, downloadPresetFile } from '@/lib/presetDownload';
import { useCallback, useState, useEffect, useRef } from 'react';
import { useRouter, Link } from '@/i18n/routing';
import { useMidiDeviceContext } from '@/contexts/MidiDeviceContext';
import { DeviceStatusBar } from '@/components/DeviceStatusBar';
import { DeviceSlotBrowser } from '@/components/DeviceSlotBrowser';
import { SnapToneNotice } from '@/components/SnapToneNotice';
import { FirmwareCompatDialog } from '@/components/FirmwareCompatDialog';
import { PatchSettingsCard } from '@/components/PatchSettingsCard';
import { ControllerPanel } from '@/components/ControllerPanel';
import { AmpHeadPanel } from '@/components/AmpHeadPanel';
import { HelpButton } from '@/components/HelpButton';
import { FxLoopArrows } from '@/components/FxLoopArrows';
// Firmware compat now uses version check (sub=0x0A) result, not version string matching
import { SavePresetDialog } from '@/components/SavePresetDialog';
import { AddToPlaylistDialog } from '@/components/AddToPlaylistDialog';
import { GuitarRating } from '@/components/GuitarRating';
import { SysExCodec } from '@/core/SysExCodec';
import { convertHLX } from '@/core/HLXConverter';
import { pushPresetToDevice, type PushProgress } from '@/core/devicePush';
import type { GP200Preset } from '@/core/types';
import { trackEvent } from '@/lib/analytics';

const PRESET_STYLES = [
  'Rock', 'Metal', 'Blues', 'Jazz', 'Country', 'Funk',
  'Pop', 'Punk', 'Ambient', 'Clean', 'Acoustic', 'Experimental',
];

// `inert` blocks pointer + keyboard input for a whole subtree. React 19 renders
// it as a boolean attribute; @types/react 18 does not declare it yet.
function inertWhile(on: boolean): Record<string, unknown> {
  return on ? { inert: true } : {};
}

export default function EditorPage() {
  const t = useTranslations('editor');
  const router = useRouter();
  const { preset, loadPreset, setPatchName, setAuthor, toggleEffect, changeEffect, reorderEffects, setParam, setFxLoopSend, setFxLoopReturn } = usePreset();
  const midiDevice = useMidiDeviceContext();
  const [slotBrowserMode, setSlotBrowserMode] = useState<'pull' | 'push' | null>(null);
  const [dragIndex, setDragIndex] = useState<number | null>(null);
  const [dragOverIndex, setDragOverIndex] = useState<number | null>(null);
  // Bank tabs: 4 presets (A/B/C/D) with active tab index
  const [bankPresets, setBankPresets] = useState<(GP200Preset | null)[]>([null, null, null, null]);
  const [bankBaseSlot, setBankBaseSlot] = useState<number | null>(null);
  const [activeTab, setActiveTab] = useState(0);
  // Bank tab drag & drop (swap slots within bank)
  const [bankDragIndex, setBankDragIndex] = useState<number | null>(null);
  const [bankDragOverIndex, setBankDragOverIndex] = useState<number | null>(null);
  const [swapping, setSwapping] = useState(false);
  // Track which bank slots have been reordered but not yet saved to device
  const [bankDirtySlots, setBankDirtySlots] = useState<Set<number>>(new Set());
  const [saveStatus, setSaveStatus] = useState<'idle' | 'saving' | 'saved' | 'error'>('idle');
  const [saveDialogAudioError, setSaveDialogAudioError] = useState<string | null>(null);
  const { isLoggedIn, username } = useAuthStatus();
  const [showSaveDialog, setShowSaveDialog] = useState(false);
  const [showPlaylistDialog, setShowPlaylistDialog] = useState(false);
  const [firmwareWarningDismissed, setFirmwareWarningDismissed] = useState(false);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [viewMode, setViewMode] = useState<'list' | 'pedals'>('pedals');
  // Head section collapse state
  const [showAmpHead, setShowAmpHead] = useState(false);
  const [showPresetInfo, setShowPresetInfo] = useState(true);
  const [showController, setShowController] = useState(false);
  const pedalGridRef = useRef<HTMLDivElement>(null);
  // Live-push to device: progress for the UI + an abort handle so loading a new
  // preset cancels the in-flight push (a full push takes ~15s — two overlapping
  // pushes would interleave their param writes and corrupt the device).
  const [pushProgress, setPushProgress] = useState<PushProgress | null>(null);
  const pushAbortRef = useRef<AbortController | null>(null);
  // Set while a slot write (Push to slot / bank save) runs: the device's
  // editing buffer then holds a half-written preset, so every other device
  // action (save-commit, name reads, live edits) is locked until it ends.
  const slotWriteRef = useRef<AbortController | null>(null);
  const [slotWriting, setSlotWriting] = useState(false);
  // Track source preset when loaded from gallery (for update vs save-as-new)
  const [sourcePreset, setSourcePreset] = useState<{ id: string; username: string; author: string; style: string; description: string } | null>(null);
  const [importedFromHLX, setImportedFromHLX] = useState(false);
  const [myRating, setMyRating] = useState(0);
  const [presetStyle, setPresetStyle] = useState('');
  const [presetNote, setPresetNote] = useState('');
  const [patchVolume, setPatchVolume] = useState(50);
  const [patchPan, setPatchPan] = useState(0);
  const [patchTempo, setPatchTempo] = useState(120);

  // Load preset from gallery share link (?share=TOKEN)
  useEffect(() => {
    const params = new URLSearchParams(window.location.search);
    const shareToken = params.get('share');
    if (!shareToken) return;
    // Fetch binary + info in parallel
    Promise.all([
      fetch(`/api/share/${shareToken}/download`).then(r => { if (!r.ok) throw new Error('Download failed'); return r.arrayBuffer(); }),
      fetch(`/api/share/${shareToken}`).then(r => r.ok ? r.json() : null),
    ])
      .then(([ab, info]) => {
        const decoder = new PRSTDecoder(new Uint8Array(ab));
        const decoded = decoder.decode();
        loadPreset(decoded);
        trackEvent('Editor', 'Load', 'share');
        if (info?.id) {
          setSourcePreset({ id: info.id, username: info.username, author: info.author ?? '', style: info.style ?? '', description: info.description ?? '' });
          setPresetStyle(info.style ?? '');
          setPresetNote(info.description ?? '');
        }
        // Send to device if connected (live preview, not saved)
        void sendPresetToDevice(decoded);
      })
      .catch(() => {
        setLoadError(t('loadError'));
      });
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // Reset firmware warning when device disconnects
  useEffect(() => {
    if (midiDevice.status === 'disconnected') {
      setFirmwareWarningDismissed(false);
    }
  }, [midiDevice.status]);

  // Auto-load entire bank from device after handshake
  useEffect(() => {
    if (midiDevice.currentPreset && midiDevice.currentSlot !== null && !preset) {
      const slot = midiDevice.currentSlot;
      // Pull entire bank containing the current slot
      handlePullConfirm(slot);
    }
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [midiDevice.currentPreset]);

  // Re-pull current preset when device slot changes (hardware slot switch)
  const bankBaseSlotRef = useRef(bankBaseSlot);
  bankBaseSlotRef.current = bankBaseSlot;
  useEffect(() => {
    if (midiDevice.status !== 'connected') return;
    let pulling = false;
    midiDevice.setOnDeviceChange(async (slot) => {
      if (pulling || slot === null) return;
      pulling = true;
      console.log(`[GP-200] onDeviceChange: slot ${slot} (${SysExCodec.slotToLabel(slot)})`);
      const base = bankBaseSlotRef.current;
      const newBankBase = Math.floor(slot / 4) * 4;

      try {
        if (base !== null && newBankBase === base) {
          // Same bank — just pull the changed slot
          const fresh = await midiDevice.pullPreset(slot);
          loadPreset(fresh);
          const tabIdx = slot - base;
          setActiveTab(tabIdx);
          setBankPresets(prev => {
            const updated = [...prev];
            updated[tabIdx] = fresh;
            return updated;
          });
        } else {
          // Different bank — pull all 4 slots of the new bank
          const pulled: (GP200Preset | null)[] = [null, null, null, null];
          for (let i = 0; i < 4; i++) {
            try { pulled[i] = await midiDevice.pullPreset(newBankBase + i); } catch {}
          }
          const tabIdx = slot - newBankBase;
          setBankPresets(pulled);
          setBankBaseSlot(newBankBase);
          setBankDirtySlots(new Set());
          setActiveTab(tabIdx);
          if (pulled[tabIdx]) loadPreset(pulled[tabIdx]);
        }
      } catch {} finally { pulling = false; }
    });
    return () => midiDevice.setOnDeviceChange(null);
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [midiDevice.status, midiDevice.currentSlot, bankBaseSlot]);

  // Direct toggle update from hardware (no pull needed — device editing buffer isn't in saved data)
  useEffect(() => {
    if (midiDevice.status !== 'connected') return;
    midiDevice.setOnDeviceToggle((blockIndex, enabled) => {
      console.log(`[GP-200] onDeviceToggle: block=${blockIndex} enabled=${enabled}`);
      toggleEffect(blockIndex, enabled);
    });
    return () => midiDevice.setOnDeviceToggle(null);
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [midiDevice.status]);

  // Direct effect type change from hardware (sub=0x0C parsed: block + new effectId)
  useEffect(() => {
    if (midiDevice.status !== 'connected') return;
    midiDevice.setOnDeviceEffectChange((blockIndex, effectId) => {
      console.log(`[GP-200] onDeviceEffectChange: block=${blockIndex} effectId=0x${effectId.toString(16)}`);
      changeEffect(blockIndex, effectId);
    });
    return () => midiDevice.setOnDeviceEffectChange(null);
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [midiDevice.status]);

  // Direct param change from hardware knob turns (sub=0x10 with zeros at [29:37])
  useEffect(() => {
    if (midiDevice.status !== 'connected') return;
    midiDevice.setOnDeviceParamChange((blockIndex, paramIndex, value) => {
      setParam(blockIndex, paramIndex, value);
    });
    return () => midiDevice.setOnDeviceParamChange(null);
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [midiDevice.status]);

  // Auto-start background loading of all preset names after connection
  useEffect(() => {
    if (midiDevice.status === 'connected' && midiDevice.namesLoadProgress < 256) {
      midiDevice.loadPresetNames();
    }
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [midiDevice.status]);

  // Send all effect data to device for live preview (no save). The per-block
  // sequence (effect type → settle → params → toggle), the #80 timing/second-
  // pass logic, and the routing mirror live in the unit-tested core helper.
  // Each block is addressed by its fixed slotIndex (0=PRE..10=VOL); the array
  // position is only the playback order the routing message carries (#90).
  const sendPresetToDevice = useCallback(async (decoded: GP200Preset) => {
    if (midiDevice.status !== 'connected') return;
    // Cancel any push still in flight so two loads never interleave on the device.
    pushAbortRef.current?.abort();
    const ac = new AbortController();
    pushAbortRef.current = ac;
    setPushProgress({ completed: 0, total: decoded.effects.length * 2, phase: 'configuring' });
    try {
      await pushPresetToDevice(
        decoded,
        {
          sendEffectChange: midiDevice.sendEffectChange,
          sendParamChange: midiDevice.sendParamChange,
          sendToggle: midiDevice.sendToggle,
          sendReorder: midiDevice.sendReorder,
          sendAuthor: midiDevice.sendAuthor,
        },
        {
          signal: ac.signal,
          // Ignore late callbacks from a push that has since been superseded.
          onProgress: (p: PushProgress) => { if (!ac.signal.aborted) setPushProgress(p); },
        },
      );
      if (!ac.signal.aborted) trackEvent('Device', 'Push');
    } finally {
      if (pushAbortRef.current === ac) pushAbortRef.current = null;
      // Aborted (slot switch) and not superseded by a newer push → hide the indicator.
      if (ac.signal.aborted && pushAbortRef.current === null) setPushProgress(null);
    }
  }, [midiDevice]);

  // Clear the "done" indicator a moment after a push finishes.
  useEffect(() => {
    if (pushProgress?.phase !== 'done') return;
    const id = setTimeout(() => setPushProgress(null), 2000);
    return () => clearTimeout(id);
  }, [pushProgress]);

  // Abort an in-flight push (and hide the indicator) the moment the device drops.
  useEffect(() => {
    if (midiDevice.status !== 'connected') {
      pushAbortRef.current?.abort();
      pushAbortRef.current = null;
      setPushProgress(null);
    }
  }, [midiDevice.status]);

  // Leaving the editor (e.g. for /nam) must not leave a live push or slot write streaming to the
  // device: the MIDI connection outlives this page and other pages send on it.
  useEffect(() => () => {
    pushAbortRef.current?.abort();
    slotWriteRef.current?.abort();
  }, []);

  const handleFile = useCallback((buffer: Uint8Array, filename: string) => {
    try {
      let decoded: GP200Preset;
      if (filename.toLowerCase().endsWith('.hlx')) {
        // HLX import (experimental)
        const text = new TextDecoder().decode(buffer);
        const hlx = JSON.parse(text);
        decoded = convertHLX(hlx);
        setImportedFromHLX(true);
      } else {
        const decoder = new PRSTDecoder(buffer);
        decoded = decoder.decode();
        setImportedFromHLX(false);
      }
      loadPreset(decoded);
      trackEvent('Editor', 'Load', filename.toLowerCase().endsWith('.hlx') ? 'hlx' : 'prst');
      void sendPresetToDevice(decoded);
      setLoadError(null);
      setSourcePreset(null);
    } catch (err) {
      setLoadError(`${t('loadError')}: ${err instanceof Error ? err.message : String(err)}`);
    }
  }, [loadPreset, sendPresetToDevice, t]);

  // Local thin wrappers over the pure helpers in src/lib/presetDownload —
  // the editor page already has a preset in scope so callers don't need
  // to pass it explicitly. Returns null when no preset is loaded so the
  // existing guard pattern at call sites keeps working.
  function encodePreset(): ArrayBuffer | null {
    return preset ? encodePresetBuffer(preset) : null;
  }
  function handleDownload() {
    if (!preset) return;
    downloadPresetFile(preset);
    trackEvent('Editor', 'Download');
  }

  async function handleSaveToPresets(data: { author: string; style: string; note: string; publish: boolean; audioFile: File | null }) {
    // Clear any stale audio-failure banner from a previous attempt before
    // running the save flow again — otherwise the message lingers across
    // unrelated resubmits.
    setSaveDialogAudioError(null);
    // Sync editor state with dialog values
    if (data.author) setAuthor(data.author);
    if (data.style) setPresetStyle(data.style);
    if (data.note) setPresetNote(data.note);
    const ab = encodePreset();
    if (!ab || !preset) return;

    // Send metadata to connected device
    if (midiDevice.status === 'connected') {
      if (data.author) midiDevice.sendAuthor(data.author);
      if (data.style) midiDevice.sendStyleName(data.style);
      if (data.note) midiDevice.sendNote(data.note);
    }

    setSaveStatus('saving');
    try {
      const blob = new Blob([ab], { type: 'application/octet-stream' });
      const file = new File([blob], `${preset.patchName}.prst`, { type: 'application/octet-stream' });
      const formData = new FormData();
      formData.append('preset', file);
      if (data.author) formData.append('author', data.author);
      if (data.style) formData.append('style', data.style);
      if (data.note) formData.append('description', data.note);
      if (data.publish) formData.append('publish', 'true');

      const res = await fetch('/api/presets', { method: 'POST', body: formData });
      if (res.ok) {
        const saved = await res.json() as { id: string };
        if (data.audioFile && saved.id) {
          const fd = new FormData();
          fd.append('audio', data.audioFile);
          const audioRes = await fetch(`/api/presets/${saved.id}/audio`, { method: 'POST', body: fd });
          if (!audioRes.ok) {
            setSaveStatus('idle');
            setSaveDialogAudioError(t('audioFailedRetryOnSharePage'));
            return;
          }
        }
        setSaveStatus('saved');
        setShowSaveDialog(false);
        setSaveDialogAudioError(null);
        setTimeout(() => {
          router.push('/presets');
          router.refresh();
        }, 800);
      } else {
        setSaveStatus('error');
        setTimeout(() => setSaveStatus('idle'), 3000);
      }
    } catch {
      setSaveStatus('error');
      setTimeout(() => setSaveStatus('idle'), 3000);
    }
  }

  async function handleUpdatePreset() {
    const ab = encodePreset();
    if (!ab || !preset || !sourcePreset) return;

    setSaveStatus('saving');
    try {
      const blob = new Blob([ab], { type: 'application/octet-stream' });
      const file = new File([blob], `${preset.patchName}.prst`, { type: 'application/octet-stream' });
      const formData = new FormData();
      formData.append('preset', file);
      formData.append('name', preset.patchName);

      const res = await fetch(`/api/presets/${sourcePreset.id}`, { method: 'PATCH', body: formData });
      if (res.ok) {
        setSaveStatus('saved');
        setTimeout(() => setSaveStatus('idle'), 2000);
      } else {
        setSaveStatus('error');
        setTimeout(() => setSaveStatus('idle'), 3000);
      }
    } catch {
      setSaveStatus('error');
      setTimeout(() => setSaveStatus('idle'), 3000);
    }
  }

  async function handleRate(score: number) {
    if (!sourcePreset) return;
    await fetch(`/api/presets/${sourcePreset.id}/rate`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ score }),
    });
    setMyRating(score);
  }

  async function handlePullConfirm(slot: number) {
    setSlotBrowserMode(null);
    // Switching slots mid-push would mix two presets in the editing buffer;
    // an aborted slot write is never committed.
    pushAbortRef.current?.abort();
    const bank = Math.floor(slot / 4);
    const baseSlot = bank * 4;
    const tabIndex = slot % 4;
    const pulled: (GP200Preset | null)[] = [null, null, null, null];

    // Pull all 4 slots of the bank
    for (let i = 0; i < 4; i++) {
      try {
        pulled[i] = await midiDevice.pullPreset(baseSlot + i);
      } catch {
        // leave null on failure
      }
    }

    setBankPresets(pulled);
    setBankBaseSlot(baseSlot);
    setBankDirtySlots(new Set());
    setActiveTab(tabIndex);
    // Load the selected slot into the editor + switch device to that slot
    if (pulled[tabIndex]) {
      loadPreset(pulled[tabIndex]);
    }
    if (midiDevice.status === 'connected') {
      midiDevice.sendSlotChange(slot);
    }
  }

  // Start a slot write (Push to slot / bank save) that shares the live push's
  // abort handle + progress indicator: loading another preset or losing the
  // device aborts it, and an aborted write is never save-committed.
  function beginSlotWrite(totalBlocks: number): AbortController {
    pushAbortRef.current?.abort();
    const ac = new AbortController();
    pushAbortRef.current = ac;
    slotWriteRef.current = ac;
    setSlotWriting(true);
    setPushProgress({ completed: 0, total: totalBlocks * 2, phase: 'configuring' });
    return ac;
  }

  function endSlotWrite(ac: AbortController) {
    if (pushAbortRef.current === ac) pushAbortRef.current = null;
    if (slotWriteRef.current === ac) {
      slotWriteRef.current = null;
      setSlotWriting(false);
    }
    // Aborted and not superseded by a newer push → hide the stale indicator.
    if (ac.signal.aborted && pushAbortRef.current === null) setPushProgress(null);
  }

  async function handlePushConfirm(slot: number) {
    if (!preset) return;
    // Close the browser right away: the write takes ~15 s (#80 timing) and the
    // progress shows in the device status bar meanwhile.
    setSlotBrowserMode(null);
    const ac = beginSlotWrite(preset.effects.length);
    try {
      const committed = await midiDevice.writePresetToSlot(preset, slot, {
        signal: ac.signal,
        onProgress: (p: PushProgress) => { if (!ac.signal.aborted) setPushProgress(p); },
      });
      // An aborted write is never committed — say so instead of ending silently.
      setLoadError(committed ? null : t('slotWriteAborted', { slots: SysExCodec.slotToLabel(slot) }));
    } catch {
      setLoadError(t('pushError'));
      if (!ac.signal.aborted) setPushProgress(null);
    } finally {
      endSlotWrite(ac);
    }
  }

  async function handleSaveToActiveSlot() {
    // Mid-write the editing buffer is half-written: a save-commit would persist it.
    if (!preset || slotWriteRef.current) return;
    const slot = bankBaseSlot !== null ? bankBaseSlot + activeTab : midiDevice.currentSlot ?? 0;
    await midiDevice.saveToSlot(preset.patchName, slot);
    // Update bank cache so tab-switching loads the saved state
    if (bankBaseSlot !== null) {
      setBankPresets(prev => {
        const updated = [...prev];
        updated[activeTab] = { ...preset };
        return updated;
      });
    }
  }

  async function handleTabSwitch(tabIndex: number) {
    // Same as a pull: never switch slots under an in-flight push / slot write.
    pushAbortRef.current?.abort();
    setActiveTab(tabIndex);
    if (midiDevice.status === 'connected' && bankBaseSlot !== null) {
      const slot = bankBaseSlot + tabIndex;
      midiDevice.sendSlotChange(slot);
      // Pull fresh from device to stay in sync
      try {
        const fresh = await midiDevice.pullPreset(slot);
        loadPreset(fresh);
        setBankPresets(prev => {
          const updated = [...prev];
          updated[tabIndex] = fresh;
          return updated;
        });
      } catch {
        // Fallback to cache
        if (bankPresets[tabIndex]) loadPreset(bankPresets[tabIndex]);
      }
    } else if (bankPresets[tabIndex]) {
      loadPreset(bankPresets[tabIndex]);
    }
  }


  function handleBankSwap(fromTab: number, toTab: number) {
    if (fromTab === toTab || bankBaseSlot === null || swapping) return;
    const presetA = bankPresets[fromTab];
    const presetB = bankPresets[toTab];
    if (!presetA && !presetB) return;

    // Swap locally only — no device push until user clicks Save
    const newBank = [...bankPresets];
    newBank[fromTab] = presetB;
    newBank[toTab] = presetA;
    setBankPresets(newBank);

    // Mark both slots as dirty
    setBankDirtySlots(prev => {
      const next = new Set(Array.from(prev));
      next.add(fromTab);
      next.add(toTab);
      return next;
    });

    // Update editor if active tab was involved
    if (activeTab === fromTab) {
      if (presetB) loadPreset(presetB);
    } else if (activeTab === toTab) {
      if (presetA) loadPreset(presetA);
    }
  }

  async function handleBankSave() {
    if (bankBaseSlot === null || midiDevice.status !== 'connected' || bankDirtySlots.size === 0) return;
    setSwapping(true);
    const dirty = Array.from(bankDirtySlots);
    const totalBlocks = dirty.reduce((n, tabIdx) => n + (bankPresets[tabIdx]?.effects.length ?? 0), 0);
    const ac = beginSlotWrite(totalBlocks);
    // One progress bar across all dirty slots of the bank.
    let doneBefore = 0;
    try {
      const saved = new Set<number>();
      for (const tabIdx of dirty) {
        if (ac.signal.aborted) break;
        const preset = bankPresets[tabIdx];
        if (!preset) { saved.add(tabIdx); continue; }
        const offset = doneBefore;
        const committed = await midiDevice.writePresetToSlot(preset, bankBaseSlot + tabIdx, {
          signal: ac.signal,
          onProgress: (p: PushProgress) => {
            if (ac.signal.aborted) return;
            const isLast = tabIdx === dirty[dirty.length - 1];
            setPushProgress({
              completed: offset + p.completed,
              total: totalBlocks * 2,
              phase: p.phase === 'done' && !isLast ? 'finalizing' : p.phase,
            });
          },
        });
        doneBefore += preset.effects.length * 2;
        if (committed) saved.add(tabIdx);
      }
      // Slots that were not committed (abort) stay dirty so they can be saved again.
      const unsaved = dirty.filter((tabIdx) => !saved.has(tabIdx));
      setBankDirtySlots(new Set(unsaved));
      if (unsaved.length > 0) {
        setLoadError(t('slotWriteAborted', {
          slots: unsaved.map((tabIdx) => SysExCodec.slotToLabel(bankBaseSlot + tabIdx)).join(', '),
        }));
      }
      // Switch device to the active tab's slot
      if (!ac.signal.aborted) midiDevice.sendSlotChange(bankBaseSlot + activeTab);
    } catch {
      setLoadError(t('swapError'));
      if (!ac.signal.aborted) setPushProgress(null);
    } finally {
      endSlotWrite(ac);
      setSwapping(false);
    }
  }

  function handleOpenBrowser(mode: 'pull' | 'push') {
    // No slot browser (and no name reads) while a slot write is in flight.
    if (slotWriteRef.current) return;
    setSlotBrowserMode(mode);
    if (midiDevice.namesLoadProgress < 256) {
      midiDevice.loadPresetNames();
    }
  }

  const handleDragStart = useCallback((index: number) => {
    setDragIndex(index);
  }, []);

  const handleDragOver = useCallback((e: React.DragEvent, index: number) => {
    e.preventDefault();
    setDragOverIndex(index);
  }, []);

  // Shared by drag-and-drop and keyboard reordering. Moves the slot at
  // fromIndex to toIndex and mirrors the new order to the device. slotIndex
  // (the immutable PRST block identity) is preserved by reorderEffects — only
  // the array order changes.
  const moveSlot = useCallback((fromIndex: number, toIndex: number) => {
    if (!preset) return;
    if (fromIndex === toIndex || toIndex < 0 || toIndex >= preset.effects.length) return;
    reorderEffects(fromIndex, toIndex);
    if (midiDevice.status === 'connected') {
      const order = preset.effects.map(e => e.slotIndex);
      const [moved] = order.splice(fromIndex, 1);
      order.splice(toIndex, 0, moved);
      midiDevice.sendReorder(order, preset.fxLoopSend, preset.fxLoopReturn);
    }
  }, [preset, reorderEffects, midiDevice]);

  const handleDrop = useCallback((toIndex: number) => {
    if (dragIndex !== null) moveSlot(dragIndex, toIndex);
    setDragIndex(null);
    setDragOverIndex(null);
  }, [dragIndex, moveSlot]);

  const td = useTranslations('device');

  // Firmware compat: identity response doesn't contain real FW version,
  // so we rely on the version check (sub=0x0A) result instead.
  const firmwareOk = midiDevice.deviceInfo?.versionAccepted ?? false;
  const firmwareVersionStr = midiDevice.deviceInfo
    ? (midiDevice.deviceInfo.firmwareValues.length > 0
        ? midiDevice.deviceInfo.firmwareValues.join('.')
        : '')
    : '';
  const showFirmwareDialog =
    midiDevice.status === 'connected' &&
    midiDevice.deviceInfo !== null &&
    !firmwareOk &&
    !firmwareWarningDismissed;

  if (!preset) {
    return (
      <div className="p-8 max-w-2xl mx-auto">
        {/* Device connection — prominent at top */}
        <div className="mb-8 p-4 rounded-lg" style={{ border: '1px solid rgba(212,162,78,0.2)', background: 'rgba(212,162,78,0.03)' }}>
          <DeviceStatusBar
            midiDevice={midiDevice}
            currentPresetName={null}
            hasPreset={false}
            onPullRequest={() => handleOpenBrowser('pull')}
            onPushRequest={() => {}}
          />
          {midiDevice.status === 'disconnected' && (
            <p className="text-xs mt-2" style={{ color: 'var(--text-muted)' }}>
              {td('connectHint')}
            </p>
          )}
        </div>
        <div className="flex items-center gap-3 mb-8">
          <h1 className="font-mono-display text-2xl font-bold tracking-tight"
            style={{ color: 'var(--text-primary)' }}>
            {t('title')}
          </h1>
          <HelpButton section="editor" />
        </div>
        <FileUpload onFile={handleFile} />
        {loadError && (
          <div
            className="mt-4 px-4 py-3 rounded-lg font-mono-display text-sm flex items-center justify-between"
            style={{
              background: 'rgba(239,68,68,0.1)',
              border: '1px solid rgba(239,68,68,0.3)',
              color: '#ef4444',
            }}
          >
            <span>{loadError}</span>
            <button onClick={() => setLoadError(null)} className="ml-3 font-bold" style={{ color: '#ef4444' }}>
              ✕
            </button>
          </div>
        )}
        {slotBrowserMode && (
          <DeviceSlotBrowser
            mode={slotBrowserMode}
            presetNames={midiDevice.presetNames}
            namesLoadProgress={midiDevice.namesLoadProgress}
            currentSlot={midiDevice.currentSlot}
            onConfirm={slotBrowserMode === 'pull' ? handlePullConfirm : handlePushConfirm}
            onCancel={() => setSlotBrowserMode(null)}
          />
        )}
      </div>
    );
  }

  return (
    <div className={`mx-auto ${viewMode === 'pedals' ? 'max-w-6xl' : 'max-w-2xl'}`}>
      {/* Sticky Device Bar — top */}
      <div className="sticky top-0 z-30 px-8 pt-3 pb-2" style={{ background: 'var(--bg-primary)' }}>
        <DeviceStatusBar
          midiDevice={bankBaseSlot !== null
            ? { ...midiDevice, currentSlot: bankBaseSlot + activeTab }
            : midiDevice}
          currentPresetName={preset?.patchName ?? null}
          hasPreset={!!preset}
          onPullRequest={() => handleOpenBrowser('pull')}
          onPushRequest={() => handleOpenBrowser('push')}
          onSaveToActiveSlot={midiDevice.status === 'connected' ? handleSaveToActiveSlot : undefined}
          onPresetNameChange={preset ? (name: string) => setPatchName(name) : undefined}
          pushProgress={pushProgress}
          slotWriteBusy={slotWriting}
          onCancelSlotWrite={() => slotWriteRef.current?.abort()}
        />
      </div>

      {/* Locked (inert) while a slot write runs, like the modal write used to
          be: knob/effect/toggle edits would go live into the slot being written. */}
      <div className="p-8 pt-2" aria-busy={slotWriting} {...inertWhile(slotWriting)}>
      {/* Experimental HLX import badge */}
      {importedFromHLX && (
        <div className="mb-4 px-3 py-1.5 rounded-lg font-mono-display text-[11px] tracking-wider uppercase inline-flex items-center gap-2"
          style={{ background: 'rgba(168,85,247,0.1)', border: '1px solid rgba(168,85,247,0.3)', color: '#a855f7' }}>
          EXPERIMENTAL — imported from Line6 HX Stomp (.hlx)
        </div>
      )}

      {/* Section toggle bar + view mode */}
      <div className="flex gap-1 mb-3 flex-wrap items-center">
        {[
          { key: 'amp', label: 'AMP', active: showAmpHead, toggle: () => setShowAmpHead(!showAmpHead) },
          { key: 'preset', label: 'Preset', active: showPresetInfo, toggle: () => setShowPresetInfo(!showPresetInfo) },
          { key: 'ctrl', label: 'Controller', active: showController, toggle: () => setShowController(!showController) },
        ].map(({ key, label, active, toggle }) => (
          <button
            key={key}
            onClick={toggle}
            className="font-mono-display text-[10px] font-bold tracking-wider uppercase px-3 py-1.5 rounded transition-colors"
            style={{
              background: active ? 'rgba(212,162,78,0.12)' : 'rgba(255,255,255,0.03)',
              border: `1px solid ${active ? 'rgba(212,162,78,0.3)' : 'rgba(255,255,255,0.06)'}`,
              color: active ? 'var(--accent-amber)' : 'var(--text-muted)',
            }}
          >
            {label}
          </button>
        ))}
        <div className="flex-1" />
        <div className="flex gap-0.5">
          <button
            onClick={() => setViewMode('list')}
            className="flex items-center gap-1.5 font-mono-display text-[10px] font-bold tracking-wider uppercase px-3 py-1.5 rounded-l transition-all duration-150"
            style={{
              background: viewMode === 'list' ? 'rgba(212,162,78,0.12)' : 'rgba(255,255,255,0.03)',
              border: `1px solid ${viewMode === 'list' ? 'rgba(212,162,78,0.3)' : 'rgba(255,255,255,0.06)'}`,
              color: viewMode === 'list' ? 'var(--accent-amber)' : 'var(--text-muted)',
            }}
            aria-pressed={viewMode === 'list'}
          >
            <svg width="12" height="12" viewBox="0 0 12 12" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round"><line x1="1" y1="3" x2="11" y2="3"/><line x1="1" y1="6" x2="11" y2="6"/><line x1="1" y1="9" x2="11" y2="9"/></svg>
            {t('viewList')}
          </button>
          <button
            onClick={() => setViewMode('pedals')}
            className="flex items-center gap-1.5 font-mono-display text-[10px] font-bold tracking-wider uppercase px-3 py-1.5 rounded-r transition-all duration-150"
            style={{
              background: viewMode === 'pedals' ? 'rgba(212,162,78,0.12)' : 'rgba(255,255,255,0.03)',
              border: `1px solid ${viewMode === 'pedals' ? 'rgba(212,162,78,0.3)' : 'rgba(255,255,255,0.06)'}`,
              color: viewMode === 'pedals' ? 'var(--accent-amber)' : 'var(--text-muted)',
            }}
            aria-pressed={viewMode === 'pedals'}
          >
            <svg width="12" height="12" viewBox="0 0 12 12" fill="currentColor"><circle cx="2" cy="2" r="1.2"/><circle cx="6" cy="2" r="1.2"/><circle cx="10" cy="2" r="1.2"/><circle cx="2" cy="6" r="1.2"/><circle cx="6" cy="6" r="1.2"/><circle cx="10" cy="6" r="1.2"/><circle cx="2" cy="10" r="1.2"/><circle cx="6" cy="10" r="1.2"/><circle cx="10" cy="10" r="1.2"/></svg>
            {t('viewPedals')}
          </button>
        </div>
      </div>

      {/* AMP Head Panel — collapsible */}
      {showAmpHead && (
        <AmpHeadPanel
          preset={preset}
          onParamChange={(slotIndex, paramIndex, value) => {
            // AmpHeadPanel passes the AMP block's fixed slotIndex, not its array
            // position — both local state and the device address by slotIndex (#90).
            setParam(slotIndex, paramIndex, value);
            if (midiDevice.status === 'connected') {
              const eff = preset.effects.find((e) => e.slotIndex === slotIndex);
              if (eff) midiDevice.sendParamChange(slotIndex, paramIndex, eff.effectId, value);
            }
          }}
        />
      )}

      {/* Preset Info + Patch Settings — collapsible */}
      {showPresetInfo && (
        <div className="grid grid-cols-1 md:grid-cols-2 gap-4 mb-4">
          {/* Left: Preset Info */}
          <div className="rounded-xl p-4 flex flex-col gap-3"
            style={{ border: '1px solid rgba(255,255,255,0.06)', background: 'rgba(255,255,255,0.02)' }}>
            {/* Slot + Preset Name */}
            <div className="flex items-center gap-2">
              {bankBaseSlot !== null && (
                <span className="font-mono-display text-sm font-bold flex-shrink-0"
                  style={{ color: 'var(--text-muted)' }}>
                  {SysExCodec.slotToLabel(bankBaseSlot + activeTab)}
                </span>
              )}
              <HelpButton section="editor" />
              <input
                id="patch-name"
                type="text"
                value={preset.patchName}
                onChange={(e) => setPatchName(e.target.value)}
                maxLength={16}
                aria-label={t('patchName')}
                data-testid="patch-name-input"
                className="font-mono-display text-lg font-bold tracking-tight bg-transparent border-none outline-none min-w-0 flex-1"
                style={{ color: 'var(--accent-amber)' }}
              />
            </div>
            {/* Author + Style */}
            <div className="flex items-center gap-4 flex-wrap">
              <div className="flex items-center gap-2 flex-1 min-w-[120px]">
                <span className="font-mono-display text-[10px] font-medium tracking-wider uppercase flex-shrink-0"
                  style={{ color: 'var(--text-muted)' }}>
                  {t('author')}:
                </span>
                <input
                  type="text"
                  value={preset.author ?? ''}
                  onChange={(e) => {
                    setAuthor(e.target.value);
                    if (midiDevice.status === 'connected') {
                      midiDevice.sendAuthor(e.target.value);
                    }
                  }}
                  maxLength={16}
                  placeholder={username || '—'}
                  data-testid="author-input"
                  className="font-mono-display text-sm bg-transparent border-none outline-none min-w-0 flex-1"
                  style={{ color: 'var(--text-secondary)' }}
                />
              </div>
              <div className="flex items-center gap-2 flex-1 min-w-[120px]">
                <span className="font-mono-display text-[10px] font-medium tracking-wider uppercase flex-shrink-0"
                  style={{ color: 'var(--text-muted)' }}>
                  {t('styleLabel')}:
                </span>
                <select
                  value={PRESET_STYLES.includes(presetStyle) ? presetStyle : presetStyle ? '__custom__' : ''}
                  onChange={(e) => {
                    const val = e.target.value === '__custom__' ? '' : e.target.value;
                    setPresetStyle(val);
                    if (val && midiDevice.status === 'connected') {
                      midiDevice.sendStyleName(val);
                    }
                  }}
                  className="font-mono-display text-sm bg-transparent border-none outline-none cursor-pointer min-w-0"
                  style={{ color: 'var(--text-secondary)' }}
                >
                  <option value="">—</option>
                  {PRESET_STYLES.map((s) => (
                    <option key={s} value={s}>{s}</option>
                  ))}
                  <option value="__custom__">{t('customStyle')}</option>
                </select>
                {!PRESET_STYLES.includes(presetStyle) && presetStyle && (
                  <input
                    type="text"
                    value={presetStyle}
                    onChange={(e) => {
                      setPresetStyle(e.target.value);
                      if (midiDevice.status === 'connected') {
                        midiDevice.sendStyleName(e.target.value);
                      }
                    }}
                    maxLength={16}
                    className="font-mono-display text-sm bg-transparent border-none outline-none min-w-0"
                    style={{ color: 'var(--text-secondary)' }}
                  />
                )}
              </div>
            </div>
            {/* Note */}
            <div className="flex items-center gap-2">
              <span className="font-mono-display text-[10px] font-medium tracking-wider uppercase flex-shrink-0"
                style={{ color: 'var(--text-muted)' }}>
                {t('noteLabel')}:
              </span>
              <input
                type="text"
                value={presetNote}
                onChange={(e) => {
                  setPresetNote(e.target.value);
                  if (midiDevice.status === 'connected') {
                    midiDevice.sendNote(e.target.value);
                  }
                }}
                maxLength={40}
                placeholder="—"
                className="font-mono-display text-sm bg-transparent border-none outline-none flex-1"
                style={{ color: 'var(--text-secondary)' }}
              />
            </div>
          </div>

          {/* Right: Patch Settings */}
          <PatchSettingsCard
            volume={patchVolume}
            pan={patchPan}
            tempo={patchTempo}
            onVolumeChange={(v) => {
              setPatchVolume(v);
              if (midiDevice.status === 'connected') midiDevice.sendPatchVolume(v);
            }}
            onPanChange={(v) => {
              setPatchPan(v);
              if (midiDevice.status === 'connected') {
                // UI: -50..+50 → Device: left=255-205(v*2 from 255), right=0-100(v*2)
                const deviceVal = v >= 0 ? v * 2 : 256 + v * 2;
                midiDevice.sendPatchPan(deviceVal);
              }
            }}
            onTempoChange={(v) => {
              setPatchTempo(v);
              if (midiDevice.status === 'connected') midiDevice.sendPatchTempo(v);
            }}
            connected={midiDevice.status === 'connected'}
          />
        </div>
      )}

      {/* EXP / Controller Assignments — collapsible */}
      {showController && (
        <ControllerPanel
          preset={preset}
          connected={midiDevice.status === 'connected'}
          onParamSelect={(page, item, blockIndex, paramIdx) => {
            if (midiDevice.status === 'connected') {
              midiDevice.sendExpParamSelect(page, item, blockIndex, paramIdx);
            }
          }}
          onMinMax={(page, item, min, max) => {
            if (midiDevice.status === 'connected') {
              midiDevice.sendExpMinMax(page, item, min, max);
            }
          }}
        />
      )}

      {/* Bank tabs with prev/next navigation */}
      {bankBaseSlot !== null && (
        <div className="flex gap-1 mb-3 items-stretch">
          <button
            onClick={() => {
              const prevBase = bankBaseSlot === 0 ? 252 : bankBaseSlot - 4;
              handlePullConfirm(prevBase + activeTab);
            }}
            className="font-mono-display text-sm font-bold px-2 rounded-l transition-colors"
            style={{ color: 'var(--text-muted)', background: 'rgba(255,255,255,0.03)', border: '1px solid rgba(255,255,255,0.06)' }}
            title={`Bank ${Math.floor((bankBaseSlot === 0 ? 252 : bankBaseSlot - 4) / 4) + 1}`}
          >
            &lt;
          </button>
          {['A', 'B', 'C', 'D'].map((letter, i) => {
            const slotNum = bankBaseSlot + i;
            const label = SysExCodec.slotToLabel(slotNum);
            const name = (activeTab === i && preset) ? preset.patchName : bankPresets[i]?.patchName;
            const isActive = activeTab === i;
            const isDragSource = bankDragIndex === i;
            const isDragOver = bankDragOverIndex === i && bankDragIndex !== null && bankDragIndex !== i;
            return (
              <button
                key={i}
                onClick={() => handleTabSwitch(i)}
                draggable={!swapping}
                onDragStart={(e) => {
                  setBankDragIndex(i);
                  e.dataTransfer.effectAllowed = 'move';
                  e.dataTransfer.setData('text/plain', String(i));
                }}
                onDragOver={(e) => {
                  e.preventDefault();
                  e.dataTransfer.dropEffect = 'move';
                  if (bankDragIndex !== null && bankDragIndex !== i) {
                    setBankDragOverIndex(i);
                  }
                }}
                onDragLeave={() => {
                  if (bankDragOverIndex === i) setBankDragOverIndex(null);
                }}
                onDrop={(e) => {
                  e.preventDefault();
                  const from = bankDragIndex;
                  setBankDragIndex(null);
                  setBankDragOverIndex(null);
                  if (from !== null && from !== i) {
                    handleBankSwap(from, i);
                  }
                }}
                onDragEnd={() => {
                  setBankDragIndex(null);
                  setBankDragOverIndex(null);
                }}
                className="flex-1 font-mono-display text-xs py-2 px-2 transition-colors"
                style={{
                  background: isDragOver ? 'rgba(212,162,78,0.3)'
                    : isActive ? 'rgba(212,162,78,0.15)' : 'rgba(255,255,255,0.03)',
                  borderBottom: isDragOver ? '2px solid var(--accent-amber)'
                    : isActive ? '2px solid var(--accent-amber)' : '2px solid transparent',
                  color: isActive ? 'var(--accent-amber)' : 'var(--text-muted)',
                  opacity: isDragSource ? 0.4 : 1,
                  cursor: !swapping ? 'grab' : undefined,
                }}
              >
                <div className="font-bold">{label}{bankDirtySlots.has(i) ? ' •' : ''}</div>
                <div className="truncate" style={{ fontSize: '0.85em', opacity: name ? 1 : 0.4 }}>
                  {name ?? '—'}
                </div>
              </button>
            );
          })}
          <button
            onClick={() => {
              const nextBase = bankBaseSlot >= 252 ? 0 : bankBaseSlot + 4;
              handlePullConfirm(nextBase + activeTab);
            }}
            className="font-mono-display text-sm font-bold px-2 rounded-r transition-colors"
            style={{ color: 'var(--text-muted)', background: 'rgba(255,255,255,0.03)', border: '1px solid rgba(255,255,255,0.06)' }}
            title={`Bank ${Math.floor((bankBaseSlot >= 252 ? 0 : bankBaseSlot + 4) / 4) + 1}`}
          >
            &gt;
          </button>
          {bankDirtySlots.size > 0 && midiDevice.status === 'connected' && (
            <button
              onClick={handleBankSave}
              disabled={swapping}
              className="font-mono-display text-[10px] font-bold uppercase px-3 rounded transition-colors"
              style={{
                border: '1px solid rgba(74,222,128,0.5)',
                color: 'var(--accent-green)',
                background: 'rgba(74,222,128,0.08)',
              }}
            >
              {swapping ? '…' : t('saveBankOrder')}
            </button>
          )}
        </div>
      )}

      {/* SnapTone blocks need the user's own captures on their device */}
      {preset && <SnapToneNotice effects={preset.effects} />}

      {/* FX-Loop SEND/RETURN positions — drag arrows between effect slots */}
      {preset && (
        <FxLoopArrows
          send={preset.fxLoopSend}
          ret={preset.fxLoopReturn}
          onSendChange={(pos) => {
            const clamped = Math.max(1, Math.min(10, pos));
            const nextSend = clamped;
            const nextReturn = Math.max(clamped, preset.fxLoopReturn);
            const sendChanged = nextSend !== preset.fxLoopSend;
            const returnPushed = nextReturn !== preset.fxLoopReturn;
            setFxLoopSend(clamped);
            if (midiDevice.status === 'connected') {
              const order = preset.effects.map((e) => e.slotIndex);
              if (sendChanged) {
                midiDevice.sendFxLoopMove(order, nextSend, nextReturn, 'send');
              }
              if (returnPushed) {
                midiDevice.sendFxLoopMove(order, nextSend, nextReturn, 'return');
              }
            }
          }}
          onReturnChange={(pos) => {
            const clamped = Math.max(1, Math.min(10, pos));
            const nextReturn = clamped;
            const nextSend = Math.min(clamped, preset.fxLoopSend);
            const returnChanged = nextReturn !== preset.fxLoopReturn;
            const sendPushed = nextSend !== preset.fxLoopSend;
            setFxLoopReturn(clamped);
            if (midiDevice.status === 'connected') {
              const order = preset.effects.map((e) => e.slotIndex);
              if (returnChanged) {
                midiDevice.sendFxLoopMove(order, nextSend, nextReturn, 'return');
              }
              if (sendPushed) {
                midiDevice.sendFxLoopMove(order, nextSend, nextReturn, 'send');
              }
            }
          }}
        />
      )}

      {/* Editor is desktop-first; flag the limitation to touch users (hidden
          from md: up) before they hit drag-and-drop and the fine sliders. */}
      <p
        role="note"
        className="md:hidden text-xs rounded-lg px-3 py-2 mb-3"
        style={{ color: 'var(--text-secondary)', background: 'var(--bg-surface)', border: '1px solid var(--border-subtle)' }}
      >
        {t('mobileNotice')}
      </p>

      {/* Signal chain */}
      <div
        ref={viewMode === 'pedals' ? pedalGridRef : undefined}
        className={viewMode === 'pedals'
          ? 'relative grid grid-cols-1 sm:grid-cols-2 xl:grid-cols-3 gap-5 mb-8'
          : 'flex flex-col gap-2 mb-8'}
        onDragEnd={() => { setDragIndex(null); setDragOverIndex(null); }}
      >
        {viewMode === 'pedals' && preset && (
          <PatchCableOverlay
            containerRef={pedalGridRef}
            count={preset.effects.length}
            dragIndex={dragIndex}
            dragOverIndex={dragOverIndex}
          />
        )}
        {preset.effects.map((slot, i) => {
          // Key on the immutable slotIndex, not the array position, so a
          // reorder moves the existing DOM node instead of remounting it:
          // keyboard focus follows the slot and the enter animation doesn't
          // replay on every move.
          const slotKey = `slot-${slot.slotIndex}`;
          const slotProps = {
            slot,
            index: i,
            // EffectSlot passes the array position; both local state (usePreset
            // matches by slotIndex) and the device address the fixed block
            // identity, so use slot.slotIndex from the map closure, never the
            // array index — otherwise edits hit the wrong block after a reorder (#90).
            onToggle: () => {
              toggleEffect(slot.slotIndex);
              if (midiDevice.status === 'connected') {
                midiDevice.sendToggle(slot.slotIndex, !slot.enabled);
              }
            },
            onChangeEffect: (_index: number, effectId: number) => {
              changeEffect(slot.slotIndex, effectId);
              if (midiDevice.status === 'connected') {
                midiDevice.sendEffectChange(slot.slotIndex, effectId);
              }
            },
            onParamChange: (_index: number, paramIndex: number, value: number) => {
              setParam(slot.slotIndex, paramIndex, value);
              if (midiDevice.status === 'connected') {
                midiDevice.sendParamChange(slot.slotIndex, paramIndex, slot.effectId, value);
              }
            },
            onDragStart: handleDragStart,
            onDragOver: handleDragOver,
            onDrop: handleDrop,
            isDragOver: dragOverIndex === i && dragIndex !== i,
            onMoveUp: (index: number) => moveSlot(index, index - 1),
            onMoveDown: (index: number) => moveSlot(index, index + 1),
            canMoveUp: i > 0,
            canMoveDown: i < preset.effects.length - 1,
          };
          return viewMode === 'pedals'
            ? <EffectSlotCard key={slotKey} {...slotProps} />
            : <EffectSlot key={slotKey} {...slotProps} />;
        })}
      </div>

      {/* Row 1: Playlist + Gallery/Presets + Save to Gallery */}
      <div className="flex items-center gap-2 flex-wrap mb-2">
        <button
          onClick={() => setShowPlaylistDialog(true)}
          disabled={!preset}
          className="rounded-lg px-3 py-1.5 font-mono-display text-[11px] font-bold tracking-wider uppercase transition-colors disabled:opacity-40"
          style={{ color: 'var(--accent-amber)', border: '1px solid rgba(212,162,78,0.3)', background: 'rgba(212,162,78,0.06)' }}
        >
          {t('addToPlaylist')}
        </button>
        <Link
          href="/gallery"
          className="font-mono-display text-[11px] font-bold tracking-wider uppercase px-3 py-1.5 rounded-lg transition-colors hover:!border-[rgba(212,162,78,0.4)] hover:!text-[var(--accent-amber)]"
          style={{ background: 'rgba(212,162,78,0.08)', border: '1px solid rgba(212,162,78,0.25)', color: 'var(--accent-amber)' }}
        >
          {t('loadFromGallery')}
        </Link>
        {isLoggedIn && (
          <Link
            href="/presets"
            className="font-mono-display text-[11px] font-bold tracking-wider uppercase px-3 py-1.5 rounded-lg transition-colors hover:!border-[rgba(212,162,78,0.4)] hover:!text-[var(--accent-amber)]"
            style={{ background: 'rgba(255,255,255,0.03)', border: '1px solid rgba(255,255,255,0.08)', color: 'var(--text-muted)' }}
          >
            {t('loadFromPresets')}
          </Link>
        )}
        {isLoggedIn ? (
          <>
            {sourcePreset && sourcePreset.username === username && (
              <button
                onClick={handleUpdatePreset}
                disabled={saveStatus === 'saving' || saveStatus === 'saved'}
                className="font-mono-display text-[11px] font-bold tracking-wider uppercase px-3 py-1.5 rounded-lg transition-colors disabled:opacity-40"
                style={{
                  background: saveStatus === 'saved' ? 'rgba(74,222,128,0.08)' : 'rgba(212,162,78,0.06)',
                  border: `1px solid ${saveStatus === 'saved' ? 'rgba(74,222,128,0.3)' : 'rgba(212,162,78,0.25)'}`,
                  color: saveStatus === 'saved' ? 'var(--accent-green)' : 'var(--accent-amber)',
                }}
              >
                {saveStatus === 'saving' ? t('savingPreset') : saveStatus === 'saved' ? t('updatedPreset') : t('updatePreset')}
              </button>
            )}
            {sourcePreset && sourcePreset.username !== username && (
              <div className="flex items-center gap-2">
                <span className="font-mono-display text-[10px] uppercase tracking-wider" style={{ color: 'var(--text-muted)' }}>{t('ratePreset')}</span>
                <GuitarRating value={myRating} onRate={handleRate} size="md" />
              </div>
            )}
            <button
              onClick={() => setShowSaveDialog(true)}
              disabled={saveStatus === 'saving' || saveStatus === 'saved'}
              data-testid="save-to-presets-btn"
              className="font-mono-display text-[11px] font-bold tracking-wider uppercase px-3 py-1.5 rounded-lg transition-colors disabled:opacity-40"
              style={{
                background: saveStatus === 'saved' ? 'rgba(74,222,128,0.08)' : 'rgba(212,162,78,0.06)',
                border: `1px solid ${saveStatus === 'saved' ? 'rgba(74,222,128,0.3)' : 'rgba(212,162,78,0.25)'}`,
                color: saveStatus === 'saved' ? 'var(--accent-green)' : 'var(--accent-amber)',
              }}
            >
              {saveStatus === 'saving' ? t('savingPreset') : saveStatus === 'saved' ? t('presetSaved') : sourcePreset ? t('saveAsNew') : t('saveToPresets')}
            </button>
            {saveStatus === 'error' && (
              <span className="text-[11px] font-mono-display" style={{ color: 'var(--accent-red)' }}>{t('presetSaveFailed')}</span>
            )}
          </>
        ) : isLoggedIn === false ? (
          <span className="text-[11px]" style={{ color: 'var(--text-muted)' }}>{t('loginToSave')}</span>
        ) : null}
      </div>

      {/* Row 2: File save + File load */}
      <div className="flex items-center gap-2 flex-wrap">
        <button
          onClick={handleDownload}
          data-testid="download-btn"
          className="font-mono-display text-[11px] font-bold tracking-wider uppercase px-3 py-1.5 rounded-lg transition-colors hover:!border-[rgba(255,255,255,0.2)] hover:!text-[var(--text-primary)]"
          style={{ background: 'rgba(255,255,255,0.03)', border: '1px solid rgba(255,255,255,0.08)', color: 'var(--text-muted)' }}
        >
          {t('download')}
        </button>
        <label
          className="font-mono-display text-[11px] font-bold tracking-wider uppercase px-3 py-1.5 rounded-lg transition-colors cursor-pointer hover:!border-[rgba(255,255,255,0.2)] hover:!text-[var(--text-primary)]"
          style={{ background: 'rgba(255,255,255,0.03)', border: '1px solid rgba(255,255,255,0.08)', color: 'var(--text-muted)' }}
        >
          {t('loadFromDisk')}
          <input
            type="file"
            accept=".prst,.hlx"
            className="hidden"
            onChange={(e) => {
              const file = e.target.files?.[0];
              if (!file) return;
              const reader = new FileReader();
              reader.onload = () => {
                const buf = new Uint8Array(reader.result as ArrayBuffer);
                handleFile(buf, file.name);
              };
              reader.readAsArrayBuffer(file);
              e.target.value = '';
            }}
          />
        </label>
      </div>

      {/* Error banner */}
      {loadError && (
        <div
          className="mt-4 px-4 py-3 rounded-lg font-mono-display text-sm flex items-center justify-between"
          style={{
            background: 'rgba(239,68,68,0.1)',
            border: '1px solid rgba(239,68,68,0.3)',
            color: '#ef4444',
          }}
        >
          <span>{loadError}</span>
          <button onClick={() => setLoadError(null)} className="ml-3 font-bold" style={{ color: '#ef4444' }}>
            ✕
          </button>
        </div>
      )}

      {/* Save Preset Dialog */}
      {showSaveDialog && (
        <SavePresetDialog
          presetName={preset.patchName}
          defaultAuthor={preset.author || username}
          defaultStyle={presetStyle}
          defaultNote={presetNote}
          onSave={handleSaveToPresets}
          onCancel={() => { setShowSaveDialog(false); setSaveDialogAudioError(null); }}
          saving={saveStatus === 'saving'}
          audioError={saveDialogAudioError ?? undefined}
        />
      )}

      {slotBrowserMode && (
        <DeviceSlotBrowser
          mode={slotBrowserMode}
          presetNames={midiDevice.presetNames}
          namesLoadProgress={midiDevice.namesLoadProgress}
          currentSlot={midiDevice.currentSlot}
          onConfirm={slotBrowserMode === 'pull' ? handlePullConfirm : handlePushConfirm}
          onCancel={() => setSlotBrowserMode(null)}
        />
      )}

      {showPlaylistDialog && preset && (
        <AddToPlaylistDialog
          presetName={preset.patchName}
          presetBinary={encodePreset()!}
          onClose={() => setShowPlaylistDialog(false)}
        />
      )}

      {showFirmwareDialog && (
        <FirmwareCompatDialog
          detectedVersion={firmwareVersionStr}
          onContinue={() => setFirmwareWarningDismissed(true)}
          onDisconnect={() => { midiDevice.disconnect(); setFirmwareWarningDismissed(false); }}
        />
      )}
      </div>
    </div>
  );
}
