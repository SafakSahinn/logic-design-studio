// Copies the trimmed LLVM the installer ships (v2.0 step C-3d) from an installed LLVM into build/llvm:
//   bin/clang.exe, bin/ld.lld.exe    the compiler and the linker (rv32iCompiler.cjs wants ld.lld beside clang)
//   lib/clang/<major>/include        clang's resource headers (stddef.h, stdint.h, ...); clang finds them
//                                    relative to its own exe, so the layout is kept
//   LICENSE.TXT                      the LLVM license (licenses/LLVM-LICENSE.TXT, the install has none)
//   VERSION                          the clang version the bundle came from
// electron-builder then ships build/llvm as <resources>/llvm (package.json build.extraResources).
//
// The LLVM is looked up in LLVM_DIR, then beside a clang on PATH, then the usual install folders. The script
// fails with a clear message if none has clang + ld.lld + the resource headers. build/ is gitignored: the
// binaries are never committed.
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const OUT = path.join(ROOT, 'build', 'llvm');
const LICENSE = path.join(ROOT, 'licenses', 'LLVM-LICENSE.TXT');
const IS_WIN = process.platform === 'win32';
const EXE = IS_WIN ? '.exe' : '';

function fail(msg) {
  console.error(`bundle-llvm: ${msg}`);
  process.exit(1);
}

const isFile = (p) => { try { return fs.statSync(p).isFile(); } catch { return false; } };
const isDir = (p) => { try { return fs.statSync(p).isDirectory(); } catch { return false; } };

function candidateRoots() {
  const roots = [];
  if (process.env.LLVM_DIR) roots.push(process.env.LLVM_DIR);
  for (const dir of (process.env.PATH || '').split(path.delimiter)) {
    if (dir && isFile(path.join(dir, `clang${EXE}`))) roots.push(path.dirname(dir));
  }
  if (IS_WIN) {
    for (const base of [process.env.ProgramFiles, process.env['ProgramFiles(x86)']]) {
      if (base) roots.push(path.join(base, 'LLVM'));
    }
  } else {
    roots.push('/usr/local/opt/llvm', '/opt/homebrew/opt/llvm', '/usr/lib/llvm');
  }
  return [...new Set(roots.map((r) => path.resolve(r)))];
}

/** The resource folder lib/clang/<major> of an LLVM root, or null. */
function resourceDir(root) {
  const base = path.join(root, 'lib', 'clang');
  if (!isDir(base)) return null;
  const majors = fs.readdirSync(base).filter((n) => /^\d+$/.test(n) && isDir(path.join(base, n, 'include')));
  majors.sort((a, b) => Number(b) - Number(a));
  return majors.length ? path.join(base, majors[0]) : null;
}

function findLlvm() {
  const tried = [];
  for (const root of candidateRoots()) {
    const clang = path.join(root, 'bin', `clang${EXE}`);
    const lld = path.join(root, 'bin', `ld.lld${EXE}`);
    const res = resourceDir(root);
    if (isFile(clang) && isFile(lld) && res) return { root, clang, lld, res };
    tried.push(root);
  }
  fail(`no LLVM with clang, ld.lld and lib/clang/<major>/include was found (tried: ${tried.join(', ') || 'none'}).\n` +
    'Install LLVM (for example "winget install LLVM.LLVM") or set LLVM_DIR to its folder.');
}

function clangVersion(clang) {
  const out = execFileSync(clang, ['--version'], { encoding: 'utf8' });
  const m = /clang version (\d+\.\d+\.\d+)/.exec(out);
  if (!m) fail(`could not read the version of ${clang}`);
  return m[1];
}

function copyTree(from, to) {
  fs.mkdirSync(to, { recursive: true });
  for (const e of fs.readdirSync(from, { withFileTypes: true })) {
    const s = path.join(from, e.name);
    const d = path.join(to, e.name);
    if (e.isDirectory()) copyTree(s, d);
    else if (e.isFile()) fs.copyFileSync(s, d);
  }
}

const llvm = findLlvm();
const version = clangVersion(llvm.clang);
const major = path.basename(llvm.res);
if (version.split('.')[0] !== major) fail(`clang ${version} does not match its resource folder lib/clang/${major}`);
if (!isFile(LICENSE)) fail(`missing ${path.relative(ROOT, LICENSE)}`);

fs.rmSync(OUT, { recursive: true, force: true });
fs.mkdirSync(path.join(OUT, 'bin'), { recursive: true });
fs.copyFileSync(llvm.clang, path.join(OUT, 'bin', `clang${EXE}`));
fs.copyFileSync(llvm.lld, path.join(OUT, 'bin', `ld.lld${EXE}`));
copyTree(path.join(llvm.res, 'include'), path.join(OUT, 'lib', 'clang', major, 'include'));
fs.copyFileSync(LICENSE, path.join(OUT, 'LICENSE.TXT'));
fs.writeFileSync(path.join(OUT, 'VERSION'), `${version}\n`);

let bytes = 0;
const sum = (dir) => {
  for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
    const p = path.join(dir, e.name);
    if (e.isDirectory()) sum(p);
    else bytes += fs.statSync(p).size;
  }
};
sum(OUT);
console.log(`bundle-llvm: clang ${version} from ${llvm.root} -> ${path.relative(ROOT, OUT)} (${(bytes / 1048576).toFixed(1)} MB)`);
