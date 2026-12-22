import { describe, it, expect } from 'vitest';
import fs from 'node:fs';
import path from 'node:path';

// The /nam beta page warns users before they write to their device. Parity
// alone would accept seven copies of the English warning; this checks that
// every locale has a complete, non-empty, actually translated namConvert block.

const LOCALES = ['de', 'en', 'es', 'fr', 'it', 'pt', 'pt-BR'] as const;

const REQUIRED_KEYS = [
  'metaTitle',
  'metaDescription',
  'title',
  'intro',
  'betaTitle',
  'betaUnofficial',
  'betaPowerCycle',
  'betaBackup',
  'betaBrowser',
  'privacyNote',
  'dropTitle',
  'dropHint',
  'dropButton',
  'modelLabel',
  'rateKhz',
  'progressLabel',
  'cancel',
  'phase.load',
  'phase.inference',
  'phase.fit',
  'resultTitle',
  'esrLabel',
  'esrHint',
  'nameLabel',
  'nameHint',
  'slotLabel',
  'slotName',
  'slotHint',
  'upload',
  'uploading',
  'abortUpload',
  'uploadSent',
  'uploadChecking',
  'uploadConfirmed',
  'uploadSameName',
  'uploadUnconfirmed',
  'uploadNeedsDevice',
  'download',
  'firmwareHint',
  'keepTabVisible',
  'powerCycleHint',
  'errors.invalid_file',
  'errors.unsupported_rate',
  'errors.model_error',
  'errors.silent',
  'errors.fit_failed',
  'errors.internal',
  'uploadErrors.not_connected',
  'uploadErrors.disconnected',
  'uploadErrors.timeout',
  'uploadErrors.aborted',
  'uploadErrors.send_failed',
  'replyLogTitle',
  'replyLogHint',
  'replyLogEmpty',
  'replyLogCopy',
  'replyLogCopied',
  'feedbackTitle',
  'feedbackBody',
  'feedbackLink',
  'feedbackLoginHint',
  'licensesTitle',
  'licensesIntro',
  'licensesSource',
  'licensesNotice',
] as const;

// Pure ICU format strings: identical in every language by design.
const FORMAT_ONLY = new Set<string>(['rateKhz', 'slotName']);

function load(locale: string): Record<string, unknown> {
  return JSON.parse(fs.readFileSync(path.join(process.cwd(), 'messages', `${locale}.json`), 'utf-8'));
}

function get(block: unknown, dotted: string): unknown {
  return dotted.split('.').reduce<unknown>(
    (cur, part) => (cur && typeof cur === 'object' ? (cur as Record<string, unknown>)[part] : undefined),
    block,
  );
}

describe('betaBanner messages', () => {
  it('fr spells bêta with the accent throughout', () => {
    expect(JSON.stringify(load('fr').betaBanner)).not.toMatch(/Beta|beta(?!\w)/);
  });

  const KEYS = ['label', 'text', 'cta', 'dismiss'] as const;
  const en = load('en').betaBanner as Record<string, string>;
  for (const locale of LOCALES) {
    it(`${locale} has non-empty betaBanner text${locale === 'en' ? '' : ' that differs from English'}`, () => {
      const block = load(locale).betaBanner as Record<string, string>;
      expect(block, `${locale}.betaBanner`).toBeDefined();
      for (const key of KEYS) {
        expect(block[key]?.trim().length, `${locale}.betaBanner.${key}`).toBeGreaterThan(0);
        if (locale !== 'en') expect(block[key], `${locale}.betaBanner.${key}`).not.toBe(en[key]);
      }
    });
  }
});

describe('namConvert messages', () => {
  const en = load('en').namConvert;

  for (const locale of LOCALES) {
    it(`${locale} has every namConvert key with non-empty text`, () => {
      const block = load(locale).namConvert;
      expect(block, `${locale}.namConvert`).toBeDefined();
      for (const key of REQUIRED_KEYS) {
        const value = get(block, key);
        expect(typeof value, `${locale}.namConvert.${key}`).toBe('string');
        expect((value as string).trim().length, `${locale}.namConvert.${key}`).toBeGreaterThan(0);
      }
    });

    if (locale !== 'en') {
      it(`${locale} translates every namConvert text instead of copying English`, () => {
        const block = load(locale).namConvert;
        for (const key of REQUIRED_KEYS) {
          if (FORMAT_ONLY.has(key)) continue;
          expect(get(block, key), `${locale}.namConvert.${key}`).not.toBe(get(en, key));
        }
      });
    }
  }

  it('never claims the upload was saved — the slot query only shows the name', () => {
    const de = load('de').namConvert;
    expect(get(de, 'uploadSent')).toMatch(/gesendet/i);
    expect(JSON.stringify(de)).not.toMatch(/gespeichert/i);
  });

  it('states the firmware note statically (firmware is not readable over SysEx)', () => {
    for (const locale of LOCALES) {
      const text = get(load(locale).namConvert, 'firmwareHint') as string;
      expect(text, locale).toContain('1.8');
      expect(text, locale).not.toContain('{version}');
    }
    expect(get(load('de').namConvert, 'firmwareHint')).toBe(
      'Getestet ab Firmware 1.8. Ältere Firmware: Upload möglich, aber ungetestet.',
    );
  });

  it('does not promise the device sound before the listening test', () => {
    const de = load('de').namConvert as Record<string, string>;
    expect(de.betaUnofficial).toMatch(/soll/);
    expect(de.betaUnofficial).toMatch(/noch nicht/);
    expect(de.betaUnofficial).not.toMatch(/kommt nah/);
  });

  it('describes the name filter as it works: printable ASCII incl. lowercase, no umlauts', () => {
    const de = load('de').namConvert as Record<string, string>;
    expect(de.nameHint).toMatch(/a–z/);
    expect(de.nameHint).toMatch(/Umlaut/);
  });
});
