// The C / C++ toolchain of the RV32I template (toolchain/rv32i, v2.0 step C-3): the sample programs in programs/
// are compiled with clang (the flags of toolchain/rv32i/build.json) at -O0, -O2 and -Os, loaded from the ELF
// (readElf + programFromElf) into a ROM and a RAM image, and run on Rv32imCore over the reference bus with the
// template's memory map (tests/rv32i/refBus.ts). Each must end at EXIT with the expected code and TTY output, with
// no data load from the ROM (the template is Harvard), and code / data within the 64 KB ROM / RAM. Target t-rom (the
// template's ROM data port option: .rodata in the ROM) runs over the reference bus with the same option, where loads
// from the ROM are allowed and a store there faults, with its 128 KB ROM.
// template.mjs runs them on the template circuit itself (npm run test:rv32i-c-template).
import { spawnSync } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { tmpdir } from 'node:os';
import { isAbsolute, join, resolve } from 'node:path';
import { EM_RISCV, readElf } from '../../src/soc/elf/reader';
import { programFromElf, type ProgramImage } from '../../src/soc/program';
import { Rv32imCore } from '../../src/soc/rv32im/cpu';
import { RV32I_RAM_BASE } from '../../src/presets/rv32i/memoryMap';
import { MINI_RTOS_C } from '../../src/rv32iProgram/samples/miniRtos';
import { PREEMPTIVE_RTOS_C } from '../../src/rv32iProgram/samples/preemptiveRtos';
import { FREERTOS_DEMO_C } from '../../src/rv32iProgram/samples/freertosDemo';
import { TIMER_IRQ_C, TRAPS_C } from '../../src/rv32iProgram/samples/priv';
import { ROM_TABLES_C } from '../../src/rv32iProgram/samples/romTables';
import { RV32I_RAM_BYTES, RV32I_ROM_BYTES } from '../rv32i/refBus';
import { TaskBus } from './taskBus';
import { rtosSession } from './rtos';
import { freertosSession, preemptSession } from './preempt';

const root = resolve(process.argv[2] ?? '.');
const toolchain = join(root, 'toolchain', 'rv32i');
const programs = join(root, 'tests', 'rv32i-c', 'programs');

// The app's own compiler module: the same clang lookup and the same command line (electron/rv32iCompiler.cjs)
interface CompilerModule {
  readBuild(dir: string): { common: string[]; cxx: string[]; optimization: string; linkerScript: string; runtime: string[] };
  buildArgs(build: unknown, o: { toolchainDir: string; sources: string[]; optimization?: string; output: string; target?: string }): string[];
  findClang(o: { settings?: { toolPaths?: { clang?: string } } }): { exe: string | null; lldMissing?: string } | null;
}
const cc = createRequire(join(root, 'package.json'))(join(root, 'electron', 'rv32iCompiler.cjs')) as CompilerModule;
const build = cc.readBuild(toolchain);

// ---- clang: $LDS_CLANG, then the app's lookup (settings, PATH, the LLVM install folders) ----

function findClang(): string | null {
  const env = process.env.LDS_CLANG;
  const found = cc.findClang({ settings: env ? { toolPaths: { clang: resolve(env) } } : {} });
  if (env && found?.exe !== resolve(env)) return null;
  return found?.exe ?? null;
}

// ---- what each program must print ----

const hex8 = (v: bigint, bits: number) => BigInt.asUintN(bits, v).toString(16).padStart(bits / 4, '0');

/** The lines muldiv.c prints, by the RISC-V M rules */
function muldivExpected(): string {
  const v32 = [0, 1, -1, 2, -2, 3, 7, -7, 100000, -65536, 0x12345678, 2147483647, -2147483648].map(BigInt);
  const v64 = [0n, 1n, -1n, 3n, -10n, 0x7fffffffn, 0x100000000n, -0x123456789an, 0x7fffffffffffffffn, -0x8000000000000000n];
  const lines: string[] = [];
  const divRow = (x: bigint, y: bigint, bits: number) => {
    const ux = BigInt.asUintN(bits, x);
    const uy = BigInt.asUintN(bits, y);
    const min = -(1n << BigInt(bits - 1));
    const div = y === 0n ? -1n : x === min && y === -1n ? x : x / y; // BigInt / truncates like C
    const rem = y === 0n ? x : x === min && y === -1n ? 0n : x % y;
    const udiv = uy === 0n ? -1n : ux / uy;
    const urem = uy === 0n ? ux : ux % uy;
    return [x * y, div, rem, udiv, urem].map((n) => hex8(n, bits)).join(' ');
  };
  for (const x of v32) for (const y of v32) lines.push(divRow(x, y, 32));
  for (const x of v64) {
    for (const y of v64) lines.push(divRow(x, y, 64));
    for (const s of [0n, 1n, 5n, 31n, 32n, 33n, 63n]) {
      const ux = BigInt.asUintN(64, x);
      lines.push([ux << s, ux >> s, x >> s].map((n) => hex8(n, 64)).join(' '));
    }
  }
  return lines.join('\n') + '\n';
}

interface Sample {
  file: string;
  exit: number;
  tty: string;
  out?: number;
  /** Only for these build targets (default: every target) */
  targets?: string[];
  /** CYCLES at the start (default 0) */
  cyclesFrom?: number;
  /** The TTY output as a pattern instead of `tty` (addresses that depend on the build) */
  ttyMatch?: RegExp;
  /** The source, for a sample of the program window (written to the temp folder as `file`) */
  text?: string;
}

const SAMPLES: Sample[] = [
  { file: 'hello.c', exit: 42, tty: 'Hello, RV32I!\n-2147483648 0 1234567 deadbeef\n', out: 0x12345678 },
  { file: 'fib.c', exit: 6765, tty: 'fib(40) = 102334155\nfib(47) = b11924e1\n' },
  { file: 'sort.c', exit: 0, tty: '' /* filled in below: the extremes depend on the generator */ },
  { file: 'muldiv.c', exit: 0, tty: muldivExpected() },
  { file: 'ctor.cpp', exit: 0, tty: 'rect=12 square=25 shape=21 \nctor ok\n' },
  { file: 'cxx.cpp', exit: 0, tty: 'order abcde\nwoof yip tweet \ntemplates 15 120\nlambdas 61 101\nmoves 4 21\ncxx ok\n' },
  {
    file: 'trap.c',
    exit: 0,
    tty: 'mtvec ok\nmscratch 92345604\nmie 80\nmstatus.MIE 1\nmstatus.MIE 0\ntraps 3: 11 3 2\nirq stack 1000e800 1000f000 1000f000\n',
    targets: ['t', 't-m'],
  },
  // lds_task.h: ends with the stack overflow of task 1 (LDS_TASK_OVERFLOW_EXIT + 1); CYCLES wraps past 2^32 on the way
  {
    file: 'tasks.c',
    exit: 0x0bad0001,
    tty: 'order ABCABCABC\nsleep ok wrap 1 wake 123\nkill ok s\nstack ok deep ready ready run\nswitches many, 0 failed\n',
    cyclesFrom: 0xffff0000,
  },
  {
    file: 'timer.c',
    exit: 0,
    tty: 'ticks 3 soft 1 other 0\ntime ok, late ok\ntime csr ok\n',
    targets: ['t', 't-m'],
  },
  // lds_preempt.h: preemption, round robin, sleep, the mutex, a task that ends
  {
    file: 'preempt.c',
    exit: 0,
    tty: 'spinners both ran, share even\nwakes 19 late 0\nmutex used torn 0\nended 1 free 1\npreempted yes\n',
    targets: ['t', 't-m'],
  },
  // the program window's samples for the privileged template
  {
    file: 'timerIrq.c',
    text: TIMER_IRQ_C,
    exit: 0,
    tty: Array.from({ length: 10 }, (_, i) => `tick ${i + 1}\n`).join('') + '10 ticks, main worked in between: yes\n',
    out: 10,
    targets: ['t', 't-m'],
  },
  {
    file: 'traps.c',
    text: TRAPS_C,
    exit: 0,
    tty: '',
    ttyMatch: /^ecall at [0-9a-f]+: service 1, argument 42\nebreak at [0-9a-f]+\nillegal instruction at [0-9a-f]+\n3 traps handled\n$/,
    out: 3,
    targets: ['t', 't-m'],
  },
  // the ROM data port's sample: its tables must be in the ROM, its variable in the RAM
  {
    file: 'romTables.c',
    text: ROM_TABLES_C,
    exit: 121,
    tty: '',
    ttyMatch: new RegExp(`^SINE in ROM 0000[0-9a-f]{4}\nsum  in RAM 1000[0-9a-f]{4}\n${[8, 10, 13, 14, 15, 14, 13, 10, 8, 5, 2, 1, 0, 1, 2, 5].map((n) => '#'.repeat(n) + '\\n').join('')}two zero two six\n$`),
    out: 121,
    targets: ['t-rom'],
  },
];

// sort.c: the same values its generator makes, sorted
{
  const seeds = [-32768, 32767, 0, -1, 1, 12345, -12345, 7];
  let state = 2463534242;
  const values: number[] = [];
  for (let i = 0; i < 200; i++) {
    if (i < 8) values.push(seeds[i]);
    else {
      state = (Math.imul(state, 1664525) + 1013904223) >>> 0;
      values.push((state >>> 7) - (1 << 24));
    }
  }
  values.sort((a, b) => a - b);
  SAMPLES[2].tty = `sorted 200: ${values[0]} .. ${values[199]}\n`;
}

// ---- compile, load, run ----

function compile(clang: string, file: string, opt: string, outDir: string, target: string): { elf?: Uint8Array; log: string } {
  const out = join(outDir, `${file.replace(/\W/g, '_')}${opt}-${target}.elf`);
  const source = isAbsolute(file) ? file : join(programs, file);
  const args = cc.buildArgs(build, { toolchainDir: toolchain, sources: [source], optimization: opt, output: out, target });
  const r = spawnSync(clang, args, { encoding: 'utf8' });
  const log = `${r.stdout ?? ''}${r.stderr ?? ''}`.trim();
  if (r.status !== 0) return { log: log || `clang exited with ${r.status}` };
  return { elf: new Uint8Array(readFileSync(out)), log };
}

/** The ROM and RAM images of a program, its ROM of `romSize` bytes (target t-rom: 128 KB, as the ROM data port presets) */
function images(p: ProgramImage, romSize = RV32I_ROM_BYTES): { rom: Uint8Array; ram: Uint8Array; romBytes: number; ramBytes: number } {
  const rom = new Uint8Array(romSize);
  const ram = new Uint8Array(RV32I_RAM_BYTES);
  let romBytes = 0;
  let ramBytes = 0;
  for (const ch of p.chunks) {
    const end = ch.data.length + ch.zeroFill;
    if (ch.address >>> 28 === RV32I_RAM_BASE >>> 28) {
      const o = ch.address - RV32I_RAM_BASE;
      if (o + end > RV32I_RAM_BYTES) throw new Error(`RAM image past 64 KB (${o + end} bytes)`);
      ram.set(ch.data, o);
      ramBytes = Math.max(ramBytes, o + end);
    } else {
      if (ch.address + end > romSize) throw new Error(`ROM image past ${romSize >> 10} KB (${ch.address + end} bytes)`);
      rom.set(ch.data, ch.address);
      romBytes = Math.max(romBytes, ch.address + end);
    }
  }
  return { rom, ram, romBytes, ramBytes };
}

const MAX_INSTRUCTIONS = 20_000_000;
/** Target t-rom's ROM (toolchain/rv32i/lds-rom.ld): 128 KB */
const T_ROM_BYTES = 128 * 1024;
const OPTS = (process.env.RV32I_C_OPTS ?? '-O0,-O2,-Os').split(',');
const only = process.env.RV32I_C_ONLY;
/**
 * The build targets of build.json and their levels: the default target (rv32i) at every level of OPTS, the LDS-M
 * profile-T targets at -O2 (RV32I_C_TARGETS=t,t-m picks some)
 */
const TARGETS = (process.env.RV32I_C_TARGETS ?? 'rv32i,t,t-m,t-rom').split(',');
const levelsOf = (target: string) => (target === 'rv32i' ? OPTS : OPTS.filter((o) => o === '-O2').length ? ['-O2'] : OPTS.slice(0, 1));

const clang = findClang();
if (!clang) {
  console.log('SKIP: no clang found (install LLVM, put it on PATH, or set LDS_CLANG to clang.exe)');
} else {
  const version = spawnSync(clang, ['--version'], { encoding: 'utf8' }).stdout.split('\n')[0];
  console.log(`clang: ${clang} (${version.trim()})`);
  const dir = mkdtempSync(join(tmpdir(), 'lds-rv32i-c-'));
  let failed = 0;
  try {
    for (const target of TARGETS)
    for (const s of SAMPLES) {
      if (only && !s.file.startsWith(only)) continue;
      if (s.targets && !s.targets.includes(target)) continue;
      for (const opt of levelsOf(target)) {
        const errors: string[] = [];
        let note = '';
        let file = s.file;
        if (s.text) writeFileSync((file = join(dir, s.file)), s.text);
        const c = compile(clang, file, opt, dir, target);
        if (!c.elf) errors.push(`compile failed:\n${c.log}`);
        else {
          if (c.log) errors.push(`compiler warnings:\n${c.log}`);
          try {
            const p = programFromElf(readElf(c.elf, { machine: EM_RISCV, littleEndian: true }));
            const img = images(p, target === 't-rom' ? T_ROM_BYTES : RV32I_ROM_BYTES);
            const bus = new TaskBus(img.rom, img.ram, undefined, undefined, target === 't-rom' ? 'fault' : null, target === 't-rom' ? T_ROM_BYTES : undefined);
            bus.cyclesFrom = s.cyclesFrom ?? 0;
            const core = new Rv32imCore(bus);
            if (target !== 't-rom') bus.fetchPc = () => core.pc;
            core.reset(p.entry);
            core.toggleRun();
            while (!bus.exited && core.runState === 'running' && bus.cycle < MAX_INSTRUCTIONS) {
              core.tick();
              bus.cycle++;
            }
            const n = Number(core.csr.instret);
            note = `${String(img.romBytes).padStart(5)} B ROM ${String(img.ramBytes).padStart(5)} B RAM ${String(n).padStart(8)} instructions`;
            if (!bus.exited) errors.push(`did not reach EXIT: ${core.runState} ${JSON.stringify(core.halt)} at pc 0x${(core.pc >>> 0).toString(16)}`);
            if ((bus.exit | 0) !== s.exit) errors.push(`EXIT ${bus.exit | 0} want ${s.exit}`);
            if (s.out !== undefined && bus.out !== s.out) errors.push(`OUT 0x${bus.out.toString(16)} want 0x${s.out.toString(16)}`);
            const tty = String.fromCharCode(...bus.tty);
            if (s.ttyMatch ? !s.ttyMatch.test(tty) : tty !== s.tty) {
              const at = [...tty].findIndex((ch, i) => ch !== s.tty[i]);
              const from = Math.max(0, (at < 0 ? Math.min(tty.length, s.tty.length) : at) - 40);
              errors.push(`TTY differs at ${at < 0 ? 'the end' : at}:\n  got  ${JSON.stringify(tty.slice(from, from + 100))}\n  want ${JSON.stringify(s.tty.slice(from, from + 100))}`);
            }
          } catch (e) {
            errors.push(String(e instanceof Error ? e.message : e));
          }
        }
        if (errors.length) failed++;
        console.log(`${errors.length ? 'FAIL' : 'ok  '} ${target.padEnd(5)} ${s.file.padEnd(10)} ${opt.padEnd(4)} ${note}`);
        for (const e of errors) console.log('     ' + e.replace(/\n/g, '\n     '));
      }
    }
    // The CSR helpers of lds.h on the default target: a clear compile error, not an assembler one
    if (!only && TARGETS.includes('rv32i')) {
      const c = compile(clang, 'trap.c', '-O2', dir, 'rv32i');
      const ok = !c.elf && c.log.includes('csr_read needs a target with Zicsr: build target t or t-m');
      if (!ok) failed++;
      console.log(`${ok ? 'ok  ' : 'FAIL'} rv32i trap.c     the CSR helpers refuse the default target${ok ? '' : `:\n     ${c.log.replace(/\n/g, '\n     ')}`}`);
    }
    // the Mini RTOS sample, typed at over the UART
    if ((!only || 'miniRtos'.startsWith(only)) && TARGETS.includes('rv32i')) {
      const source = join(dir, 'main.c');
      writeFileSync(source, MINI_RTOS_C);
      for (const opt of OPTS) {
        const errors: string[] = [];
        let note = '';
        const c = compile(clang, source, opt, dir, 'rv32i');
        if (!c.elf) errors.push(`compile failed:\n${c.log}`);
        else {
          if (c.log) errors.push(`compiler warnings:\n${c.log}`);
          try {
            const p = programFromElf(readElf(c.elf, { machine: EM_RISCV, littleEndian: true }));
            const img = images(p);
            note = `${String(img.romBytes).padStart(5)} B ROM ${String(img.ramBytes).padStart(5)} B RAM ` + rtosSession(img, p.entry, errors);
          } catch (e) {
            errors.push(String(e instanceof Error ? e.message : e));
          }
        }
        if (errors.length) failed++;
        console.log(`${errors.length ? 'FAIL' : 'ok  '} ${'rv32i'.padEnd(5)} ${'miniRtos'.padEnd(10)} ${opt.padEnd(4)} ${note}`);
        for (const e of errors) console.log('     ' + e.replace(/\n/g, '\n     '));
      }
    }
    // The Preemptive RTOS sample (lds_preempt.h, target t / t-m) typed at, and the FreeRTOS sample (target t-freertos /
    // t-m-freertos: the kernel built with it) run to its second task list; their levels as the profile-T targets'
    const sessions: { name: string; text: string; targets: string[]; levels: string[]; session: typeof preemptSession }[] = [
      { name: 'preemptiveRtos', text: PREEMPTIVE_RTOS_C, targets: ['t', 't-m'], levels: levelsOf('t'), session: preemptSession },
      { name: 'freertos', text: FREERTOS_DEMO_C, targets: ['t-freertos', 't-m-freertos'], levels: OPTS.filter((o) => o === '-O2' || o === '-Os'), session: freertosSession },
    ];
    for (const ses of sessions) {
      if (only && !ses.name.startsWith(only)) continue;
      const source = join(dir, `${ses.name}.c`);
      writeFileSync(source, ses.text);
      for (const target of ses.targets.filter((t) => TARGETS.includes(t.replace('-freertos', '')))) {
        for (const opt of ses.levels) {
          const errors: string[] = [];
          let note = '';
          const c = compile(clang, source, opt, dir, target);
          if (!c.elf) errors.push(`compile failed:\n${c.log}`);
          else {
            if (c.log) errors.push(`compiler warnings:\n${c.log}`);
            try {
              const p = programFromElf(readElf(c.elf, { machine: EM_RISCV, littleEndian: true }));
              const img = images(p);
              note = `${String(img.romBytes).padStart(5)} B ROM ${String(img.ramBytes).padStart(5)} B RAM ` + ses.session(img, p.entry, errors);
            } catch (e) {
              errors.push(String(e instanceof Error ? e.message : e));
            }
          }
          if (errors.length) failed++;
          console.log(`${errors.length ? 'FAIL' : 'ok  '} ${target.padEnd(5)} ${ses.name.padEnd(10)} ${opt.padEnd(4)} ${note}`);
          for (const e of errors) console.log('     ' + e.replace(/\n/g, '\n     '));
        }
      }
    }
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
  console.log(failed ? `${failed} failed` : 'all passed');
  process.exitCode = failed ? 1 : 0;
}
