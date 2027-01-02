import '../fast-diff/det';
// The RV32I template's unit ICs (src/presets/rv32i/units.ts) against reference functions: each chip is placed on a
// sheet with a switch on every input port, compiled for the kernel (it must compile: no "(engine: not compiled)")
// and run on random vectors; the outputs must match the reference bit for bit. The stateful chips (PCU, REGS) run
// clocked sequences against a model. Every vector also runs on the engine's fast mode, which must agree.
import type { CircuitComponentInstance, CircuitWire, CustomSubcircuit } from '../../src/types/circuit';
import type { SignalValue } from '../../src/types/logic';
import { setKernelRuns, simulateCircuit } from '../../src/utils/circuitEngine';
import { createComponentInstance, setBitWidth, updatePinPositions } from '../../src/utils/componentModel';
import { createSubcircuitInstance, registerSubcircuit } from '../../src/utils/subcircuitManager';
import { KernelEngine, kernelSimulate } from '../../src/kernel/engine';
import { OPC, rv32iUnits } from '../../src/presets/rv32i/units';

type C = CircuitComponentInstance;
setKernelRuns(false);

// The IC library reads localStorage when it first loads: an empty one in memory (Node has none)
const store = new Map<string, string>();
(globalThis as { localStorage?: unknown }).localStorage ??= {
  getItem: (k: string) => store.get(k) ?? null,
  setItem: (k: string, v: string) => void store.set(k, v),
  removeItem: (k: string) => void store.delete(k),
};

let seed = 12345;
const rnd32 = () => {
  seed ^= seed << 13;
  seed ^= seed >>> 17;
  seed ^= seed << 5;
  return seed >>> 0;
};
const rnd = (n: number) => rnd32() % n;
const VECTORS = Number(process.env.RV32I_VECTORS ?? 400);

interface Bench {
  def: CustomSubcircuit;
  comps: C[];
  wires: CircuitWire[];
  /** switch index by input port name */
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

/** Sets the switches, runs the bench on the kernel and on fast mode; returns the kernel's outputs by port name */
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
  const outPorts = b.def.ports.filter((p) => p.type === 'output');
  const out: Record<string, number> = {};
  outPorts.forEach((port, i) => {
    const kv = num(k.components[b.icIndex].outputs[i]);
    const ev = num(e.components[b.icIndex].outputs[i]);
    out[port.name] = kv;
    if (kv !== ev && !(Number.isNaN(kv) && Number.isNaN(ev))) failures.push(`${what}: ${port.name} kernel ${kv} fast ${ev}`);
  });
  b.comps.splice(0, b.comps.length, ...k.components);
  b.wires.splice(0, b.wires.length, ...k.wires);
  return out;
}

function expectEq(failures: string[], what: string, got: Record<string, number>, want: Record<string, number>) {
  for (const [name, v] of Object.entries(want)) {
    if (got[name] !== v >>> 0) failures.push(`${what}: ${name} got ${got[name]} want ${v >>> 0}`);
  }
}

const sx = (v: number, bits: number) => (v << (32 - bits)) >> (32 - bits);
const field = (w: number, lo: number, hi: number) => (w >>> lo) & (2 ** (hi - lo + 1) - 1);

// ---- references ----

function aluRef(a: number, b: number, op: number): number | undefined {
  const sh = b & 31;
  switch (op) {
    case 0: return (a + b) >>> 0;
    case 8: return (a - b) >>> 0;
    case 1: return (a << sh) >>> 0;
    case 5: return a >>> sh;
    case 13: return (a >> sh) >>> 0;
    case 2: return (a | 0) < (b | 0) ? 1 : 0;
    case 3: return a >>> 0 < b >>> 0 ? 1 : 0;
    case 4: return (a ^ b) >>> 0;
    case 6: return (a | b) >>> 0;
    case 7: return (a & b) >>> 0;
  }
  return undefined;
}

function immRef(w: number): number[] {
  const i = sx(w >>> 20, 12);
  const s = sx((field(w, 25, 31) << 5) | field(w, 7, 11), 12);
  const b = sx((field(w, 31, 31) << 12) | (field(w, 7, 7) << 11) | (field(w, 25, 30) << 5) | (field(w, 8, 11) << 1), 13);
  const u = (w & 0xfffff000) >>> 0;
  const j = sx((field(w, 31, 31) << 20) | (field(w, 12, 19) << 12) | (field(w, 20, 20) << 11) | (field(w, 21, 30) << 1), 21);
  return [i >>> 0, s >>> 0, b >>> 0, u, j >>> 0];
}

function decRef(w: number): Record<string, number> {
  const o = field(w, 2, 6);
  const f3 = field(w, 12, 14);
  const is = (k: number) => (o === k ? 1 : 0);
  const arithOp = o === OPC.OP || o === OPC.OP_IMM;
  const alt = field(w, 30, 30) & (o === OPC.OP || (o === OPC.OP_IMM && f3 === 5) ? 1 : 0);
  const immT = o === OPC.STORE ? 1 : o === OPC.BRANCH ? 2 : o === OPC.LUI || o === OPC.AUIPC ? 3 : o === OPC.JAL ? 4 : 0;
  return {
    RD: field(w, 7, 11),
    RS1: field(w, 15, 19),
    RS2: field(w, 20, 24),
    F3: f3,
    REGW: [OPC.LOAD, OPC.OP_IMM, OPC.AUIPC, OPC.OP, OPC.LUI, OPC.JALR, OPC.JAL].includes(o as never) ? 1 : 0,
    MEMR: is(OPC.LOAD),
    MEMW: is(OPC.STORE),
    BRANCH: is(OPC.BRANCH),
    JAL: is(OPC.JAL),
    JALR: is(OPC.JALR),
    ASEL: is(OPC.AUIPC) | (is(OPC.LUI) << 1),
    BSEL: o === OPC.OP ? 0 : 1,
    ALUOP: (arithOp ? f3 : 0) | (alt << 3),
    WBSEL: is(OPC.LOAD) | ((is(OPC.JAL) | is(OPC.JALR)) << 1),
    IMMT: immT,
    HALT: is(OPC.SYSTEM),
  };
}

function bruRef(a: number, b: number, f3: number): number | undefined {
  const s = [a === b, a !== b, undefined, undefined, (a | 0) < (b | 0), (a | 0) >= (b | 0), a >>> 0 < b >>> 0, a >>> 0 >= b >>> 0][f3];
  return s === undefined ? undefined : s ? 1 : 0;
}

function lsuRef(addr: number, f3: number, rs2: number, rdata: number): Record<string, number> {
  const lane = addr & 3;
  const size = f3 & 3;
  const mask = [1, 3, 15, 15][size];
  const shifted = rdata >>> (8 * lane);
  const out: Record<string, number> = { WDATA: (rs2 << (8 * lane)) >>> 0, BE: (mask << lane) & 15 };
  const ld = [sx(shifted & 0xff, 8), sx(shifted & 0xffff, 16), shifted, undefined, shifted & 0xff, shifted & 0xffff, undefined, undefined][f3];
  if (ld !== undefined) out.LDATA = ld >>> 0;
  return out;
}

// ---- runs ----

const units = rv32iUnits();
const report: string[] = [];
let failed = 0;

function check(name: string, def: CustomSubcircuit, body: (b: Bench, failures: string[]) => void) {
  const b = bench(def);
  const compiled = !!KernelEngine.compile(b.comps, b.wires);
  const failures: string[] = [];
  if (!compiled) failures.push('not compiled for the kernel');
  else body(b, failures);
  const parts = def.components.length;
  report.push(`${failures.length ? 'FAIL' : 'ok  '} ${name.padEnd(5)} ${String(parts).padStart(4)} parts  ${failures.length ? failures.length + ' failures' : ''}`);
  if (failures.length) {
    failed++;
    failures.slice(0, 8).forEach((f) => report.push(`       ${f}`));
  }
}

const OPCODES = Object.values(OPC);
const randomInstr = () => {
  const r = rnd32();
  return rnd(8) === 0 ? r : ((r & ~0x7f) | (OPCODES[rnd(OPCODES.length)] << 2) | 3) >>> 0;
};
const edge = () => [0, 1, 0xffffffff, 0x80000000, 0x7fffffff, 31, 32][rnd(7)];
const operand = () => (rnd(4) === 0 ? edge() : rnd(3) === 0 ? rnd(64) : rnd32());

check('ALU', units.alu, (b, f) => {
  for (let k = 0; k < VECTORS; k++) {
    const a = operand();
    const bb = operand();
    const op = [0, 1, 2, 3, 4, 5, 6, 7, 8, 13][rnd(10)];
    const got = run(b, { A: a, B: bb, ALUOP: op }, f, `alu ${k}`);
    expectEq(f, `alu ${k} op ${op} a ${a} b ${bb}`, got, { Y: aluRef(a, bb, op)! });
  }
});

check('IMM', units.imm, (b, f) => {
  for (let k = 0; k < VECTORS; k++) {
    const w = rnd32();
    const t = rnd(5);
    const got = run(b, { INSTR: w, IMMT: t }, f, `imm ${k}`);
    expectEq(f, `imm ${k} t ${t} w ${w.toString(16)}`, got, { IMM: immRef(w)[t] });
  }
});

check('DEC', units.dec, (b, f) => {
  for (let k = 0; k < VECTORS; k++) {
    const w = randomInstr();
    const got = run(b, { INSTR: w }, f, `dec ${k}`);
    expectEq(f, `dec ${k} w ${w.toString(16)}`, got, decRef(w));
  }
});

check('BRU', units.bru, (b, f) => {
  for (let k = 0; k < VECTORS; k++) {
    const a = operand();
    const bb = rnd(4) === 0 ? a : operand();
    const f3 = [0, 1, 4, 5, 6, 7][rnd(6)];
    const branch = rnd(4) === 0 ? 0 : 1;
    const got = run(b, { A: a, B: bb, F3: f3, BRANCH: branch }, f, `bru ${k}`);
    expectEq(f, `bru ${k} f3 ${f3}`, got, { TAKEN: branch & bruRef(a, bb, f3)! });
  }
});

check('LSU', units.lsu, (b, f) => {
  for (let k = 0; k < VECTORS; k++) {
    const addr = rnd32();
    const f3 = [0, 1, 2, 4, 5][rnd(5)];
    const rs2 = rnd32();
    const rdata = rnd32();
    const got = run(b, { ADDR: addr, F3: f3, RS2: rs2, RDATA: rdata }, f, `lsu ${k}`);
    expectEq(f, `lsu ${k} f3 ${f3} lane ${addr & 3}`, got, lsuRef(addr, f3, rs2, rdata));
  }
});

check('BUS', units.bus, (b, f) => {
  for (let k = 0; k < VECTORS; k++) {
    const addr = ((rnd(16) << 28) | (rnd32() & 0x0fffffff)) >>> 0;
    const memw = rnd(2);
    const region = addr >>> 28;
    const got = run(b, { ADDR: addr, MEMW: memw }, f, `bus ${k}`);
    expectEq(f, `bus ${k} addr ${addr.toString(16)}`, got, {
      RAMWE: memw & (region === 1 ? 1 : 0),
      MMIOWE: memw & (region === 15 ? 1 : 0),
      MMIOSEL: region === 15 ? 1 : 0,
      MMIOREG: (addr >>> 2) & 31,
    });
  }
});

check('REGS', units.regs, (b, f) => {
  const model = new Array<number>(32).fill(0);
  run(b, { CLK: 0, RST: 1, WE: 0, RD: 0, WD: 0, RS1: 0, RS2: 0 }, f, 'regs reset');
  for (let k = 0; k < VECTORS; k++) {
    const we = rnd(3) === 0 ? 0 : 1;
    const rd = rnd(32);
    const wd = operand();
    const rs1 = rnd(32);
    const rs2 = rnd(4) === 0 ? rd : rnd(32);
    const ins = { CLK: 0, RST: 0, WE: we, RD: rd, WD: wd, RS1: rs1, RS2: rs2 };
    const before = run(b, ins, f, `regs ${k} low`);
    expectEq(f, `regs ${k} before edge`, before, { R1: model[rs1], R2: model[rs2] });
    if (we && rd !== 0) model[rd] = wd >>> 0;
    const after = run(b, { ...ins, CLK: 1 }, f, `regs ${k} high`);
    expectEq(f, `regs ${k} after edge rd ${rd} we ${we}`, after, { R1: model[rs1], R2: model[rs2] });
  }
});

check('PCU', units.pcu, (b, f) => {
  let pc = 0;
  run(b, { CLK: 0, RST: 1, RUN: 1, TAKEN: 0, JAL: 0, JALR: 0, IMM: 0, ALUY: 0 }, f, 'pcu reset');
  for (let k = 0; k < VECTORS; k++) {
    const run1 = rnd(6) === 0 ? 0 : 1;
    const kind = rnd(4);
    const imm = sx(rnd32() & 0x1ffe, 13) >>> 0;
    const aluY = rnd32();
    const ins = { CLK: 0, RST: 0, RUN: run1, TAKEN: kind === 1 ? 1 : 0, JAL: kind === 2 ? 1 : 0, JALR: kind === 3 ? 1 : 0, IMM: imm, ALUY: aluY };
    const before = run(b, ins, f, `pcu ${k} low`);
    expectEq(f, `pcu ${k} before edge`, before, { PC: pc, PC4: (pc + 4) >>> 0 });
    if (run1) pc = kind === 3 ? (aluY & ~1) >>> 0 : kind === 0 ? (pc + 4) >>> 0 : (pc + imm) >>> 0;
    const after = run(b, { ...ins, CLK: 1 }, f, `pcu ${k} high`);
    expectEq(f, `pcu ${k} after edge kind ${kind} run ${run1}`, after, { PC: pc, PC4: (pc + 4) >>> 0 });
  }
});

console.log(report.join('\n'));
console.log(failed ? `\n${failed} unit IC(s) differ` : '\nall unit ICs match their references on the kernel and in fast mode');
process.exitCode = failed ? 1 : 0;
