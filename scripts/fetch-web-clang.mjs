// Fetches the WebAssembly clang + ld.lld the web edition compiles RV32I C / C++ with (v2.0 step C-7) and lays it
// out for src/tools/rv32iClang. The build is CrispLLVM's (https://github.com/CrispStrobe/CrispLLVM, Apache-2.0;
// LLVM 23.1.7, the version scripts/bundle-llvm.mjs bundles for the desktop app). Only the two emscripten tools,
// clang's resource headers and the licence notices are kept; CrispLLVM's own worker and target profiles are not
// used (they fix -march to rv32imac and bring their own start-up code).
//
// What is fetched and every file's hash are pinned in src/tools/rv32iClang/pack.json; the page checks the same
// hashes before it runs anything.
//
// usage: node scripts/fetch-web-clang.mjs [out-dir] [--copy-to <dir>]      default out-dir: build/rv32i-clang
//   --copy-to   also copy the checked result there (the web edition's predeploy: dist/rv32i-clang)
// out-dir is a cache: a later run with every file intact downloads nothing. Never committed.
//
// out-dir/
//   index.json    a copy of pack.json (the page reads it to see that the compiler is hosted)
//   clang.mjs clang.wasm lld.mjs lld.wasm
//   resource.json { "stddef.h": "...", ... }   clang's resource include folder
//   notices/      LLVM, emscripten, musl and CrispLLVM licence texts
import { spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { cpSync, existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { basename, dirname, join, relative, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const pack = JSON.parse(readFileSync(join(root, 'src', 'tools', 'rv32iClang', 'pack.json'), 'utf8'));
const args = process.argv.slice(2);
const copyAt = args.indexOf('--copy-to');
const copyTo = copyAt >= 0 ? resolve(args.splice(copyAt, 2)[1] ?? '') : null;
const out = resolve(args[0] || join(root, 'build', 'rv32i-clang'));
const sha256 = (b) => createHash('sha256').update(b).digest('hex');
const TOOLS = ['clang.mjs', 'clang.wasm', 'lld.mjs', 'lld.wasm'];

/** Every pinned file present with its hash */
const intact = () => Object.entries(pack.files).every(([f, e]) => existsSync(join(out, f)) && sha256(readFileSync(join(out, f))) === e.sha256);

/** The --copy-to step: the whole checked folder */
function copy() {
  if (!copyTo) return;
  rmSync(copyTo, { recursive: true, force: true });
  cpSync(out, copyTo, { recursive: true });
  console.log(`fetch-web-clang: copied to ${relative(root, copyTo) || copyTo}`);
}

if (existsSync(join(out, 'index.json')) && intact()) {
  console.log(`fetch-web-clang: ${relative(root, out) || out} already holds ${pack.name} ${pack.release}`);
  copy();
  process.exit(0);
}

const work = mkdtempSync(join(tmpdir(), 'lds-web-clang-'));
try {
  const name = basename(new URL(pack.archive.url).pathname);
  console.log(`fetch-web-clang: downloading ${pack.archive.url}`);
  const res = await fetch(pack.archive.url);
  if (!res.ok) throw new Error(`HTTP ${res.status} for ${pack.archive.url}`);
  const archive = Buffer.from(await res.arrayBuffer());
  const got = sha256(archive);
  if (got !== pack.archive.sha256) throw new Error(`${name}: SHA-256 ${got}, expected ${pack.archive.sha256}`);
  writeFileSync(join(work, name), archive);
  mkdirSync(join(work, 'x'));
  // tar ships with Windows 10+, macOS and Linux; -C and a relative archive name avoid drive-letter parsing
  const t = spawnSync('tar', ['-xzf', name, '-C', 'x'], { cwd: work, stdio: 'inherit' });
  if (t.status !== 0) throw new Error('tar failed');
  const x = join(work, 'x');

  rmSync(out, { recursive: true, force: true });
  mkdirSync(out, { recursive: true });
  for (const f of TOOLS) cpSync(join(x, f), join(out, f));
  cpSync(join(x, 'notices'), join(out, 'notices'), { recursive: true });
  const resource = {};
  const walk = (dir, base) => {
    for (const e of readdirSync(dir, { withFileTypes: true }).sort((a, b) => (a.name < b.name ? -1 : a.name > b.name ? 1 : 0))) {
      const p = base ? `${base}/${e.name}` : e.name;
      if (e.isDirectory()) walk(join(dir, e.name), p);
      else resource[p] = readFileSync(join(dir, e.name), 'utf8');
    }
  };
  walk(join(x, 'resource', 'include'), '');
  writeFileSync(join(out, 'resource.json'), JSON.stringify(resource));

  for (const [f, e] of Object.entries(pack.files)) {
    const h = sha256(readFileSync(join(out, f)));
    if (h !== e.sha256) throw new Error(`${f}: SHA-256 ${h}, pack.json pins ${e.sha256}`);
  }
  writeFileSync(join(out, 'index.json'), JSON.stringify(pack, null, 2) + '\n');
  const mb = Object.values(pack.files).reduce((s, e) => s + e.bytes, 0) / 1024 / 1024;
  console.log(`fetch-web-clang: ${relative(root, out) || out} ready (${mb.toFixed(1)} MiB, ${Object.keys(resource).length} headers)`);
  copy();
} finally {
  rmSync(work, { recursive: true, force: true });
}
