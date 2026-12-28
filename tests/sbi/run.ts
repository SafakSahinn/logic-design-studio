// The OS machine's Linux mode (src/soc/osMachine: machine.ts, sbi.ts, linuxBoot.ts; v4 E1), headless:
//   - the kernel Image header parser on synthetic headers, the boot layout and the device tree in RAM
//   - synthetic payloads: the boot registers, DBCN, SRST shutdown with a code, SRST reboot, the legacy shutdown, a
//     trap with no S handler
//   - skernel.c, an S-mode mini kernel in C: device tree, console out and in, probes, S timer interrupts, IPI, LR / SC
//     and AMOs, misaligned accesses, Sv32, U-mode with syscalls and a demand-paged page fault, SRST with its code
//   - the machine as before: profile V without the Linux mode keeps an M-mode-only core
//   - speed: sv32speed.c, Sv32 on and a stride over 1024 pages, MIPS on this computer
// Prints SKIP for the C parts without clang.
import { spawnSync } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { createRequire } from 'node:module';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { OsMachine } from '../../src/soc/osMachine/machine';
import { PROFILE_V } from '../../src/soc/osMachine/profileV';
import { PROFILE_T } from '../../src/soc/osMachine/profileT';
import { OsRunner, type OsRunnerHost } from '../../src/soc/osMachine/runner';
import { LINUX_IMAGE_HEADER_BYTES, parseLinuxImage } from '../../src/soc/osMachine/linuxBoot';
import { SBI_EXT } from '../../src/soc/osMachine/sbi';
import { PRV_M, PRV_S } from '../../src/soc/rv32im/mmu';
import { fdtCells, fdtFind, fdtRead, fdtStrings } from '../../src/soc/profileV/fdt';

const root = resolve(process.argv[2] ?? '.');
const programs = join(root, 'tests', 'sbi', 'programs');
const toolchain = join(root, 'toolchain', 'rv32i');

let failed = 0;
let passed = 0;
function check(name: string, ok: boolean, detail = ''): void {
  if (ok) passed++;
  else failed++;
  console.log(`${ok ? 'ok  ' : 'FAIL'} ${name}${!ok && detail ? `\n     ${detail.replace(/\n/g, '\n     ')}` : ''}`);
}
const text = (bytes: readonly number[]) => String.fromCharCode(...bytes);
const hrNow = () => Number(process.hrtime.bigint()) / 1e6;
const MB = 1024 * 1024;

// ---------------------------------------------------------------- helpers

/** A few RV32I encodings for the synthetic payloads */
const enc = {
  lui: (rd: number, v: number) => ((v & 0xfffff000) | (rd << 7) | 0x37) >>> 0,
  addi: (rd: number, rs: number, imm: number) => (((imm & 0xfff) << 20) | (rs << 15) | (rd << 7) | 0x13) >>> 0,
  li(rd: number, v: number): number[] {
    const lo = (v << 20) >> 20;
    const hi = (v - lo) >>> 0;
    return hi === 0 ? [this.addi(rd, 0, lo)] : [this.lui(rd, hi), this.addi(rd, rd, lo)];
  },
  ecall: 0x00000073,
  /** jal x0, +64: an Image's code0, over its header */
  jumpHeader: 0x0400006f,
  loop: 0x0000006f,
};
const A0 = 10, A1 = 11, A6 = 16, A7 = 17;
const sbiCall = (ext: number, fid: number, a0 = 0, a1 = 0) => [...enc.li(A7, ext), ...enc.li(A6, fid), ...enc.li(A0, a0), ...enc.li(A1, a1), enc.ecall];

/** A kernel Image: the 64-byte header (text_offset, image_size, version 0.2, both magics) and the code after it */
function image(code: number[], o: { textOffset?: number; imageSize?: number; magic?: 'both' | 'old' | 'new' | 'none' } = {}): Uint8Array {
  const body = new Uint8Array(LINUX_IMAGE_HEADER_BYTES + code.length * 4);
  const dv = new DataView(body.buffer);
  dv.setUint32(0, enc.jumpHeader, true);
  dv.setUint32(8, o.textOffset ?? 0x400000, true);
  dv.setUint32(16, o.imageSize ?? body.length + 4096, true);
  dv.setUint32(32, 2, true);
  const magic = o.magic ?? 'both';
  if (magic === 'both' || magic === 'old') body.set([0x52, 0x49, 0x53, 0x43, 0x56, 0, 0, 0], 48);
  if (magic === 'both' || magic === 'new') dv.setUint32(56, 0x05435352, true);
  code.forEach((w, i) => dv.setUint32(LINUX_IMAGE_HEADER_BYTES + i * 4, w, true));
  return body;
}

function linuxMachine(ramBytes = 32 * MB, timebaseHz = 0): { m: OsMachine; out: number[] } {
  const m = new OsMachine({ profile: PROFILE_V, ramBytes, timebaseHz, linux: true });
  const out: number[] = [];
  m.onOutput = (b) => out.push(b);
  return { m, out };
}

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

// ---------------------------------------------------------------- 1. the Image header

{
  const good = parseLinuxImage(image([enc.loop]));
  check('Image header: both magics, text_offset 4 MB, image_size, version', good.ok && good.header.textOffset === 0x400000 && good.header.imageSize === 64 + 4 + 4096 && good.header.version === 2, JSON.stringify(good));
  const old = parseLinuxImage(image([enc.loop], { magic: 'old' }));
  const neu = parseLinuxImage(image([enc.loop], { magic: 'new' }));
  check('Image header: either magic alone is enough', old.ok && neu.ok);
  const none = parseLinuxImage(image([enc.loop], { magic: 'none' }));
  const short = parseLinuxImage(new Uint8Array(32));
  const small = parseLinuxImage(image([enc.loop], { imageSize: 16 }));
  check('Image header: no magic, a short file, an image_size below the file size are refused', !none.ok && none.error === 'magic' && !short.ok && short.error === 'short' && !small.ok && small.error === 'size');
  const zero = parseLinuxImage(image([enc.loop, enc.loop], { imageSize: 0 }));
  check('Image header: image_size 0 means the file size', zero.ok && zero.header.imageSize === 64 + 8);
}

// ---------------------------------------------------------------- 2. boot ABI, device tree, synthetic payloads

{
  const { m, out } = linuxMachine(32 * MB);
  const initrd = new TextEncoder().encode('070701' + '0'.repeat(500));
  m.setBoot({ bootargs: 'console=ttyS0 earlycon=sbi quiet', initrd });
  const kernel = image([...sbiCall(SBI_EXT.dbcn, 2, 0x4b), ...sbiCall(SBI_EXT.srst, 0, 0, 0xf0000005), enc.loop]);
  const r = m.loadKernel(kernel);
  const b = m.bootLayout;
  check('Linux mode: the core is RV32IMA with S / U, an Image loads at the RAM base (text_offset 4 MB is not added)', m.core.supervisor && m.core.atomics && r.ok && m.core.pc === 0x80000000 && m.program?.entry === 0x80000000, JSON.stringify(r));
  check('boot: S-mode, a0 = 0, a1 = the device tree, satp = 0', m.core.privilege === PRV_S && m.core.read(A0) === 0 && b !== null && m.core.read(A1) >>> 0 === b.dtbAddress && m.core.csr.satp === 0);
  check('boot: the device tree at the top of RAM, 2 MB aligned; the initramfs just below it', b !== null && b.dtbAddress === 0x80000000 + 30 * MB && b.initrd !== null && b.initrd.end <= b.dtbAddress && b.initrd.start % 4096 === 0 && b.initrd.end - b.initrd.start === initrd.length, JSON.stringify(b && { dtb: b.dtbAddress.toString(16), initrd: b.initrd }));
  const c = m.core.csr;
  check('boot: PMP open (pmpaddr0 all ones, pmpcfg0 NAPOT RWX), mcounteren / scounteren 7', c.read(0x3b0) === 0xffffffff && (c.read(0x3a0) & 0xff) === 0x1f && c.mcounteren === 7 && c.scounteren === 7);
  check('boot: medeleg / mideleg as OpenSBI sets them', c.medeleg === 0xb109 && c.mideleg === 0x222, `${c.medeleg.toString(16)} ${c.mideleg.toString(16)}`);
  // the device tree in RAM
  const ram = m.ram.u8;
  const dtb = ram.subarray(b!.dtbAddress - 0x80000000);
  const tree = fdtRead(dtb.subarray(0, new DataView(dtb.buffer, dtb.byteOffset).getUint32(4)));
  const prop = (path: string, name: string) => fdtFind(tree.root, path)?.props.find((p) => p.name === name)?.value;
  const cpu = '/cpus/cpu@0';
  check('device tree: memory = the machine RAM', JSON.stringify(fdtCells(prop('/memory@80000000', 'reg')!)) === JSON.stringify([0x80000000, 32 * MB]));
  check('device tree: riscv,isa rv32ima, isa-base, isa-extensions, mmu-type sv32', fdtStrings(prop(cpu, 'riscv,isa')!)[0] === 'rv32ima' && fdtStrings(prop(cpu, 'riscv,isa-base')!)[0] === 'rv32i' && fdtStrings(prop(cpu, 'riscv,isa-extensions')!).join(' ') === 'i m a zicsr zifencei zicntr' && fdtStrings(prop(cpu, 'mmu-type')!)[0] === 'riscv,sv32');
  check('device tree: timebase-frequency 10 MHz on the instruction timebase', fdtCells(prop('/cpus', 'timebase-frequency')!)[0] === 10_000_000);
  check('device tree: chosen bootargs, stdout-path, linux,initrd-start / end', fdtStrings(prop('/chosen', 'bootargs')!)[0] === 'console=ttyS0 earlycon=sbi quiet' && fdtStrings(prop('/chosen', 'stdout-path')!)[0] === '/soc/serial@10000000' && fdtCells(prop('/chosen', 'linux,initrd-start')!)[0] === b!.initrd!.start && fdtCells(prop('/chosen', 'linux,initrd-end')!)[0] === b!.initrd!.end);
  check('initramfs: its bytes in RAM', text([...ram.subarray(b!.initrd!.start - 0x80000000, b!.initrd!.start - 0x80000000 + 6)]) === '070701');
  runUntil(m, () => m.exitCode !== null, 1000);
  check('payload: DBCN write_byte, SRST shutdown with vendor reason 0xF000_0005 gives exit code 5', text(out) === 'K' && m.exitCode === 5, `${JSON.stringify(text(out))} ${m.exitCode} ${m.core.halt?.key}`);
  check('the SBI counted the calls', m.sbi!.calls.get(SBI_EXT.dbcn) === 1 && m.sbi!.calls.get(SBI_EXT.srst) === 1);
  // a real-time timebase goes into the device tree at the next boot
  m.setTimebase(1_000_000);
  m.reset();
  const t2 = fdtRead(m.ram.u8.subarray(m.bootLayout!.dtbAddress - 0x80000000, m.bootLayout!.dtbAddress - 0x80000000 + m.bootLayout!.dtb.length));
  check('device tree: a 1 MHz timebase after a reset', fdtCells(fdtFind(t2.root, '/cpus')!.props.find((p) => p.name === 'timebase-frequency')!.value)[0] === 1_000_000);
}
{
  // the core reads and writes the machine's RAM directly (Rv32imBusPort.ram): only device accesses reach transact
  const { m, out } = linuxMachine(16 * MB);
  let ramTx = 0;
  let devTx = 0;
  const inner = m.transact.bind(m);
  m.transact = (t) => {
    if (((t.address - m.ram.base) >>> 0) < m.ram.size) ramTx++;
    else devTx++;
    inner(t);
  };
  const T0 = 5, T1 = 6, T2 = 7, T3 = 28;
  const sw = (rs2: number, rs1: number) => ((rs2 << 20) | (rs1 << 15) | (2 << 12) | 0x23) >>> 0;
  const sb = (rs2: number, rs1: number) => ((rs2 << 20) | (rs1 << 15) | 0x23) >>> 0;
  const lw = (rd: number, rs1: number) => ((rs1 << 15) | (2 << 12) | (rd << 7) | 0x03) >>> 0;
  m.loadKernel(image([...enc.li(T0, 0x80100000), ...enc.li(T1, 0x5a), sw(T1, T0), lw(T2, T0), ...enc.li(T3, 0x10000000), sb(T2, T3), ...sbiCall(SBI_EXT.srst, 0, 0, 0), enc.loop]));
  runUntil(m, () => m.exitCode !== null, 1000);
  check('the core\'s RAM fast path: a store and a load in RAM skip transact, the UART store does not', text(out) === 'Z' && m.exitCode === 0 && ramTx === 0 && devTx >= 1 && m.ram.u32[0x100000 / 4] === 0x5a, `${JSON.stringify(text(out))} exit ${m.exitCode} ram ${ramTx} dev ${devTx}`);
}
{
  // SRST reboot: the machine boots the payload again
  const { m, out } = linuxMachine(16 * MB);
  // a delay before the reboot: the 16550 needs a character time (868 instructions at 115200 baud) to send the B, and
  // the reset would cut it off (t0 = 1000, then addi t0, t0, -1 / bne t0, x0, -4)
  const delay = [...enc.li(5, 1000), 0xfff28293, 0xfe029ee3];
  m.loadKernel(image([...sbiCall(SBI_EXT.legacyPutchar, 0, 0x42), ...delay, ...sbiCall(SBI_EXT.srst, 0, 1, 0), enc.loop]));
  runUntil(m, () => out.length >= 3, 20000);
  check('SRST cold reboot: the payload boots again (S-mode, a1 = the device tree)', text(out) === 'BBB' && m.exitCode === null && m.core.privilege === PRV_S, `${JSON.stringify(text(out))} ${m.exitCode}`);
}
{
  const { m } = linuxMachine(16 * MB);
  m.loadKernel(image([...sbiCall(SBI_EXT.legacyShutdown, 0), enc.loop]));
  runUntil(m, () => m.exitCode !== null, 1000);
  check('legacy shutdown (extension 0x08): exit code 0', m.exitCode === 0);
}
{
  // an illegal instruction with stvec = 0: nowhere to redirect it, the machine halts
  const { m } = linuxMachine(16 * MB);
  m.loadKernel(image([0x00000000]));
  runUntil(m, () => false, 1000);
  check('a trap from S with no S trap vector halts the machine', m.core.runState === 'error' && m.core.halt?.key === 'halt.illegal', `${m.core.runState} ${m.core.halt?.key}`);
}
{
  const { m } = linuxMachine(16 * MB);
  const r = m.loadKernel(new Uint8Array(100));
  const big = m.loadKernel(image([enc.loop], { imageSize: 16 * MB - 1024 }));
  check('loadKernel: a file that is neither an Image nor an ELF; a kernel the device tree would overlap', !r.ok && 'error' in r && r.error === 'magic' && !big.ok && 'reason' in big && big.reason === 'outside', JSON.stringify([r, big]));
}
{
  const v = new OsMachine({ profile: PROFILE_V });
  check('profile V without the Linux mode: an M-mode RV32IMA core (the A extension, no S / U), no SBI', !v.core.supervisor && v.core.atomics && v.sbi === null && v.core.privilege === PRV_M);
  let threw = false;
  try {
    new OsMachine({ profile: PROFILE_T, linux: true });
  } catch {
    threw = true;
  }
  check('the Linux mode needs profile V', threw);
}

// ---------------------------------------------------------------- 3. the C kernels

interface CompilerModule {
  readBuild(dir: string): unknown;
  findClang(o: { settings?: { toolPaths?: { clang?: string } } }): { exe: string | null } | null;
}
const cc = createRequire(join(root, 'package.json'))(join(root, 'electron', 'rv32iCompiler.cjs')) as CompilerModule;
const build = cc.readBuild(toolchain) as { common: string[] };
const env = process.env.LDS_CLANG;
const clang = cc.findClang({ settings: env ? { toolPaths: { clang: resolve(env) } } : {} })?.exe ?? null;
const dir = mkdtempSync(join(tmpdir(), 'lds-sbi-'));

/** An S-mode kernel: skernel_start.S + the C file, lds-v.ld, RV32IMA */
function compileS(file: string, extra: string[] = []): Uint8Array {
  const out = join(dir, `${file.replace(/\W/g, '_')}.elf`);
  const args = [...build.common, '-march=rv32ima_zicsr_zifencei', '-O2', ...extra, '-T', join(toolchain, 'lds-v.ld'), join(programs, 'skernel_start.S'), join(programs, file), '-o', out];
  const r = spawnSync(clang!, args, { encoding: 'utf8' });
  const log = `${r.stdout ?? ''}${r.stderr ?? ''}`.trim();
  if (r.status !== 0) throw new Error(`compile ${file} failed:\n${log}`);
  if (log) throw new Error(`compile ${file}: warnings:\n${log}`);
  return new Uint8Array(readFileSync(out));
}

function cKernels(): void {
  {
    const { m, out } = linuxMachine(4 * MB);
    m.setBoot({ bootargs: 'console=hvc0 skernel-test', initrd: new TextEncoder().encode('070701' + '0'.repeat(100)) });
    const r = m.loadKernel(compileS('skernel.c'));
    check('skernel: the ELF payload loads (S-mode at its entry)', r.ok && m.core.privilege === PRV_S && m.core.pc === 0x80000000, JSON.stringify(r));
    m.type([...new TextEncoder().encode('hi!')]);
    const n = runUntil(m, () => m.exitCode !== null, 20_000_000);
    const said = text(out);
    const lines = said.split('\n').filter((l) => l.startsWith('ok ') || l.startsWith('FAIL '));
    for (const l of lines) check(`skernel: ${l.replace(/^(ok|FAIL) /, '')}`, l.startsWith('ok '));
    check('skernel: console through DBCN write / write_byte and the legacy putchar', said.startsWith('skernel: S-mode under the built-in SBI\ndbcn\nleg\n'), JSON.stringify(said.slice(0, 80)));
    check('skernel: every check ran, U-mode printed through its syscall, SRST exit code 0', lines.length === 23 && said.includes('entering U-mode\nU\n') && m.exitCode === 0, `${lines.length} lines, exit ${m.exitCode} after ${n} instructions, halt ${m.core.halt?.key}\n${said}`);
    check('skernel: the SBI emulated the misaligned accesses (S and U) and redirected nothing', m.sbi!.misalignedEmulated === 7 && m.sbi!.redirected === 0, `${m.sbi!.misalignedEmulated} ${m.sbi!.redirected}`);
  }
  {
    // the same kernel under the runner (time slices, WFI sleeps that skip MTIME), as the part's window runs it
    const { m, out } = linuxMachine(32 * MB);
    m.setBoot({ bootargs: 'console=hvc0 skernel-test', initrd: new TextEncoder().encode('070701' + '0'.repeat(100)) });
    m.loadKernel(compileS('skernel.c'));
    let clock = 0;
    const queue: (() => void)[] = [];
    const host: OsRunnerHost = { now: () => (clock += 0.01), schedule: (fn) => (queue.push(fn), () => {}) };
    const runner = new OsRunner(m, host);
    m.type([...new TextEncoder().encode('hi!\r')]);
    runner.start();
    for (let i = 0; i < 100000 && queue.length && runner.status !== 'stopped'; i++) queue.shift()!();
    const said = text(out);
    check('skernel under the runner: SRST exit code 0', m.exitCode === 0 && said.includes('failures 0x00000000'), said.split('\n').filter((l) => l.startsWith('FAIL')).join('\n') + ` exit ${m.exitCode} ${runner.status}`);
    runner.dispose();
  }
  // speed: Sv32 on, a stride over 1024 pages (TLB misses) and over 64 (TLB hits)
  for (const pages of [1024, 64]) {
    const rounds = 400;
    const { m, out } = linuxMachine(16 * MB);
    m.loadKernel(compileS('sv32speed.c', [`-DROUNDS=${rounds}`, `-DPAGES=${pages}`]));
    const walks0 = m.core.mmu.walks;
    const t0 = hrNow();
    const n = runUntil(m, () => m.exitCode !== null, 100_000_000);
    const ms = hrNow() - t0;
    const walks = m.core.mmu.walks - walks0;
    check(`sv32speed (${pages} pages): ran to its SRST, the timer interrupted it`, m.exitCode === 0 && /^s [0-9a-f]{8} t\n$/.test(text(out)), `${JSON.stringify(text(out))} exit ${m.exitCode}`);
    console.log(`     Linux mode, Sv32 on, ${pages} pages: ${n} instructions in ${ms.toFixed(0)} ms = ${(n / ms / 1000).toFixed(1)} MIPS, ${walks} page-table walks (${((walks / (rounds * 1024)) * 100).toFixed(0)}% of the page accesses)`);
  }
}

try {
  if (!clang) console.log('SKIP the C kernels: no clang found (install LLVM, put it on PATH, or set LDS_CLANG)');
  else cKernels();
} catch (e) {
  failed++;
  console.log(`FAIL ${e instanceof Error ? (e.stack ?? e.message) : String(e)}`);
} finally {
  rmSync(dir, { recursive: true, force: true });
}
console.log(failed ? `${failed} failed, ${passed} passed` : `all ${passed} passed`);
process.exitCode = failed ? 1 : 0;
