// @vitest-environment node
import { createHash } from 'node:crypto';
import { existsSync, readFileSync } from 'node:fs';
import path from 'node:path';
import { gzipSync } from 'node:zlib';
import { describe, expect, it } from 'vitest';
import { computeSourceHash, submoduleCommit } from '../../scripts/wasm-source-hash.mjs';

const ROOT = path.resolve(__dirname, '../..');
const DIST = path.join(ROOT, 'src/wasm-dist');
const STALE = 'wasm artefacts stale: run scripts/build-wasm.sh on testbox';

interface Manifest {
  sourceHash: string;
  artifacts: Record<string, string>;
  toolchain: { rust: string; wasmBindgen: string; emsdk: string };
}

function readManifest(): Manifest {
  return JSON.parse(readFileSync(path.join(DIST, 'manifest.json'), 'utf8')) as Manifest;
}

const sha256 = (buf: Buffer) => createHash('sha256').update(buf).digest('hex');

describe('committed wasm artefacts (src/wasm-dist)', () => {
  it('lists every expected artefact with a toolchain record', () => {
    const m = readManifest();
    expect(Object.keys(m.artifacts).sort()).toEqual(
      ['nam.mjs', 'nam.wasm', 'snaptone_web.d.ts', 'snaptone_web.js', 'snaptone_web_bg.wasm'].sort(),
    );
    expect(m.toolchain.rust).toBeTruthy();
    expect(m.toolchain.wasmBindgen).toBeTruthy();
    expect(m.toolchain.emsdk).toBeTruthy();
  });

  it('every artefact exists and matches its sha256', () => {
    const m = readManifest();
    for (const [file, hash] of Object.entries(m.artifacts)) {
      const p = path.join(DIST, file);
      expect(existsSync(p), `${file} missing — ${STALE}`).toBe(true);
      expect(sha256(readFileSync(p)), `${file} hash mismatch — ${STALE}`).toBe(hash);
    }
  });

  it('was built from the current sources', () => {
    const m = readManifest();
    expect(computeSourceHash(ROOT), STALE).toBe(m.sourceHash);
  });

  it('records the pinned NeuralAmpModelerCore commit for git-less builds', () => {
    const recorded = readFileSync(path.join(ROOT, 'wasm/nam/.submodule-commit'), 'utf8').trim();
    expect(recorded, STALE).toBe(submoduleCommit(ROOT));
  });

  it('keeps both wasm modules together under 3 MB gzip', () => {
    const total = ['nam.wasm', 'snaptone_web_bg.wasm']
      .map((f) => gzipSync(readFileSync(path.join(DIST, f)), { level: 9 }).length)
      .reduce((a, b) => a + b, 0);
    expect(total).toBeLessThan(3 * 1024 * 1024);
  });
});
