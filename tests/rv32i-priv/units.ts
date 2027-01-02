import '../fast-diff/det';
// The privileged template's new unit ICs (src/presets/rv32i/privUnits.ts) against reference functions, as
// tests/rv32i/units.ts checks the plain ones: each chip on a sheet with a switch on every input port, compiled for
// the kernel (it must compile) and run on random vectors; the outputs must match the reference bit for bit, and the
// engine's fast mode must agree with the kernel. PDEC and TRAP are combinational; CSR, PCU and TIMER run clocked
// sequences against a model of their state. PDEC also runs every encoding class against Rv32imCore's decoder.
// Then the two ICs of the ROM data port option (src/presets/rv32i/romPort.ts), ROMP and AFAULT, both combinational.
// RV32I_PRIV_GATES=1: the same tests on their gate-level twins (src/presets/rv32i/gates, docs/design/v4-gate-priv.md;
// tests/v4-gate-priv runs it so).
import type { CircuitComponentInstance, CircuitWire, CustomSubcircuit } from '../../src/types/circuit';
import type { SignalValue } from '../../src/types/logic';
import { setKernelRuns, simulateCircuit } from '../../src/utils/circuitEngine';
import { createComponentInstance, setBitWidth, updatePinPositions } from '../../src/utils/componentModel';
import { createSubcircuitInstance, registerSubcircuit } from '../../src/utils/subcircuitManager';
import { KernelEngine, kernelSimulate } from '../../src/kernel/engine';
import { AMO_FUNCT5, decode } from '../../src/soc/rv32im/isa';
import { PRIV_CSR, PRIV_MISA, rv32iPrivUnits } from '../../src/presets/rv32i/privUnits';
import { rv32iRomPortUnits, RV32I_STORE_ACCESS_FAULT } from '../../src/presets/rv32i/romPort';
import { allPrivGateIcs, rv32iPrivGateUnits, rv32iRomPortGateUnits } from '../../src/presets/rv32i/gates';

type C = CircuitComponentInstance;
setKernelRuns(false);

const store = new Map<string, string>();
(globalThis as { localStorage?: unknown }).localStorage ??= {
  getItem: (k: string) => store.get(k) ?? null,
  setItem: (k: string, v: string) => void store.set(k, v),
  removeItem: (k: string) => void store.delete(k),
};

let seed = 4242;
const rnd32 = () => {
  seed ^= seed << 13;
  seed ^= seed >>> 17;
  seed ^= seed << 5;
  return seed >>> 0;
};
const rnd = (n: number) => rnd32() % n;
const pick = <T>(a: readonly T[]): T => a[rnd(a.length)];
const VECTORS = Number(process.env.RV32I_VECTORS ?? 400);

interface Bench {
  def: CustomSubcircuit;
  comps: C[];
  wires: CircuitWire[];
  ins: Map<string, number>;
  icIndex: number;
}

function bench(def: CustomSubcircuit): Bench {
  registerSubcircuit(def);
  const ic = createSubcircuitInstance(def, 400, 40);
  const comps: C[] = [];
  const wires: CircuitWire[] = [];
  const ins = new Map<string, number>();
  def.ports
    .filter((p) => p.type === 'input')
    .forEach((port, i) => {
      let sw = createComponentInstance('switch', 40, 40 + 60 * i, port.name, `sw_${port.name}`);
      if ((port.width ?? 1) > 1) sw = setBitWidth(sw, port.width!);
      sw = updatePinPositions(sw);
      ins.set(port.name, comps.length);
      comps.push(sw);
      wires.push({ id: `w${i}`, fromCompId: sw.id, fromPinId: sw.outputs[0].id, toCompId: ic.id, toPinId: `${ic.id}_${port.id}`, value: 0 });
    });
  comps.push(ic);
  return { def, comps, wires, ins, icIndex: comps.length - 1 };
}

const num = (pin: { value: SignalValue; bits?: SignalValue[]; width?: number }): number => {
  if ((pin.width ?? 1) === 1) return pin.value === 0 ? 0 : pin.value === 1 ? 1 : NaN;
  const bits = pin.bits ?? [];
  let v = 0;
  for (let i = 0; i < bits.length; i++) {
    if (bits[i] === 1) v += 2 ** i;
    else if (bits[i] !== 0) return NaN;
  }
  return v;
};

function run(b: Bench, values: Record<string, number>, failures: string[], what: string): Record<string, number> {
  const comps = b.comps.map((c, i) => {
    const name = [...b.ins].find(([, idx]) => idx === i)?.[0];
    if (name === undefined || values[name] === undefined) return c;
    const v = values[name] >>> 0;
    return { ...c, state: { ...c.state, inputValue: v, on: v !== 0 } };
  });
  const k = kernelSimulate(comps, b.wires);
  if (!k) throw new Error(`${b.def.name}: not compiled`);
  const e = simulateCircuit(comps, b.wires, undefined, { timing: 'fast' });
  const out: Record<string, number> = {};
  b.def.ports
    .filter((p) => p.type === 'output')
    .forEach((port, i) => {
      const kv = num(k.components[b.icIndex].outputs[i]);
      const ev = num(e.components[b.icIndex].outputs[i]);
      out[port.name] = kv;
      if (kv !== ev && !(Number.isNaN(kv) && Number.isNaN(ev))) failures.push(`${what}: ${port.name} kernel ${kv} fast ${ev}`);
    });
  b.comps.splice(0, b.comps.length, ...k.components);
  b.wires.splice(0, b.wires.length, ...k.wires);
  return out;
}

function expectEq(failures: string[], what: string, got: Record<string, number>, want: Record<string, number | undefined>) {
  for (const [name, v] of Object.entries(want)) {
    if (v === undefined) continue;
    if (got[name] !== v >>> 0) failures.push(`${what}: ${name} got ${got[name]} want ${v >>> 0}`);
  }
}

const field = (w: number, lo: number, hi: number) => (w >>> lo) & (2 ** (hi - lo + 1) - 1);
const hex = (n: number) => '0x' + (n >>> 0).toString(16);

// ---- references ----

/** What the core's decoder knows beyond T-circuit: the M extension, and (v4 phase D) A, SRET and SFENCE.VMA */
const NOT_T_CIRCUIT = new Set([
  'mul', 'mulh', 'mulhsu', 'mulhu', 'div', 'divu', 'rem', 'remu', 'sret', 'sfence.vma', ...Object.keys(AMO_FUNCT5),
]);

/** PDEC from the core's decoder: legal = RV32I + Zicsr + FENCE.I (M, A and the S-mode instructions are illegal on T-circuit) */
function pdecRef(w: number): Record<string, number> {
  const d = decode(w);
  const fenceI = (w & 0x7f) === 0x0f && field(w, 12, 14) === 1;
  const m = !!d && NOT_T_CIRCUIT.has(d.op);
  const legal = (!!d && !m) || fenceI;
  const csr = !!d && d.op.startsWith('csr');
  const f3 = field(w, 12, 14);
  return {
    ILL: legal ? 0 : 1,
    ECALL: d?.op === 'ecall' ? 1 : 0,
    EBREAK: d?.op === 'ebreak' ? 1 : 0,
    MRET: d?.op === 'mret' ? 1 : 0,
    CSR: csr ? 1 : 0,
    CSRW: csr && ((f3 & 3) === 1 || field(w, 15, 19) !== 0) ? 1 : 0,
  };
}

const CSR_KNOWN: readonly number[] = Object.values(PRIV_CSR);
const CSR_OTHER = [0x302, 0x303, 0x306, 0x310, 0x320, 0x7a0, 0x7b0, 0x001, 0xc03, 0xb03, 0xf15, 0x345, 0x3a0, 0xfff, 0x000];

function trapRef(i: Record<string, number>): Record<string, number> {
  const [msi, mti, mei] = [i.PEND & 1, (i.PEND >> 1) & 1, (i.PEND >> 2) & 1];
  const tvz = i.MTVEC === 0 ? 1 : 0;
  const want = i.MIE & (msi | mti | mei);
  const illegal = i.ILL | i.BAD;
  const exc = illegal | i.ECALL | i.EBREAK;
  return {
    INTR: want & (1 - tvz),
    ICAUSE: (0x80000000 | (mei ? 11 : msi ? 3 : 7)) >>> 0,
    EXC: exc & (1 - tvz),
    ECAUSE: illegal ? 2 : i.EBREAK ? 3 : 11,
    KILL: exc | (want & tvz),
    HALT: (exc & tvz) | (want & tvz),
    HOLD: (want & tvz) | (illegal & tvz),
  };
}

/** The CSR file's state and its cycle */
class CsrModel {
  mie = 0;
  mpie = 0;
  ie = 0; // the mie CSR (bits 3, 7, 11)
  mtvec = 0;
  mscratch = 0;
  mepc = 0;
  mcause = 0;
  instret = 0n;
  seen(i: Record<string, number>) {
    const intr = i.INTR;
    return {
      mie1: intr ? 0 : this.mie,
      mpie1: intr ? this.mie : this.mpie,
      mepc1: (intr ? i.PC : this.mepc) >>> 0,
      mcause1: (intr ? i.ICAUSE : this.mcause) >>> 0,
    };
  }
  read(addr: number, i: Record<string, number>): number | undefined {
    const s = this.seen(i);
    const lo = Number(this.instret & 0xffffffffn);
    const hi = Number(this.instret >> 32n);
    const mip = (i.MSIP << 3) | (i.MTIP << 7) | (i.MEIP << 11);
    switch (addr) {
      case PRIV_CSR.mstatus: return (s.mie1 << 3) | (s.mpie1 << 7) | (3 << 11);
      case PRIV_CSR.misa: return PRIV_MISA;
      case PRIV_CSR.mie: return this.ie;
      case PRIV_CSR.mtvec: return this.mtvec;
      case PRIV_CSR.mscratch: return this.mscratch;
      case PRIV_CSR.mepc: return s.mepc1;
      case PRIV_CSR.mcause: return s.mcause1;
      case PRIV_CSR.mtval: return 0;
      case PRIV_CSR.mip: return mip;
      case PRIV_CSR.mcycle: case PRIV_CSR.cycle: case PRIV_CSR.time: return i.MTIMEL;
      case PRIV_CSR.mcycleh: case PRIV_CSR.cycleh: case PRIV_CSR.timeh: return i.MTIMEH;
      case PRIV_CSR.minstret: case PRIV_CSR.instret: return lo;
      case PRIV_CSR.minstreth: case PRIV_CSR.instreth: return hi;
      case PRIV_CSR.mvendorid: case PRIV_CSR.marchid: case PRIV_CSR.mimpid: case PRIV_CSR.mhartid: return 0;
    }
    return undefined;
  }
  outputs(i: Record<string, number>): Record<string, number | undefined> {
    const addr = field(i.INSTR, 20, 31);
    const known = CSR_KNOWN.includes(addr);
    const ro = addr >>> 10 === 3;
    const s = this.seen(i);
    return {
      RDATA: known ? this.read(addr, i) : undefined,
      BAD: i.CSR & (!known || (i.CSRW && ro) ? 1 : 0),
      MTVEC: this.mtvec,
      MEPC: s.mepc1,
      MIE: this.mie,
      PEND: ((this.ie >> 3) & 1 & i.MSIP) | (((this.ie >> 7) & 1 & i.MTIP) << 1) | (((this.ie >> 11) & 1 & i.MEIP) << 2),
    };
  }
  edge(i: Record<string, number>) {
    if (!i.RUN) return;
    const addr = field(i.INSTR, 20, 31);
    const f3 = field(i.INSTR, 12, 14);
    const commit = i.KILL ? 0 : 1;
    const we = i.CSR & i.CSRW & commit;
    const old = this.read(addr, i) ?? 0;
    const src = f3 & 4 ? field(i.INSTR, 15, 19) : i.RS1;
    const value = [0, src, old | src, old & ~src][f3 & 3] >>> 0;
    const s = this.seen(i);
    const mretC = i.MRET & commit;
    const w = (a: number) => we && addr === a;
    this.mie = i.EXC ? 0 : w(PRIV_CSR.mstatus) ? (value >> 3) & 1 : mretC ? s.mpie1 : s.mie1;
    this.mpie = i.EXC ? s.mie1 : w(PRIV_CSR.mstatus) ? (value >> 7) & 1 : mretC ? 1 : s.mpie1;
    this.mepc = (i.EXC ? i.FPC : w(PRIV_CSR.mepc) ? value & ~3 : s.mepc1) >>> 0;
    this.mcause = (i.EXC ? i.ECAUSE : w(PRIV_CSR.mcause) ? value : s.mcause1) >>> 0;
    if (w(PRIV_CSR.mie)) this.ie = value & 0x888;
    if (w(PRIV_CSR.mtvec)) this.mtvec = (value & ~3) >>> 0;
    if (w(PRIV_CSR.mscratch)) this.mscratch = value;
    if (commit) this.instret++;
  }
}

// ---- runs ----

const GATES = process.env.RV32I_PRIV_GATES === '1';
if (GATES) allPrivGateIcs().forEach(registerSubcircuit);
const units = GATES ? rv32iPrivGateUnits() : rv32iPrivUnits();
const report: string[] = [];
let failed = 0;

function check(name: string, def: CustomSubcircuit, body: (b: Bench, failures: string[]) => void) {
  const b = bench(def);
  const compiled = !!KernelEngine.compile(b.comps, b.wires);
  const failures: string[] = [];
  if (!compiled) failures.push('not compiled for the kernel');
  else body(b, failures);
  report.push(`${failures.length ? 'FAIL' : 'ok  '} ${name.padEnd(6)} ${String(def.components.length).padStart(4)} parts  ${failures.length ? failures.length + ' failures' : ''}`);
  if (failures.length) {
    failed++;
    failures.slice(0, 8).forEach((f) => report.push(`       ${f}`));
  }
}

// Instructions of every class: valid ones of each opcode with random fields, the SYSTEM words, CSR instructions on
// known and unknown CSRs, and random words
const OPCODES = [0x03, 0x0f, 0x13, 0x17, 0x23, 0x33, 0x37, 0x63, 0x67, 0x6f, 0x73, 0x2f, 0x07, 0x0b, 0x53];
function randomInstr(): number {
  switch (rnd(6)) {
    case 0: return rnd32();
    case 1: return pick([0x00000073, 0x00100073, 0x30200073, 0x10500073, 0x0000100f, 0x0ff0000f, 0x8330000f, 0x00000000, 0xffffffff]);
    case 2: {
      const csr = rnd(2) ? pick(CSR_KNOWN) : pick(CSR_OTHER);
      return ((csr << 20) | (rnd(32) << 15) | (pick([1, 2, 3, 5, 6, 7, 4, 0]) << 12) | (rnd(32) << 7) | 0x73) >>> 0;
    }
    case 3: {
      const f7 = pick([0, 0x20, 1, rnd(128)]);
      return ((f7 << 25) | (rnd32() & 0x01fff000) | (rnd(32) << 7) | pick([0x13, 0x33])) >>> 0;
    }
    default: return ((rnd32() & ~0x7f) | pick(OPCODES)) >>> 0;
  }
}

check('PDEC', units.pdec, (b, f) => {
  for (let k = 0; k < VECTORS * 2; k++) {
    const w = randomInstr();
    const got = run(b, { INSTR: w }, f, `pdec ${k}`);
    expectEq(f, `pdec ${hex(w)}`, got, pdecRef(w));
  }
});

check('TRAP', units.trap, (b, f) => {
  for (let k = 0; k < VECTORS; k++) {
    const exc = rnd(4);
    const ins = {
      MIE: rnd(2),
      PEND: rnd(8),
      MTVEC: rnd(3) === 0 ? 0 : rnd32() & ~3,
      ILL: exc === 1 ? 1 : 0,
      BAD: exc === 1 && rnd(2) ? 1 : rnd(6) === 0 ? 1 : 0,
      ECALL: exc === 2 ? 1 : 0,
      EBREAK: exc === 3 ? 1 : 0,
    };
    const got = run(b, ins, f, `trap ${k}`);
    expectEq(f, `trap ${JSON.stringify(ins)}`, got, trapRef(ins));
  }
});

check('CSR', units.csr, (b, f) => {
  const m = new CsrModel();
  const base = { CLK: 0, RST: 0, RUN: 1, INSTR: 0, RS1: 0, CSR: 0, CSRW: 0, KILL: 0, MRET: 0, EXC: 0, ECAUSE: 0, INTR: 0, ICAUSE: 0, FPC: 0, PC: 0, MTIMEL: 0, MTIMEH: 0, MSIP: 0, MTIP: 0, MEIP: 0 };
  run(b, { ...base, RST: 1 }, f, 'csr reset');
  run(b, base, f, 'csr reset off');
  for (let k = 0; k < VECTORS; k++) {
    const kind = rnd(10);
    const csrAddr = rnd(5) ? pick(CSR_KNOWN) : pick(CSR_OTHER);
    const f3 = pick([1, 2, 3, 5, 6, 7]);
    const rs1f = rnd(3) ? rnd(32) : 0;
    const isCsr = kind < 6 ? 1 : 0;
    const instr = isCsr ? ((csrAddr << 20) | (rs1f << 15) | (f3 << 12) | (rnd(32) << 7) | 0x73) >>> 0 : rnd32();
    const ins = {
      ...base,
      RUN: rnd(12) === 0 ? 0 : 1,
      INSTR: instr,
      RS1: rnd(3) ? rnd32() : pick([0, 0xffffffff, 0x888, 0x88]),
      CSR: isCsr,
      CSRW: isCsr && ((f3 & 3) === 1 || rs1f !== 0) ? 1 : 0,
      KILL: rnd(8) === 0 ? 1 : 0,
      MRET: kind === 6 ? 1 : 0,
      EXC: kind === 7 || rnd(16) === 0 ? 1 : 0,
      ECAUSE: pick([2, 3, 11]),
      INTR: kind === 8 || rnd(12) === 0 ? 1 : 0,
      ICAUSE: pick([0x80000003, 0x80000007, 0x8000000b]),
      FPC: rnd32() & ~3,
      PC: rnd32() & ~3,
      MTIMEL: rnd32(),
      MTIMEH: rnd32(),
      MSIP: rnd(2),
      MTIP: rnd(2),
      MEIP: rnd(2),
    };
    const before = run(b, ins, f, `csr ${k} low`);
    expectEq(f, `csr ${k} before edge (csr ${hex(csrAddr)} f3 ${f3} intr ${ins.INTR})`, before, m.outputs(ins));
    m.edge(ins);
    const after = run(b, { ...ins, CLK: 1 }, f, `csr ${k} high`);
    // after the edge the inputs are the same: the outputs show the new state
    expectEq(f, `csr ${k} after edge (csr ${hex(csrAddr)} f3 ${f3} exc ${ins.EXC} mret ${ins.MRET} kill ${ins.KILL})`, after, { ...m.outputs(ins), RDATA: undefined });
    run(b, { ...ins, CLK: 0 }, f, `csr ${k} falling`);
  }
});

check('PCU', units.ppcu, (b, f) => {
  let pc = 0;
  const base = { CLK: 0, RST: 0, RUN: 1, HOLD: 0, TAKEN: 0, JAL: 0, JALR: 0, IMM: 0, ALUY: 0, INTR: 0, EXC: 0, MRET: 0, TVEC: 0, EPC: 0 };
  run(b, { ...base, RST: 1 }, f, 'pcu reset');
  for (let k = 0; k < VECTORS; k++) {
    const kind = rnd(7);
    const ins = {
      ...base,
      RUN: rnd(8) === 0 ? 0 : 1,
      HOLD: rnd(8) === 0 ? 1 : 0,
      TAKEN: kind === 1 ? 1 : 0,
      JAL: kind === 2 ? 1 : 0,
      JALR: kind === 3 ? 1 : 0,
      MRET: kind === 4 ? 1 : 0,
      EXC: kind === 5 || rnd(10) === 0 ? 1 : 0,
      INTR: rnd(5) === 0 ? 1 : 0,
      IMM: (((rnd32() & 0x1ffe) << 19) >> 19) >>> 0,
      ALUY: rnd32(),
      TVEC: rnd32() & ~3,
      EPC: rnd32() & ~3,
    };
    const fpc = ins.INTR ? ins.TVEC : pc;
    const before = run(b, ins, f, `pcu ${k} low`);
    expectEq(f, `pcu ${k} before edge`, before, { PC: pc, FPC: fpc, PC4: (fpc + 4) >>> 0 });
    if (ins.RUN && !ins.HOLD) {
      pc = ins.EXC ? ins.TVEC : ins.MRET ? ins.EPC : ins.JALR ? (ins.ALUY & ~1) >>> 0 : ins.TAKEN || ins.JAL ? (fpc + ins.IMM) >>> 0 : (fpc + 4) >>> 0;
    }
    const after = run(b, { ...ins, CLK: 1 }, f, `pcu ${k} high`);
    expectEq(f, `pcu ${k} after edge kind ${kind} exc ${ins.EXC} intr ${ins.INTR}`, after, { PC: pc });
    run(b, { ...ins, CLK: 0 }, f, `pcu ${k} falling`);
  }
});

check('TIMER', units.timer, (b, f) => {
  const ALL = 0xffffffffffffffffn;
  let mtime = 0n;
  let cmp = ALL;
  let msip = 0;
  const base = { CLK: 0, RST: 0, RUN: 1, WD: 0, WCMPL: 0, WCMPH: 0, WMSIP: 0 };
  const want = () => ({ MTIMEL: Number(mtime & 0xffffffffn), MTIMEH: Number(mtime >> 32n), CMPL: Number(cmp & 0xffffffffn), CMPH: Number(cmp >> 32n), MSIP: msip, MTIP: mtime >= cmp ? 1 : 0 });
  run(b, { ...base, RST: 1 }, f, 'timer reset');
  expectEq(f, 'timer after reset', run(b, base, f, 'timer'), want());
  // the low word near its end: the high word must count when it wraps
  const start = 0xffffffff - 40;
  const startBit = (i: number) => ((start >>> i) & 1) as SignalValue;
  const inner = (c: C | undefined, id: string) => c?.state.subcircuitInternal?.components.find((x) => x.id === id);
  if (GATES) {
    // the gate-level MTIME: the low counter's register, a D flip-flop a bit (gates/counter.ts)
    const reg = inner(inner(inner(b.comps[b.icIndex], 'timer_mtime'), 'cnt64_lo'), 'cnt32_q');
    const ffs = Array.from({ length: 32 }, (_, i) => inner(reg, `reg32_b${i}`));
    if (ffs.some((c) => !c)) f.push('no MTIME LO register inside');
    else {
      ffs.forEach((c, i) => (c!.state = { ...c!.state, q: startBit(i), qBar: startBit(i) ? 0 : 1 }));
      mtime = BigInt(start);
    }
  } else {
    const lo = inner(b.comps[b.icIndex], 'timer_mtime_lo');
    if (!lo) f.push('no MTIME LO counter inside');
    else {
      lo.state = { ...lo.state, seqBits: Array.from({ length: 32 }, (_, i) => startBit(i)) };
      mtime = BigInt(start);
    }
  }
  for (let k = 0; k < VECTORS; k++) {
    const w = rnd(6);
    const ins = {
      ...base,
      RUN: rnd(8) === 0 ? 0 : 1,
      WD: rnd(3) ? (Number(mtime & 0xffffffffn) + rnd(64) - 16) >>> 0 : pick([0, 0xffffffff, Number(mtime >> 32n), rnd32()]),
      WCMPL: w === 0 ? 1 : 0,
      WCMPH: w === 1 ? 1 : 0,
      WMSIP: w === 2 ? 1 : 0,
    };
    const before = run(b, ins, f, `timer ${k} low`);
    expectEq(f, `timer ${k} before edge`, before, want());
    if (ins.RUN) mtime = (mtime + 1n) & ALL;
    if (ins.WCMPL) cmp = (cmp & ~0xffffffffn) | BigInt(ins.WD);
    if (ins.WCMPH) cmp = (cmp & 0xffffffffn) | (BigInt(ins.WD) << 32n);
    if (ins.WMSIP) msip = ins.WD & 1;
    const after = run(b, { ...ins, CLK: 1 }, f, `timer ${k} high`);
    expectEq(f, `timer ${k} after edge`, after, want());
    run(b, { ...ins, CLK: 0 }, f, `timer ${k} falling`);
  }
  if (mtime < 0x100000000n) f.push(`MTIME did not pass 2^32 (${mtime})`);
  run(b, { ...base, RST: 1 }, f, 'timer reset again');
  mtime = 0n;
  cmp = ALL;
  msip = 0;
  expectEq(f, 'timer after the second reset', run(b, base, f, 'timer'), want());
});

// ---- the ROM data port's ICs ----

// (RV32I_PRIV_GATES=1: their gate-level twins, gates/romPort.ts)
const romPort = GATES ? rv32iRomPortGateUnits() : rv32iRomPortUnits();

check('ROMP', romPort.romp, (b, f) => {
  for (let k = 0; k < VECTORS; k++) {
    const addr = pick([rnd32(), rnd32() & 0x0fffffff, rnd(0x10000), 0x10000000 | rnd(0x10000), 0xf0000000 | rnd(0x2000), 0x0fffffff, 0x10000000]) >>> 0;
    const ins = { ADDR: addr, MEMW: rnd(2) };
    const rom = addr >>> 28 === 0 ? 1 : 0;
    expectEq(f, `romp ${hex(addr)} memw ${ins.MEMW}`, run(b, ins, f, `romp ${k}`), { ROMSEL: rom, SFAULT: rom & ins.MEMW });
  }
});

check('AFAULT', romPort.afault, (b, f) => {
  for (let k = 0; k < VECTORS; k++) {
    const ins = { EXC: rnd(3) === 0 ? 1 : 0, ECAUSE: pick([2, 3, 11]), KILL: rnd(3) === 0 ? 1 : 0, HALT: rnd(5) === 0 ? 1 : 0, HOLD: rnd(5) === 0 ? 1 : 0, SFAULT: rnd(2), MTVEC: rnd(3) === 0 ? 0 : rnd32() & ~3 };
    const fault = ins.SFAULT && !ins.EXC && !ins.HALT ? 1 : 0;
    const tvz = ins.MTVEC === 0 ? 1 : 0;
    const want = {
      EXC: ins.EXC | (fault & (1 - tvz)),
      ECAUSE: fault ? RV32I_STORE_ACCESS_FAULT : ins.ECAUSE,
      KILL: ins.KILL | fault,
      HALT: ins.HALT | (fault & tvz),
      HOLD: ins.HOLD | (fault & tvz),
      FAULT: fault,
    };
    expectEq(f, `afault ${JSON.stringify(ins)}`, run(b, ins, f, `afault ${k}`), want);
  }
});

console.log(report.join('\n'));
const parts = Object.entries(units).map(([k, d]) => `${k} ${d.components.length}`).join(', ');
console.log(`\nparts per IC (with its port switches and LEDs): ${parts}`);
console.log(failed ? `\n${failed} unit IC(s) differ` : `\nall privileged unit ICs${GATES ? ' (gate level)' : ''} match their references on the kernel and in fast mode`);
process.exitCode = failed ? 1 : 0;
