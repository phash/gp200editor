import { describe, it, expect, vi } from 'vitest';
import { render, screen } from '@testing-library/react';
import fs from 'node:fs';
import path from 'node:path';

vi.mock('next-intl', () => ({ useTranslations: () => (key: string) => `namConvert.${key}` }));

import { NamLicenses } from '@/components/nam/NamLicenses';

// Everything compiled into the two wasm modules must be named on the page and in the notices file.
const SHIPPED = [
  'NeuralAmpModelerCore',
  'Eigen',
  'nlohmann/json',
  'realfft',
  'RustFFT',
  'wasm-bindgen',
  'console_error_panic_hook',
  'Emscripten',
  'musl',
  'libc++',
];

describe('NamLicenses', () => {
  it('lists every shipped component on the page', () => {
    render(<NamLicenses />);
    const text = screen.getByRole('region', { name: 'namConvert.licensesTitle' }).textContent ?? '';
    for (const name of SHIPPED) expect(text, name).toContain(name);
  });

  it('THIRD_PARTY_NOTICES.md names the same components', () => {
    const notices = fs.readFileSync(path.join(process.cwd(), 'THIRD_PARTY_NOTICES.md'), 'utf8');
    for (const name of SHIPPED) expect(notices.toLowerCase(), name).toContain(name.toLowerCase());
  });
});
