// Zephyr on the OS machine in profile V (v4 phase D, track D3), headless. The ELFs in tests/zephyr/elf are Zephyr
// samples built for the lds_v board (zephyr/boards/lds/lds_v, rebuilt by tests/zephyr/build.sh):
//   hello_world       the boot banner and the greeting
//   synchronization   two threads taking turns through semaphores, 500 ms sleeps on the machine timer
//   philosophers      six threads of mixed priorities, mutexes and sleeps
//   shell             the shell sample on the 16550 (interrupt driven, PLIC source 10): help, kernel version,
//                     kernel uptime typed into the UART
//   atomics           zephyr/samples/atomics: four time-sliced threads counting through atomic_inc (AMOADD.W), an
//                     atomic_cas loop (LR.W / SC.W) and a k_spinlock; the board has the A extension
//   gpio_irq          zephyr/samples/gpio_irq: the sifive,gpio0 driver on the part's pins, pin 0 (PLIC source 32) on a
//                     rising edge and pin 31 (source 63) on both, pin 8 an output the pin-0 callback toggles; the
//                     board's MAX_IRQ_PER_AGGREGATOR 64 / NUM_IRQS 76 make sources 32..63 usable
// plus the board's devicetree against src/soc/profileV's map and the ELFs' headers (RV32 without C, linked at
// 0x8000_0000, built with A). Most runs use the instruction timebase (deterministic; WFI skips MTIME to the deadline
// as the runner does for a short sleep); one runs on the 10 MHz real-time timebase through OsRunner, and two through
// OsRunner on the instruction timebase, where an idle Zephyr (its longest timeout armed) sleeps on the host's clock
// at 10 MHz instead of jumping days ahead. Prints the instructions to boot and the MIPS.
//
// Then the lds_t board (zephyr/boards/lds/lds_t, the RV32I template's profile-T map; ELFs in tests/zephyr/elf/lds_t):
// its devicetree against src/soc/osMachine/profileT and the template's memory map, the ELFs' headers (RV32I without
// M, A or C, linked at 0 in the ROM) and the CSRs they use, and hello_world, synchronization and philosophers on the
// OS machine in profile T (the fast core, whose ROM reads as data as the template's ROM data port does). The
// template circuit itself runs hello_world in template.ts (run.mjs runs both).
import { readFileSync } from 'node:fs';
import { BYTE_ACCESS, READ_TRANSACTION, SocTransaction, WORD_ACCESS } from '../../src/soc/bus/transaction';
import { join, resolve } from 'node:path';
import { EM_RISCV, readElf } from '../../src/soc/elf/reader';
import { programFromElf, type ProgramImage } from '../../src/soc/program';
import { OsMachine } from '../../src/soc/osMachine/machine';
import { PROFILE_V } from '../../src/soc/osMachine/profileV';
import { PROFILE_T } from '../../src/soc/osMachine/profileT';
import { RV32I_ROM_PORT_PRESET_ROM_KB } from '../../src/presets/rv32i/romPortPresets';
import type { OsProfile } from '../../src/soc/osMachine/device';
import { LDS_T_TIMER_BASE } from '../../src/soc/rv32im/clint';
import { RV32I_EXPANSION, RV32I_RAM_BASE, RV32I_UART } from '../../src/presets/rv32i/memoryMap';
import { IDLE_SKIP_MS, OsRunner, type OsRunnerHost } from '../../src/soc/osMachine/runner';
import { LDS_GPIO_BASE, LDS_GPIO_IRQ_BASE, LDS_PLIC_SOURCES, SIFIVE_GPIO_PINS } from '../../src/soc/sifiveGpio';
import { buildProfileV, PROFILE_V_RAM_BASE, PROFILE_V_TIMEBASE_HZ, PROFILE_V_UART_IRQ } from '../../src/soc/profileV/devices';

const root = resolve(process.argv[2] ?? '.');
const here = join(root, 'tests', 'zephyr');
const boardDir = join(root, 'zephyr', 'boards', 'lds', 'lds_v');

let failed = 0;
let passed = 0;
function check(name: string, ok: boolean, detail = ''): void {
  if (ok) passed++;
  else failed++;
  console.log(`${ok ? 'ok  ' : 'FAIL'} ${name}${!ok && detail ? `\n     ${detail.replace(/\n/g, '\n     ')}` : ''}`);
}
const bytes = (s: string) => Array.from(s, (c) => c.charCodeAt(0));
const ESC = String.fromCharCode(27);
const VT100 = new RegExp(`${ESC}\\[[0-9;?]*[A-Za-z]`, 'g');
/** The shell's prompt at the end of the output (its colour reset after it) */
const PROMPT_END = new RegExp(`uart:~\\$ (${ESC}\\[m)?$`);
// The 16550 of profile V sends at its baud rate (86.8 us a character at 115200): the checks wait for whole lines
// (the text up to the last newline) and for the prompt's colour reset, not for the first bytes of what they look for.
/** Console text without VT100 escapes and CRs */
const plain = (s: string) => s.replace(VT100, '').replace(/\r/g, '');
const zephyrVersion = readFileSync(join(here, 'elf', 'ZEPHYR_VERSION'), 'utf8').trim().replace(/^v/, '');
const banner = `*** Booting Zephyr OS build v${zephyrVersion} ***`;

/** Instructions and wall time of the runs (the MIPS readout) */
let totalExecuted = 0;
let totalMs = 0;

function elf(name: string): { image: ProgramImage; flags: number; entry: number; amos: number } {
  const raw = elfBytes(name);
  const e = readElf(raw, { machine: EM_RISCV, littleEndian: true });
  const flags = new DataView(raw.buffer, raw.byteOffset).getUint32(36, true);
  const image = programFromElf(e);
  // A-extension words in the image (opcode AMO, funct3 2: LR.W, SC.W, AMO*.W)
  let amos = 0;
  for (const c of image.chunks) {
    const v = new DataView(c.data.buffer, c.data.byteOffset, c.data.length);
    for (let o = 0; o + 4 <= c.data.length; o += 4) if ((v.getUint32(o, true) & 0x707f) === 0x202f) amos++;
  }
  return { image, flags, entry: e.entry, amos };
}

const elfBytes = (name: string) => new Uint8Array(readFileSync(join(here, 'elf', `${name}.elf`)));

interface Zephyr {
  m: OsMachine;
  /** Everything the program sent */
  out: () => string;
  /** Instructions executed */
  executed: number;
}

function boot(name: string, timebaseHz = 0, profile: OsProfile = PROFILE_V, romBytes?: number): Zephyr {
  const m = new OsMachine({ profile, timebaseHz, romBytes });
  const chunks: number[] = [];
  m.onOutput = (b) => chunks.push(b);
  const r = m.load(elf(name).image);
  if (!r.ok) throw new Error(`${name}: load failed at 0x${r.address.toString(16)} (${r.reason})`);
  return { m, out: () => String.fromCharCode(...chunks), executed: 0 };
}

/** A host clock: the runner's instructions at `mips` plus the time it slept (tests/os-machine's FakeHost) */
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
  drain(until: () => boolean, steps = 500000): boolean {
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

/**
 * A deadline this far ahead (1e12 ticks, about 28 hours at 10 MHz) is an idle Zephyr: with nothing to wait for it
 * programs its longest timeout (2^31 ticks of 1 ms, about 25 days). OsRunner on the instruction timebase skips even
 * that; the test stops there, so that the shell's uptime stays readable.
 */
const IDLE_TICKS = 1e12;

/**
 * Runs on the instruction timebase until `until` holds, the core stops, the machine is idle with nothing to wait for,
 * or `max` instructions. WFI skips MTIME to the timer's deadline, as OsRunner does. Returns why it ended.
 */
function drive(z: Zephyr, until: () => boolean, max = 200_000_000): 'until' | 'idle' | 'stopped' | 'limit' {
  const m = z.m;
  if (m.core.runState !== 'running') m.core.toggleRun();
  const t0 = performance.now();
  let n = 0;
  try {
    while (n < max) {
      if (until()) return 'until';
      const r = m.run(20000);
      n += r.executed;
      if (r.reason === 'wfi-idle') {
        const d = m.timerDeadline;
        if (d === null || d - m.timer.mtime > IDLE_TICKS) return until() ? 'until' : 'idle';
        if (d > m.timer.mtime) m.timer.setTime(d);
      } else if (r.reason !== 'limit') return 'stopped';
    }
    return 'limit';
  } finally {
    z.executed += n;
    totalExecuted += n;
    totalMs += performance.now() - t0;
  }
}

/** Types `line` and a CR, runs until the shell's prompt is back after it; the text it printed (escapes removed) */
function command(z: Zephyr, line: string): string {
  const from = z.out().length;
  z.m.type(bytes(`${line}\r`));
  drive(z, () => PROMPT_END.test(z.out().slice(from)) && z.out().slice(from).includes('\n'), 50_000_000);
  return plain(z.out().slice(from));
}

// ---------------------------------------------------------------- the board against the machine

{
  const dts = readFileSync(join(boardDir, 'lds_v.dts'), 'utf8');
  const v = buildProfileV('check', { ram: false });
  const regOf = (label: string) => {
    const m = new RegExp(`${label}:[^{]*\\{[^}]*?reg = <(0x[0-9a-f]+) (0x[0-9a-f]+)`, 'i').exec(dts);
    return m ? [Number(m[1]), Number(m[2])] : null;
  };
  const dev = (kind: string) => v.devices.find((d) => d.kind === kind)!;
  for (const [label, kind] of [['test', 'finisher'], ['clint', 'clint'], ['plic', 'plic'], ['uart0', 'uart']] as const) {
    const reg = regOf(label);
    check(`board: ${label} at the profile-V ${kind}'s address`, reg !== null && reg[0] === dev(kind).base && reg[1] <= dev(kind).size, `dts ${reg?.map((x) => x.toString(16))} machine ${dev(kind).base.toString(16)} + ${dev(kind).size.toString(16)}`);
  }
  check('board: RAM at 0x8000_0000, the machine\'s 16 MB default', /memory@80000000[^}]*reg = <0x80000000 DT_SIZE_M\(16\)>/.test(dts) && PROFILE_V.ram.base === PROFILE_V_RAM_BASE && PROFILE_V.ram.defaultBytes === 16 << 20);
  // riscv,ndev: every source of the machine's PLIC (63: the GPIO port's pins are 32..63)
  const ndev = Number(/riscv,ndev = <(\d+)>/.exec(dts)?.[1] ?? NaN);
  check('board: the UART on PLIC source 10, riscv,ndev = the PLIC\'s sources', new RegExp(`interrupts = <${PROFILE_V_UART_IRQ} 1>`).test(dts) && ndev === v.config.plicSources, `ndev ${ndev} sources ${v.config.plicSources}`);
  check('board: timebase-frequency 10 MHz (PROFILE_V_TIMEBASE_HZ)', PROFILE_V_TIMEBASE_HZ === 10_000_000 && (dts.match(/timebase-frequency = <DT_FREQ_M\(10\)>/g) ?? []).length === 2);
  check('board: MTIME at +0xBFF8, MTIMECMP at +0x4000', /reg = <0x200bff8 0x8 0x2004000 0x8>/.test(dts));
  const gpioReg = regOf('gpio0');
  const gpioIrqs = [.../gpio0:[^{]*\{[^}]*?interrupts = ([^;]*);/.exec(dts)?.[1].matchAll(/<(\d+) 1>/g) ?? []].map((m) => Number(m[1]));
  check('board: gpio0 (sifive,gpio0) at the profile-V GPIO port, pin n on PLIC source 32 + n for all 32 pins, ngpios 32', gpioReg !== null && gpioReg[0] === dev('gpio').base && gpioReg[0] === LDS_GPIO_BASE && gpioReg[1] === dev('gpio').size && /gpio0:[^{]*\{[^}]*compatible = "sifive,gpio0";[^}]*ngpios = <32>;/.test(dts) && gpioIrqs.length === SIFIVE_GPIO_PINS && gpioIrqs.every((s, n) => s === dev('gpio').irqs?.[n] && s === LDS_GPIO_IRQ_BASE + n), `reg ${gpioReg?.map((x) => x.toString(16))} irqs ${gpioIrqs.join(',')}`);
  // Zephyr's PLIC driver takes local IRQs below MIN(riscv,ndev + 1, MAX_IRQ_PER_AGGREGATOR) (0 reserved); the SoC puts
  // them at ISR table offset 12 (2ND_LVL_ISR_TBL_OFFSET), so NUM_IRQS = 12 + MAX_IRQ_PER_AGGREGATOR
  const kconfig = readFileSync(join(boardDir, 'Kconfig.defconfig'), 'utf8');
  const kdefault = (name: string) => Number(new RegExp(`config ${name}\\s+default (\\d+)`).exec(kconfig)?.[1] ?? NaN);
  const maxIrq = kdefault('MAX_IRQ_PER_AGGREGATOR');
  check('board: MAX_IRQ_PER_AGGREGATOR = riscv,ndev + 1 (64: every source, GPIO 32..63 too), NUM_IRQS = 12 + it (76)', maxIrq === LDS_PLIC_SOURCES + 1 && maxIrq === ndev + 1 && kdefault('NUM_IRQS') === 12 + maxIrq, `max ${maxIrq} num ${kdefault('NUM_IRQS')} ndev ${ndev}`);
  check('board: riscv,isa-extensions i m a zicsr zifencei (no c)', /riscv,isa-extensions = "i", "m", "a", "zicsr", "zifencei";/.test(dts));
  const misa = new OsMachine({ profile: PROFILE_V }).core.csr.read(0x301) >>> 0;
  check('board: the bare profile-V machine is RV32IMA (misa I, M, A; no S, U)', misa === 0x40001101, misa.toString(16));
}

// ---------------------------------------------------------------- the ELFs

for (const name of ['hello_world', 'synchronization', 'philosophers', 'shell', 'atomics', 'gpio_irq']) {
  const { image, flags, entry, amos } = elf(name);
  const end = Math.max(...image.chunks.map((c) => c.address + c.data.length + c.zeroFill));
  const EF_RISCV_RVC = 1;
  check(`${name}.elf: RV32 without C, entry 0x8000_0000, fits in 16 MB of RAM, uses A (${amos} LR / SC / AMO words)`, (flags & EF_RISCV_RVC) === 0 && entry === PROFILE_V_RAM_BASE && end - PROFILE_V_RAM_BASE <= 16 << 20 && amos > 0, `flags ${flags} entry ${entry.toString(16)} end ${end.toString(16)} amos ${amos}`);
}

// ---------------------------------------------------------------- hello_world

{
  const z = boot('hello_world');
  const t0 = performance.now();
  const why = drive(z, () => z.out().includes('Hello World! lds_v/qemu_virt_riscv32\r\n'));
  const ms = performance.now() - t0;
  const n = z.executed;
  check('hello_world: the boot banner and "Hello World! lds_v/qemu_virt_riscv32"', why === 'until' && z.out() === `${banner}\r\nHello World! lds_v/qemu_virt_riscv32\r\n`, JSON.stringify(z.out()));
  console.log(`     boot to "Hello World!" (cold start): ${n} instructions, ${ms.toFixed(1)} ms (${(n / ms / 1000).toFixed(1)} MIPS)`);
  const after = drive(z, () => false, 5_000_000);
  check('hello_world: then the idle thread waits in WFI with no timeout', after === 'idle' && z.m.core.runState === 'running' && z.m.exitCode === null, `${after} ${z.m.core.runState}`);
}

// ---------------------------------------------------------------- synchronization

{
  const z = boot('synchronization');
  const lines = () => plain(z.out()).split('\n').slice(0, -1).filter((l) => l.startsWith('thread_'));
  const stamps: number[] = [];
  let seen = 0;
  drive(z, () => {
    const l = lines().length;
    while (seen < l) {
      stamps.push(z.m.timer.mtime);
      seen++;
    }
    return l >= 8;
  });
  const ls = lines();
  const alternate = ls.slice(0, 8).every((l, i) => l === `thread_${i % 2 ? 'b' : 'a'}: Hello World from cpu 0 on lds_v!`);
  check('synchronization: thread_a and thread_b take turns (8 lines)', z.out().startsWith(banner) && ls.length >= 8 && alternate, JSON.stringify(ls));
  // a turn is k_busy_wait(100 ms), which polls MTIME, then k_msleep(500): 6_000_000 ticks at 10 MHz
  const gaps = stamps.slice(1).map((s, i) => s - stamps[i]);
  check('synchronization: MTIME advances ~600 ms (6 M ticks) between turns', gaps.length >= 7 && gaps.every((g) => g >= 5_990_000 && g <= 6_100_000), JSON.stringify(gaps));
  // only the busy wait costs instructions (1 a tick); the sleeps skip to the timer's deadline
  const share = z.executed / z.m.timer.mtime;
  check('synchronization: only the busy waits cost instructions (~1/6 of MTIME), the sleeps none', share > 0.13 && share < 0.25, `${z.executed} instructions, MTIME ${z.m.timer.mtime}`);
}

// ---------------------------------------------------------------- synchronization on the 10 MHz real-time timebase

{
  const z = boot('synchronization', PROFILE_V_TIMEBASE_HZ);
  const host = new FakeHost(20);
  const runner = new OsRunner(z.m, host);
  host.runner = runner;
  runner.start();
  const t0 = performance.now();
  const lines = () => plain(z.out()).split('\n').slice(0, -1).filter((l) => l.startsWith('thread_')).length;
  host.drain(() => lines() >= 6);
  totalExecuted += runner.executed;
  totalMs += performance.now() - t0;
  // six lines: five turns of 100 ms busy and 500 ms asleep after the first one
  check('synchronization, real time (10 MHz, OsRunner): six turns take ~3 s of the clock, 2.5 s of it asleep', lines() >= 6 && host.now() >= 2950 && host.now() <= 3150 && host.slept > 2400 && host.slept < 2600, `lines ${lines()} clock ${host.now().toFixed(0)} ms slept ${host.slept.toFixed(0)} ms executed ${runner.executed}`);
  runner.dispose();
}

// ---------------------------------------------------------------- philosophers

{
  const z = boot('philosophers');
  const eating = () => {
    const s = plain(z.out());
    return [0, 1, 2, 3, 4, 5].filter((i) => new RegExp(`Philosopher ${i} \\[[PC]:[ -]?\\d\\] +EATING`).test(s)).length;
  };
  const why = drive(z, () => eating() === 6);
  check('philosophers: all six philosophers eat', why === 'until' && z.out().startsWith(banner), `${why} ${eating()} ${JSON.stringify(plain(z.out()).slice(-400))}`);
  check('philosophers: the timer advanced (MTIME > 100 ms)', z.m.timer.mtime > 1_000_000, `mtime ${z.m.timer.mtime}`);
}

// ---------------------------------------------------------------- shell

{
  const z = boot('shell');
  const t0 = performance.now();
  drive(z, () => PROMPT_END.test(z.out()));
  const ms = performance.now() - t0;
  const bootN = z.executed;
  check('shell: the prompt "uart:~$ "', plain(z.out()).endsWith('uart:~$ '), JSON.stringify(z.out()));
  console.log(`     boot to the shell prompt: ${bootN} instructions, ${ms.toFixed(1)} ms (${(bootN / ms / 1000).toFixed(1)} MIPS)`);
  // the shell's serial backend is interrupt driven: the 16550's RX interrupt, PLIC source 10 on context 0 (M)
  const peek = (address: number) => {
    const t = new SocTransaction(READ_TRANSACTION, address, 0, address >= 0x10000000 ? BYTE_ACCESS : WORD_ACCESS, 'test');
    t.hidden = true;
    z.m.transact(t);
    return t.readData;
  };
  const ier = peek(0x10000001);
  const priority = peek(0x0c000000 + 4 * PROFILE_V_UART_IRQ);
  const enabled = (peek(0x0c002000) >>> PROFILE_V_UART_IRQ) & 1;
  const threshold = peek(0x0c200000);
  check('shell: the 16550 interrupts on RX (IER), source 10 enabled on the M context above the threshold, mie.MEIE', (ier & 1) === 1 && enabled === 1 && priority > threshold && (z.m.core.csr.read(0x304) & 0x800) !== 0, `ier ${ier} priority ${priority} enabled ${enabled} threshold ${threshold}`);
  const help = command(z, 'help');
  check('shell: help lists the commands (kernel, device, log)', help.startsWith('help\n') && help.includes('Available commands:') && /\n  kernel +:/.test(help) && /\n  device +:/.test(help) && /\n  log +:/.test(help), JSON.stringify(help));
  const version = command(z, 'kernel version');
  check(`shell: kernel version answers "Zephyr version ${zephyrVersion}"`, version.includes(`Zephyr version ${zephyrVersion}`), JSON.stringify(version));
  const uptime = () => {
    const m = /Uptime: (\d+) ms/.exec(command(z, 'kernel uptime'));
    return m ? Number(m[1]) : -1;
  };
  const u1 = uptime();
  // let the machine idle a while: the shell thread waits for input, the timer keeps the uptime
  z.m.timer.setTime(z.m.timer.mtime + 30_000_000);
  const u2 = uptime();
  check('shell: kernel uptime counts, and 3 s of MTIME later it is ~3000 ms more', u1 >= 0 && u2 - u1 >= 3000 && u2 - u1 < 3100, `${u1} ${u2}`);
  // typed ahead in one go: the machine feeds the FIFO while it has room
  const from = z.out().length;
  z.m.type(bytes('kernel version\rkernel uptime\r'));
  drive(z, () => /Uptime: \d+ ms/.test(z.out().slice(from)) && PROMPT_END.test(z.out().slice(from)), 50_000_000);
  const both = plain(z.out().slice(from));
  check('shell: two commands typed ahead in one go both run', both.includes(`Zephyr version ${zephyrVersion}`) && /Uptime: \d+ ms/.test(both), JSON.stringify(both));
  const threads = command(z, 'kernel thread list');
  check('shell: kernel thread list shows the shell and idle threads', threads.includes('shell_uart') && threads.includes('idle'), JSON.stringify(threads.slice(0, 600)));
}

// ---------------------------------------------------------------- atomics (the A extension)

{
  const z = boot('atomics');
  const why = drive(z, () => /atomics: (PASS|FAIL)/.test(z.out()));
  const text = plain(z.out());
  const want = 4 * 20000;
  const m = /atomic_inc (\d+), atomic_cas (\d+), spinlock (\d+) \(want (\d+)\), flags 0x([0-9a-f]+), ticks seen (\d+)/.exec(text);
  check('atomics: four threads x 20000 rounds, atomic_inc / atomic_cas / spinlock counts exact, all done flags', why === 'until' && text.includes('atomics: PASS') && m !== null && [1, 2, 3, 4].every((i) => Number(m[i]) === want) && m[5] === 'f', JSON.stringify(text));
  // the workers were cut off mid-loop: the 1 ms time slices preempted them many times
  check('atomics: the workers were time-sliced (ticks seen while counting > 20)', m !== null && Number(m[6]) > 20, m?.[6] ?? '');
}

// ---------------------------------------------------------------- gpio_irq (GPIO pin interrupts, PLIC sources 32..63)

{
  const z = boot('gpio_irq');
  const gpio = z.m.gpio!;
  const lines = () => plain(z.out()).split('\n').slice(0, -1).filter((l) => l.startsWith('gpio_irq: pin '));
  const why = drive(z, () => /gpio_irq: (ready|FAIL)/.test(z.out()));
  check('gpio_irq: the sifive,gpio0 driver comes up and both pin interrupts are configured ("ready")', why === 'until' && plain(z.out()).includes('gpio_irq: ready'), JSON.stringify(plain(z.out())));
  const peek = (address: number) => {
    const t = new SocTransaction(READ_TRANSACTION, address, 0, WORD_ACCESS, 'test');
    t.hidden = true;
    z.m.transact(t);
    return t.readData >>> 0;
  };
  const en1 = peek(0x0c002004);
  check('gpio_irq: PLIC sources 32 and 63 enabled on the M context (enable word 1, bits 0 and 31), at a priority above the threshold', en1 === 0x80000001 && peek(0x0c000000 + 4 * 32) > peek(0x0c200000) && peek(0x0c000000 + 4 * 63) > peek(0x0c200000), `enable ${en1.toString(16)} priorities ${peek(0x0c000080)} ${peek(0x0c0000fc)} threshold ${peek(0x0c200000)}`);
  check('gpio_irq: pin 8 an output driven low, pins 0 and 31 inputs', (gpio.outputs().enable & 0x100) !== 0 && (gpio.outputs().value & 0x100) === 0 && ((gpio.register(0x04) & 0x80000001) >>> 0) === 0x80000001, JSON.stringify(gpio.outputs()));
  // drives the pins (bit n = pin n; pins 0 and 31 driven) and runs until `n` callback lines in all, or idle
  const pins = (value: number, n: number) => {
    z.m.setGpioInputs(value, 0x80000001);
    drive(z, () => lines().length >= n, 20_000_000);
  };
  // the sleeping main thread sleeps for ever: the lines below come only from the interrupts
  pins(1, 1);
  check('gpio_irq: a rising edge on pin 0 interrupts through source 32 ("pin 0 level 1 count 1") and the callback sets pin 8', lines().join('|') === 'gpio_irq: pin 0 level 1 count 1' && (gpio.outputs().value & 0x100) !== 0, JSON.stringify(lines()));
  pins(0, 2);
  check('gpio_irq: pin 0 falling raises nothing (rising edge only)', lines().length === 1, JSON.stringify(lines()));
  pins(0x80000000, 2);
  pins(0, 3);
  check('gpio_irq: pin 31 interrupts through source 63, the PLIC\'s last, on both edges', lines().slice(1).join('|') === 'gpio_irq: pin 31 level 1 count 1|gpio_irq: pin 31 level 0 count 2', JSON.stringify(lines()));
  pins(1, 4);
  check('gpio_irq: pin 0 again: count 2, pin 8 toggled back low; no spurious interrupt, the machine still running', lines()[3] === 'gpio_irq: pin 0 level 1 count 2' && (gpio.outputs().value & 0x100) === 0 && !/FAIL|spurious|FATAL/i.test(z.out()) && z.m.exitCode === null, JSON.stringify(plain(z.out()).slice(-300)));
}

// ---------------------------------------------------------------- idle on the instruction timebase (OsRunner)

{
  // hello_world ends idle: the kernel arms its longest timeout; the runner sleeps on the host's clock at 10 MHz
  const z = boot('hello_world');
  const host = new FakeHost(20);
  const runner = new OsRunner(z.m, host);
  host.runner = runner;
  runner.start();
  host.drain(() => z.out().includes('Hello World! lds_v/qemu_virt_riscv32\r\n') && runner.status === 'waiting');
  const t0 = host.now();
  const m0 = z.m.timer.mtime;
  const d0 = z.m.timerDeadline;
  host.drain(() => host.now() >= t0 + 2000);
  runner.pause();
  const dt = z.m.timer.mtime - m0;
  check('idle, instruction timebase: hello_world waits (deadline > 1 s away); 2 s of the clock add ~20 M ticks to MTIME, not days', z.out().includes('Hello World!') && d0 !== null && d0 - m0 > (PROFILE_V_TIMEBASE_HZ * IDLE_SKIP_MS) / 1000 && dt >= 19_000_000 && dt <= 21_000_000, `status ${runner.status} deadline ${d0} mtime ${m0} -> ${z.m.timer.mtime}`);
  runner.dispose();
}

{
  // the shell: uptime, 3 s idle at the prompt, uptime again
  const z = boot('shell');
  const host = new FakeHost(20);
  const runner = new OsRunner(z.m, host);
  host.runner = runner;
  runner.start();
  host.drain(() => PROMPT_END.test(z.out()) && runner.status === 'waiting');
  const uptime = () => {
    const from = z.out().length;
    runner.type(bytes('kernel uptime\r'));
    host.drain(() => /Uptime: \d+ ms/.test(z.out().slice(from)) && PROMPT_END.test(z.out().slice(from)) && runner.status === 'waiting');
    const m = /Uptime: (\d+) ms/.exec(plain(z.out().slice(from)));
    return { ms: m ? Number(m[1]) : -1, at: host.now() };
  };
  const u1 = uptime();
  host.drain(() => host.now() >= u1.at + 3000);
  const u2 = uptime();
  const clock = u2.at - u1.at;
  check('idle, instruction timebase: the shell\'s uptime follows the clock across 3 s at the prompt (no days-long jump)', u1.ms >= 0 && u2.ms - u1.ms >= clock - 50 && u2.ms - u1.ms <= clock + 50 && u2.ms < 60_000, `uptime ${u1.ms} -> ${u2.ms} ms over ${clock.toFixed(0)} ms of the clock; status ${runner.status}`);
  runner.dispose();
}

{
  // a short sleep still skips: synchronization's 500 ms sleeps take no clock time on this timebase
  const z = boot('synchronization');
  const host = new FakeHost(20);
  const runner = new OsRunner(z.m, host);
  host.runner = runner;
  runner.start();
  const lines = () => plain(z.out()).split('\n').slice(0, -1).filter((l) => l.startsWith('thread_')).length;
  host.drain(() => lines() >= 6);
  check('instruction timebase (OsRunner): 500 ms sleeps still skip to the deadline (3 s of MTIME in well under 1 s of the clock)', lines() >= 6 && z.m.timer.mtime >= 30_000_000 && host.now() < 1000, `lines ${lines()} clock ${host.now().toFixed(0)} ms mtime ${z.m.timer.mtime}`);
  runner.dispose();
}

// ---------------------------------------------------------------- lds_t: the board against profile T

const tBoardDir = join(root, 'zephyr', 'boards', 'lds', 'lds_t');
{
  const dts = readFileSync(join(tBoardDir, 'lds_t.dts'), 'utf8');
  const t = new OsMachine({ profile: PROFILE_T });
  check('lds_t board: ROM 64 KB at 0 and RAM 64 KB at 0x1000_0000, the template\'s and profile T\'s', /memory@0 \{[^}]*reg = <0x0 DT_SIZE_K\(64\)>/.test(dts) && /memory@10000000 \{[^}]*reg = <0x10000000 DT_SIZE_K\(64\)>/.test(dts) && PROFILE_T.rom?.base === 0 && PROFILE_T.rom?.defaultBytes === 64 << 10 && PROFILE_T.ram.base === RV32I_RAM_BASE && PROFILE_T.ram.base === 0x10000000 && PROFILE_T.ram.defaultBytes >= 64 << 10);
  check('lds_t board: MTIME at 0xF000_0020, MTIMECMP at 0xF000_0028 (the template\'s MMIO registers 8 and 10)', LDS_T_TIMER_BASE === 0xf0000020 && /reg = <0xf0000020 0x8 0xf0000028 0x8>/.test(dts));
  const uartBase = RV32I_EXPANSION.base + RV32I_EXPANSION.slotBytes * RV32I_UART.slot;
  check('lds_t board: the UART at the template\'s expansion slot 0', uartBase === 0xf0001000 && RV32I_EXPANSION.slotBytes === 0x200 && /serial@f0001000 \{[^}]*compatible = "lds,uart";[^}]*reg = <0xf0001000 0x200>/.test(dts) && t.devices.some((d) => d.startAddress() === uartBase));
  check('lds_t board: riscv,isa-extensions i, zicsr, zifencei (no m, a, c) and no PLIC node', /riscv,isa-extensions = "i", "zicsr", "zifencei";/.test(dts) && !/plic/i.test(dts));
  // the variant lds_t/lds_t/rom128: lds_t with the template's 128 KB ROM option (the ROM data port presets have it)
  const rom128 = readFileSync(join(tBoardDir, 'lds_t_lds_t_rom128.dts'), 'utf8');
  const yml = readFileSync(join(tBoardDir, 'board.yml'), 'utf8');
  check('lds_t/lds_t/rom128: lds_t.dts with a 128 KB ROM, the ROM data port presets\' (romKb) and profile T\'s ROM option', /#include "lds_t\.dts"/.test(rom128) && /&rom0 \{[^}]*reg = <0x0 DT_SIZE_K\(128\)>/.test(rom128) && /variants:\s+[^\n]*\n?\s*- name: rom128/.test(yml) && RV32I_ROM_PORT_PRESET_ROM_KB === 128 && new OsMachine({ profile: PROFILE_T, romBytes: 128 << 10 }).rom?.size === 128 << 10);
}

// ---------------------------------------------------------------- lds_t: the ELFs

/** CSRs of the template's privileged variant (docs/design/lds-m-profile.md section 4) */
const PROFILE_CSRS = new Set([0x300, 0x301, 0x304, 0x305, 0x340, 0x341, 0x342, 0x343, 0x344, 0xf11, 0xf12, 0xf13, 0xf14, 0xc00, 0xc01, 0xc02, 0xc80, 0xc81, 0xc82]);
for (const name of ['hello_world', 'synchronization', 'philosophers', 'shell']) {
  const path = `lds_t/${name}`;
  const { image, flags, entry } = elf(path);
  // (the shell is built for lds_t/lds_t/rom128)
  const romKb = name === 'shell' ? 128 : 64;
  const romEnd = Math.max(...image.chunks.filter((c) => c.address < RV32I_RAM_BASE).map((c) => c.address + c.data.length + c.zeroFill));
  const ramEnd = Math.max(...image.chunks.filter((c) => c.address >= RV32I_RAM_BASE).map((c) => c.address + c.data.length + c.zeroFill), RV32I_RAM_BASE);
  const EF_RISCV_RVC = 1;
  check(`${path}.elf: RV32 without C, entry 0, fits in the ${romKb} KB ROM and the 64 KB RAM (${(romEnd / 1024).toFixed(1)} KB, ${((ramEnd - RV32I_RAM_BASE) / 1024).toFixed(1)} KB)`, (flags & EF_RISCV_RVC) === 0 && entry === 0 && romEnd <= romKb << 10 && ramEnd - RV32I_RAM_BASE <= 64 << 10 && (name !== 'shell' || romEnd > 64 << 10), `flags ${flags} entry ${entry.toString(16)} rom ${romEnd.toString(16)} ram ${ramEnd.toString(16)}`);
  // every word of the executable sections: only RV32I, Zicsr, Zifencei and the profile's CSRs
  const raw = elfBytes(path);
  const SHF_EXECINSTR = 4;
  const code = readElf(raw, { machine: EM_RISCV, littleEndian: true }).sections.filter((s) => (s.flags & SHF_EXECINSTR) !== 0 && s.type === 1);
  const bad = new Set<string>();
  const csrs = new Set<number>();
  for (const s of code)
    for (let i = s.offset; i + 4 <= s.offset + s.size; i += 4) {
      const w = (raw[i] | (raw[i + 1] << 8) | (raw[i + 2] << 16) | (raw[i + 3] << 24)) >>> 0;
      if ((w & 0x7f) === 0x33 && w >>> 25 === 1) bad.add(`M ${w.toString(16)}`);
      if ((w & 0x7f) === 0x2f) bad.add(`A ${w.toString(16)}`);
      if ((w & 0x7f) === 0x73 && ((w >>> 12) & 3) !== 0) csrs.add(w >>> 20);
    }
  const outside = [...csrs].filter((n) => !PROFILE_CSRS.has(n));
  check(`${path}.elf: no M or A instruction, CSRs only the profile's`, code.length > 0 && csrs.size > 0 && bad.size === 0 && outside.length === 0, `${[...bad].slice(0, 5).join(', ')} csrs ${outside.map((n) => n.toString(16)).join(', ')}`);
}

// ---------------------------------------------------------------- lds_t: hello_world on profile T

const tBanner = banner;
{
  const z = boot('lds_t/hello_world', 0, PROFILE_T);
  const t0 = performance.now();
  const why = drive(z, () => z.out().includes('Hello World!'));
  const ms = performance.now() - t0;
  check('lds_t hello_world: the boot banner and "Hello World! lds_t/lds_t" on profile T', why === 'until' && z.out() === `${tBanner}\r\nHello World! lds_t/lds_t\r\n`, JSON.stringify(z.out()));
  console.log(`     lds_t boot to "Hello World!": ${z.executed} instructions, ${ms.toFixed(1)} ms`);
  const after = drive(z, () => false, 5_000_000);
  check('lds_t hello_world: then the idle thread waits in WFI with no timeout', after === 'idle' && z.m.core.runState === 'running' && z.m.exitCode === null, `${after} ${z.m.core.runState}`);
}

// ---------------------------------------------------------------- lds_t: synchronization (threads, the machine timer)

{
  const z = boot('lds_t/synchronization', 0, PROFILE_T);
  const lines = () => plain(z.out()).split('\n').slice(0, -1).filter((l) => l.startsWith('thread_'));
  const stamps: number[] = [];
  let seen = 0;
  drive(z, () => {
    const l = lines().length;
    while (seen < l) {
      stamps.push(z.m.timer.mtime);
      seen++;
    }
    return l >= 8;
  });
  const ls = lines();
  const alternate = ls.slice(0, 8).every((l, i) => l === `thread_${i % 2 ? 'b' : 'a'}: Hello World from cpu 0 on lds_t!`);
  check('lds_t synchronization: thread_a and thread_b take turns (8 lines)', z.out().startsWith(tBanner) && ls.length >= 8 && alternate, JSON.stringify(ls));
  // a turn is k_busy_wait(100 ms) then k_msleep(500): 600_000 ticks at the board's 1 MHz, plus up to two system
  // ticks (10 ms each at CONFIG_SYS_CLOCK_TICKS_PER_SEC=100) of rounding
  const gaps = stamps.slice(1).map((s, i) => s - stamps[i]);
  check('lds_t synchronization: MTIME advances ~600 ms (600 k ticks at 1 MHz) between turns', gaps.length >= 7 && gaps.every((g) => g >= 599_000 && g <= 621_000), JSON.stringify(gaps));
  console.log(`     lds_t synchronization, 8 turns: ${z.executed} instructions`);
}

// ---------------------------------------------------------------- lds_t: philosophers

{
  const z = boot('lds_t/philosophers', 0, PROFILE_T);
  const eating = () => {
    const s = plain(z.out());
    return [0, 1, 2, 3, 4, 5].filter((i) => new RegExp(`Philosopher ${i} \\[[PC]:[ -]?\\d\\] +EATING`).test(s)).length;
  };
  const why = drive(z, () => eating() === 6);
  check('lds_t philosophers: all six philosophers eat', why === 'until' && z.out().startsWith(tBanner), `${why} ${eating()} ${JSON.stringify(plain(z.out()).slice(-400))}`);
}

// ---------------------------------------------------------------- lds_t: the shell on profile T, a 128 KB ROM

{
  const z = boot('lds_t/shell', 0, PROFILE_T, 128 << 10);
  const t0 = performance.now();
  drive(z, () => z.out().includes('uart:~$ '));
  const ms = performance.now() - t0;
  check('lds_t shell: the prompt "uart:~$ " on profile T with a 128 KB ROM', plain(z.out()).endsWith('uart:~$ '), JSON.stringify(z.out().slice(-300)));
  console.log(`     lds_t boot to the shell prompt: ${z.executed} instructions, ${ms.toFixed(1)} ms`);
  const help = command(z, 'help');
  check('lds_t shell: help lists the commands (kernel, device)', help.startsWith('help\n') && help.includes('Available commands:') && /\n  kernel +:/.test(help) && /\n  device +:/.test(help), JSON.stringify(help));
  const version = command(z, 'kernel version');
  check(`lds_t shell: kernel version answers "Zephyr version ${zephyrVersion}"`, version.includes(`Zephyr version ${zephyrVersion}`), JSON.stringify(version));
  const uptime = () => {
    const m = /Uptime: (\d+) ms/.exec(command(z, 'kernel uptime'));
    return m ? Number(m[1]) : -1;
  };
  // the timebase is 1 MHz on lds_t: 3 s of MTIME is 3 M ticks. A command costs MTIME too there (one tick an
  // instruction, and the polled UART's 10 ms periods while the line comes in), so the two uptimes lie at least 3 s
  // apart and at most the MTIME from the first command's start to the second one's end
  const m1 = z.m.timer.mtime;
  const u1 = uptime();
  z.m.timer.setTime(z.m.timer.mtime + 3_000_000);
  const u2 = uptime();
  const elapsed = (z.m.timer.mtime - m1) / 1000;
  check('lds_t shell: kernel uptime counts, and 3 s of MTIME later it is 3000 ms more and at most the MTIME the commands took', u1 >= 0 && u2 - u1 >= 3000 && u2 - u1 <= elapsed, `${u1} ${u2}, MTIME ${elapsed} ms`);
  console.log(`     lds_t shell: uptime ${u1} -> ${u2} ms, ${elapsed} ms of MTIME across the two commands`);
}

console.log(`\n${totalExecuted} instructions in ${totalMs.toFixed(0)} ms: ${(totalExecuted / totalMs / 1000).toFixed(1)} MIPS overall`);
console.log(`${passed} passed, ${failed} failed`);
process.exitCode = failed ? 1 : 0;
