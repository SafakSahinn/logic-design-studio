// The fast behavioural cores (src/soc/rv32im/cpu.ts, src/soc/nios2/cpu.ts) against copies of the cores as they were
// before the speed work (ref/, commit 3cd940e): random instruction streams, self-modifying code, faults, traps,
// interrupts, breakpoints, run / stop / step / reset, run side by side on identical buses. After every action the two
// must agree on the whole visible state: pc, registers (and which are valid), the last written register, run state,
// halt message, CSRs / control registers, the bus transactions (type, address, data, width, master, result) and, read
// at random moments (the trace is made lazily now), the execution trace. The SoC memory (paged now) likewise against
// its old copy, with the same random values for words never written.
// Exits with code 1 on the first difference. usage: npm run test:core-diff [-- --steps=200000 --seed=1]
import { READ_TRANSACTION, SocBusError, SocTransaction, WRITE_TRANSACTION, type SocAccess } from '../../src/soc/bus/transaction';
import { SocMemory } from '../../src/soc/memory/memory';
import { Nios2Core } from '../../src/soc/nios2/cpu';
import { OP, OPX, R_TYPE } from '../../src/soc/nios2/isa';
import { IMPLEMENTED_CSRS } from '../../src/soc/rv32im/csr';
import { Rv32imCore } from '../../src/soc/rv32im/cpu';
import { OPC } from '../../src/soc/rv32im/isa';
import { Nios2Core as RefNios2Core } from './ref/nios2Cpu';
import { SocMemory as RefSocMemory } from './ref/memory';
import { Rv32imCore as RefRv32imCore } from './ref/rv32imCpu';

const arg = (name: string, d: number) => Number(process.argv.find((a) => a.startsWith(`--${name}=`))?.slice(name.length + 3) ?? d);
const STEPS = arg('steps', 200_000);
const SEEDS = arg('seeds', 4);
const FIRST_SEED = arg('seed', 1);

function rng(seed: number) {
  let s = (seed * 0x9e3779b1) >>> 0 || 1;
  return () => {
    s ^= s << 13;
    s ^= s >>> 17;
    s ^= s << 5;
    return (s >>> 0) / 0x100000000;
  };
}
const int = (r: () => number, n: number) => Math.floor(r() * n);

/** The address space mirrored on 8 KB (so pcs alias in the decode cache); its top eighth answers with a bus error */
const SPACE = 0x10000;
const STORE_MASK = 0x1fff;

class DiffBus {
  readonly mem: Uint8Array;
  readonly log: string[] = [];
  constructor(image: Uint8Array) {
    this.mem = image.slice();
  }
  transact(t: SocTransaction): void {
    const a = t.address >>> 0;
    const size = t.access === 1 ? 1 : t.access === 2 ? 2 : 4;
    if (a >>> 29 === 7) t.error = SocBusError.noResponse;
    else if ((t.type & WRITE_TRANSACTION) !== 0) {
      for (let i = 0; i < size; i++) this.mem[(a + i) & STORE_MASK] = (t.writeData >>> (8 * i)) & 0xff;
    } else {
      let v = 0;
      for (let i = 0; i < size; i++) v |= this.mem[(a + i) & STORE_MASK] << (8 * i);
      t.readData = v >>> 0;
    }
    this.log.push(`${t.type},${t.address},${t.writeData},${t.access},${t.master},${t.readData},${t.error}`);
  }
  master(): string {
    return 'cpu';
  }
}

// ---------------- RV32IM ----------------

function rvWord(r: () => number): number {
  const reg = () => (r() < 0.5 ? int(r, 8) : int(r, 32));
  const rd = reg();
  const rs1 = reg();
  const rs2 = reg();
  const f3 = int(r, 8);
  const imm12 = r() < 0.6 ? int(r, 64) - 32 : int(r, 4096);
  const x = r();
  if (x < 0.03) return (r() * 0x100000000) >>> 0; // anything (mostly illegal)
  if (x < 0.07) {
    // a csr access, often to mtvec / mstatus / mie / mepc, sometimes to an unimplemented or read-only one
    const csrs = [0x305, 0x300, 0x304, 0x341, 0x340, 0x342, 0x343, 0x344, 0xb00, 0xb02, 0xb80, 0xb82, 0xc00, 0xc01, 0xf14, 0x7b0, 0x123, 0x301];
    const csr = csrs[int(r, csrs.length)];
    return ((csr << 20) | (rs1 << 15) | ((f3 === 0 || f3 === 4 ? 1 : f3) << 12) | (rd << 7) | OPC.SYSTEM) >>> 0;
  }
  if (x < 0.085) return [0x00000073, 0x00100073, 0x30200073, 0x10500073, 0x0ff0000f, 0x8330000f][int(r, 6)];
  const opc = [OPC.LUI, OPC.AUIPC, OPC.JAL, OPC.JALR, OPC.BRANCH, OPC.BRANCH, OPC.LOAD, OPC.LOAD, OPC.STORE, OPC.STORE, OPC.OP_IMM, OPC.OP_IMM, OPC.OP_IMM, OPC.OP, OPC.OP, OPC.OP][int(r, 16)];
  if (opc === OPC.LUI || opc === OPC.AUIPC) return ((int(r, 0x100000) << 12) | (rd << 7) | opc) >>> 0;
  if (opc === OPC.JAL) {
    const off = (int(r, 256) - 128) * 2;
    const e = (((off >> 20) & 1) << 31) | (((off >> 1) & 0x3ff) << 21) | (((off >> 11) & 1) << 20) | (((off >> 12) & 0xff) << 12);
    return (e | ((r() < 0.5 ? 0 : rd) << 7) | opc) >>> 0;
  }
  if (opc === OPC.BRANCH) {
    const off = (int(r, 128) - 64) * 2;
    const e = (((off >> 12) & 1) << 31) | (((off >> 5) & 0x3f) << 25) | (((off >> 1) & 0xf) << 8) | (((off >> 11) & 1) << 7);
    return (e | (rs2 << 20) | (rs1 << 15) | (f3 << 12) | opc) >>> 0;
  }
  if (opc === OPC.STORE) return ((((imm12 >> 5) & 0x7f) << 25) | (rs2 << 20) | (rs1 << 15) | (int(r, 4) << 12) | ((imm12 & 0x1f) << 7) | opc) >>> 0;
  if (opc === OPC.OP) {
    const f7 = [0, 0, 1, 0x20][int(r, 4)];
    return ((f7 << 25) | (rs2 << 20) | (rs1 << 15) | (f3 << 12) | (rd << 7) | opc) >>> 0;
  }
  if (opc === OPC.OP_IMM && (f3 === 1 || f3 === 5)) return (((r() < 0.3 ? 0x400 : 0) | int(r, 32)) << 20 | (rs1 << 15) | (f3 << 12) | (rd << 7) | opc) >>> 0;
  if (opc === OPC.LOAD) return (((imm12 & 0xfff) << 20) | (rs1 << 15) | ([0, 1, 2, 4, 5, 3][int(r, 6)] << 12) | (rd << 7) | opc) >>> 0;
  return (((imm12 & 0xfff) << 20) | (rs1 << 15) | ((opc === OPC.JALR ? 0 : f3) << 12) | (rd << 7) | opc) >>> 0;
}

function image(r: () => number, word: (r: () => number) => number): Uint8Array {
  const m = new Uint8Array(STORE_MASK + 1);
  const dv = new DataView(m.buffer);
  for (let i = 0; i < m.length; i += 4) dv.setUint32(i, word(r), true);
  return m;
}

type AnyRv = Rv32imCore | RefRv32imCore;
function rvState(c: AnyRv, bus: DiffBus, withTrace: boolean): string {
  const csr = IMPLEMENTED_CSRS.map((n) => c.csr.read(n));
  return JSON.stringify({
    pc: c.pc, regs: [...c.regs], valid: c.valid, last: c.lastWritten, run: c.runState, halt: c.halt, csr,
    cy: c.csr.cycles, ir: c.csr.instret, tv: c.csr.mtvecSet, meip: c.csr.meip, entry: c.entryPoint, log: bus.log,
    ...(withTrace ? { trace: c.trace } : {}),
  });
}

function diffRv(seed: number): string | null {
  const r = rng(seed);
  const img = image(r, rvWord);
  // most runs start at 0 with a trap handler set (mtvec = 0x100), so faults trap instead of halting the core
  const pro = new DataView(img.buffer);
  pro.setUint32(0, 0x10000293, true); // addi t0, zero, 0x100
  pro.setUint32(4, 0x30529073, true); // csrw mtvec, t0
  const busA = new DiffBus(img);
  const busB = new DiffBus(img);
  const a = new RefRv32imCore(busA);
  const b = new Rv32imCore(busB);
  const both = (f: (c: AnyRv) => unknown) => [f(a), f(b)];
  both((c) => c.toggleRun());
  let last = '';
  for (let i = 0; i < STEPS; i++) {
    // a halted core is mostly started again (one stuck on an error often reset), so most actions run instructions
    const x = a.runState === 'error' && r() < 0.3 ? 0.97 : a.runState !== 'running' && r() < 0.5 ? 0.95 : r();
    let what = 'tick';
    if (x < 0.9) {
      const [ra, rb] = both((c) => c.tick());
      if (ra !== rb) return `seed ${seed} step ${i}: tick returned ${ra} / ${rb}`;
      if (ra) executed++;
    } else if (x < 0.93) {
      what = 'step';
      both((c) => c.step());
    } else if (x < 0.965) {
      what = 'toggleRun';
      both((c) => c.toggleRun());
    } else if (x < 0.975) {
      const entry = r() < 0.7 ? (r() < 0.5 ? undefined : 0) : int(r, SPACE / 4) * 4 + (r() < 0.05 ? 2 : 0);
      what = `reset ${entry}`;
      const run = r() < 0.8;
      both((c) => {
        c.reset(entry);
        if (run) c.toggleRun();
      });
    } else if (x < 0.99) {
      const pc = r() < 0.5 ? a.pc : int(r, SPACE / 4) * 4;
      const on = r() < 0.6;
      what = `breakpoint ${pc} ${on}`;
      both((c) => (on ? c.breakpoints.add(pc) : c.breakpoints.delete(pc)));
    } else {
      const v = r() < 0.5;
      what = `meip ${v}`;
      both((c) => (c.csr.meip = v));
    }
    const withTrace = r() < 0.15;
    const sa = rvState(a, busA, withTrace);
    const sb = rvState(b, busB, withTrace);
    busA.log.length = 0;
    busB.log.length = 0;
    if (sa !== sb) return `RV32IM seed ${seed} step ${i} (${what}, before: ${last}):\n  ref  ${sa.slice(0, 1500)}\n  fast ${sb.slice(0, 1500)}`;
    last = what;
  }
  return null;
}

// ---------------- Nios II ----------------

const NIOS_OPS = Object.values(OP);
const NIOS_OPX = Object.values(OPX);

function niosWord(r: () => number): number {
  const reg = () => (r() < 0.5 ? int(r, 8) : int(r, 32));
  const x = r();
  if (x < 0.03) return (r() * 0x100000000) >>> 0;
  if (x < 0.45) {
    // R-type: imm5 is used by the shifts / rotates by an immediate and by rdctl / wrctl / trap / break
    const opx = NIOS_OPX[int(r, NIOS_OPX.length)];
    const imm5 = r() < 0.6 ? 0 : int(r, 32);
    const special = r() < 0.3;
    const ra = special ? (r() < 0.5 ? 29 : 31) : reg();
    return ((ra << 27) | (reg() << 22) | ((special ? 0 : reg()) << 17) | (opx << 11) | (imm5 << 6) | R_TYPE) >>> 0;
  }
  const op = NIOS_OPS[int(r, NIOS_OPS.length)];
  const imm = r() < 0.6 ? (int(r, 64) - 32) & 0xffff : int(r, 0x10000);
  const a = op === OP.br ? 0 : reg();
  const b = op === OP.br ? 0 : reg();
  if (op === OP.call || op === OP.jmpi) return ((int(r, SPACE / 4) << 6) | op) >>> 0;
  return ((a << 27) | (b << 22) | (imm << 6) | op) >>> 0;
}

type AnyNios = Nios2Core | RefNios2Core;
function niosState(c: AnyNios, bus: DiffBus, withTrace: boolean): string {
  const ctl = [0, 1, 2, 3, 4, 5, 6, 7].map((n) => c.readControl(n));
  return JSON.stringify({
    pc: c.pc, regs: [...c.regs], valid: c.valid, last: c.lastWritten, run: c.runState, halt: c.halt, ctl,
    st: [c.status, c.estatus, c.bstatus, c.ienable, c.exception, c.irqLines, c.nrOfIrqs, c.ipending, c.cycles],
    custom: [c.customOut, c.customStart, c.customBusy], entry: c.entryPoint, log: bus.log,
    ...(withTrace ? { trace: c.trace } : {}),
  });
}

function niosPorts(bus: DiffBus, seed: number) {
  const r = rng(seed ^ 0x5555);
  return {
    transact: (t: SocTransaction) => bus.transact(t),
    master: () => 'nios',
    customDone: () => (r() < 0.05 ? null : r() < 0.6),
    customResult: () => (r() < 0.05 ? null : (r() * 0x100000000) >>> 0),
  };
}

function diffNios(seed: number): string | null {
  const r = rng(seed + 1000);
  const img = image(r, niosWord);
  const busA = new DiffBus(img);
  const busB = new DiffBus(img);
  const a = new RefNios2Core(niosPorts(busA, seed));
  const b = new Nios2Core(niosPorts(busB, seed));
  const both = (f: (c: AnyNios) => unknown) => [f(a), f(b)];
  both((c) => {
    c.nrOfIrqs = 4;
    c.toggleRun();
  });
  let last = '';
  for (let i = 0; i < STEPS; i++) {
    // a halted core is mostly started again (one stuck on an error often reset), so most actions run instructions
    const x = a.runState === 'error' && r() < 0.3 ? 0.97 : a.runState !== 'running' && r() < 0.5 ? 0.95 : r();
    let what = 'tick';
    if (x < 0.9) {
      const [ra, rb] = both((c) => c.tick());
      if (ra !== rb) return `Nios II seed ${seed} step ${i}: tick returned ${ra} / ${rb}`;
      if (ra) executed++;
    } else if (x < 0.93) {
      what = 'step';
      both((c) => c.step());
    } else if (x < 0.965) {
      what = 'toggleRun';
      both((c) => c.toggleRun());
    } else if (x < 0.975) {
      const entry = r() < 0.5 ? undefined : int(r, SPACE / 4) * 4;
      what = `reset ${entry}`;
      const run = r() < 0.8;
      both((c) => {
        c.reset(entry);
        if (run) c.toggleRun();
      });
    } else if (x < 0.99) {
      const pc = r() < 0.5 ? a.pc : int(r, SPACE / 4) * 4;
      const on = r() < 0.6;
      what = `breakpoint ${pc} ${on}`;
      both((c) => (on ? c.breakpoints.add(pc) : c.breakpoints.delete(pc)));
    } else {
      const v = int(r, 16);
      what = `irq ${v}`;
      both((c) => (c.irqLines = v));
    }
    const withTrace = r() < 0.15;
    const sa = niosState(a, busA, withTrace);
    const sb = niosState(b, busB, withTrace);
    busA.log.length = 0;
    busB.log.length = 0;
    if (sa !== sb) return `Nios II seed ${seed} step ${i} (${what}, before: ${last}):\n  ref  ${sa.slice(0, 1500)}\n  fast ${sb.slice(0, 1500)}`;
    last = what;
  }
  return null;
}

// ---------------- directed: every ALU operation on edge-case operands ----------------

const EDGES = [0, 1, -1, 2, -2, 0x7fffffff, -0x80000000, 0x12345678, -0x12345678, 0xffff, -0x10000, 31, 32, 33, 7, -7];
const AT = 0x200;

/** One instruction at AT with x1..x16 / r1..r16 = EDGES on both cores (stepped); the first difference, or null */
function directed<C extends AnyRv | AnyNios>(name: string, a: C, b: C, busA: DiffBus, busB: DiffBus, words: number[], state: (c: C, bus: DiffBus, t: boolean) => string): string | null {
  for (const w of words) {
    for (const [c, bus] of [[a, busA], [b, busB]] as const) {
      for (let i = 1; i <= EDGES.length; i++) {
        c.regs[i] = EDGES[i - 1];
        c.valid[i] = true;
      }
      new DataView(bus.mem.buffer).setUint32(AT, w, true);
      c.pc = AT;
      c.step();
    }
    const sa = state(a, busA, true);
    const sb = state(b, busB, true);
    busA.log.length = 0;
    busB.log.length = 0;
    if (sa !== sb) return `${name} directed 0x${w.toString(16)}:\n  ref  ${sa.slice(0, 1500)}\n  fast ${sb.slice(0, 1500)}`;
  }
  return null;
}

function directedRv(): string | null {
  const words: number[] = [];
  const imms = [0, 1, -1, 5, 31, 2047, -2048, 0x555];
  for (let rs1 = 1; rs1 <= 16; rs1++) {
    for (let rs2 = 1; rs2 <= 16; rs2++)
      for (const f7 of [0, 1, 0x20]) for (let f3 = 0; f3 < 8; f3++) words.push(((f7 << 25) | (rs2 << 20) | (rs1 << 15) | (f3 << 12) | (17 << 7) | OPC.OP) >>> 0);
    for (const imm of imms) for (let f3 = 0; f3 < 8; f3++) {
      const field = f3 === 1 || f3 === 5 ? (imm & 31) | (f3 === 5 && imm < 0 ? 0x400 : 0) : imm & 0xfff;
      words.push(((field << 20) | (rs1 << 15) | (f3 << 12) | (17 << 7) | OPC.OP_IMM) >>> 0);
    }
  }
  const busA = new DiffBus(new Uint8Array(STORE_MASK + 1));
  const busB = new DiffBus(new Uint8Array(STORE_MASK + 1));
  return directed('RV32IM', new RefRv32imCore(busA) as AnyRv, new Rv32imCore(busB), busA, busB, words, rvState);
}

function directedNios(): string | null {
  const words: number[] = [];
  for (let ra = 1; ra <= 16; ra++) {
    for (let rb = 1; rb <= 16; rb++) for (const opx of NIOS_OPX) words.push(((ra << 27) | (rb << 22) | (17 << 17) | (opx << 11) | R_TYPE) >>> 0);
    for (const opx of [OPX.slli, OPX.srli, OPX.srai, OPX.roli]) for (const imm5 of [0, 1, 5, 31]) words.push(((ra << 27) | (17 << 17) | (opx << 11) | (imm5 << 6) | R_TYPE) >>> 0);
    for (const op of [OP.addi, OP.muli, OP.andi, OP.ori, OP.xori, OP.andhi, OP.orhi, OP.xorhi, OP.cmpeqi, OP.cmpnei, OP.cmpgei, OP.cmplti, OP.cmpgeui, OP.cmpltui])
      for (const imm of [0, 1, 0xffff, 0x8000, 0x7fff, 0x1234]) words.push(((ra << 27) | (17 << 22) | (imm << 6) | op) >>> 0);
  }
  const busA = new DiffBus(new Uint8Array(STORE_MASK + 1));
  const busB = new DiffBus(new Uint8Array(STORE_MASK + 1));
  const ports = (bus: DiffBus) => ({ transact: (t: SocTransaction) => bus.transact(t), master: () => 'nios' });
  return directed('Nios II', new RefNios2Core(ports(busA)) as AnyNios, new Nios2Core(ports(busB)), busA, busB, words, niosState);
}

// ---------------- SoC memory: random transactions, peeks, clears and new ranges ----------------

function diffMemory(seed: number): string | null {
  const r = rng(seed + 2000);
  const ra = rng(seed + 3000);
  const rb = rng(seed + 3000);
  const config = { startAddress: 0x1000, sizeBits: 16 };
  const a = new RefSocMemory('m', config, () => 'M', ra);
  const b = new SocMemory('m', config, () => 'M', rb);
  for (let i = 0; i < STEPS; i++) {
    const x = r();
    // addresses cluster (pages, the last-page cache) but also jump over the whole range and outside it
    const address = (r() < 0.8 ? 0x1000 + int(r, 0x3000) : int(r, 0x20000) + (r() < 0.1 ? 0xfffe0000 : 0)) >>> 0;
    const access = (1 + int(r, 3)) as SocAccess;
    let what: string;
    let ya: unknown;
    let yb: unknown;
    if (x < 0.85) {
      const type = r() < 0.5 ? READ_TRANSACTION : WRITE_TRANSACTION;
      const data = (r() * 0x100000000) >>> 0;
      const ta = new SocTransaction(type, address, data, access, 'cpu');
      const tb = new SocTransaction(type, address, data, access, 'cpu');
      a.handle(ta);
      b.handle(tb);
      what = `handle ${type} ${address} ${access}`;
      ya = [ta.readData, ta.responder, ta.error];
      yb = [tb.readData, tb.responder, tb.error];
    } else if (x < 0.97) {
      what = `peek ${address}`;
      ya = a.peekWord(address);
      yb = b.peekWord(address);
    } else if (x < 0.99) {
      const c = { startAddress: int(r, 0x4000), sizeBits: 10 + int(r, 8) };
      what = `configure ${JSON.stringify(c)}`;
      a.configure(c);
      b.configure(c);
    } else {
      what = 'clear';
      a.clear();
      b.clear();
    }
    const sa = JSON.stringify([ya, a.writtenWords, a.startAddress(), a.sizeInBytes(), a.canHandle(new SocTransaction(READ_TRANSACTION, address, 0, 3, 'x'))]);
    const sb = JSON.stringify([yb, b.writtenWords, b.startAddress(), b.sizeInBytes(), b.canHandle(new SocTransaction(READ_TRANSACTION, address, 0, 3, 'x'))]);
    if (sa !== sb) return `SoC memory seed ${seed} step ${i} (${what}): ref ${sa} fast ${sb}`;
  }
  return null;
}

let executed = 0;
let failed = 0;
for (const [name, run] of [['RV32IM', directedRv], ['Nios II', directedNios]] as const) {
  const err = run();
  console.log(`${err ? 'FAIL' : 'ok  '} ${name.padEnd(8)} directed: every ALU operation on edge-case operands`);
  if (err) {
    console.log('     ' + err);
    failed++;
  }
}
for (let s = FIRST_SEED; s < FIRST_SEED + SEEDS; s++) {
  for (const [name, run] of [['RV32IM', diffRv], ['Nios II', diffNios], ['memory', diffMemory]] as const) {
    const t0 = performance.now();
    executed = 0;
    const err = run(s);
    console.log(`${err ? 'FAIL' : 'ok  '} ${name.padEnd(8)} seed ${s}: ${STEPS} actions${executed ? ` (${executed} instructions ticked)` : ''} in ${Math.round(performance.now() - t0)} ms`);
    if (err) {
      console.log('     ' + err);
      failed++;
    }
  }
}
console.log(failed ? `${failed} failed` : 'core-diff: the fast cores match the reference cores');
process.exitCode = failed ? 1 : 0;
