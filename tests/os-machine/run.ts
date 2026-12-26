// The OS machine (src/soc/osMachine, v4 C1), headless: C programs built with the bundled clang for target t-m
// (toolchain/rv32i/build.json) boot on it and are checked by their console output and exit code:
//   hello.c      a greeting on the UART, a line typed back
//   timer.c      tests/rv32i-c's timer / software interrupt sample, on the instruction timebase and on a real-time one
//   wfi.c        WFI between timer interrupts: the runner sleeps (skips MTIME) instead of spinning
//   uartirq.c    the UART's receive line through the PLIC as a machine external interrupt, typed at while in WFI
//   Mini RTOS    the sample (src/rv32iProgram/samples/miniRtos.ts) typed at over the UART
//   speed.c      a CPU-bound mix: its output against Rv32imCore on the reference bus, and the machine's MIPS
// plus the bus (fast RAM / ROM path, the device table, faults), the runner (slices, pause, step, the gate) and the
// GDB stub on the machine (breakpoint, CSR read, continue to the end). Prints SKIP for the C parts without clang.
import { spawnSync } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { tmpdir } from 'node:os';
import { isAbsolute, join, resolve } from 'node:path';
import { BYTE_ACCESS, READ_TRANSACTION, SocBusError, SocTransaction, WORD_ACCESS, WRITE_TRANSACTION } from '../../src/soc/bus/transaction';
import { EM_RISCV, readElf } from '../../src/soc/elf/reader';
import { programFromElf, type ProgramImage } from '../../src/soc/program';
import { Rv32imCore } from '../../src/soc/rv32im/cpu';
import { OsMachine } from '../../src/soc/osMachine/machine';
import { PROFILE_V } from '../../src/soc/osMachine/profileV';
import { OsRunner, type OsRunnerHost } from '../../src/soc/osMachine/runner';
import { osMachineGdbTarget } from '../../src/soc/osMachine/gdbTarget';
import { GdbStub } from '../../src/gdb/stub';
import { framePacket, fromBytes, le32OfHex, toBytes } from '../../src/gdb/packet';
import { MINI_RTOS_C } from '../../src/rv32iProgram/samples/miniRtos';
import { RV32I_RAM_BASE } from '../../src/presets/rv32i/memoryMap';
import { RV32I_RAM_BYTES, RV32I_ROM_BYTES } from '../rv32i/refBus';
import { TaskBus } from '../rv32i-c/taskBus';

const root = resolve(process.argv[2] ?? '.');
const programs = join(root, 'tests', 'os-machine', 'programs');
const toolchain = join(root, 'toolchain', 'rv32i');

let failed = 0;
let passed = 0;
function check(name: string, ok: boolean, detail = ''): void {
  if (ok) passed++;
  else failed++;
  console.log(`${ok ? 'ok  ' : 'FAIL'} ${name}${!ok && detail ? `\n     ${detail.replace(/\n/g, '\n     ')}` : ''}`);
}
const text = (bytes: readonly number[]) => String.fromCharCode(...bytes);
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
const hrNow = () => Number(process.hrtime.bigint()) / 1e6;

// ---------------------------------------------------------------- helpers

/** A host whose clock is the runner's instructions at `mips` plus the time it slept: deterministic runs */
class FakeHost implements OsRunnerHost {
  private t = 0;
  private queue: { at: number; fn: () => void; dead: boolean }[] = [];
  runner: OsRunner | null = null;
  slept = 0;
  constructor(readonly mips: number) {}
  now = (): number => this.t + (this.runner?.executed ?? 0) / (this.mips * 1000);
  schedule = (fn: () => void, ms: number): (() => void) => {
    const e = { at: this.now() + ms, fn, dead: false };
    this.queue.push(e);
    return () => {
      e.dead = true;
    };
  };
  /** Runs scheduled work until `until` holds or nothing is left; false when it ran out of steps */
  drain(until: () => boolean, steps = 200000): boolean {
    for (let i = 0; i < steps; i++) {
      if (until()) return true;
      this.queue = this.queue.filter((e) => !e.dead);
      if (this.queue.length === 0) return until();
      this.queue.sort((a, b) => a.at - b.at);
      const e = this.queue.shift()!;
      const wait = e.at - this.now();
      if (wait > 0) {
        this.t += wait;
        this.slept += wait;
      }
      e.fn();
    }
    return until();
  }
}

function machineWith(image: ProgramImage, timebaseHz = 0): { m: OsMachine; out: number[] } {
  const m = new OsMachine({ timebaseHz });
  const out: number[] = [];
  m.onOutput = (b) => out.push(b);
  const r = m.load(image);
  if (!r.ok) throw new Error(`load failed at 0x${r.address.toString(16)} (${r.reason})`);
  return { m, out };
}

/** Runs the machine directly (no runner) until `until` holds, it stops, or `max` instructions */
function runUntil(m: OsMachine, until: () => boolean, max = 50_000_000): number {
  if (m.core.runState !== 'running') m.core.toggleRun();
  let n = 0;
  while (!until() && n < max) {
    m.updateIrqs();
    const r = m.run(10000);
    n += r.executed;
    if (r.reason === 'halt' || r.reason === 'breakpoint') break;
  }
  return n;
}

// ---------------------------------------------------------------- 1. the bus, without a program

{
  const m = new OsMachine({ romBytes: 5000, ramBytes: 100 });
  check('sizes: rounded up to 4 KB, at least one page', m.rom!.size === 8192 && m.ram.size === 4096, `${m.rom!.size} ${m.ram.size}`);
  const big = new OsMachine({ romBytes: 1 << 30, ramBytes: 1 << 30 });
  check('sizes: clamped to the profile (1 MB ROM, 64 MB RAM)', big.rom!.size === 1 << 20 && big.ram.size === 64 << 20, `${big.rom!.size} ${big.ram.size}`);
  const tx = (type: number, address: number, data = 0, access: 1 | 2 | 3 = WORD_ACCESS, hidden = false) => {
    const t = new SocTransaction(type, address, data, access, 'test');
    t.hidden = hidden;
    m.transact(t);
    return t;
  };
  tx(WRITE_TRANSACTION, 0x10000010, 0x11223344);
  check('RAM: a word, its bytes and halves', tx(READ_TRANSACTION, 0x10000010).readData === 0x11223344 && tx(READ_TRANSACTION, 0x10000011, 0, BYTE_ACCESS).readData === 0x33 && tx(READ_TRANSACTION, 0x10000012, 0, 2).readData === 0x1122);
  check('ROM: the program cannot store to it', tx(WRITE_TRANSACTION, 0x100, 1).error === SocBusError.readOnlyAccess);
  check('ROM: the loader / debugger can', tx(WRITE_TRANSACTION, 0x100, 0xabcd, WORD_ACCESS, true).error === SocBusError.none && tx(READ_TRANSACTION, 0x100).readData === 0xabcd);
  check('unmapped: a bus error', tx(READ_TRANSACTION, 0x20000000).error === SocBusError.noResponse && tx(READ_TRANSACTION, 0x10001000).error === SocBusError.noResponse);
  check('MMIO: free registers and empty slots read 0', tx(READ_TRANSACTION, 0xf0000040).readData === 0 && tx(READ_TRANSACTION, 0xf0001400).readData === 0);
  tx(WRITE_TRANSACTION, 0xf0000028, 1234);
  check('timer: MTIMECMP low at +28 (the lds-t layout)', m.timer.readRegister(8) === 1234);
  m.type([65]);
  check('UART: STATUS RXAV | TXRDY with a byte waiting, a hidden DATA load does not take it', tx(READ_TRANSACTION, 0xf0001004).readData === 3 && tx(READ_TRANSACTION, 0xf0001000, 0, WORD_ACCESS, true).readData === 0 && m.inputPending() === 1);
  check('UART: DATA takes it', tx(READ_TRANSACTION, 0xf0001000).readData === 65 && tx(READ_TRANSACTION, 0xf0001004).readData === 2);
  const said: number[] = [];
  m.onOutput = (b) => said.push(b);
  tx(WRITE_TRANSACTION, 0xf0001000, 0x41);
  tx(WRITE_TRANSACTION, 0xf0000004, 0x42);
  check('console: UART DATA and TTY both reach it', text(said) === 'AB');
  tx(WRITE_TRANSACTION, 0xf0000000, 0xcafe);
  tx(WRITE_TRANSACTION, 0xf0000010, 7);
  check('OUT and EXIT', m.out === 0xcafe && m.exitCode === 7);
}

// ---------------------------------------------------------------- the C programs

interface CompilerModule {
  readBuild(dir: string): unknown;
  buildArgs(build: unknown, o: { toolchainDir: string; sources: string[]; optimization?: string; output: string; target?: string }): string[];
  findClang(o: { settings?: { toolPaths?: { clang?: string } } }): { exe: string | null } | null;
}
const cc = createRequire(join(root, 'package.json'))(join(root, 'electron', 'rv32iCompiler.cjs')) as CompilerModule;
const build = cc.readBuild(toolchain);
const env = process.env.LDS_CLANG;
const clang = cc.findClang({ settings: env ? { toolPaths: { clang: resolve(env) } } : {} })?.exe ?? null;
const dir = mkdtempSync(join(tmpdir(), 'lds-os-machine-'));

function compile(file: string, extra: string[] = [], target = 't-m'): ProgramImage {
  const out = join(dir, `${file.replace(/\W/g, '_')}-${target}.elf`);
  const source = isAbsolute(file) ? file : join(programs, file);
  const args = [...cc.buildArgs(build, { toolchainDir: toolchain, sources: [source], optimization: '-O2', output: out, target }), ...extra];
  const r = spawnSync(clang!, args, { encoding: 'utf8' });
  const log = `${r.stdout ?? ''}${r.stderr ?? ''}`.trim();
  if (r.status !== 0) throw new Error(`compile ${file} failed:\n${log}`);
  if (log) throw new Error(`compile ${file}: warnings:\n${log}`);
  return programFromElf(readElf(new Uint8Array(readFileSync(out)), { machine: EM_RISCV, littleEndian: true }));
}

/** A program for profile V: toolchain/rv32i's crt0-v.S and lds-v.ld (RAM at 0x8000_0000, exit through the finisher) */
function compileV(file: string, extra: string[] = []): ProgramImage {
  const pv = join(root, 'tests', 'profile-v');
  const out = join(dir, `${file.replace(/\W/g, '_')}-v.elf`);
  const common = (build as { common: string[] }).common;
  const args = [...common, '-march=rv32im_zicsr_zifencei', '-mno-relax', '-O2', ...extra, '-T', join(toolchain, 'lds-v.ld'), join(toolchain, 'crt0-v.S'), join(programs, file), '-o', out];
  const r = spawnSync(clang!, args, { encoding: 'utf8' });
  const log = `${r.stdout ?? ''}${r.stderr ?? ''}`.trim();
  if (r.status !== 0) throw new Error(`compile ${file} failed:\n${log}`);
  if (log) throw new Error(`compile ${file}: warnings:\n${log}`);
  return programFromElf(readElf(new Uint8Array(readFileSync(out)), { machine: EM_RISCV, littleEndian: true }));
}

function machineV(image: ProgramImage, timebaseHz = 0): { m: OsMachine; out: number[] } {
  const m = new OsMachine({ profile: PROFILE_V, ramBytes: 1 << 20, timebaseHz });
  const out: number[] = [];
  m.onOutput = (b) => out.push(b);
  const r = m.load(image);
  if (!r.ok) throw new Error(`load failed at 0x${r.address.toString(16)} (${r.reason})`);
  return { m, out };
}

async function profileV(): Promise<void> {
  // tests/profile-v's own program: 16550 set-up, RX interrupts through the PLIC (source 10), the finisher
  {
    const pv = join(root, 'tests', 'profile-v');
    const out = join(dir, 'uart-v.elf');
    const common = (build as { common: string[] }).common;
    const r = spawnSync(clang!, [...common, '-march=rv32im_zicsr_zifencei', '-mno-relax', '-O2', '-T', join(toolchain, 'lds-v.ld'), join(toolchain, 'crt0-v.S'), join(pv, 'uart.c'), '-o', out], { encoding: 'utf8' });
    if (r.status !== 0) throw new Error(r.stderr);
    const image = programFromElf(readElf(new Uint8Array(readFileSync(out)), { machine: EM_RISCV, littleEndian: true }));
    const { m, out: said } = machineV(image);
    check('profile V: no ROM, RAM at 0x8000_0000, the program starts at its entry', m.rom === null && m.ram.base === 0x80000000 && m.core.pc === image.entry);
    runUntil(m, () => text(said).endsWith('ready\n'), 5_000_000);
    check('profile V: tests/profile-v/uart.c greets through the 16550', text(said) === 'hello from profile V\nready\n', JSON.stringify(text(said)));
    m.type([...toBytes('xyz')]);
    runUntil(m, () => m.exitCode !== null, 5_000_000);
    check('profile V: typed bytes reach it through the RX interrupt; the finisher ends it with code 0', text(said).endsWith('got: xyz\n') && m.exitCode === 0, `${JSON.stringify(text(said))} exit ${m.exitCode}`);
  }
  // the CLINT timer, both timebases
  const timer = compileV('timer_v.c');
  const want = 'tick 1\ntick 2\ntick 3\ntick 4\ntick 5\n';
  {
    const { m, out } = machineV(timer);
    const n = runUntil(m, () => m.exitCode !== null, 5_000_000);
    check('profile V: five CLINT timer interrupts (instruction timebase), WFI between them', text(out) === want && m.exitCode === 0 && n < 20_000, `${JSON.stringify(text(out))} exit ${m.exitCode} after ${n}`);
  }
  {
    const { m, out } = machineV(timer, 10_000_000);
    const host = new FakeHost(20);
    const runner = new OsRunner(m, host);
    host.runner = runner;
    runner.start();
    host.drain(() => runner.status === 'stopped');
    // five periods of 1000 ticks at 10 MHz: 0.5 ms, most of it asleep
    check('profile V: on a 10 MHz real-time timebase the runner sleeps through WFI and the timer wakes it', text(out) === want && m.exitCode === 0 && runner.status === 'stopped' && host.slept > 0.3, `${JSON.stringify(text(out))} exit ${m.exitCode} ${runner.status} slept ${host.slept} ms`);
    runner.dispose();
  }
  // the finisher: reboot, then an exit code; input typed ahead waits in the machine
  {
    const { m, out } = machineV(compileV('reboot_v.c'));
    runUntil(m, () => text(out) === 'boot\n', 1_000_000);
    m.type([...toBytes('r')]);
    runUntil(m, () => text(out) === 'boot\nboot\n', 1_000_000);
    check('profile V: the finisher\'s reset reboots the machine and it runs on', text(out) === 'boot\nboot\n' && m.exitCode === null && m.core.runState === 'running', `${JSON.stringify(text(out))} ${m.core.runState}`);
    m.type([...toBytes('A')]);
    runUntil(m, () => m.exitCode !== null, 1_000_000);
    check('profile V: the finisher\'s fail gives the exit code', m.exitCode === 65, `exit ${m.exitCode}`);
  }
}

async function cPrograms(): Promise<void> {
  // ---- hello on the UART
  {
    const { m, out } = machineWith(compile('hello.c'));
    runUntil(m, () => text(out).endsWith('name? '));
    // the program polls the UART for a while: the speed of a loop of device loads
    const t0 = hrNow();
    const n = runUntil(m, () => false, 5_000_000);
    console.log(`     hello.c polling the UART: ${(n / (hrNow() - t0) / 1000).toFixed(1)} MIPS`);
    m.type([...toBytes('Ada\r')]);
    runUntil(m, () => m.exitCode !== null);
    check('hello.c: the greeting, the line typed back, EXIT', text(out) === 'Hello from the OS machine!\nname? Ada\nhi Ada (3)\n' && m.exitCode === 3, JSON.stringify(text(out)) + ` exit ${m.exitCode}`);
  }

  // ---- timer.c (tests/rv32i-c) on the instruction timebase, then on a real-time 1 MHz one
  const timer = compile(join(root, 'tests', 'rv32i-c', 'programs', 'timer.c'));
  const timerWant = 'ticks 3 soft 1 other 0\ntime ok, late ok\ntime csr ok\n';
  {
    const { m, out } = machineWith(timer);
    runUntil(m, () => m.exitCode !== null);
    check('timer.c: instruction timebase', text(out) === timerWant && m.exitCode === 0, JSON.stringify(text(out)) + ` exit ${m.exitCode} ${JSON.stringify(m.core.halt)}`);
  }
  {
    const { m, out } = machineWith(timer, 1_000_000);
    const host = new FakeHost(20); // the machine at 20 MIPS: 20 instructions a tick
    const runner = new OsRunner(m, host);
    host.runner = runner;
    runner.start();
    host.drain(() => runner.status === 'stopped');
    const mtime = m.timer.mtime;
    check('timer.c: real-time timebase at 1 MHz (a clock at 20 MIPS)', text(out) === timerWant && m.exitCode === 0 && Math.abs(mtime - runner.executed / 20) < 2000, JSON.stringify(text(out)) + ` exit ${m.exitCode} mtime ${mtime} executed ${runner.executed}`);
  }

  // ---- wfi.c: the runner sleeps instead of spinning
  const wfi = compile('wfi.c');
  {
    const { m, out } = machineWith(wfi);
    const host = new FakeHost(20);
    const runner = new OsRunner(m, host);
    host.runner = runner;
    runner.start();
    host.drain(() => runner.status === 'stopped');
    check('wfi.c: instruction timebase, MTIME skips to each deadline', text(out) === 'ticks 10 mtime far\n' && runner.executed < 20000 && m.timer.mtime >= 1_000_000, `${JSON.stringify(text(out))} executed ${runner.executed} mtime ${m.timer.mtime}`);
  }
  {
    const { m, out } = machineWith(wfi, 1_000_000);
    const host = new FakeHost(20);
    const runner = new OsRunner(m, host);
    host.runner = runner;
    let waits = 0;
    runner.onChange = () => {
      if (runner.status === 'waiting') waits++;
    };
    runner.start();
    host.drain(() => runner.status === 'stopped');
    check('wfi.c: real-time timebase, the runner waits (about 1 s asleep)', text(out) === 'ticks 10 mtime far\n' && waits >= 10 && host.slept > 900 && runner.executed < 50000, `${JSON.stringify(text(out))} waits ${waits} slept ${host.slept.toFixed(0)} ms executed ${runner.executed}`);
  }

  // ---- uartirq.c: typed while asleep in WFI, taken in the PLIC interrupt
  {
    const { m, out } = machineWith(compile('uartirq.c'));
    const host = new FakeHost(20);
    const runner = new OsRunner(m, host);
    host.runner = runner;
    runner.start();
    host.drain(() => text(out) === 'ready\n' && runner.status === 'waiting');
    const asleep = runner.status === 'waiting';
    runner.type([...toBytes('abcq')]);
    host.drain(() => runner.status === 'stopped');
    check('uartirq.c: asleep in WFI, woken by the typed bytes through the PLIC', asleep && text(out) === 'ready\ngot abcq irqs ok\n' && m.exitCode === 0, `asleep ${asleep} ${JSON.stringify(text(out))} exit ${m.exitCode}`);
  }

  // ---- the Mini RTOS sample, typed at
  {
    const source = join(dir, 'miniRtos.c');
    writeFileSync(source, MINI_RTOS_C);
    const { m, out } = machineWith(compile(source));
    const PROMPT = '\n> ';
    const say = (line: string): string => {
      const before = out.length;
      m.type([...toBytes(line + '\r')]);
      runUntil(m, () => m.inputPending() === 0 && out.length > before && text(out).endsWith(PROMPT), 20_000_000);
      return text(out.slice(before));
    };
    runUntil(m, () => text(out).endsWith(PROMPT), 20_000_000);
    check('Mini RTOS: the greeting', text(out) === "Mini RTOS: 5 tasks. Type 'help'." + PROMPT, JSON.stringify(text(out)));
    runUntil(m, () => false, 10000 * 2); // two seconds of LDS_TASK_HZ cycles
    const help = say('help');
    check('Mini RTOS: help', help.startsWith('help\nps        the tasks\n') && help.endsWith('primes    the primes found\n> '), JSON.stringify(help));
    const echo = say('echo hello  world');
    check('Mini RTOS: echo', echo === 'echo hello  world\nhello  world\n> ', JSON.stringify(echo));
    const ps = say('ps');
    const rows = ps.split('\n').slice(2, -1);
    check('Mini RTOS: ps lists the six tasks', ps.startsWith('ps\nID NAME    STATE STACK     CPU\n') && rows.length === 6 && /shell/.test(rows[1]) && /primes/.test(rows[5]), JSON.stringify(ps));
    const kill = say('kill 2');
    const ps2 = say('ps');
    check('Mini RTOS: kill 2, then ps without the counter', kill === 'kill 2\nkilled 2 (count)\n> ' && !ps2.includes('count') && ps2.split('\n').length === 8, JSON.stringify(kill + ps2));
    const up = say('uptime');
    check('Mini RTOS: uptime from CYCLES (= MTIME)', /^uptime\nup \d+\.\d s \(\d+ cycles at 10000 Hz\)\n\d+ task switches\n> $/.test(up), JSON.stringify(up));
  }

  // ---- speed.c: the same output as Rv32imCore on the reference bus, then the machine's speed
  {
    const image = compile('speed.c');
    const ref = (() => {
      const rom = new Uint8Array(RV32I_ROM_BYTES);
      const ram = new Uint8Array(RV32I_RAM_BYTES);
      for (const ch of image.chunks) {
        if (ch.address >>> 28 === RV32I_RAM_BASE >>> 28) ram.set(ch.data, ch.address - RV32I_RAM_BASE);
        else rom.set(ch.data, ch.address);
      }
      const bus = new TaskBus(rom, ram);
      const core = new Rv32imCore(bus);
      core.reset(image.entry);
      core.toggleRun();
      const t0 = hrNow();
      let n = 0;
      while (!bus.exited && core.runState === 'running' && n < 400_000_000) n += core.run(100000).executed;
      return { tty: String.fromCharCode(...bus.tty), n, ms: hrNow() - t0 };
    })();
    const runs: number[] = [];
    let same = true;
    let executed = 0;
    for (let rep = 0; rep < 3; rep++) {
      const { m, out } = machineWith(image);
      m.core.toggleRun();
      const t0 = hrNow();
      let n = 0;
      while (m.exitCode === null && m.core.runState === 'running') n += m.run(100000).executed;
      const ms = hrNow() - t0;
      runs.push(n / ms / 1000);
      executed = n;
      same &&= text(out) === ref.tty && m.exitCode === 0;
    }
    check('speed.c: the output of Rv32imCore on the reference bus', same && ref.tty.startsWith('sum '), `ref ${JSON.stringify(ref.tty)}`);
    const best = Math.max(...runs);
    console.log(`     speed.c: ${executed} instructions; OS machine ${runs.map((r) => r.toFixed(1)).join(' / ')} MIPS (best ${best.toFixed(1)}), Rv32imCore on the reference bus ${(ref.n / ref.ms / 1000).toFixed(1)} MIPS`);
    check('speed: at least 8 MIPS headless (aim 20+)', best >= 8, `${best.toFixed(1)} MIPS`);

    // the runner's slices: the speed readout, and how much of the time the run took at duty 0.7
    const { m } = machineWith(compile('speed.c', ['-DROUNDS=400']));
    const real: OsRunnerHost = {
      now: hrNow,
      schedule: (fn, ms) => {
        const id = setTimeout(fn, ms);
        return () => clearTimeout(id);
      },
    };
    const duty = Number(process.env.OS_DUTY ?? 0.8);
    const runner = new OsRunner(m, real, { sliceMs: 15, duty });
    runner.start();
    await sleep(1500);
    const mips = runner.mips;
    runner.pause();
    console.log(`     runner (slices of 15 ms, duty ${duty}): ${mips.toFixed(1)} MIPS shown`);
    check('runner: a speed readout while running, 0 when paused', mips > 1 && runner.mips === 0 && runner.status === 'paused', `${mips}`);
  }

  // ---- the runner's controls and the GDB stub on the machine
  {
    const image = compile(join(root, 'tests', 'rv32i-c', 'programs', 'timer.c'));
    // the handler's second instruction: an interrupt enters the handler and runs its first instruction in one tick
    // (LDS-M profile §5), so a check before each instruction never sees the pc at the entry
    const handler = (image.symbols.find((s) => s.name === 'lds_trap_handler')!.address + 4) >>> 0;
    const { m, out } = machineWith(image);
    const host = new FakeHost(20);
    const runner = new OsRunner(m, host);
    host.runner = runner;
    runner.step();
    runner.step();
    check('runner: step runs one instruction at a time while paused', runner.executed === 2 && m.core.pc === (image.entry + 8) >>> 0 && runner.status === 'paused', `pc 0x${m.core.pc.toString(16)}`);
    let hits = 0;
    runner.gate = () => m.core.pc === handler && ++hits > 0;
    runner.start();
    host.drain(() => runner.status !== 'running');
    check('runner: the gate stops before the instruction', runner.status === 'paused' && m.core.pc === handler && hits === 1, `${runner.status} pc 0x${m.core.pc.toString(16)}`);
    runner.gate = null;
    out.length = 0;
    runner.reset();
    check('runner: reset goes back to the entry, paused', m.core.pc === image.entry && runner.executed === 0 && runner.status === 'paused' && out.length === 0);

    // GDB: a real-time host (the stub polls the free run)
    const real: OsRunnerHost = {
      now: hrNow,
      schedule: (fn, ms) => {
        const id = setTimeout(fn, ms);
        return () => clearTimeout(id);
      },
    };
    const live = new OsRunner(m, real);
    let rx = '';
    const stub = new GdbStub(osMachineGdbTarget(live), { send: (b) => (rx += fromBytes(b)) });
    const packet = async (data: string, ms = 5000): Promise<string> => {
      rx = '';
      stub.receive(toBytes(framePacket(data)));
      const until = hrNow() + ms;
      for (;;) {
        const s = rx.replace(/^[+-]+/, '');
        const end = s.indexOf('#');
        if (s.startsWith('$') && end > 0 && s.length >= end + 3) {
          stub.receive(toBytes('+'));
          return s.slice(1, end);
        }
        if (hrNow() > until) return `(no reply to ${data})`;
        await sleep(2);
      }
    };
    await packet('QStartNoAckMode');
    const z = await packet(`Z0,${handler.toString(16)},4`);
    const stop = await packet('c');
    const pcHex = /20:([0-9a-f]{8});/.exec(stop)?.[1];
    const pc = pcHex ? le32OfHex(pcHex) : null;
    const mcause = await packet(`p${(65 + 0x342).toString(16)}`);
    check('gdb: a breakpoint in the trap handler, continue stops there; mcause is the timer interrupt', z === 'OK' && /^T05/.test(stop) && stop.includes('swbreak') && pc === handler && le32OfHex(mcause) === 0x80000007, `${z} ${stop} mcause ${mcause}`);
    await packet(`z0,${handler.toString(16)},4`);
    const end = await packet('c');
    check('gdb: continue to the end: exit code 0, the program ran on the machine', end === 'W00' && text(out) === timerWant, `${end} ${JSON.stringify(text(out))}`);
    stub.close();
    live.dispose();
  }
}

try {
  if (!clang) console.log('SKIP the C programs: no clang found (install LLVM, put it on PATH, or set LDS_CLANG)');
  else {
    await cPrograms();
    await profileV();
  }
} catch (e) {
  failed++;
  console.log(`FAIL ${e instanceof Error ? (e.stack ?? e.message) : String(e)}`);
} finally {
  rmSync(dir, { recursive: true, force: true });
}
console.log(failed ? `${failed} failed, ${passed} passed` : `all ${passed} passed`);
process.exitCode = failed ? 1 : 0;
