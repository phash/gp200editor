import { useTranslations } from 'next-intl';
import { BLOCK_MODULES, isSnapTone } from '@/core/effectModules';

interface NoticeEffect {
  slotIndex: number;
  effectId: number;
  enabled: boolean;
}

/** Blocks (PRE..VOL names) whose enabled effect is a SnapTone capture slot. */
export function snapToneBlocks(effects: readonly NoticeEffect[]): string[] {
  return effects
    .filter((e) => e.enabled && isSnapTone(e.effectId))
    .map((e) => BLOCK_MODULES[e.slotIndex] ?? String(e.slotIndex));
}

/**
 * SnapTone blocks play the capture stored in that slot on the listener's OWN
 * GP-200, so a shared SnapTone preset sounds different — or not at all with an
 * empty slot — on anybody else's device (silent-presets H1). Renders nothing
 * for presets without an enabled SnapTone block.
 */
export function SnapToneNotice({ effects }: { effects: readonly NoticeEffect[] }) {
  const t = useTranslations('snapTone');
  const blocks = snapToneBlocks(effects);
  if (blocks.length === 0) return null;
  return (
    <p
      role="note"
      className="mb-4 px-3 py-2 rounded text-xs"
      style={{
        color: 'var(--text-secondary)',
        background: 'var(--glow-amber)',
        border: '1px solid var(--accent-amber-dim)',
      }}
    >
      {t('notice', { blocks: blocks.join(', ') })}
    </p>
  );
}
