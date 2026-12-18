import { describe, it, expect } from 'vitest';
import { readFileSync, readdirSync, statSync } from 'fs';
import path from 'path';
import {
  BUY_ME_A_COFFEE_URL,
  DISCORD_INVITE_URL,
  EXTERNAL_LINK_ATTRS,
  PAYPAL_ME_URL,
} from '@/lib/externalLinks';

const ROOT = path.resolve(__dirname, '../../..');
const MODULE = path.join(ROOT, 'src', 'lib', 'externalLinks.ts');
// Donation and community addresses, including the variant spellings.
const URL_PATTERN = /buymeacoffee\.com|paypal\.(me|com\/paypalme)|discord\.gg/i;
const BINARY = /\.(png|jpe?g|gif|webp|avif|ico|woff2?|ttf|otf|prst|mp3|ogg|wav)$/i;

function scan(dir: string, offenders: string[]) {
  for (const name of readdirSync(dir)) {
    const full = path.join(dir, name);
    if (statSync(full).isDirectory()) scan(full, offenders);
    else if (full !== MODULE && !BINARY.test(name) && URL_PATTERN.test(readFileSync(full, 'utf8'))) {
      offenders.push(path.relative(ROOT, full));
    }
  }
}

describe('externalLinks', () => {
  it('points at the real donation and community pages', () => {
    expect(BUY_ME_A_COFFEE_URL).toBe('https://buymeacoffee.com/phash');
    expect(PAYPAL_ME_URL).toBe('https://paypal.me/mroedig');
    expect(DISCORD_INVITE_URL).toMatch(/^https:\/\/discord\.gg\//);
  });

  it('opens in a new tab without window.opener or referrer', () => {
    expect(EXTERNAL_LINK_ATTRS).toEqual({ target: '_blank', rel: 'noopener noreferrer' });
  });

  // The module is the single source of truth — a hardcoded copy elsewhere
  // would silently drift when an address changes.
  it('is the only place in src/ and messages/ that spells out these URLs', () => {
    const offenders: string[] = [];
    scan(path.join(ROOT, 'src'), offenders);
    scan(path.join(ROOT, 'messages'), offenders);
    expect(offenders).toEqual([]);
  });
});
