// Source hash for the committed wasm artefacts in src/wasm-dist/.
// Shared by scripts/build-wasm.sh (writes manifest.json) and
// tests/unit/wasm-artifacts.test.ts (fails when the artefacts are stale).
// Must give the same result on CachyTop, testbox and in CI from a plain git
// checkout, so it hashes file bytes plus repo-relative POSIX paths only.
import { createHash } from 'node:crypto';
import { execFileSync } from 'node:child_process';
import { existsSync, readFileSync, readdirSync, statSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const SUBMODULE = 'wasm/nam/NeuralAmpModelerCore';
const SUBMODULE_COMMIT_FILE = 'wasm/nam/.submodule-commit';

const FILES = [
  'wasm/snaptone/Cargo.toml',
  'wasm/snaptone/Cargo.lock',
  'wasm/snaptone-web/Cargo.toml',
  'wasm/snaptone-web/Cargo.lock',
  'wasm/nam/CMakeLists.txt',
  'wasm/nam/nam_wrapper.h',
  'wasm/nam/nam_wrapper.cpp',
  'scripts/build-wasm.sh',
];
const DIRS = ['wasm/snaptone/src', 'wasm/snaptone-web/src'];

function walk(root, rel) {
  const out = [];
  for (const name of readdirSync(path.join(root, rel))) {
    const r = `${rel}/${name}`;
    if (statSync(path.join(root, r)).isDirectory()) out.push(...walk(root, r));
    else out.push(r);
  }
  return out;
}

/** Commit the NeuralAmpModelerCore submodule is pinned to (gitlink in HEAD). */
export function submoduleCommit(repoRoot) {
  try {
    const line = execFileSync('git', ['ls-tree', 'HEAD', SUBMODULE], {
      cwd: repoRoot,
      encoding: 'utf8',
      stdio: ['ignore', 'pipe', 'ignore'],
    }).trim();
    const m = /^160000 commit ([0-9a-f]{40})\t/.exec(line);
    if (m) return m[1];
  } catch {
    // no git (e.g. exported tree) → fall back to the file the build wrote
  }
  const f = path.join(repoRoot, SUBMODULE_COMMIT_FILE);
  if (existsSync(f)) return readFileSync(f, 'utf8').trim();
  throw new Error(`cannot determine ${SUBMODULE} commit (no git, no ${SUBMODULE_COMMIT_FILE})`);
}

/** sha256 hex over every wasm build input, in sorted path order. */
export function computeSourceHash(repoRoot) {
  const paths = [...FILES, ...DIRS.flatMap((d) => walk(repoRoot, d))].sort();
  const h = createHash('sha256');
  for (const p of paths) {
    const data = readFileSync(path.join(repoRoot, p));
    h.update(`file ${p} ${data.length}\n`);
    h.update(data);
  }
  h.update(`submodule ${SUBMODULE} ${submoduleCommit(repoRoot)}\n`);
  return h.digest('hex');
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const root = path.resolve(process.argv[2] ?? path.join(path.dirname(fileURLToPath(import.meta.url)), '..'));
  process.stdout.write(`${computeSourceHash(root)}\n`);
}
