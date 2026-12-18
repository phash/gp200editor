import type { GP200Preset } from '@/core/types';
import { extractModules } from '@/core/extractModules';

export interface ModuleUpdate {
  /** Recomputed `Preset.modules` value. */
  next: string[];
  added: string[];
  removed: string[];
}

/**
 * Recomputes `Preset.modules` from the decoded preset and compares it with the
 * stored value. Returns null when nothing changes (order is ignored).
 */
export function planModuleUpdate(current: readonly string[], preset: GP200Preset): ModuleUpdate | null {
  const next = extractModules(preset);
  const added = next.filter((m) => !current.includes(m));
  const removed = current.filter((m) => !next.includes(m));
  if (added.length === 0 && removed.length === 0) return null;
  return { next, added, removed };
}

/** Per-module counts of additions and removals across all planned updates. */
export function summarizeModuleUpdates(updates: ReadonlyArray<Pick<ModuleUpdate, 'added' | 'removed'>>): {
  added: Record<string, number>;
  removed: Record<string, number>;
} {
  const added: Record<string, number> = {};
  const removed: Record<string, number> = {};
  for (const u of updates) {
    for (const m of u.added) added[m] = (added[m] ?? 0) + 1;
    for (const m of u.removed) removed[m] = (removed[m] ?? 0) + 1;
  }
  return { added, removed };
}
