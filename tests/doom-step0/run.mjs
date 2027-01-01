// Doom step 0 / 1 (docs/design/doom-step0.md): doomgeneric built for RV32IM with the bundled clang, run headless on the
// OS machine (profile V, bare M-mode, 64 MB RAM, instruction timebase) with Freedoom's freedoom1.wad placed in RAM, under
// -timedemo. The port (dg_lds.c) draws on the machine's display, reads its keyboard and its RTC. Prints the
// instructions per frame (minstret around DG_DrawFrame) and the model's speed on this host; saves a few shown frames
// as PNG. Nothing third-party is committed: the first run fetches doomgeneric (pinned commit),
// Freedoom 0.13.0 and the compiler-rt builtins the program needs (soft float, 64-bit division) into build/doom/.
// usage: npm run measure:doom -- [frames]   frames: measured frames (default 300); 0 = the whole demo
//        npm run measure:doom -- nodraw     the whole demo with -nodraw: the game logic alone, per tic
//        npm run measure:doom -- keys       no timedemo: keys typed on the title screen must open and walk the menu
import { spawn, spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { inflateRawSync } from 'node:zlib';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { build } from 'rolldown';

const here = dirname(fileURLToPath(import.meta.url));
const root = resolve(here, '..', '..');
const work = join(root, 'build', 'doom');
const DOOMGENERIC = { url: 'https://github.com/ozkl/doomgeneric.git', commit: 'e257a09527062bfb986b6e5e0780839b6cbd5b71' };
const FREEDOOM = 'https://github.com/freedoom/freedoom/releases/download/v0.13.0/freedoom-0.13.0.zip';
const COMPILER_RT = 'https://raw.githubusercontent.com/llvm/llvm-project/llvmorg-21.1.0/compiler-rt/lib/builtins';
const RT_SOURCES = ['addsf3.c', 'divsf3.c', 'mulsf3.c', 'extendsfdf2.c', 'fixdfsi.c', 'fixsfsi.c', 'fixunsdfsi.c', 'floatsidf.c', 'floatsisf.c', 'floatunsidf.c', 'comparedf2.c', 'muldf3.c', 'subdf3.c', 'adddf3.c', 'divdi3.c', 'udivdi3.c', 'udivmoddi4.c', 'fp_mode.c'];
const RT_HEADERS = ['fp_lib.h', 'fp_add_impl.inc', 'fp_mul_impl.inc', 'fp_div_impl.inc', 'fp_extend.h', 'fp_extend_impl.inc', 'fp_fixint_impl.inc', 'fp_fixuint_impl.inc', 'fp_compare_impl.inc', 'int_lib.h', 'int_types.h', 'int_endianness.h', 'int_util.h', 'int_math.h', 'fp_mode.h', 'int_div_impl.inc', 'int_to_fp.h', 'int_to_fp_impl.inc'];
// doomgeneric's Makefile list without the X11 backend (dg_lds.c is the platform layer)
const DOOM_SOURCES = 'am_map doomdef doomstat dstrings d_event d_items d_iwad d_loop d_main d_mode d_net f_finale f_wipe g_game hu_lib hu_stuff info i_cdmus i_endoom i_joystick i_scale i_sound i_system i_timer memio m_argv m_bbox m_cheat m_config m_controls m_fixed m_menu m_misc m_random p_ceilng p_doors p_enemy p_floor p_inter p_lights p_map p_maputl p_mobj p_plats p_pspr p_saveg p_setup p_sight p_spec p_switch p_telept p_tick p_user r_bsp r_data r_draw r_main r_plane r_segs r_sky r_things sha1 sounds statdump st_lib st_stuff s_sound tables v_video wi_stuff w_checksum w_file w_main w_wad z_zone w_file_stdc i_input i_video doomgeneric dummy'.split(' ');

const arg = process.argv[2] ?? '300';
const nodraw = arg === 'nodraw';
const keys = arg === 'keys';
const frames = nodraw || keys ? 0 : Number(arg);
if (!nodraw && !keys && !(Number.isInteger(frames) && frames >= 0)) throw new Error(`usage: [frames | nodraw | keys], got ${arg}`);

function run(cmd, args, opts = {}) {
  const r = spawnSync(cmd, args, { encoding: 'utf8', ...opts });
  if (r.status !== 0) throw new Error(`${cmd} ${args.join(' ')} failed:\n${r.stdout ?? ''}${r.stderr ?? ''}`);
  return r.stdout;
}
async function download(url, file) {
  const res = await fetch(url);
  if (!res.ok) throw new Error(`${url}: HTTP ${res.status}`);
  writeFileSync(file, Buffer.from(await res.arrayBuffer()));
}

// ---- sources
mkdirSync(work, { recursive: true });
const dg = join(work, 'doomgeneric');
if (!existsSync(join(dg, '.git'))) {
  mkdirSync(dg, { recursive: true });
  run('git', ['init', '-q'], { cwd: dg });
  run('git', ['fetch', '-q', '--depth', '1', DOOMGENERIC.url, DOOMGENERIC.commit], { cwd: dg });
  run('git', ['checkout', '-q', 'FETCH_HEAD'], { cwd: dg });
}
const wad = join(work, 'freedoom-0.13.0', 'freedoom1.wad');
if (!existsSync(wad)) {
  console.log('fetching Freedoom 0.13.0 ...');
  await download(FREEDOOM, join(work, 'freedoom.zip'));
  mkdirSync(dirname(wad), { recursive: true });
  writeFileSync(wad, unzipEntry(readFileSync(join(work, 'freedoom.zip')), 'freedoom-0.13.0/freedoom1.wad'));
}

/** One entry of a zip archive, found through its central directory (stored or deflated) */
function unzipEntry(zip, name) {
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
const rt = join(work, 'compiler-rt');
mkdirSync(rt, { recursive: true });
for (const f of [...RT_SOURCES, ...RT_HEADERS]) if (!existsSync(join(rt, f))) await download(`${COMPILER_RT}/${f}`, join(rt, f));

// ---- build
const clang = [join(root, 'build', 'llvm', 'bin', 'clang.exe'), join(root, 'build', 'llvm', 'bin', 'clang')].find(existsSync);
if (!clang) throw new Error('no bundled clang in build/llvm (npm run bundle:llvm)');
const target = ['--target=riscv32-unknown-elf', '-march=rv32im_zicsr_zifencei', '-mabi=ilp32'];
const cflags = [...target, '-ffreestanding', '-O2', '-ffunction-sections', '-fdata-sections', '-I', join(here, 'include'), '-DDOOMGENERIC_RESX=320', '-DDOOMGENERIC_RESY=200', '-DCMAP256'];
const objDir = join(work, 'obj');
mkdirSync(objDir, { recursive: true });
const jobs = [
  ...DOOM_SOURCES.map((s) => ({ src: join(dg, 'doomgeneric', `${s}.c`), obj: join(objDir, `${s}.o`), flags: ['-w'] })),
  ...RT_SOURCES.map((s) => ({ src: join(rt, s), obj: join(objDir, `rt_${s.replace('.c', '')}.o`), flags: ['-w'] })),
  { src: join(here, 'libc.c'), obj: join(objDir, 'libc.o'), flags: ['-Wall', '-Werror'] },
  { src: join(root, 'toolchain', 'rv32i', 'crt0-v.S'), obj: join(objDir, 'crt0.o'), flags: [] },
].filter((j) => !existsSync(j.obj) || j.src.startsWith(here));
let next = 0;
await Promise.all(
  Array.from({ length: 8 }, async () => {
    while (next < jobs.length) {
      const j = jobs[next++];
      await new Promise((ok, fail) => {
        const p = spawn(clang, [...cflags, ...j.flags, '-c', j.src, '-o', j.obj], { stdio: ['ignore', 'ignore', 'pipe'] });
        let err = '';
        p.stderr.on('data', (d) => (err += d));
        p.on('close', (c) => (c === 0 ? ok() : fail(new Error(`${j.src}:\n${err}`))));
      });
    }
  }),
);
const variant = nodraw ? 'nodraw' : keys ? 'keys' : `f${frames}`;
const dgObj = join(objDir, `dg_lds_${variant}.o`);
run(clang, [...cflags, '-Wall', '-Werror', '-I', join(dg, 'doomgeneric'), `-DMAXFRAMES=${frames || 1000000}`, ...(nodraw ? ['-DNODRAW'] : []), ...(keys ? ['-DINTERACTIVE'] : []), '-c', join(here, 'dg_lds.c'), '-o', dgObj]);
const objs = readdirSync(objDir).filter((f) => f.endsWith('.o') && !f.startsWith('dg_lds_')).map((f) => join(objDir, f));
const elf = join(work, `doom-${variant}.elf`);
run(clang, [...target, '-nostdlib', '-fuse-ld=lld', '-Wl,--gc-sections', '-T', join(here, 'doom.ld'), ...objs, dgObj, '-o', elf]);

// ---- run on the OS machine
const bundle = join(work, 'run.mjs');
await build({ input: join(here, 'run.ts'), platform: 'node', external: [/^node:/], output: { file: bundle, format: 'esm' }, logLevel: 'warn' });
const out = join(work, 'frames');
mkdirSync(out, { recursive: true });
const r = spawnSync(process.execPath, [bundle, root, elf, wad, out, keys ? 'keys' : 'timedemo'], { stdio: 'inherit' });
console.log(`frames saved in ${out}`);
process.exitCode = r.status ?? 1;
