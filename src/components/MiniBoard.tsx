import type { CSSProperties } from 'react';
import { MODULE_COLORS } from '@/core/effectNames';

/**
 * A preset's active blocks as a small strip of patched pedals, used on preset
 * cards. `modules` are block labels in chain order; unknown ones look like VOL.
 */
export function MiniBoard({ modules }: { modules: string[] }) {
  if (modules.length === 0) return null;
  return (
    <ul className="mini-board">
      {modules.map((mod, i) => {
        const { paint, ink } = MODULE_COLORS[mod] ?? MODULE_COLORS.VOL;
        const box = mod === 'AMP' || mod === 'CAB';
        return (
          <li
            key={`${mod}-${i}`}
            className={box ? 'mini-pedal mini-amp' : 'mini-pedal'}
            style={{ '--paint': paint, '--pedal-ink': ink } as CSSProperties}
          >
            <span>{mod}</span>
          </li>
        );
      })}
    </ul>
  );
}
