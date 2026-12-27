// The GDB remote stub (v4 C3) with a scripted RSP client:
//  1. framing: checksums, acks, a bad checksum, a resend on `-`, binary escapes
//  2. the stub against Rv32imCore running an assembled program: qSupported, target.xml, registers, CSRs, memory
//     (m / M / X), breakpoints on a symbol, continue / step / vCont, watchpoints (write, read, access), Ctrl-C, the
//     exit, detach and kill
//  2a. virtual memory: sv32DebugTranslate and the target's translate option (the OS machine's Linux mode)
//  2b. the RV32IM part's server with a stand-in bridge: the free run on the clock through the run gate
//  3. a C program (clang, when installed): a breakpoint on fib_rec, the core and the template circuit (through the
//     RV32I debugger's run control) stop at the same instruction with the same registers
//  4. electron/gdbServer.cjs over real TCP sockets
//  5. lldb attach smoke test, when an lldb is found (LDS_LLDB, PATH, C:\Program Files\LLVM\bin)
// usage (by run.mjs): node check.mjs <repo root>
import '../fast-diff/det';
import { spawn, spawnSync } from 'node:child_process';
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { connect, type Socket } from 'node:net';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { assemble } from '../../src/soc/asm/assembler';
import { rv32imAssembler } from '../../src/soc/rv32im/assembler';
import { Rv32imCore } from '../../src/soc/rv32im/cpu';
import { SocBusError, WRITE_TRANSACTION, type SocTransaction } from '../../src/soc/bus/transaction';
import { programFromElf, type ProgramImage } from '../../src/soc/program';
import { readElf, EM_RISCV } from '../../src/soc/elf/reader';
import { RspFramer, checksum, escapeBinary, framePacket, fromBytes, hexLe32, le32OfHex, toBytes } from '../../src/gdb/packet';
import { GdbStub } from '../../src/gdb/stub';
import { Rv32imGdbTarget } from '../../src/gdb/rv32imTarget';
import { TemplateGdbTarget } from '../../src/gdb/templateTarget';
import { GDB_FIRST_CSR } from '../../src/gdb/target';
import { sv32DebugTranslate } from '../../src/soc/rv32im/mmu';
import { createClockRunner, setKernelRuns, simulateCircuit } from '../../src/utils/circuitEngine';
import { registerSubcircuit } from '../../src/utils/subcircuitManager';
import { rv32iTemplate } from '../../src/presets/rv32i/template';
import { isRv32iReset, rv32iImageFromElf, withRv32iImage } from '../../src/rv32iProgram/load';
import { findDebugTarget } from '../../src/rv32iDebug/target';
import type { CircuitComponentInstance, CircuitWire } from '../../src/types/circuit';
import type { LdsGdb } from '../../src/gdb/net';
import { socManager } from '../../src/parts/shared/socRuntime';
import { cpuRuntime } from '../../src/parts/rv32im/runtime';
import { gdbSession, startGdbServer, stopGdbServer } from '../../src/parts/rv32im/gdb';
import { CANVAS_GDB_ID, canvasGdbSession, setCanvasGdbHost, startCanvasGdbServer, stopCanvasGdbServer } from '../../src/rv32iDebug/gdb';

const root = resolve(process.argv[2] ?? '.');
const req = createRequire(join(root, 'package.json'));
let passed = 0;
const failures: string[] = [];
function check(name: string, ok: boolean, detail = '') {
  if (ok) passed++;
  else failures.push(`${name}${detail ? ': ' + detail : ''}`);
}
const hex = (n: number | null | undefined) => (n === null || n === undefined ? String(n) : '0x' + (n >>> 0).toString(16).padStart(8, '0'));
/** Real time in ms (the det shim freezes Date.now and performance.now) */
const now = () => Number(process.hrtime.bigint()) / 1e6;
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

// ---------------------------------------------------------------- a bus for the core: ROM, RAM, EXIT
const RAM_BASE = 0x1000_0000;
const EXIT = 0xf000_0010;
class TestBus {
  readonly rom = new Uint8Array(64 * 1024);
  readonly ram = new Uint8Array(64 * 1024);
  exit: number | null = null;
  transact(t: SocTransaction): void {
    const size = t.access === 1 ? 1 : t.access === 2 ? 2 : 4;
    const a = t.address >>> 0;
    const write = (t.type & WRITE_TRANSACTION) !== 0;
    let mem: Uint8Array | null = null;
    let o = 0;
    if (a >= RAM_BASE && a + size <= RAM_BASE + this.ram.length) [mem, o] = [this.ram, a - RAM_BASE];
    else if (a + size <= this.rom.length) [mem, o] = [this.rom, a];
    if (a === EXIT && write) {
      this.exit = t.writeData >>> 0;
      return;
    }
    if (a >>> 28 === 0xf) {
      if (!write) t.readData = 0;
      return;
    }
    if (!mem) {
      t.error = SocBusError.noResponse;
      return;
    }
    // the program cannot write its ROM; the debugger can (gdb's load, software breakpoints of other stubs)
    if (write && mem === this.rom && !t.hidden) {
      t.error = SocBusError.readOnlyAccess;
      return;
    }
    if (write) for (let i = 0; i < size; i++) mem[o + i] = (t.writeData >>> (8 * i)) & 0xff;
    else {
      let v = 0;
      for (let i = 0; i < size; i++) v |= mem[o + i] << (8 * i);
      t.readData = v >>> 0;
    }
  }
  master(): string {
    return 'cpu';
  }
  load(image: ProgramImage): void {
    for (const c of image.chunks) {
      const a = c.address >>> 0;
      if (a >= RAM_BASE) this.ram.set(c.data, a - RAM_BASE);
      else this.rom.set(c.data, a);
    }
  }
}

function machine(image: ProgramImage) {
  const bus = new TestBus();
  bus.load(image);
  const core = new Rv32imCore(bus);
  core.reset(image.entry);
  const target = new Rv32imGdbTarget(core, { transact: (t) => bus.transact(t), exited: () => (bus.exit === null ? null : bus.exit & 0xff) });
  return { bus, core, target };
}

// ---------------------------------------------------------------- a scripted RSP client
class Client {
  private rx = '';
  noAck = false;
  /** acks seen, in order */
  acks = '';
  private readonly write: (bytes: Uint8Array) => void;
  constructor(write: (bytes: Uint8Array) => void) {
    this.write = write;
  }
  bytes(b: ArrayLike<number>): void {
    this.rx += fromBytes(b);
  }
  raw(s: string): void {
    this.write(toBytes(s));
  }
  last = '';
  send(data: string): void {
    this.last = data;
    this.raw(framePacket(data));
  }
  /** The next packet (acks before it are collected); throws after `ms` */
  async packet(ms = 3000): Promise<string> {
    const until = now() + ms;
    for (;;) {
      while (this.rx.length && (this.rx[0] === '+' || this.rx[0] === '-')) {
        this.acks += this.rx[0];
        this.rx = this.rx.slice(1);
      }
      const end = this.rx.indexOf('#');
      if (this.rx[0] === '$' && end > 0 && this.rx.length >= end + 3) {
        const data = this.rx.slice(1, end);
        const cs = parseInt(this.rx.slice(end + 1, end + 3), 16);
        this.rx = this.rx.slice(end + 3);
        if (cs !== checksum(data)) throw new Error(`bad checksum from the stub: ${data}`);
        if (!this.noAck) this.raw('+');
        return data;
      }
      if (now() > until) throw new Error(`no reply to ${this.last} (have ${JSON.stringify(this.rx.slice(0, 80))})`);
      await sleep(1);
    }
  }
  async cmd(data: string, ms?: number): Promise<string> {
    this.send(data);
    return this.packet(ms);
  }
  /** Nothing arrives within `ms` */
  async quiet(ms: number): Promise<boolean> {
    await sleep(ms);
    return !this.rx.includes('$');
  }
  pending(): string {
    return this.rx;
  }
}

function connectStub(target: Rv32imGdbTarget | TemplateGdbTarget, ends: string[] = []) {
  let stub: GdbStub;
  const client = new Client((b) => stub.receive(b));
  stub = new GdbStub(target, { send: (b) => client.bytes(b), onEnd: (how) => ends.push(how), sliceInstructions: 5000 });
  return { stub, client, ends };
}

const reg = (g: string, n: number) => le32OfHex(g.substr(8 * n, 8));
const stopPc = (reply: string) => {
  const m = /20:([0-9a-f]{8});/.exec(reply);
  return m ? le32OfHex(m[1]) : null;
};

// ---------------------------------------------------------------- 1. framing
{
  const f = new RspFramer();
  const ev = f.feed(toBytes('+$qC#b4-\x03$bad#00junk$g#67'));
  check('framer: ack, packet, nack, interrupt, bad, packet', JSON.stringify(ev.map((e) => e.kind)) === JSON.stringify(['ack', 'packet', 'nack', 'interrupt', 'bad', 'packet']), JSON.stringify(ev));
  const split = [...f.feed(toBytes('$m0,4')), ...f.feed(toBytes('#fd'))];
  check('framer: a packet split over two reads', split.length === 1 && split[0].kind === 'packet' && split[0].data === 'm0,4', JSON.stringify(split));
  check('escape: # $ } * escaped', escapeBinary('a#$}*b') === 'a}\x03}\x04}]}\x0ab');
  check('hexLe32 round trip', hexLe32(0x12345678) === '78563412' && le32OfHex('78563412') === 0x12345678);
}

// ---------------------------------------------------------------- 2. the stub against Rv32imCore
const SOURCE = `
        .text
        .org 0x0
_start:
        li   s0, 0x10000100     # the watched word
        li   a0, 0
        li   a1, 1
        li   a2, 10
loop:
        add  a0, a0, a1
        sw   a0, 0(s0)
        lw   t1, 0(s0)
        addi a1, a1, 1
        ble  a1, a2, loop
done:
        li   t0, 0xF0000010
        sw   a0, 0(t0)          # EXIT: a0 = 55
spin:
        j    spin
`;
const asm = assemble(SOURCE, rv32imAssembler);
if (!asm.ok || !asm.image) throw new Error('assembly failed: ' + JSON.stringify(asm.diagnostics));
const image = asm.image;
const sym = (name: string) => {
  const s = image.symbols.find((x) => x.name === name);
  if (!s) throw new Error(`no symbol ${name}`);
  return s.address >>> 0;
};
const LOOP = sym('loop');
const SPIN = sym('spin');
const DONE = sym('done');

{
  const { core, bus, target } = machine(image);
  const { stub, client, ends } = connectStub(target);

  // acks, a bad checksum, a resend
  const sup = await client.cmd('qSupported:multiprocess+;swbreak+;hwbreak+;xmlRegisters=i386');
  check('qSupported: features', ['PacketSize=4000', 'qXfer:features:read+', 'swbreak+', 'hwbreak+', 'vContSupported+', 'QStartNoAckMode+'].every((f) => sup.includes(f)), sup);
  check('ack mode: the stub acks a packet', client.acks.endsWith('+'));
  client.raw('$qC#00');
  await sleep(5);
  check('bad checksum: answered with -', client.pending() === '-' || client.acks.endsWith('-') || (await client.quiet(0)), client.pending());
  await client.quiet(5);
  // a `-` from us: the stub sends its last packet again
  client.send('qAttached');
  client.noAck = true; // hold our ack back, send a nack instead
  const first = await client.packet();
  client.raw('-');
  const again = await client.packet();
  client.raw('+');
  client.noAck = false;
  check('qAttached = 1, resent on -', first === '1' && again === '1', `${first} ${again}`);

  const noAck = await client.cmd('QStartNoAckMode');
  client.noAck = true;
  check('QStartNoAckMode: OK', noAck === 'OK');
  const acksBefore = client.acks.length;
  check('qC: thread 1', (await client.cmd('qC')) === 'QC1');
  check('no-ack mode: no more acks', client.acks.length === acksBefore, client.acks);
  check('qfThreadInfo / qsThreadInfo', (await client.cmd('qfThreadInfo')) === 'm1' && (await client.cmd('qsThreadInfo')) === 'l');
  check('Hg0 / Hc-1: OK', (await client.cmd('Hg0')) === 'OK' && (await client.cmd('Hc-1')) === 'OK');
  check('unknown packet: empty reply', (await client.cmd('qFooBar')) === '');
  check('vCont?', (await client.cmd('vCont?')) === 'vCont;c;C;s;S;t');

  // the target description in small pieces
  let xml = '';
  for (let off = 0; ; ) {
    const r = await client.cmd(`qXfer:features:read:target.xml:${off.toString(16)},200`);
    if (r[0] !== 'm' && r[0] !== 'l') {
      check('qXfer: reply', false, r);
      break;
    }
    const part = r.slice(1).replace(/\}(.)/g, (_, ch: string) => String.fromCharCode(ch.charCodeAt(0) ^ 0x20));
    xml += part;
    off += part.length;
    if (r[0] === 'l') break;
  }
  check('target.xml: riscv:rv32, cpu and csr features', xml.includes('<architecture>riscv:rv32</architecture>') && xml.includes('org.gnu.gdb.riscv.cpu') && xml.includes('org.gnu.gdb.riscv.csr'));
  check('target.xml: 32 x registers and pc', (xml.match(/<reg name="[a-z0-9]+" bitsize="32" type="[a-z_]+" regnum="([0-9]|[12][0-9]|3[0-2])"/g) ?? []).length === 33);
  check('target.xml: mstatus at 65 + 0x300', xml.includes(`name="mstatus" bitsize="32" type="int" regnum="${65 + 0x300}"`));
  check('qXfer: unknown annex', (await client.cmd('qXfer:features:read:foo.xml:0,100')).startsWith('E'));

  // registers
  const stop0 = await client.cmd('?');
  check('?: T05 at the entry', stop0.startsWith('T05') && stopPc(stop0) === 0 && stop0.includes('thread:1;'), stop0);
  const g0 = await client.cmd('g');
  check('g: 33 registers, pc 0', g0.length === 33 * 8 && reg(g0, 32) === 0, `${g0.length}`);
  // breakpoint on the symbol, continue, hit
  check('Z0 on loop', (await client.cmd(`Z0,${LOOP.toString(16)},4`)) === 'OK');
  const hit1 = await client.cmd('c');
  check('c: stops on the breakpoint (swbreak)', hit1.startsWith('T05') && hit1.includes('swbreak:;') && stopPc(hit1) === LOOP, hit1);
  check('p a0 = 0 on the first hit', le32OfHex(await client.cmd('pa')) === 0);
  const hit2 = await client.cmd('vCont;c');
  check('vCont;c: next hit, a0 = 1', stopPc(hit2) === LOOP && le32OfHex(await client.cmd('pa')) === 1 && core.read(10) === 1, hit2);
  check('core and stub agree on pc', core.pc === LOOP);
  // step
  check('z0 loop', (await client.cmd(`z0,${LOOP.toString(16)},4`)) === 'OK');
  const st = await client.cmd('s');
  check('s: one instruction', st.startsWith('T05') && !st.includes('swbreak') && stopPc(st) === LOOP + 4 && core.read(10) === 3, st);
  const st2 = await client.cmd('vCont;s:1');
  check('vCont;s:1: one more', stopPc(st2) === LOOP + 8, st2);
  check('stub sees no breakpoints', stub.breakpoints.size === 0);

  // registers: P, G
  check('P a2 = 0x1234', (await client.cmd(`Pc=${hexLe32(0x1234)}`)) === 'OK' && core.read(12) === 0x1234);
  check('P x0: ignored, reads 0', (await client.cmd(`P0=${hexLe32(7)}`)) === 'OK' && le32OfHex(await client.cmd('p0')) === 0);
  const g1 = await client.cmd('g');
  const g2 = g1.slice(0, 12 * 8) + hexLe32(10) + g1.slice(13 * 8);
  check('G: a2 back to 10', (await client.cmd('G' + g2)) === 'OK' && core.read(12) === 10);
  check('p beyond the registers: error', (await client.cmd('p21')).startsWith('E'));

  // CSRs
  const csr = (n: number) => (GDB_FIRST_CSR + n).toString(16);
  check('p mstatus: MPP = 3', le32OfHex(await client.cmd('p' + csr(0x300))) === 0x1800);
  check('p misa: RV32IM', le32OfHex(await client.cmd('p' + csr(0x301))) === 0x40001100);
  check('P mscratch', (await client.cmd(`P${csr(0x340)}=${hexLe32(0xcafe)}`)) === 'OK' && le32OfHex(await client.cmd('p' + csr(0x340))) === 0xcafe);
  check('p minstret counts', le32OfHex(await client.cmd('p' + csr(0xb02))) === core.csr.instret);
  check('P mhartid (read only): error', (await client.cmd(`P${csr(0xf14)}=${hexLe32(1)}`)).startsWith('E'));
  check('p of an unimplemented CSR: error', (await client.cmd('p' + csr(0x7c0))).startsWith('E'));

  // memory
  const code = await client.cmd('m0,10');
  const want = Array.from(bus.rom.subarray(0, 16), (b) => b.toString(16).padStart(2, '0')).join('');
  check('m: code bytes', code === want, `${code} want ${want}`);
  check('M: RAM write', (await client.cmd('M10000200,4:deadbeef')) === 'OK' && bus.ram[0x200] === 0xde && bus.ram[0x203] === 0xef);
  check('m: read back', (await client.cmd('m10000200,4')) === 'deadbeef');
  const bin = '\x23\x24\x7d\x2a\x00\xff';
  check('X: binary write with escapes', (await client.cmd(`X10000210,${bin.length.toString(16)}:${escapeBinary(bin)}`)) === 'OK');
  check('X: read back', (await client.cmd('m10000210,6')) === '23247d2a00ff');
  check('X probe of length 0', (await client.cmd('X10000210,0:')) === 'OK');
  check('m: unmapped address gives an error', (await client.cmd('m20000000,4')).startsWith('E'));
  check('m: partial read at the end of RAM', (await client.cmd('m1000fffe,4')).length === 4);
  check('M: the debugger may write the ROM', (await client.cmd('M100,2:1234')) === 'OK' && bus.rom[0x100] === 0x12);

  // watchpoints: write, read, access; the hit is reported before the access runs
  const WATCH = 0x10000100;
  const before = bus.ram[0x100] | (bus.ram[0x101] << 8);
  check('Z2 write watch', (await client.cmd(`Z2,${WATCH.toString(16)},4`)) === 'OK');
  const w1 = await client.cmd('c');
  const sw = sym('loop') + 4;
  check('watch hit: before the sw', w1.includes(`watch:${WATCH.toString(16)};`) && stopPc(w1) === sw, w1);
  check('watch hit: the store has not run', (bus.ram[0x100] | (bus.ram[0x101] << 8)) === before);
  check('z2', (await client.cmd(`z2,${WATCH.toString(16)},4`)) === 'OK');
  await client.cmd('s');
  check('step over the store: the new value', bus.ram[0x100] === (core.read(10) & 0xff));
  check('Z3 read watch on a byte of the word', (await client.cmd(`Z3,${(WATCH + 2).toString(16)},1`)) === 'OK');
  const w2 = await client.cmd('c');
  check('rwatch hit at the lw', w2.includes(`rwatch:${(WATCH + 2).toString(16)};`) && stopPc(w2) === sw + 4, w2);
  await client.cmd(`z3,${(WATCH + 2).toString(16)},1`);
  check('Z4 access watch', (await client.cmd(`Z4,${WATCH.toString(16)},4`)) === 'OK');
  const w3 = await client.cmd('c');
  check('awatch hit at the next sw', w3.includes(`awatch:${WATCH.toString(16)};`) && stopPc(w3) === sw, w3);
  const w4 = await client.cmd('c');
  check('awatch hit at the lw after it', w4.includes('awatch:') && stopPc(w4) === sw + 4, w4);
  await client.cmd(`z4,${WATCH.toString(16)},4`);
  check('watchpoints all removed', stub.watchpointCount === 0);

  // Ctrl-C in an endless loop, the run in time slices
  check('P pc = spin', (await client.cmd(`P20=${hexLe32(SPIN)}`)) === 'OK' && core.pc === SPIN);
  client.send('c');
  check('continue: no reply while running', await client.quiet(60));
  check('stub: running', stub.running);
  const instretBefore = core.csr.instret;
  await sleep(30);
  check('the event loop runs while the target does', core.csr.instret > instretBefore);
  client.raw('\x03');
  const intr = await client.packet();
  check('Ctrl-C: T02 at spin', intr.startsWith('T02') && stopPc(intr) === SPIN && !stub.running, intr);

  // c addr, the exit
  const exit = await client.cmd(`c${DONE.toString(16)}`);
  check('c addr: runs to the exit, W37 (a0 = 55 & 0xff)', exit === 'W' + (core.read(10) & 0xff).toString(16).padStart(2, '0'), `${exit} a0=${core.read(10)}`);

  // detach
  check('D: OK', (await client.cmd('D')) === 'OK');
  check('D: the session ended', ends.join() === 'detach');
  client.send('?');
  check('after D: no replies', await client.quiet(20));
}

// ---------------------------------------------------------------- 2a. virtual memory: Sv32 through satp (the OS machine's Linux mode)
{
  const bus = new TestBus();
  const core = new Rv32imCore(bus);
  const w32 = (a: number, v: number) => {
    const o = a - RAM_BASE;
    bus.ram.set([v & 0xff, (v >>> 8) & 0xff, (v >>> 16) & 0xff, v >>> 24], o);
  };
  const r32 = (a: number) => {
    const o = a - RAM_BASE;
    return (bus.ram[o] | (bus.ram[o + 1] << 8) | (bus.ram[o + 2] << 16) | (bus.ram[o + 3] << 24)) >>> 0;
  };
  const readWord = (pa: number): number | null => (pa >= RAM_BASE && pa + 4 <= RAM_BASE + bus.ram.length ? r32(pa) : null);
  // root table at RAM + 0, a second-level table at RAM + 0x1000; 0x4000_1000 -> RAM + 0x2000 (a 4 KB page without
  // its A bit), 0xC000_0000 -> 0x0000_0000 (a 4 MB megapage, the ROM), 0x8000_0000: an invalid entry
  const root = RAM_BASE;
  const l2 = RAM_BASE + 0x1000;
  const pte = (pa: number, flags: number) => (((pa >>> 12) << 10) | flags) >>> 0;
  w32(root + (0x40001000 >>> 22) * 4, pte(l2, 1));
  w32(l2 + ((0x40001000 >>> 12) & 0x3ff) * 4, pte(RAM_BASE + 0x2000, 1 | 2 | 4 | 16));
  w32(root + (0xc0000000 >>> 22) * 4, pte(0, 1 | 2 | 8));
  w32(root + (0x80000000 >>> 22) * 4, 0);
  const satp = (0x80000000 | (root >>> 12)) >>> 0;
  check('sv32DebugTranslate: a 4 KB user page', sv32DebugTranslate(0x40001234, satp, readWord) === RAM_BASE + 0x2234);
  check('sv32DebugTranslate: a megapage', sv32DebugTranslate(0xc0123456, satp, readWord) === 0x123456);
  check('sv32DebugTranslate: invalid / missing entries are unmapped', sv32DebugTranslate(0x80000000, satp, readWord) === null && sv32DebugTranslate(0x40002000, satp, readWord) === null);
  check('sv32DebugTranslate: Bare mode is the address itself', sv32DebugTranslate(0x40001234, 0, readWord) === 0x40001234);
  check('sv32DebugTranslate: no A / D update', (r32(l2 + 4) & 0xc0) === 0);
  bus.ram.set(toBytes('user!'), 0x2000);
  bus.rom.set(toBytes('kernel'), 0x10);
  const vt = new Rv32imGdbTarget(core, { transact: (t) => bus.transact(t), translate: (va) => sv32DebugTranslate(va, satp, readWord) });
  check('the target reads through translate: user and kernel addresses', fromBytes(vt.readMemory(0x40001000, 5) ?? []) === 'user!' && fromBytes(vt.readMemory(0xc0000010, 6) ?? []) === 'kernel');
  check('the target: a write through translate, an unmapped address fails', vt.writeMemory(0x40001004, toBytes('?')) && bus.ram[0x2004] === 0x3f && vt.readMemory(0x80000000, 4) === null);
  check('the target: a read stops short at an unmapped page', vt.readMemory(0x40001ffe, 4)?.length === 2);
}

// ---------------------------------------------------------------- 2b. the RV32IM part's server (src/parts/rv32im/gdb.ts)
// The page side with a stand-in for the desktop bridge: a free run on the clock, the run gate stopping the core
// before a breakpoint or a watched store, Ctrl-C, the panel's Pause, a new connection, detach (the core runs on).
{
  type Status = Parameters<Parameters<LdsGdb['onStatus']>[0]>[0];
  let rxCb: ((id: string, b: Uint8Array) => void) | null = null;
  let statusCb: ((s: Status) => void) | null = null;
  const opened: string[] = [];
  let toGdb: Client | null = null;
  const fake: LdsGdb = {
    open: (id, port) => opened.push(`${id}:${port}`),
    close: (id) => opened.push(`close ${id}`),
    send: (_id, b) => toGdb?.bytes(b),
    onRx: (cb) => ((rxCb = cb), () => {}),
    onStatus: (cb) => ((statusCb = cb), () => {}),
  };
  (globalThis as unknown as { window: unknown }).window = { ldsGdb: fake };
  const bus = new TestBus();
  bus.load(image);
  socManager.registerBus('gdb-bus', 'test', 'bus');
  socManager.attachSlave('gdb-bus', {
    key: 'gdb-mem',
    name: () => 'mem',
    startAddress: () => 0,
    sizeInBytes: () => 0x2000_0000,
    canHandle: (t) => t.address < 0x2000_0000,
    handle: (t) => bus.transact(t),
  });
  const rt = cpuRuntime({ key: 'cpu-part', busId: 'gdb-bus', name: 'RV32IM', resetVector: 0, plicBase: 0x0c00_0000, irqWidth: 0, epoch: 0 });
  check('part: core running after its reset', rt.core.runState === 'running');
  // the part's simulate() on rising clock edges
  const clock = (edges: number) => {
    for (let i = 0; i < edges; i++) if (!(rt.gate !== null && rt.core.runState === 'running' && rt.gate())) rt.core.tick();
  };
  check('part: start the server', startGdbServer('cpu-part', 3333) && opened.join() === 'cpu-part:3333');
  const connectPart = (connection: number) => {
    const c = new Client((b) => rxCb?.('cpu-part', b));
    toGdb = c;
    statusCb?.({ id: 'cpu-part', port: 3333, host: '127.0.0.1', listening: true, client: true, connection, remote: '127.0.0.1:5000' });
    return c;
  };
  const c = connectPart(1);
  check('part: attach halts the core', rt.core.runState === 'stopped');
  c.noAck = true;
  await c.cmd('QStartNoAckMode');
  check('part: Z0 loop', (await c.cmd(`Z0,${LOOP.toString(16)},4`)) === 'OK');
  c.send('c');
  await sleep(20);
  check('part: continue runs the core on the clock', rt.core.runState === 'running' && rt.gate !== null && gdbSession('cpu-part')?.running === true);
  clock(100);
  const hit = await c.packet();
  check('part: the gate stops at the breakpoint', hit.includes('swbreak') && stopPc(hit) === LOOP && rt.core.pc === LOOP && rt.core.runState === 'stopped' && rt.gate === null, hit);
  await c.cmd(`z0,${LOOP.toString(16)},4`);
  check('part: Z2 on the watched word', (await c.cmd('Z2,10000100,4')) === 'OK');
  c.send('c');
  await sleep(20);
  clock(100);
  const w = await c.packet();
  check('part: write watch before the sw', w.includes('watch:10000100;') && stopPc(w) === LOOP + 4, w);
  await c.cmd('z2,10000100,4');
  const s = await c.cmd('s');
  check('part: step', stopPc(s) === LOOP + 8, s);
  // a breakpoint on an interrupt handler: the entry and the handler's first instruction share a tick, the core asks
  // the stub again after the entry
  rt.core.writeCsr(0x305, DONE);
  rt.core.writeCsr(0x304, 0x800);
  rt.core.writeCsr(0x300, 0x8);
  check('part: Z0 on the handler', (await c.cmd(`Z0,${DONE.toString(16)},4`)) === 'OK');
  c.send('c');
  await sleep(20);
  clock(3);
  rt.core.csr.meip = true;
  clock(5);
  const irq = await c.packet();
  rt.core.csr.meip = false;
  check(
    'part: stops on the handler entered by an interrupt',
    irq.includes('swbreak') && stopPc(irq) === DONE && rt.core.csr.read(0x342) >>> 0 === 0x8000000b && rt.core.entryBreak === null && rt.gate === null,
    irq,
  );
  await c.cmd(`z0,${DONE.toString(16)},4`);
  rt.core.writeCsr(0x304, 0);
  // Ctrl-C while the clock runs
  await c.cmd(`P20=${hexLe32(SPIN)}`);
  c.send('c');
  await sleep(20);
  clock(50);
  c.raw('\x03');
  const intr = await c.packet();
  check('part: Ctrl-C', intr.startsWith('T02') && rt.core.runState === 'stopped' && rt.gate === null, intr);
  // the panel's Pause while gdb waits: an interrupt stop
  c.send('c');
  await sleep(20);
  clock(10);
  rt.core.toggleRun();
  const paused = await c.packet();
  check('part: the panel Pause reports T02', paused.startsWith('T02'), paused);
  // a new connection gets a new stub (ack mode again)
  const c2 = connectPart(2);
  c2.send('?');
  await c2.packet();
  check('part: new connection, fresh stub', c2.acks.includes('+'));
  check('part: D', (await c2.cmd('D')) === 'OK');
  check('part: detach lets the core run on', rt.core.runState === 'running');
  stopGdbServer('cpu-part');
  check('part: stop closes the server', opened.at(-1) === 'close cpu-part' && gdbSession('cpu-part') === undefined);
}

// ---------------------------------------------------------------- 2c. the canvas's server (src/rv32iDebug/gdb.ts)
// The template on a stand-in canvas: a packet pauses it, the server's runner goes on from its circuit, a continue
// stops at a breakpoint and the canvas shows where, a memory write lands in DMEM, the program's EXIT ends the session
// with W, a change on the canvas during a continue stops it.
{
  type Status = Parameters<Parameters<LdsGdb['onStatus']>[0]>[0];
  let rxCb: ((id: string, b: Uint8Array) => void) | null = null;
  let statusCb: ((s: Status) => void) | null = null;
  let toGdb: Client | null = null;
  const fake: LdsGdb = {
    open: () => {},
    close: () => {},
    send: (_id, b) => toGdb?.bytes(b),
    onRx: (cb) => ((rxCb = cb), () => {}),
    onStatus: (cb) => ((statusCb = cb), () => {}),
  };
  (globalThis as unknown as { window: unknown }).window = { ldsGdb: fake };
  const src = `
_start:
  li s0, 0x10000100
  li a0, 0
loop:
  addi a0, a0, 1
  sw a0, 0(s0)
  li t1, 5
  blt a0, t1, loop
  lui t0, 0xF0000
  sw a0, 16(t0)              # EXIT 5
spin:
  j spin
`;
  const asm2 = assemble(src, rv32imAssembler);
  const words: number[] = [];
  for (const ch of asm2.image!.chunks) for (let i = 0; i < ch.data.length; i += 4) words[(ch.address + i) >>> 2] = (ch.data[i] | (ch.data[i + 1] << 8) | (ch.data[i + 2] << 16) | (ch.data[i + 3] << 24)) >>> 0;
  const loop = asm2.image!.symbols.find((x) => x.name === 'loop')!.address;
  const tc = rv32iTemplate(Array.from(words, (w) => w ?? 0));
  tc.subcircuits.forEach(registerSubcircuit);
  const FAST = { timing: 'fast' } as const;
  const press = (cs: readonly CircuitComponentInstance[], on: boolean) => cs.map((c) => (isRv32iReset(c) ? { ...c, state: { ...c.state, on } } : c));
  const down = simulateCircuit(press(tc.components, true), tc.wires, undefined, FAST);
  const up = simulateCircuit(press(down.components, false), down.wires, undefined, FAST);
  const canvas = { components: up.components, wires: up.wires, running: true, pauses: 0, applied: 0 };
  setCanvasGdbHost({
    lists: () => ({ components: canvas.components, wires: canvas.wires, options: FAST }),
    apply: (c, w) => {
      canvas.components = c;
      canvas.wires = w;
      canvas.applied++;
    },
    pause: () => {
      const was = canvas.running;
      canvas.running = false;
      canvas.pauses++;
      return was;
    },
  });
  check('canvas: start the server', startCanvasGdbServer(4444));
  const c = new Client((b) => rxCb?.(CANVAS_GDB_ID, b));
  toGdb = c;
  statusCb?.({ id: CANVAS_GDB_ID, port: 4444, host: '127.0.0.1', listening: true, client: true, connection: 1, remote: '127.0.0.1:5001' });
  check('canvas: attach pauses the canvas, the target is found', !canvas.running && canvasGdbSession()?.debuggable === true);
  c.noAck = true;
  await c.cmd('QStartNoAckMode');
  const pc0 = await c.cmd('p20');
  check('canvas: pc at the entry', le32OfHex(pc0) === 0, pc0);
  check('canvas: Z0 on the store', (await c.cmd(`Z0,${(loop + 4).toString(16)},4`)) === 'OK');
  const hit = await c.cmd('c', 20000);
  const dmem = () => canvas.components.find((x) => x.label === 'DMEM');
  check('canvas: continue stops on the breakpoint, a0 = 1', hit.includes('swbreak') && stopPc(hit) === loop + 4 && le32OfHex(await c.cmd('pa')) === 1, hit);
  check('canvas: the canvas shows the stop', canvas.applied > 0 && findDebugTarget(canvas.components).pc !== null);
  check('canvas: M into DMEM', (await c.cmd('M10000200,4:78563412')) === 'OK' && (await c.cmd('m10000200,4')) === '78563412');
  const page = (dmem()?.state.memPages as Record<string, number[]> | undefined)?.['0'];
  check('canvas: the write is in the canvas DMEM', page?.[0x80] === 0x12345678, String(page?.[0x80]));
  await c.cmd(`z0,${(loop + 4).toString(16)},4`);
  const end = await c.cmd('c', 20000);
  check('canvas: the EXIT ends with W05', end === 'W05', end);
  // RESET on the canvas: the server goes on from it; the EXIT patched into a jump back to loop (an IMEM write)
  canvas.components = [...up.components];
  canvas.wires = up.wires;
  check('canvas: after RESET on the canvas, the pc is the entry again', le32OfHex(await c.cmd('p20')) === 0);
  const jl = assemble('l:\n nop\n nop\n nop\n nop\n j l\n', rv32imAssembler).image!.chunks[0].data.slice(16, 20);
  const jlHex = [...jl].map((b) => b.toString(16).padStart(2, '0')).join('');
  check('canvas: M into IMEM', (await c.cmd(`M${(loop + 16).toString(16)},4:${jlHex}`)) === 'OK' && (await c.cmd(`m${(loop + 16).toString(16)},4`)) === jlHex);
  // a change on the canvas while a continue runs: the continue stops (T02), the server goes on from the canvas
  c.send('c');
  await sleep(50);
  canvas.components = [...canvas.components];
  const intr = await c.packet(3000);
  check('canvas: a change on the canvas stops the continue', intr.startsWith('T02'), intr);
  check('canvas: D', (await c.cmd('D')) === 'OK');
  stopCanvasGdbServer();
  setCanvasGdbHost(null);
  check('canvas: stopped', canvasGdbSession() === undefined);
}

// k and vKill end the session without a reply / with OK
{
  const { target } = machine(image);
  const { client, ends } = connectStub(target);
  client.send('k');
  check('k: no reply', await client.quiet(20));
  check('k: the session ended', ends.join() === 'kill');
  const m2 = machine(image);
  const s2 = connectStub(m2.target);
  check('vKill: OK', (await s2.client.cmd('vKill;1')) === 'OK' && s2.ends.join() === 'kill');
}

// an ebreak without a trap handler: SIGTRAP; an illegal instruction: SIGILL
{
  const r = assemble('.org 0\n li a0, 1\n ebreak\n .word 0\n', rv32imAssembler);
  const { target } = machine(r.image!);
  const { client } = connectStub(target);
  const t1 = await client.cmd('c');
  check('ebreak: T05', t1.startsWith('T05') && !t1.includes('swbreak'), t1);
  const t2 = await client.cmd('c');
  check('illegal instruction: T04', t2.startsWith('T04'), t2);
}

// ---------------------------------------------------------------- 3. a C program: the core and the template
interface Compiler {
  probe(): Promise<{ available: boolean }>;
  compile(r: { runId: string; files: Record<string, string>; optimization: string }): Promise<{ ok: boolean; elf?: Uint8Array; log: string }>;
}
const { createRv32iCompiler } = req('./electron/rv32iCompiler.cjs') as { createRv32iCompiler(o: object): Compiler };
const clang = process.env.LDS_CLANG;
const compiler = createRv32iCompiler({ readSettings: () => (clang ? { toolPaths: { clang: resolve(clang) } } : {}) });
let elf: Uint8Array | null = null;
if (!(await compiler.probe()).available) console.log('SKIP the C program part: no clang found (install LLVM, or set LDS_CLANG)');
else {
  const source = readFileSync(join(root, 'tests', 'rv32i-c', 'programs', 'fib.c'), 'utf8');
  const compiled = await compiler.compile({ runId: 'gdb', files: { 'fib.c': `#define LDS_SMALL 1\n#line 1\n${source}` }, optimization: '-O0' });
  if (!compiled.ok || !compiled.elf) throw new Error(`compile failed: ${compiled.log}`);
  elf = compiled.elf;
  const program = programFromElf(readElf(elf, { machine: EM_RISCV, littleEndian: true }));
  const fib = program.symbols.find((s) => s.name === 'fib_rec')?.address;
  check('ELF: fib_rec symbol', fib !== undefined);

  // the core
  const m = machine(program);
  const core = connectStub(m.target);
  check('core: Z0 fib_rec', (await core.client.cmd(`Z0,${fib!.toString(16)},4`)) === 'OK');
  const coreHits: string[] = [];
  for (let i = 0; i < 3; i++) coreHits.push(await core.client.cmd('c'));
  check('core: three hits at fib_rec', coreHits.every((h) => h.includes('swbreak') && stopPc(h) === fib), coreHits.join(' | '));
  const coreRegs = await core.client.cmd('g');

  // the template circuit, through the debugger's run control
  const t0 = rv32iTemplate();
  t0.subcircuits.forEach(registerSubcircuit);
  setKernelRuns(true);
  const loaded = rv32iImageFromElf(elf);
  if (!loaded.ok) throw new Error('load');
  const comps = withRv32iImage(t0.components, loaded.image);
  if (!Array.isArray(comps)) throw new Error('load');
  const FAST = { timing: 'fast' } as const;
  const press = (cs: readonly CircuitComponentInstance[], on: boolean) => cs.map((c) => (isRv32iReset(c) ? { ...c, state: { ...c.state, on } } : c));
  const reset = (cs: readonly CircuitComponentInstance[], wires: CircuitWire[]) => {
    const down = simulateCircuit(press(cs, true), wires, undefined, FAST);
    return simulateCircuit(press(down.components, false), down.wires, undefined, FAST);
  };
  const start = reset(comps, t0.wires);
  const runner = createClockRunner();
  runner.resume(start.components, start.wires, FAST);
  const tt = new TemplateGdbTarget({ runner, target: findDebugTarget(start.components), options: FAST });
  const tpl = connectStub(tt);
  check('template: Z0 fib_rec', (await tpl.client.cmd(`Z0,${fib!.toString(16)},4`)) === 'OK');
  const tplHits: string[] = [];
  for (let i = 0; i < 3; i++) tplHits.push(await tpl.client.cmd('c', 60000));
  check('template: three hits at fib_rec', tplHits.every((h) => h.includes('swbreak') && stopPc(h) === fib), tplHits.join(' | '));
  const tplRegs = await tpl.client.cmd('g');
  check('template: g equals the core at the third hit', tplRegs === coreRegs, `\n${tplRegs}\n${coreRegs}`);
  const sp = reg(coreRegs, 2)!;
  check('template: stack memory equals the core', (await tpl.client.cmd(`m${sp.toString(16)},20`)) === (await core.client.cmd(`m${sp.toString(16)},20`)));
  check('template: code memory equals the ELF', (await tpl.client.cmd(`m${fib!.toString(16)},10`)) === (await core.client.cmd(`m${fib!.toString(16)},10`)));
  const ts = await tpl.client.cmd('s', 10000);
  const cs = await core.client.cmd('s');
  check('template: step agrees with the core', stopPc(ts) === stopPc(cs) && stopPc(ts) === fib! + 4, `${ts} ${cs}`);
  check('template: register writes refused', (await tpl.client.cmd(`Pa=${hexLe32(1)}`)).startsWith('E'));
  const was = await tpl.client.cmd('m10000000,4');
  check('template: memory write into DMEM', (await tpl.client.cmd('M10000001,2:abcd')) === 'OK' && (await tpl.client.cmd('m10000000,4')) === was.slice(0, 2) + 'abcd' + was.slice(6), was);
  check('template: memory write outside IMEM / DMEM refused', (await tpl.client.cmd('M20000000,1:00')).startsWith('E'));
  await tpl.client.cmd(`M10000000,4:${was}`);
  // a write watchpoint on the stack slot the next store uses
  await core.client.cmd(`z0,${fib!.toString(16)},4`);
  await tpl.client.cmd(`z0,${fib!.toString(16)},4`);
  const slot = sp - 4;
  await core.client.cmd(`Z2,${(slot - 60).toString(16)},40`);
  await tpl.client.cmd(`Z2,${(slot - 60).toString(16)},40`);
  const cw = await core.client.cmd('c');
  const tw = await tpl.client.cmd('c', 60000);
  check('template: write watchpoint stops where the core does', cw.includes('watch:') && cw === tw, `${tw} vs ${cw}`);
}

// ---------------------------------------------------------------- 4. electron/gdbServer.cjs over TCP
const { createGdbHub } = req('./electron/gdbServer.cjs') as {
  createGdbHub(h: { onRx(id: string, b: Uint8Array): void; onStatus(s: Record<string, unknown>): void }): {
    open(id: string, port: number): void;
    close(id: string): void;
    send(id: string, b: ArrayLike<number>): void;
    setLan(on: boolean): boolean;
    closeAll(): void;
    _entries: Map<string, { listening: boolean }>;
  };
};
const statuses: Record<string, unknown>[] = [];
const stubs = new Map<string, GdbStub>();
const tcpMachine = machine(image);
const hub = createGdbHub({
  onRx: (id, b) => stubs.get(id)?.receive(b),
  onStatus: (s) => {
    statuses.push(s);
    // a new connection: a new stub, as the page does
    const id = String(s.id);
    if (s.client && (stubs.get(id) as unknown as { conn?: number })?.conn !== s.connection) {
      stubs.get(id)?.close();
      const stub = new GdbStub(tcpMachine.target, { send: (b) => hub.send(id, b) });
      (stub as unknown as { conn: number }).conn = Number(s.connection);
      stubs.set(id, stub);
    }
    if (!s.client) {
      stubs.get(id)?.close();
      stubs.delete(id);
    }
  },
});
const waitStatus = async (pred: (s: Record<string, unknown>) => boolean, ms = 3000) => {
  const until = now() + ms;
  while (now() < until) {
    const s = statuses.find(pred);
    if (s) return s;
    await sleep(2);
  }
  return null;
};
const tcpClient = (port: number) =>
  new Promise<{ sock: Socket; client: Client; closed: () => boolean }>((res, rej) => {
    const sock = connect({ port, host: '127.0.0.1' });
    let closed = false;
    const client = new Client((b) => sock.write(b));
    sock.on('data', (d) => client.bytes(d));
    sock.on('close', () => (closed = true));
    sock.on('error', rej);
    sock.on('connect', () => res({ sock, client, closed: () => closed }));
  });
let tcpPort = 0;
for (const candidate of [43333, 43334, 43335, 43336, 43337]) {
  statuses.length = 0;
  hub.open('cpu1', candidate);
  const s = await waitStatus((x) => x.listening === true || typeof x.error === 'string');
  if (s?.listening) {
    tcpPort = candidate;
    break;
  }
  hub.close('cpu1');
}
check('tcp: listening on 127.0.0.1', tcpPort !== 0 && statuses.some((s) => s.host === '127.0.0.1' && s.listening));
if (tcpPort) {
  const a = await tcpClient(tcpPort);
  await waitStatus((s) => s.client === true && s.connection === 1);
  const sup = await a.client.cmd('qSupported:swbreak+');
  check('tcp: qSupported over the socket', sup.includes('qXfer:features:read+'), sup);
  const g = await a.client.cmd('g');
  check('tcp: g', g.length === 33 * 8);
  // a second client is turned away while the first is connected
  const b = await tcpClient(tcpPort);
  await sleep(50);
  check('tcp: second client closed', b.closed());
  check('tcp: first client still served', (await a.client.cmd('qC')) === 'QC1');
  // a busy hub: another part cannot take the same port
  statuses.length = 0;
  hub.open('cpu2', tcpPort);
  const busy = await waitStatus((s) => s.id === 'cpu2' && typeof s.error === 'string');
  check('tcp: the port in use is reported', busy?.error === 'EADDRINUSE', JSON.stringify(busy));
  hub.close('cpu2');
  // Ctrl-C over the socket
  check('tcp: P pc = spin', (await a.client.cmd(`P20=${hexLe32(SPIN)}`)) === 'OK');
  a.client.send('c');
  await sleep(30);
  a.client.raw('\x03');
  const intr = await a.client.packet();
  check('tcp: Ctrl-C stops the run at spin', intr.startsWith('T02') && stopPc(intr) === SPIN, intr);
  a.sock.destroy();
  await waitStatus((s) => s.client === false && s.connection === 1);
  // a new connection gets a fresh stub (acks again)
  const c = await tcpClient(tcpPort);
  await waitStatus((s) => s.client === true && s.connection === 2);
  c.client.send('qC');
  const qc = await c.client.packet();
  check('tcp: new connection, new stub in ack mode', qc === 'QC1' && c.client.acks.includes('+'));
  // the network setting moves the server to 0.0.0.0 and drops the client
  statuses.length = 0;
  hub.setLan(true);
  const lanUp = await waitStatus((s) => s.host === '0.0.0.0' && s.listening === true);
  await sleep(30);
  check('tcp: network setting listens on 0.0.0.0, client dropped', !!lanUp && c.closed());
  hub.setLan(false);
  await waitStatus((s) => s.host === '127.0.0.1' && s.listening === true);
  statuses.length = 0;
  hub.close('cpu1');
  check('tcp: close reports closed', !!(await waitStatus((s) => s.closed === true)));
}
hub.closeAll();

// ---------------------------------------------------------------- 5. lldb attach smoke test
function findLldb(): string | null {
  const exe = process.platform === 'win32' ? 'lldb.exe' : 'lldb';
  const cands = [process.env.LDS_LLDB, join(root, 'build', 'llvm', 'bin', exe), 'C:\\Program Files\\LLVM\\bin\\lldb.exe'].filter((x): x is string => !!x);
  for (const c of cands) if (existsSync(c)) return c;
  const r = spawnSync(exe, ['--version'], { encoding: 'utf8' });
  return r.status === 0 ? exe : null;
}
const lldb = findLldb();
const gdbOnPath = ['riscv64-unknown-elf-gdb', 'riscv32-unknown-elf-gdb', 'gdb-multiarch'].find((g) => spawnSync(g, ['--version']).status === 0);
console.log(`gdb on PATH: ${gdbOnPath ?? 'none (no gdb attach test)'}`);
if (!lldb || !elf) console.log(`SKIP the lldb smoke test: ${!lldb ? 'no lldb found (set LDS_LLDB)' : 'no ELF (no clang)'}`);
else {
  const dir = mkdtempSync(join(tmpdir(), 'lds-gdb-'));
  const elfPath = join(dir, 'fib.elf');
  writeFileSync(elfPath, elf);
  const program = programFromElf(readElf(elf, { machine: EM_RISCV, littleEndian: true }));
  const fib = program.symbols.find((s) => s.name === 'fib_rec')!.address;
  const m = machine(program);
  const log: string[] = [];
  let stub: GdbStub | null = null;
  const lhub = createGdbHub({
    onRx: (_id, b) => {
      log.push('> ' + fromBytes(b).slice(0, 120));
      stub?.receive(b);
    },
    onStatus: (s) => {
      if (s.client && !stub) stub = new GdbStub(m.target, { send: (b) => { log.push('< ' + fromBytes(b).slice(0, 120)); lhub.send('lldb', b); } });
    },
  });
  let port = 0;
  for (const p of [43340, 43341, 43342, 43343]) {
    lhub.open('lldb', p);
    await sleep(100);
    if (lhub._entries.get('lldb')?.listening) {
      port = p;
      break;
    }
    lhub.close('lldb');
  }
  const args = [
    elfPath,
    '-b',
    '-o', `gdb-remote 127.0.0.1:${port}`,
    '-o', 'register read pc',
    '-o', `breakpoint set --address 0x${fib.toString(16)}`,
    '-o', 'continue',
    '-o', 'register read pc',
    '-o', 'stepi',
    '-o', 'register read pc',
    '-o', 'detach',
  ];
  const out = await new Promise<string>((res) => {
    const p = spawn(lldb, args, { stdio: ['ignore', 'pipe', 'pipe'] });
    let text = '';
    p.stdout.on('data', (d) => (text += d));
    p.stderr.on('data', (d) => (text += d));
    const timer = setTimeout(() => p.kill(), 60000);
    p.on('close', () => {
      clearTimeout(timer);
      res(text);
    });
  });
  const pcs = [...out.matchAll(/pc = 0x([0-9a-f]+)/g)].map((x) => parseInt(x[1], 16));
  const ok = pcs.length >= 3 && pcs[0] === program.entry && pcs[1] === fib && pcs[2] === fib + 4;
  check('lldb: attach, breakpoint on fib_rec, continue, stepi, detach', ok, `pcs ${pcs.map(hex).join(' ')}\n${out}\n${log.slice(-40).join('\n')}`);
  if (ok) console.log(`lldb (${lldb}): attached, stopped at fib_rec ${hex(fib)}, stepped`);
  lhub.closeAll();
  rmSync(dir, { recursive: true, force: true });
}

console.log(`gdb stub: ${passed} passed, ${failures.length} failed`);
for (const f of failures) console.log('FAIL ' + f);
process.exit(failures.length ? 1 : 0);
