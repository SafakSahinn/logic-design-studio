// Boots the real RV32 Linux + BusyBox on the OS machine headless (v4 phase E, track E3; docs/design/linux-boot.md):
//   - Image + rootfs.cpio.gz as the initramfs (32 MB RAM), Image-initramfs (64 MB RAM), and Image + rootfs.cpio.gz
//     with the SBI console (console=hvc0: DBCN out, the SBI's getchar in), the Linux mode on the instruction
//     timebase (deterministic: MTIME counts instructions, a WFI skips to the timer's deadline)
//   - streams the console (--quiet: only the summary), waits for the BusyBox shell prompt, types commands (ending in
//     CR, as the window's Enter does) and checks
//     their output: uname -a, cat /proc/cpuinfo, ls /, echo $((6*7)), cat /proc/interrupts, the date from the
//     goldfish RTC (date, hwclock), /sys/class/gpio, the GPIO port with libgpiod's tools (gpiodetect; gpioset drives
//     a pin the machine sees; gpioget reads a pin the test drives; gpiomon takes a rising edge as an interrupt
//     through the PLIC); then reboot (Linux boots again to the shell) and poweroff
//   - logs the instructions executed, the wall time and MIPS, and a progress trace (the kernel log's timestamps
//     against the instructions); a stall (no output for long) prints where the core is, symbolised with System.map
// The images come from E2's scripts/linux (build/linux/ or $LDS_LINUX_DIR); without them the suite prints SKIP.
// Options: --ram <MB> --image <Image | Image-initramfs> [--initrd <file>] (one boot instead of the three), --max <M instructions>, --quiet,
// --log <file> (the whole console), --bootargs <text>, --timebase <Hz> (real time), --run "cmd;;cmd" (more commands, output shown).
import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { OsMachine } from '../../src/soc/osMachine/machine';
import { PROFILE_V } from '../../src/soc/osMachine/profileV';
import { PRV_S, PRV_U } from '../../src/soc/rv32im/mmu';
import { SBI_EXT } from '../../src/soc/osMachine/sbi';

const root = resolve(process.argv[2] ?? '.');
const args = process.argv.slice(3);
const opt = (name: string): string | undefined => {
  const i = args.indexOf(`--${name}`);
  return i >= 0 ? args[i + 1] : undefined;
};
const flag = (name: string) => args.includes(`--${name}`);
const dir = resolve(process.env.LDS_LINUX_DIR ?? join(root, 'build', 'linux'));
const quiet = flag('quiet');
/** --timebase <Hz>: MTIME's rate in real time (0, the default: instruction cycles) */
const timebaseHz = Number(opt('timebase') ?? 0);
const sleeper = new Int32Array(new SharedArrayBuffer(4));
const MB = 1024 * 1024;

let failed = 0;
let passed = 0;
function check(name: string, ok: boolean, detail = ''): void {
  if (ok) passed++;
  else failed++;
  console.log(`${ok ? 'ok  ' : 'FAIL'} ${name}${!ok && detail ? `\n     ${detail.replace(/\n/g, '\n     ')}` : ''}`);
}
const hrNow = () => Number(process.hrtime.bigint()) / 1e6;

// ---------------------------------------------------------------- System.map

class Symbols {
  private readonly addr: number[] = [];
  private readonly name: string[] = [];
  constructor(text: string) {
    const rows: [number, string][] = [];
    for (const line of text.split('\n')) {
      const m = /^([0-9a-f]{8}) [tTwW] (\S+)/.exec(line);
      if (m) rows.push([parseInt(m[1], 16), m[2]]);
    }
    rows.sort((a, b) => a[0] - b[0]);
    for (const [a, n] of rows) {
      this.addr.push(a);
      this.name.push(n);
    }
  }
  /** "function+0xoff" for a kernel pc, else the hex address */
  at(pc: number): string {
    pc >>>= 0;
    const a = this.addr;
    let lo = 0;
    let hi = a.length - 1;
    if (hi < 0 || pc < a[0]) return `0x${pc.toString(16)}`;
    while (lo < hi) {
      const mid = (lo + hi + 1) >> 1;
      if (a[mid] <= pc) lo = mid;
      else hi = mid - 1;
    }
    const off = pc - a[lo];
    return off > 0x10000 ? `0x${pc.toString(16)}` : `${this.name[lo]}+0x${off.toString(16)}`;
  }
}

// ---------------------------------------------------------------- one boot

interface BootSpec {
  label: string;
  image: string;
  initrd: string | null;
  ramMB: number;
  bootargs?: string;
  /**
   * Type each character after the echo of the one before, as a person does: the SBI console (hvc0) polls the 16550
   * through DBCN read every 10 ms or more, and a whole line typed at once would overrun its 16-byte FIFO (as with
   * OpenSBI on hardware)
   */
  echoPaced?: boolean;
}

interface Milestone {
  label: string;
  instructions: number;
  ms: number;
}

const PROMPT = /[#$] $/;
interface Command {
  cmd: string;
  expect: RegExp;
  name: string;
  /** Sets the machine's pins before the command is typed */
  before?: (m: OsMachine) => void;
  /** Done once the command has run for a while (a pin change it waits for) */
  during?: (m: OsMachine) => void;
  /** What the machine must show after it (null: fine, else what is wrong) */
  verify?: (m: OsMachine) => string | null;
}
const COMMANDS: Command[] = [
  { cmd: 'uname -a', expect: /Linux \S+ 6\.\d+\.\d+.* riscv32/, name: 'uname -a names a riscv32 Linux 6.x' },
  { cmd: 'cat /proc/cpuinfo', expect: /isa\s*: rv32ima/, name: '/proc/cpuinfo: isa rv32ima' },
  { cmd: 'ls /', expect: /bin[\s\S]*proc[\s\S]*sys/, name: 'ls / lists bin, proc, sys' },
  { cmd: 'echo $((6*7))', expect: /^42\r?$/m, name: 'the shell computes $((6*7)) = 42' },
  { cmd: 'cat /proc/interrupts', expect: /riscv-timer|RISC-V INTC/, name: '/proc/interrupts lists the timer' },
  // the goldfish RTC: the system time comes from the host's clock (RTC_HCTOSYS), not 1970
  { cmd: 'date +%Y', expect: new RegExp(`^${new Date().getUTCFullYear()}\\r?$`, 'm'), name: `date: the year is the host's (${new Date().getUTCFullYear()}), from the goldfish RTC` },
  { cmd: 'cat /sys/class/rtc/rtc0/name', expect: /goldfish/, name: 'rtc0 is the goldfish RTC' },
  { cmd: 'hwclock -r', expect: new RegExp(`${new Date().getUTCFullYear()}`), name: 'hwclock reads the RTC' },
  // the GPIO interfaces the SiFive GPIO controller shows up in (the controller itself is track O's)
  { cmd: 'ls /sys/class/gpio', expect: /export/, name: '/sys/class/gpio is there (GPIO_SYSFS)' },
  // track O's SiFive GPIO0 port (gpio-sifive) with libgpiod 2's tools
  { cmd: 'gpiodetect', expect: /gpiochip0 \[f0002000\.gpio\] \(32 lines\)/, name: 'gpiodetect: gpiochip0 at f0002000, 32 lines' },
  {
    cmd: 'gpioset -t0 -c gpiochip0 3=1',
    expect: /#/,
    name: 'gpioset drives GPIO 3 high: the port\'s output',
    verify: (m) => {
      const o = m.gpio!.outputs();
      return (o.enable >>> 3) & 1 && (o.value >>> 3) & 1 ? null : `outputs value 0x${o.value.toString(16)} enable 0x${o.enable.toString(16)}`;
    },
  },
  { cmd: 'gpioget -c gpiochip0 5', expect: /"5"=active/, name: 'gpioget reads GPIO 5 driven high from outside', before: (m) => m.setGpioInputs(1 << 5, 1 << 5) },
  { cmd: 'gpioget -c gpiochip0 6', expect: /"6"=inactive/, name: 'gpioget reads GPIO 6 driven low', before: (m) => m.setGpioInputs(1 << 5, (1 << 5) | (1 << 6)) },
  {
    cmd: 'gpiomon -c gpiochip0 -e rising -n 1 6',
    expect: /rising/,
    name: 'gpiomon: a rising edge on GPIO 6 is an interrupt (PLIC source 38, the S context)',
    during: (m) => m.setGpioInputs((1 << 5) | (1 << 6), (1 << 5) | (1 << 6)),
  },
  { cmd: 'grep sifive-gpio /proc/interrupts', expect: /sifive-gpio/, name: '/proc/interrupts counts the GPIO interrupt' },
];

function boot(spec: BootSpec, symbols: Symbols | null, maxInstructions: number, logFile: string | undefined): void {
  console.log(`\n=== ${spec.label}: ${spec.image}${spec.initrd ? ` + ${spec.initrd}` : ''}, ${spec.ramMB} MB RAM`);
  const m = new OsMachine({ profile: PROFILE_V, ramBytes: spec.ramMB * MB, timebaseHz, linux: true });
  const realtime = timebaseHz !== 0;
  let console_ = '';
  let lineStart = 0;
  const milestones: Milestone[] = [];
  let executed = 0;
  const t0 = hrNow();
  let lastOutputAt = 0;
  const kernelTimes: { t: number; instructions: number; ms: number; text: string }[] = [];
  m.onOutput = (b) => {
    const ch = String.fromCharCode(b);
    console_ += ch;
    lastOutputAt = executed;
    if (!quiet) process.stdout.write(ch);
    if (b === 10) {
      const line = console_.slice(lineStart);
      lineStart = console_.length;
      const ts = /^\[\s*(\d+\.\d+)\]/.exec(line);
      if (ts) kernelTimes.push({ t: parseFloat(ts[1]), instructions: executed, ms: hrNow() - t0, text: line.slice(ts[0].length).trim() });
    }
  };
  if (spec.initrd) m.setBoot({ initrd: new Uint8Array(readFileSync(join(dir, spec.initrd))) });
  const bootargs = opt('bootargs') ?? spec.bootargs;
  if (bootargs) m.setBoot({ bootargs });
  const r = m.loadKernel(new Uint8Array(readFileSync(join(dir, spec.image))));
  check(`${spec.label}: the kernel loads`, r.ok, JSON.stringify(r));
  if (!r.ok) return;
  m.core.toggleRun();

  const where = () => {
    const c = m.core;
    const priv = c.privilege === PRV_S ? 'S' : c.privilege === PRV_U ? 'U' : 'M';
    const sym = symbols && c.privilege !== PRV_U ? symbols.at(c.pc) : `0x${c.pc.toString(16)}`;
    return `${priv} pc ${sym} ra ${symbols ? symbols.at(c.regs[1]) : c.regs[1].toString(16)} sepc ${symbols ? symbols.at(c.csr.sepc) : c.csr.sepc.toString(16)} scause 0x${(c.csr.scause >>> 0).toString(16)}`;
  };

  /** Runs until `until` holds; false on a halt, the instruction limit or a machine idle with nothing to wait for */
  const stallLimit = 400_000_000;
  let nextReport = 200_000_000;
  const runUntil = (until: () => boolean): boolean => {
    while (!until()) {
      if (executed >= maxInstructions) {
        console.log(`\n[linux-boot] instruction limit ${maxInstructions} reached: ${where()}`);
        return false;
      }
      // a real-time timebase: MTIME follows the wall clock, as the part's runner sets it
      if (realtime) m.setRealTime(Math.floor(((hrNow() - t0) * timebaseHz) / 1000));
      m.updateIrqs();
      const res = m.run(realtime ? 1024 : 65536);
      executed += res.executed;
      if (res.reason === 'halt' || res.reason === 'breakpoint') {
        console.log(`\n[linux-boot] the core stopped (${res.reason}, ${m.core.runState}, ${m.core.halt?.key ?? ''}, exit ${m.exitCode}): ${where()}`);
        return until();
      }
      if (res.reason === 'wfi-idle') {
        const deadline = m.timerDeadline;
        if (realtime && deadline !== null && deadline > m.timer.mtime) {
          // asleep until the deadline (at most 100 ms), as the runner sleeps
          const ms = Math.min(100, ((deadline - m.timer.mtime) * 1000) / timebaseHz);
          Atomics.wait(sleeper, 0, 0, Math.max(1, ms));
        } else if (deadline !== null && deadline > m.timer.mtime) m.timer.setTime(deadline);
        else if (!m.inputReady()) {
          console.log(`\n[linux-boot] idle in WFI with no timer and no input: ${where()}`);
          return false;
        }
      }
      if (executed >= nextReport) {
        nextReport += 200_000_000;
        if (quiet) console.log(`[linux-boot] ${(executed / 1e6).toFixed(0)} M instructions, ${((hrNow() - t0) / 1000).toFixed(1)} s: ${where()}`);
      }
      if (executed - lastOutputAt > stallLimit) {
        console.log(`\n[linux-boot] no output for ${stallLimit} instructions: ${where()}`);
        lastOutputAt = executed;
      }
    }
    return true;
  };
  const mark = (label: string) => milestones.push({ label, instructions: executed, ms: hrNow() - t0 });

  const prompt = () => PROMPT.test(console_);
  /** Types `text` and a CR (a character at a time after its echo with echoPaced) */
  const typeLine = (text: string) => {
    if (spec.echoPaced)
      for (const b of new TextEncoder().encode(text)) {
        const from = console_.length;
        m.type([b]);
        runUntil(() => console_.length > from);
      }
    else m.type([...new TextEncoder().encode(text)]);
    m.type([13]);
  };
  const atShell = runUntil(prompt);
  mark('shell prompt');
  check(`${spec.label}: boots to the BusyBox shell prompt`, atShell, console_.slice(-400));
  if (atShell) {
    for (const c of COMMANDS) {
      const from = console_.length;
      c.before?.(m);
      typeLine(c.cmd);
      if (c.during) {
        // the command has started and waits (20 M instructions, about a second of guest time)
        const start = executed;
        runUntil(() => executed - start > 20_000_000);
        c.during(m);
      }
      const got = runUntil(() => console_.length > from + c.cmd.length && prompt());
      const out = console_.slice(from);
      const wrong = got ? (c.verify?.(m) ?? null) : null;
      check(`${spec.label}: ${c.name}`, got && c.expect.test(out) && wrong === null, `${wrong ?? ''}\n${out.slice(-600)}`);
    }
    m.setGpioInputs(0, 0);
    // --run "cmd;;cmd": more commands, their output shown (no check)
    for (const extra of (opt('run') ?? '').split(';;').filter((x) => x.trim())) {
      const from = console_.length;
      typeLine(extra);
      runUntil(() => console_.length > from + extra.length && prompt());
      if (quiet) console.log(console_.slice(from));
    }
    mark('commands');
    // reboot: the kernel's restart handler (the finisher's syscon-reboot, else SBI SRST) resets the machine, which
    // boots the same kernel and initramfs again to the shell
    let rebootVia = '';
    const machineReboot = m.reboot.bind(m);
    m.reboot = () => {
      rebootVia = (m.sbi!.calls.get(SBI_EXT.srst) ?? 0) > 0 ? 'SBI SRST' : 'the finisher (syscon-reboot)';
      machineReboot();
    };
    const fromReboot = console_.length;
    typeLine('reboot');
    const rebooted = runUntil(() => rebootVia !== '' && /Linux version/.test(console_.slice(fromReboot)) && prompt());
    mark('reboot');
    check(`${spec.label}: reboot boots Linux again to the shell (through ${rebootVia || 'nothing'})`, rebooted && m.exitCode === null, console_.slice(-400));
    if (rebooted) {
      const from = console_.length;
      typeLine('echo again $((6*7))');
      const got = runUntil(() => console_.length > from + 18 && prompt());
      check(`${spec.label}: the shell answers after the reboot`, got && /^again 42\r?$/m.test(console_.slice(from)), console_.slice(from).slice(-300));
    }
    let offVia = '';
    const machineExit = m.exit.bind(m);
    m.exit = (code: number) => {
      offVia = (m.sbi!.calls.get(SBI_EXT.srst) ?? 0) > 0 ? 'SBI SRST' : 'the finisher (syscon-poweroff)';
      machineExit(code);
    };
    typeLine('poweroff');
    const off = runUntil(() => m.exitCode !== null);
    mark('poweroff');
    check(`${spec.label}: poweroff stops the machine with exit code 0 (through ${offVia || 'nothing'})`, off && m.exitCode === 0 && m.core.runState === 'stopped', `exit ${m.exitCode}; ${console_.slice(-300)}`);
  }
  const ms = hrNow() - t0;
  if (logFile) writeFileSync(`${logFile}.${spec.label}.txt`, console_);
  console.log(`\n--- ${spec.label}: ${executed} instructions in ${(ms / 1000).toFixed(1)} s = ${(executed / ms / 1000).toFixed(2)} MIPS; MTIME ${m.timer.mtime}`);
  for (const s of milestones) console.log(`    ${s.label.padEnd(14)} ${(s.instructions / 1e6).toFixed(1).padStart(8)} M instructions ${(s.ms / 1000).toFixed(1).padStart(7)} s`);
  // the progress trace: the kernel log's clock against the instructions; a row for the first line, the last, and
  // each line that came 1 M instructions or more after the row before it (the message that ended the gap)
  if (kernelTimes.length) {
    console.log('    progress (kernel time, instructions, wall time, the line):');
    let shown = -Infinity;
    kernelTimes.forEach((k, i) => {
      if (i !== 0 && i !== kernelTimes.length - 1 && k.instructions - shown < 1e6) return;
      shown = k.instructions;
      console.log(`      [${k.t.toFixed(6).padStart(12)}] ${(k.instructions / 1e6).toFixed(1).padStart(6)} M ${(k.ms / 1000).toFixed(1).padStart(5)} s  ${k.text.slice(0, 70)}`);
    });
  }
  const sbi = m.sbi!;
  console.log(`    SBI calls ${JSON.stringify(Object.fromEntries([...sbi.calls].map(([k, v]) => [`0x${k.toString(16)}`, v])))}, misaligned emulated ${sbi.misalignedEmulated}, redirected ${sbi.redirected}, page-table walks ${m.core.mmu.walks}`);
}

// ---------------------------------------------------------------- main

const need = ['Image', 'rootfs.cpio.gz'];
if (!need.every((f) => existsSync(join(dir, f)))) {
  console.log(`SKIP: no Linux images in ${dir} (copy Image, Image-initramfs, rootfs.cpio.gz and System.map from E2's scripts/linux output, or set LDS_LINUX_DIR)`);
  process.exit(0);
}
const symbols = existsSync(join(dir, 'System.map')) ? new Symbols(readFileSync(join(dir, 'System.map'), 'utf8')) : null;
const maxInstructions = Number(opt('max') ?? 6000) * 1e6;
const specs: BootSpec[] = [];
const ram = opt('ram');
const img = opt('image');
if (ram || img) {
  const image = img ?? 'Image';
  specs.push({ label: `${image}-${ram ?? 32}MB`, image, initrd: opt('initrd') ?? (image === 'Image' ? 'rootfs.cpio.gz' : null), ramMB: Number(ram ?? 32) });
} else {
  specs.push({ label: 'Image+cpio.gz-32MB', image: 'Image', initrd: 'rootfs.cpio.gz', ramMB: 32 });
  if (existsSync(join(dir, 'Image-initramfs'))) specs.push({ label: 'Image-initramfs-64MB', image: 'Image-initramfs', initrd: null, ramMB: 64 });
  specs.push({ label: 'hvc0-32MB', image: 'Image', initrd: 'rootfs.cpio.gz', ramMB: 32, bootargs: 'console=hvc0 earlycon=sbi', echoPaced: true });
}
for (const s of specs) {
  try {
    boot(s, symbols, maxInstructions, opt('log'));
  } catch (e) {
    failed++;
    console.log(`FAIL ${s.label}: ${e instanceof Error ? (e.stack ?? e.message) : String(e)}`);
  }
}
console.log(failed ? `${failed} failed, ${passed} passed` : `all ${passed} passed`);
process.exitCode = failed ? 1 : 0;
