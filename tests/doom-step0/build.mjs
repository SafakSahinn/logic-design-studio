// Doom step 0 / 1 / 2: fetching the third-party sources and building a doomgeneric ELF for RV32IM with the bundled
// clang. Used by run.mjs (npm run measure:doom) and scripts/bundle-doom.mjs (npm run bundle:doom). Nothing third-party
// is committed: the first call fetches doomgeneric (pinned commit), Freedoom 0.13.0 and the compiler-rt builtins the
// program needs (soft float, 64-bit division) into build/doom/ (gitignored). Objects are reused while they are newer
// than their sources, so a second build only relinks (or does nothing).
import { spawn, spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, readdirSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { inflateRawSync } from 'node:zlib';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

export const here = dirname(fileURLToPath(import.meta.url));
export const root = resolve(here, '..', '..');
export const work = join(root, 'build', 'doom');
export const DOOMGENERIC = { url: 'https://github.com/ozkl/doomgeneric.git', commit: 'e257a09527062bfb986b6e5e0780839b6cbd5b71' };
export const FREEDOOM_VERSION = '0.13.0';
const FREEDOOM = `https://github.com/freedoom/freedoom/releases/download/v${FREEDOOM_VERSION}/freedoom-${FREEDOOM_VERSION}.zip`;
export const COMPILER_RT_TAG = 'llvmorg-21.1.0';
const COMPILER_RT = `https://raw.githubusercontent.com/llvm/llvm-project/${COMPILER_RT_TAG}/compiler-rt`;
export const RT_SOURCES = ['addsf3.c', 'divsf3.c', 'mulsf3.c', 'extendsfdf2.c', 'fixdfsi.c', 'fixsfsi.c', 'fixunsdfsi.c', 'floatsidf.c', 'floatsisf.c', 'floatunsidf.c', 'comparedf2.c', 'muldf3.c', 'subdf3.c', 'adddf3.c', 'divdi3.c', 'udivdi3.c', 'udivmoddi4.c', 'fp_mode.c', 'truncdfsf2.c'];
export const RT_HEADERS = ['fp_lib.h', 'fp_add_impl.inc', 'fp_mul_impl.inc', 'fp_div_impl.inc', 'fp_extend.h', 'fp_extend_impl.inc', 'fp_fixint_impl.inc', 'fp_fixuint_impl.inc', 'fp_compare_impl.inc', 'int_lib.h', 'int_types.h', 'int_endianness.h', 'int_util.h', 'int_math.h', 'fp_mode.h', 'int_div_impl.inc', 'int_to_fp.h', 'int_to_fp_impl.inc', 'fp_trunc.h', 'fp_trunc_impl.inc'];
// doomgeneric's Makefile list without the X11 backend (dg_lds.c is the platform layer)
export const DOOM_SOURCES = 'am_map doomdef doomstat dstrings d_event d_items d_iwad d_loop d_main d_mode d_net f_finale f_wipe g_game hu_lib hu_stuff info i_cdmus i_endoom i_joystick i_scale i_sound i_system i_timer memio mus2mid m_argv m_bbox m_cheat m_config m_controls m_fixed m_menu m_misc m_random p_ceilng p_doors p_enemy p_floor p_inter p_lights p_map p_maputl p_mobj p_plats p_pspr p_saveg p_setup p_sight p_spec p_switch p_telept p_tick p_user r_bsp r_data r_draw r_main r_plane r_segs r_sky r_things sha1 sounds statdump st_lib st_stuff s_sound tables v_video wi_stuff w_checksum w_file w_main w_wad z_zone w_file_stdc i_input i_video doomgeneric dummy'.split(' ');
/** The runtime start file of the OS machine's profile V (MIT, toolchain/rv32i) */
export const CRT0 = join(root, 'toolchain', 'rv32i', 'crt0-v.S');

export function run(cmd, args, opts = {}) {
  const r = spawnSync(cmd, args, { encoding: 'utf8', ...opts });
  if (r.status !== 0) throw new Error(`${cmd} ${args.join(' ')} failed:\n${r.stdout ?? ''}${r.stderr ?? ''}${r.error ?? ''}`);
  return r.stdout;
}
async function download(url, file) {
  const res = await fetch(url);
  if (!res.ok) throw new Error(`${url}: HTTP ${res.status}`);
  writeFileSync(file, Buffer.from(await res.arrayBuffer()));
}

/** One entry of a zip archive, found through its central directory (stored or deflated) */
export function unzipEntry(zip, name) {
  let eocd = zip.length - 22;
  while (eocd >= 0 && zip.readUInt32LE(eocd) !== 0x06054b50) eocd--;
  if (eocd < 0) throw new Error('not a zip archive');
  let p = zip.readUInt32LE(eocd + 16);
  for (let i = zip.readUInt16LE(eocd + 10); i > 0; i--) {
    const method = zip.readUInt16LE(p + 10), packed = zip.readUInt32LE(p + 20), nameLen = zip.readUInt16LE(p + 28);
    const extraLen = zip.readUInt16LE(p + 30), commentLen = zip.readUInt16LE(p + 32), local = zip.readUInt32LE(p + 42);
    if (zip.toString('utf8', p + 46, p + 46 + nameLen) === name) {
      const start = local + 30 + zip.readUInt16LE(local + 26) + zip.readUInt16LE(local + 28);
      const data = zip.subarray(start, start + packed);
      return method === 0 ? data : inflateRawSync(data);
    }
    p += 46 + nameLen + extraLen + commentLen;
  }
  throw new Error(`${name} is not in the archive`);
}

/**
 * The third-party sources in build/doom/, fetched when missing:
 * { dg: the doomgeneric checkout, wad: freedoom1.wad, freedoomZip: the release zip, rt: the compiler-rt builtins }
 */
export async function fetchSources() {
  mkdirSync(work, { recursive: true });
  const dg = join(work, 'doomgeneric');
  if (!existsSync(join(dg, '.git'))) {
    mkdirSync(dg, { recursive: true });
    run('git', ['init', '-q'], { cwd: dg });
    run('git', ['fetch', '-q', '--depth', '1', DOOMGENERIC.url, DOOMGENERIC.commit], { cwd: dg });
    run('git', ['checkout', '-q', 'FETCH_HEAD'], { cwd: dg });
  }
  const freedoomZip = join(work, 'freedoom.zip');
  const wad = join(work, `freedoom-${FREEDOOM_VERSION}`, 'freedoom1.wad');
  if (!existsSync(wad) || !existsSync(freedoomZip)) {
    console.log(`fetching Freedoom ${FREEDOOM_VERSION} ...`);
    await download(FREEDOOM, freedoomZip);
    mkdirSync(dirname(wad), { recursive: true });
    writeFileSync(wad, unzipEntry(readFileSync(freedoomZip), `freedoom-${FREEDOOM_VERSION}/freedoom1.wad`));
  }
  const rt = join(work, 'compiler-rt');
  mkdirSync(rt, { recursive: true });
  for (const f of [...RT_SOURCES, ...RT_HEADERS]) if (!existsSync(join(rt, f))) await download(`${COMPILER_RT}/lib/builtins/${f}`, join(rt, f));
  // compiler-rt's licence, for the bundle's LICENSES/ (the measurement does not need it)
  if (!existsSync(join(rt, 'LICENSE.TXT'))) await download(`${COMPILER_RT}/LICENSE.TXT`, join(rt, 'LICENSE.TXT'));
  return { dg, wad, freedoomZip, rt };
}

/** The bundled clang (build/llvm, npm run bundle:llvm) */
export function findClang() {
  const clang = [join(root, 'build', 'llvm', 'bin', 'clang.exe'), join(root, 'build', 'llvm', 'bin', 'clang')].find(existsSync);
  if (!clang) throw new Error('no bundled clang in build/llvm: run "npm run bundle:llvm" first (it copies an installed LLVM there)');
  return clang;
}

const mtime = (f) => statSync(f).mtimeMs;
/** The newest change among our own sources (a header in include/ rebuilds all of them) */
function newestOwn() {
  const walk = (d) => readdirSync(d, { withFileTypes: true }).flatMap((e) => (e.isDirectory() ? walk(join(d, e.name)) : [join(d, e.name)]));
  return Math.max(...walk(join(here, 'include')).map(mtime), mtime(join(here, 'doom.ld')));
}
/** obj has to be made again: missing, or one of ours and older than its source or include/ */
function stale(src, obj, ownNewest) {
  if (!existsSync(obj)) return true;
  if (!src.startsWith(here)) return false;
  return mtime(obj) < Math.max(mtime(src), ownNewest);
}

/** Doom's functions the link sends to the platform layer's __wrap_ ones (dg_lds.c: the settings file) */
export const LINK_WRAPS = ['M_LoadDefaults', 'M_SaveDefaults'];

/**
 * Builds doom-<variant>.elf in build/doom/ and returns its path. dgFlags: the -D flags of dg_lds.c (the platform
 * layer is compiled per variant, into dg_lds_<variant>.o; everything else is shared by every variant).
 */
export async function buildElf(src, variant, dgFlags) {
  const clang = findClang();
  const target = ['--target=riscv32-unknown-elf', '-march=rv32im_zicsr_zifencei', '-mabi=ilp32'];
  // FEATURE_SOUND: the sound and music modules are i_ldssound.c's (include/SDL_mixer.h is an empty stand-in)
  const cflags = [...target, '-ffreestanding', '-O2', '-ffunction-sections', '-fdata-sections', '-I', join(here, 'include'), '-DDOOMGENERIC_RESX=320', '-DDOOMGENERIC_RESY=200', '-DCMAP256', '-DFEATURE_SOUND'];
  const objDir = join(work, 'obj');
  // the shared objects were built with other flags: build them all again (a third-party object is otherwise reused)
  const stamp = join(work, 'obj-flags.txt');
  if (existsSync(objDir) && (!existsSync(stamp) || readFileSync(stamp, 'utf8') !== cflags.join(' '))) rmSync(objDir, { recursive: true, force: true });
  mkdirSync(objDir, { recursive: true });
  writeFileSync(stamp, cflags.join(' '));
  const own = newestOwn();
  const jobs = [
    ...DOOM_SOURCES.map((s) => ({ src: join(src.dg, 'doomgeneric', `${s}.c`), obj: join(objDir, `${s}.o`), flags: ['-w'] })),
    ...RT_SOURCES.map((s) => ({ src: join(src.rt, s), obj: join(objDir, `rt_${s.replace('.c', '')}.o`), flags: ['-w'] })),
    { src: join(here, 'libc.c'), obj: join(objDir, 'libc.o'), flags: ['-Wall', '-Werror'] },
    { src: join(here, 'i_ldssound.c'), obj: join(objDir, 'i_ldssound.o'), flags: ['-Wall', '-Werror', '-I', join(src.dg, 'doomgeneric')] },
    { src: CRT0, obj: join(objDir, 'crt0.o'), flags: [] },
    { src: join(here, 'dg_lds.c'), obj: join(objDir, `dg_lds_${variant}.o`), flags: ['-Wall', '-Werror', '-I', join(src.dg, 'doomgeneric'), ...dgFlags] },
  ];
  const todo = jobs.filter((j) => stale(j.src, j.obj, own));
  let next = 0;
  await Promise.all(
    Array.from({ length: 8 }, async () => {
      while (next < todo.length) {
        const j = todo[next++];
        await new Promise((ok, fail) => {
          const p = spawn(clang, [...cflags, ...j.flags, '-c', j.src, '-o', j.obj], { stdio: ['ignore', 'ignore', 'pipe'] });
          let err = '';
          p.stderr.on('data', (d) => (err += d));
          p.on('error', fail);
          p.on('close', (c) => (c === 0 ? ok() : fail(new Error(`${j.src}:\n${err}`))));
        });
      }
    }),
  );
  // step 0's link order (the objects in directory order, the platform layer last), so the layout stays as measured
  const shared = new Set(jobs.slice(0, -1).map((j) => j.obj));
  const objs = [...readdirSync(objDir).map((f) => join(objDir, f)).filter((f) => shared.has(f)), jobs[jobs.length - 1].obj];
  const elf = join(work, `doom-${variant}.elf`);
  if (todo.length || !existsSync(elf) || mtime(elf) < Math.max(...objs.map(mtime), own)) {
    run(clang, [...target, '-nostdlib', '-fuse-ld=lld', '-Wl,--gc-sections', ...LINK_WRAPS.map((s) => `-Wl,--wrap=${s}`), '-T', join(here, 'doom.ld'), ...objs, '-o', elf]);
  }
  return elf;
}
