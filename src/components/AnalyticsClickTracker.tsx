'use client';

import { useEffect } from 'react';
import { trackClickTarget } from '@/lib/analytics';

/**
 * Reports clicks on elements tagged with `trackAttrs()` to Matomo. One
 * document-level listener covers links in Server and Client Components alike.
 * Middle clicks count too, because they open the link in a new tab.
 */
export function AnalyticsClickTracker() {
  useEffect(() => {
    const onClick = (e: MouseEvent) => trackClickTarget(e.target);
    const onAuxClick = (e: MouseEvent) => {
      if (e.button === 1) trackClickTarget(e.target);
    };
    document.addEventListener('click', onClick, true);
    document.addEventListener('auxclick', onAuxClick, true);
    return () => {
      document.removeEventListener('click', onClick, true);
      document.removeEventListener('auxclick', onAuxClick, true);
    };
  }, []);
  return null;
}
