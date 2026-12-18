import { describe, it, expect } from 'vitest';
import fs from 'node:fs';
import path from 'node:path';

// The "What's new" dialog is shown to every visitor once, in their locale.
// Parity alone would accept seven copies of the English text; this checks
// that every locale has a complete, non-empty, actually translated block.

const LOCALES = ['de', 'en', 'es', 'fr', 'it', 'pt', 'pt-BR'] as const;

const REQUIRED_KEYS = [
  'title',
  'intro',
  'newHeading',
  'paramsTitle',
  'paramsBody',
  'fixesBody',
  'namTitle',
  'namBody',
  'testHeading',
  'testStep1',
  'testStep2',
  'testStep3',
  'testStep4',
  'testStep5',
  'feedbackHeading',
  'feedbackBody',
  'feedbackForm',
  'feedbackFormHint',
  'feedbackDiscord',
  'feedbackGithub',
  'feedbackInfo',
  'dontShowAgain',
  'close',
  'closeLabel',
  'openEditor',
] as const;

function load(locale: string): Record<string, unknown> {
  return JSON.parse(fs.readFileSync(path.join(process.cwd(), 'messages', `${locale}.json`), 'utf-8'));
}

describe('whatsNew messages', () => {
  const en = load('en').whatsNew as Record<string, string>;

  for (const locale of LOCALES) {
    it(`${locale} has every whatsNew key with non-empty text`, () => {
      const block = load(locale).whatsNew as Record<string, string> | undefined;
      expect(block).toBeDefined();
      for (const key of REQUIRED_KEYS) {
        expect(typeof block![key], `${locale}.whatsNew.${key}`).toBe('string');
        expect(block![key].trim().length, `${locale}.whatsNew.${key}`).toBeGreaterThan(0);
      }
    });

    if (locale !== 'en') {
      it(`${locale} translates the dialog instead of copying English`, () => {
        const block = load(locale).whatsNew as Record<string, string>;
        for (const key of ['title', 'intro', 'testHeading', 'feedbackHeading', 'dontShowAgain'] as const) {
          expect(block[key], `${locale}.whatsNew.${key}`).not.toBe(en[key]);
        }
      });
    }
  }
});
