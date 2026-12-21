'use client';

import { useState } from 'react';
import { useTranslations } from 'next-intl';

/** Hex dump of the SysEx the device sent during/after an upload — for bug reports, copyable. */
export function NamReplyLog({ lines }: { lines: string[] }) {
  const t = useTranslations('namConvert');
  const [copied, setCopied] = useState(false);

  const copy = async () => {
    try {
      await navigator.clipboard.writeText(lines.join('\n'));
      setCopied(true);
      setTimeout(() => setCopied(false), 2000);
    } catch {
      setCopied(false);
    }
  };

  return (
    <details data-testid="nam-reply-log" className="mt-4 text-xs" open>
      <summary className="cursor-pointer font-mono-display" style={{ color: 'var(--text-secondary)' }}>
        {t('replyLogTitle')} ({lines.length})
      </summary>
      <p className="mt-1 mb-2" style={{ color: 'var(--text-muted)' }}>{t('replyLogHint')}</p>
      <pre
        className="font-mono-display p-2 rounded max-h-40 overflow-auto whitespace-pre-wrap break-all"
        style={{ background: 'var(--bg-deep)', border: '1px solid var(--border-subtle)', color: 'var(--text-secondary)' }}
      >
        {lines.length > 0 ? lines.join('\n') : t('replyLogEmpty')}
      </pre>
      <button
        type="button"
        data-testid="nam-reply-copy"
        onClick={copy}
        disabled={lines.length === 0}
        className="mt-2 font-mono-display text-xs px-2 py-1 rounded disabled:opacity-40 hover:bg-[rgba(255,255,255,0.06)]"
        style={{ border: '1px solid var(--border-active)', color: 'var(--text-primary)' }}
      >
        {copied ? t('replyLogCopied') : t('replyLogCopy')}
      </button>
    </details>
  );
}
