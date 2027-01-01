// npm run bundle:doom (Doom step 2, docs/design/doom-bundle.md): the interactive Doom the desktop installer ships.
// Builds doomgeneric for the OS machine (profile V) with dg_lds.c's INTERACTIVE platform layer and no frame limit
// (-iwad freedoom1.wad, no -timedemo) and writes build/doom-dist/ (gitignored), which electron-builder packs as
// <resources>/doom (package.json build.extraResources):
//   doom.elf                  the program (RV32IM, linked with tests/doom-step0/doom.ld)
//   freedoom1.wad             Freedoom 0.13.0, phase 1 (BSD-3-Clause). The shareware doom1.wad is never bundled.
//   doomgeneric-source.zip    the GPL "corresponding source": doomgeneric at the pinned commit, our platform layer,
//                             the compiler-rt builtins and the build scripts
//   LICENSES/                 the licence texts and NOTICE.txt (what each part is, its version, licence, source)
//   manifest.json             commit, versions, sizes and SHA-256 of the files above
// The sources come from tests/doom-step0/build.mjs (shared with npm run measure:doom); objects in build/doom/obj are
// reused, and files whose bytes did not change are not written again, so a second run is quick and changes nothing.
import { createHash } from 'node:crypto';
import { existsSync, mkdirSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { crc32, deflateRawSync } from 'node:zlib';
import { join, relative } from 'node:path';
import { buildElf, COMPILER_RT_TAG, CRT0, DOOMGENERIC, fetchSources, findClang, FREEDOOM_VERSION, here, LINK_WRAPS, root, RT_HEADERS, RT_SOURCES, run, unzipEntry } from '../tests/doom-step0/build.mjs';

const OUT = join(root, 'build', 'doom-dist');

try {
  findClang();
} catch (e) {
  console.error(`bundle-doom: ${e.message}`);
  process.exit(1);
}

const src = await fetchSources();
const elf = await buildElf(src, 'app', ['-DINTERACTIVE', '-DMAXFRAMES=0']);

const sha256 = (b) => createHash('sha256').update(b).digest('hex');
let written = 0;
/** Writes file only when its bytes change (the bundle stays as it is when nothing changed) */
function put(file, data) {
  const buf = Buffer.isBuffer(data) ? data : Buffer.from(data, 'utf8');
  if (existsSync(file) && readFileSync(file).equals(buf)) return;
  writeFileSync(file, buf);
  written++;
  console.log(`  wrote ${relative(root, file)} (${buf.length} bytes)`);
}

// ---- the source archive: a deterministic zip (fixed dates, sorted names, deflate)
/** The files of commit HEAD of a git checkout, exactly as committed (git archive's tar, read here) */
function gitFiles(repo) {
  const tar = run('git', ['archive', '--format=tar', 'HEAD'], { cwd: repo, encoding: 'buffer', maxBuffer: 256 * 1024 * 1024 });
  const files = [];
  let longName = null;
  for (let p = 0; p + 512 <= tar.length; ) {
    const h = tar.subarray(p, p + 512);
    if (h.every((b) => b === 0)) break;
    const str = (a, b) => h.toString('utf8', a, b).replace(/\0.*$/s, '');
    const size = parseInt(str(124, 136).trim() || '0', 8);
    const type = String.fromCharCode(h[156] || 48);
    const body = tar.subarray(p + 512, p + 512 + size);
    p += 512 + Math.ceil(size / 512) * 512;
    if (type === 'x') {
      const m = /\d+ path=([^\n]*)\n/.exec(body.toString('utf8'));
      if (m) longName = m[1];
      continue;
    }
    if (type === 'g') continue; // git's global header (the commit id)
    const name = longName ?? (str(345, 500) ? `${str(345, 500)}/${str(0, 100)}` : str(0, 100));
    longName = null;
    if (type === '0' || type === '\0') files.push({ name, data: Buffer.from(body) });
  }
  return files;
}
function walk(dir) {
  return readdirSync(dir, { withFileTypes: true }).flatMap((e) => (e.isDirectory() ? walk(join(dir, e.name)) : [join(dir, e.name)]));
}
function zip(entries) {
  const DOS_DATE = (1 << 5) | 1; // 1980-01-01, so the archive does not change with the checkout's dates
  const locals = [];
  const central = [];
  let offset = 0;
  for (const { name, data } of [...entries].sort((a, b) => (a.name < b.name ? -1 : a.name > b.name ? 1 : 0))) {
    const n = Buffer.from(name, 'utf8');
    const packed = deflateRawSync(data, { level: 9 });
    const crc = crc32(data);
    const lh = Buffer.alloc(30);
    lh.writeUInt32LE(0x04034b50, 0); lh.writeUInt16LE(20, 4); lh.writeUInt16LE(0x0800, 6); lh.writeUInt16LE(8, 8);
    lh.writeUInt16LE(0, 10); lh.writeUInt16LE(DOS_DATE, 12); lh.writeUInt32LE(crc, 14);
    lh.writeUInt32LE(packed.length, 18); lh.writeUInt32LE(data.length, 22); lh.writeUInt16LE(n.length, 26); lh.writeUInt16LE(0, 28);
    const ch = Buffer.alloc(46);
    ch.writeUInt32LE(0x02014b50, 0); ch.writeUInt16LE(20, 4); ch.writeUInt16LE(20, 6); ch.writeUInt16LE(0x0800, 8); ch.writeUInt16LE(8, 10);
    ch.writeUInt16LE(0, 12); ch.writeUInt16LE(DOS_DATE, 14); ch.writeUInt32LE(crc, 16); ch.writeUInt32LE(packed.length, 20);
    ch.writeUInt32LE(data.length, 24); ch.writeUInt16LE(n.length, 28); ch.writeUInt32LE(offset, 42);
    locals.push(lh, n, packed);
    central.push(ch, n);
    offset += 30 + n.length + packed.length;
  }
  const cd = Buffer.concat(central);
  const end = Buffer.alloc(22);
  end.writeUInt32LE(0x06054b50, 0); end.writeUInt16LE(entries.length, 8); end.writeUInt16LE(entries.length, 10);
  end.writeUInt32LE(cd.length, 12); end.writeUInt32LE(offset, 16);
  return Buffer.concat([...locals, cd, end]);
}

const dgFiles = gitFiles(src.dg);
const dgLicense = dgFiles.find((f) => f.name === 'LICENSE');
if (!dgLicense) throw new Error('doomgeneric has no LICENSE at the pinned commit');
const own = (file, as) => ({ name: as, data: readFileSync(file) });
const SOURCE_README = `Corresponding source of doom.elf (Logic Design Studio, <resources>/doom)

doomgeneric/    ${DOOMGENERIC.url} at commit ${DOOMGENERIC.commit}, not modified
                (GPL-2.0-or-later; doomgeneric/LICENSE is the GPL v2 text)
lds-platform/   the platform layer for the LDS OS machine, profile V: dg_lds.c (display, keyboard, RTC),
                i_ldssound.c (the sound and music modules), libc.c + include/ (a small freestanding C library; the WAD is read from RAM at 0x82000000),
                doom.ld (the link script), crt0-v.S (the start file, MIT) and the build scripts
                build.mjs + bundle-doom.mjs (GPL-3.0-or-later, the Logic Design Studio repository)
compiler-rt/    LLVM compiler-rt builtins, tag ${COMPILER_RT_TAG}, compiler-rt/lib/builtins, not modified
                (Apache-2.0 WITH LLVM-exception, compiler-rt/LICENSE.TXT)

Building: in a Logic Design Studio checkout, "npm run bundle:llvm" (copies an installed LLVM / clang) and then
"npm run bundle:doom" fetch these same sources and build doom.elf in build/doom-dist/. By hand, with clang:
  clang --target=riscv32-unknown-elf -march=rv32im_zicsr_zifencei -mabi=ilp32 -ffreestanding -O2
        -ffunction-sections -fdata-sections -I lds-platform/include -DDOOMGENERIC_RESX=320 -DDOOMGENERIC_RESY=200
        -DCMAP256 -DFEATURE_SOUND -c <each file>   (doomgeneric/doomgeneric/*.c of build.mjs's list and
        compiler-rt/*.c with -w, lds-platform/i_ldssound.c with -I doomgeneric/doomgeneric, lds-platform/dg_lds.c with -I doomgeneric/doomgeneric -DINTERACTIVE -DMAXFRAMES=0)
  clang --target=riscv32-unknown-elf -march=rv32im_zicsr_zifencei -mabi=ilp32 -nostdlib -fuse-ld=lld
        -Wl,--gc-sections ${LINK_WRAPS.map((s) => `-Wl,--wrap=${s}`).join(' ')} -T lds-platform/doom.ld <objects> -o doom.elf
  (the wraps send Doom's settings load and save to lds-platform/dg_lds.c)
`;
const sourceZip = zip([
  ...dgFiles.map((f) => ({ name: `doomgeneric/${f.name}`, data: f.data })),
  ...['dg_lds.c', 'i_ldssound.c', 'libc.c', 'doom.ld', 'build.mjs', 'NOTICE.md'].map((f) => own(join(here, f), `lds-platform/${f}`)),
  ...walk(join(here, 'include')).map((f) => own(f, `lds-platform/include/${relative(join(here, 'include'), f).replaceAll('\\', '/')}`)),
  own(CRT0, 'lds-platform/crt0-v.S'),
  own(join(root, 'toolchain', 'rv32i', 'LICENSE'), 'lds-platform/crt0-v.LICENSE'),
  own(join(root, 'scripts', 'bundle-doom.mjs'), 'lds-platform/bundle-doom.mjs'),
  own(join(root, 'LICENSE'), 'lds-platform/LICENSE'),
  ...[...RT_SOURCES, ...RT_HEADERS, 'LICENSE.TXT'].map((f) => own(join(src.rt, f), `compiler-rt/${f}`)),
  { name: 'README.txt', data: Buffer.from(SOURCE_README, 'utf8') },
]);

// ---- licences
const freedoomCopying = unzipEntry(readFileSync(src.freedoomZip), `freedoom-${FREEDOOM_VERSION}/COPYING.txt`);
const NOTICE = `Doom in Logic Design Studio: third-party notices
=================================================

This folder (<resources>/doom) holds a build of Doom for the LDS OS machine (profile V) and the game data it plays.
Its parts and their licences:

doom.elf
  doomgeneric (the Doom engine: id Software's 1997 source release via Chocolate Doom, ported by ozkl)
    version : commit ${DOOMGENERIC.commit}, not modified
    source  : ${DOOMGENERIC.url}  (and doomgeneric-source.zip next to this folder)
    licence : GPL-2.0-or-later (the file headers), used here under GPL-3.0-or-later; LICENSES/doomgeneric-LICENSE.txt
  LDS platform layer (dg_lds.c, i_ldssound.c, libc.c, include/, doom.ld)
    source  : https://github.com/SafakSahinn/logic-design-studio, tests/doom-step0 (and doomgeneric-source.zip)
    licence : GPL-3.0-or-later; LICENSES/LDS-LICENSE.txt
  crt0-v.S, the OS machine's start file (toolchain/rv32i)
    licence : MIT; in doomgeneric-source.zip as lds-platform/crt0-v.LICENSE
  LLVM compiler-rt builtins (soft float, 64-bit division: ${RT_SOURCES.join(', ')})
    version : tag ${COMPILER_RT_TAG}, compiler-rt/lib/builtins, not modified
    source  : https://github.com/llvm/llvm-project/tree/${COMPILER_RT_TAG}/compiler-rt/lib/builtins
    licence : Apache-2.0 WITH LLVM-exception; LICENSES/compiler-rt-LICENSE.TXT

  doom.elf as a whole is GPL-3.0-or-later. Its complete corresponding source is doomgeneric-source.zip, in this
  folder; the same files are published with the Logic Design Studio release of the same version.

freedoom1.wad
  Freedoom, Phase 1, version ${FREEDOOM_VERSION} (the game data: levels, graphics, sounds), not modified
    source  : https://github.com/freedoom/freedoom (release v${FREEDOOM_VERSION})
    licence : BSD-3-Clause; LICENSES/freedoom-COPYING.txt
  Freedoom is not id Software's Doom data. The shareware or commercial doom1.wad / doom.wad (id Software's
  limited-use licence) is not bundled and never will be; a user may load their own copy.
`;
const licFiles = {
  'NOTICE.txt': NOTICE,
  'doomgeneric-LICENSE.txt': dgLicense.data,
  'freedoom-COPYING.txt': freedoomCopying,
  'compiler-rt-LICENSE.TXT': readFileSync(join(src.rt, 'LICENSE.TXT')),
  'LDS-LICENSE.txt': readFileSync(join(root, 'LICENSE')),
};

// ---- write
mkdirSync(join(OUT, 'LICENSES'), { recursive: true });
const elfBytes = readFileSync(elf);
const wadBytes = readFileSync(src.wad);
put(join(OUT, 'doom.elf'), elfBytes);
put(join(OUT, 'freedoom1.wad'), wadBytes);
put(join(OUT, 'doomgeneric-source.zip'), sourceZip);
for (const [name, data] of Object.entries(licFiles)) put(join(OUT, 'LICENSES', name), data);
const stale = readdirSync(join(OUT, 'LICENSES')).filter((f) => !(f in licFiles));
if (stale.length) console.warn(`bundle-doom: files in LICENSES/ this script does not write: ${stale.join(', ')}`);

const clangVersion = existsSync(join(root, 'build', 'llvm', 'VERSION')) ? readFileSync(join(root, 'build', 'llvm', 'VERSION'), 'utf8').trim() : null;
const describe = (b) => ({ bytes: b.length, sha256: sha256(b) });
const manifest = {
  doomgeneric: { url: DOOMGENERIC.url, commit: DOOMGENERIC.commit },
  freedoom: { version: FREEDOOM_VERSION, file: 'freedoom1.wad' },
  compilerRt: { tag: COMPILER_RT_TAG },
  clang: clangVersion,
  build: { defines: ['INTERACTIVE', 'MAXFRAMES=0'], args: ['-iwad', 'freedoom1.wad'], profile: 'V', ramBytes: 64 * 1024 * 1024, wadAt: '0x82000000', wadHeaderAt: '0x81fffff0' },
  files: { 'doom.elf': describe(elfBytes), 'freedoom1.wad': describe(wadBytes), 'doomgeneric-source.zip': describe(sourceZip) },
};
const manifestFile = join(OUT, 'manifest.json');
let builtAt = new Date().toISOString();
if (existsSync(manifestFile)) {
  // the same bundle keeps its date, so an unchanged run leaves manifest.json as it is
  const old = JSON.parse(readFileSync(manifestFile, 'utf8'));
  const { builtAt: oldAt, ...rest } = old;
  if (JSON.stringify(rest) === JSON.stringify(manifest)) builtAt = oldAt;
}
put(manifestFile, `${JSON.stringify({ ...manifest, builtAt }, null, 2)}\n`);

const total = walk(OUT).reduce((s, f) => s + readFileSync(f).length, 0);
console.log(`bundle-doom: ${relative(root, OUT)} ${written ? `updated (${written} files)` : 'up to date'}; ` +
  `doom.elf ${elfBytes.length} bytes, freedoom1.wad ${wadBytes.length}, source zip ${sourceZip.length}, ${total} bytes in all`);
