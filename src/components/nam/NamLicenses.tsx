import { useTranslations } from 'next-intl';

/** Open-source components compiled into the /nam wasm modules. Names and SPDX ids are not translated. */
const LIBRARIES = [
  { name: 'NeuralAmpModelerCore', license: 'MIT', holder: '© 2023 Steven Atkinson', url: 'https://github.com/sdatkinson/NeuralAmpModelerCore' },
  { name: 'Eigen', license: 'MPL-2.0', holder: '© Eigen authors', url: 'https://gitlab.com/libeigen/eigen' },
  { name: 'nlohmann/json', license: 'MIT', holder: '© 2013–2025 Niels Lohmann', url: 'https://github.com/nlohmann/json' },
  { name: 'realfft', license: 'MIT', holder: '© 2020 Henrik Enquist and RealFFT contributors', url: 'https://github.com/HEnquist/realfft' },
  { name: 'RustFFT', license: 'MIT OR Apache-2.0', holder: '© 2015 The RustFFT Developers', url: 'https://github.com/ejmahler/RustFFT' },
  { name: 'wasm-bindgen / js-sys', license: 'MIT OR Apache-2.0', holder: '© 2014 Alex Crichton', url: 'https://github.com/wasm-bindgen/wasm-bindgen' },
  { name: 'console_error_panic_hook', license: 'MIT OR Apache-2.0', holder: '© 2018 Nick Fitzgerald', url: 'https://github.com/rustwasm/console_error_panic_hook' },
  { name: 'Emscripten', license: 'MIT OR NCSA', holder: '© 2010–2014 Emscripten authors', url: 'https://github.com/emscripten-core/emscripten' },
  { name: 'LLVM libc++ / libc++abi / libunwind', license: 'Apache-2.0 WITH LLVM-exception', holder: '© LLVM Project contributors', url: 'https://github.com/llvm/llvm-project' },
  { name: 'musl libc', license: 'MIT', holder: '© 2005–2020 Rich Felker, et al.', url: 'https://musl.libc.org' },
] as const;

const NOTICES_URL = 'https://github.com/phash/gp200editor/blob/master/THIRD_PARTY_NOTICES.md';

export function NamLicenses() {
  const t = useTranslations('namConvert');
  return (
    <section aria-labelledby="nam-licenses-title" className="mt-10 pt-6" style={{ borderTop: '1px solid var(--border-subtle)' }}>
      <h2 id="nam-licenses-title" className="font-mono-display text-xs font-bold uppercase tracking-wider mb-2" style={{ color: 'var(--text-secondary)' }}>
        {t('licensesTitle')}
      </h2>
      <p className="text-xs mb-3" style={{ color: 'var(--text-muted)' }}>{t('licensesIntro')}</p>
      <ul className="grid sm:grid-cols-2 gap-x-6 gap-y-1 text-xs font-mono-display" style={{ color: 'var(--text-secondary)' }}>
        {LIBRARIES.map((lib) => (
          <li key={lib.name}>
            <a href={lib.url} target="_blank" rel="noopener noreferrer" className="underline hover:text-[var(--accent-amber)]">
              {lib.name}
            </a>{' '}
            <span style={{ color: 'var(--accent-amber)' }}>{lib.license}</span>{' '}
            <span style={{ color: 'var(--text-muted)' }}>{lib.holder}</span>
          </li>
        ))}
      </ul>
      <p className="text-xs mt-3" style={{ color: 'var(--text-muted)' }}>
        {t('licensesNotice')}{' '}
        <a href={NOTICES_URL} target="_blank" rel="noopener noreferrer" className="underline hover:text-[var(--accent-amber)]">
          {t('licensesSource')}
        </a>
      </p>
    </section>
  );
}
