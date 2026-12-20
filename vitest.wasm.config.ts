import { configDefaults, defineConfig } from 'vitest/config';
import base from './vitest.config';

// Real-wasm conversion tests only (`npm run test:wasm`). Kept out of the default
// run because they are CPU-bound; one file, so no parallel workers to starve.
// Spread, not mergeConfig: mergeConfig concatenates include/exclude arrays.
export default defineConfig({
  ...base,
  test: {
    ...base.test,
    include: ['tests/unit/**/*.wasm.test.ts'],
    exclude: [...configDefaults.exclude],
  },
});
