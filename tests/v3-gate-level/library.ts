import '../fast-diff/det';
// The gate library of the v3 template (src/presets/rv32i/gates) against reference functions: every library IC is put
// on a bench (a switch on every input port), compiled once for the kernel (it must compile, and flatten: the kernel
// runs the whole hierarchy as one flat circuit, `flat`), and run on its vectors by changing the switches (a warm start
// of the same engine): exhaustive for the small blocks, random and edge values for the 32-bit ones, clocked sequences
// against a model for the registers. Then the gate-level ALU and register file against the RTL units' references, and
// each IC's sheet: no more than MAX_SHEET parts, gates / flip-flops / splitters / ports and library ICs only.
// Exits with code 1 on any difference.
// usage (bundled by run.mjs): node library.js [vectors]
import type { CircuitComponentInstance, CircuitWire, CustomSubcircuit } from '../../src/types/circuit';
import type { SignalValue } from '../../src/types/logic';
import { setKernelRuns } from '../../src/utils/circuitEngine';
import { createComponentInstance, setBitWidth, updatePinPositions } from '../../src/utils/componentModel';
import { createSubcircuitInstance, registerSubcircuit } from '../../src/utils/subcircuitManager';
import { KernelEngine, kernelSimulate } from '../../src/kernel/engine';
import { allGateIcs, gateIcId, RV32I_GATE_IC_IDS, type Rv32iUnitName } from '../../src/presets/rv32i/gates';
import { OPC, rv32iUnits } from '../../src/presets/rv32i/units';
import { repairWires } from '../../src/utils/wiringEngine';

type C = CircuitComponentInstance;
setKernelRuns(false);

const VECTORS = Number(process.argv[2] ?? process.env.V3_VECTORS ?? 300);
/** The most parts a library sheet may hold (readable when opened) */
const MAX_SHEET = 70;
/** The part types a gate-level sheet may hold */
const GATE_TYPES = new Set(['and', 'or', 'xor', 'not', 'nand', 'nor', 'xnor', 'flipFlopD', 'splitter', 'switch', 'led', 'subcircuit', 'constant', 'bitExtender']);

let seed = 2024;
const rnd32 = () => {
  seed ^= seed << 13;
  seed ^= seed >>> 17;
  seed ^= seed << 5;
  return seed >>> 0;
};
const rnd = (n: number) => rnd32() % n;
const edge = () => [0, 1, 0xffffffff, 0x80000000, 0x7fffffff, 31, 32, 0x55555555][rnd(8)];
const word = () => (rnd(4) === 0 ? edge() : rnd(3) === 0 ? rnd(64) : rnd32());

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

/** A library IC on a bench, compiled once; set() changes the switches and runs */
class Bench {
  readonly engine: KernelEngine;
  readonly flat: boolean;
  private readonly ins = new Map<string, number>();
  private readonly icIndex: number;
  private readonly limit: number;

  constructor(readonly def: CustomSubcircuit) {
    const ic = createSubcircuitInstance(def, 400, 40);
    const comps: C[] = [];
    const wires: CircuitWire[] = [];
    def.ports
      .filter((p) => p.type === 'input')
      .forEach((port, i) => {
        let sw = createComponentInstance('switch', 40, 40 + 60 * i, port.name, `sw_${i}`);
        if ((port.width ?? 1) > 1) sw = setBitWidth(sw, port.width!);
        sw = updatePinPositions(sw);
        this.ins.set(port.name, comps.length);
        comps.push(sw);
        wires.push({ id: `w${i}`, fromCompId: sw.id, fromPinId: sw.outputs[0].id, toCompId: ic.id, toPinId: `${ic.id}_${port.id}`, value: 0 });
      });
    comps.push(ic);
    this.icIndex = comps.length - 1;
    // (a first run gives the ICs with state inside their inner state: compiled again from it, they flatten too)
    const first = kernelSimulate(comps, wires);
    if (!first) throw new Error(`${def.id}: not compiled for the kernel`);
    const engine = KernelEngine.compile(first.components, first.wires);
    if (!engine) throw new Error(`${def.id}: not compiled for the kernel`);
    this.engine = engine;
    this.flat = engine.isFlat();
    this.limit = 100;
    engine.run(this.limit, true);
  }

  /** The switches by port name (the others keep their value), a run; the outputs by port name */
  set(values: Record<string, number>): Record<string, number> {
    const touched = new Set<number>();
    for (const [name, v] of Object.entries(values)) {
      const ci = this.ins.get(name);
      if (ci === undefined) throw new Error(`${this.def.id}: no input ${name}`);
      const c = this.engine.components[ci];
      const value = v >>> 0;
      this.engine.setPartState(ci, { ...c.state, inputValue: value, on: value !== 0 }, touched);
    }
    if (!this.engine.warmRestart(touched)) this.engine.restart();
    this.engine.run(this.limit, true);
    const ic = this.engine.view().components[this.icIndex];
    const out: Record<string, number> = {};
    this.def.ports.filter((p) => p.type === 'output').forEach((port, i) => (out[port.name] = num(ic.outputs[i])));
    return out;
  }
}

const defs = allGateIcs();
defs.forEach(registerSubcircuit);
const byId = new Map(defs.map((d) => [d.id, d]));
const lib = (name: string) => {
  const d = byId.get(gateIcId(name)) ?? byId.get(name);
  if (!d) throw new Error(`no library IC ${name}`);
  return d;
};

const report: string[] = [];
let failed = 0;
const tested = new Set<string>();

/** Counts of the parts an IC runs as, all levels opened (kernel parts: gates, flip-flops, splitters, ...) */
function deepCount(def: CustomSubcircuit, into: Record<string, number> = {}): Record<string, number> {
  for (const c of def.components) {
    if (c.type === 'subcircuit') deepCount(byId.get(c.state.subcircuitId as string)!, into);
    else into[c.type] = (into[c.type] ?? 0) + 1;
  }
  return into;
}

function check(def: CustomSubcircuit, body: (b: Bench, fail: (what: string, got: Record<string, number>, want: Record<string, number>) => void) => void) {
  tested.add(def.id);
  const failures: string[] = [];
  let b: Bench | undefined;
  const t0 = process.hrtime.bigint();
  try {
    b = new Bench(def);
  } catch (e) {
    failures.push(String(e));
  }
  if (b && !b.flat) failures.push('the kernel does not flatten it');
  if (b)
    body(b, (what, got, want) => {
      for (const [name, v] of Object.entries(want)) if (got[name] !== v >>> 0) failures.push(`${what}: ${name} got ${got[name]} want ${v >>> 0}`);
    });
  const ms = Number(process.hrtime.bigint() - t0) / 1e6;
  const deep = deepCount(def);
  const gates = Object.entries(deep).filter(([t]) => !['switch', 'led', 'splitter', 'flipFlopD'].includes(t)).reduce((s, [, n]) => s + n, 0);
  report.push(
    `${failures.length ? 'FAIL' : 'ok  '} ${def.chipCode!.padEnd(8)} ${String(def.components.length).padStart(3)} on its sheet, ${String(gates).padStart(5)} gates ${String(deep.flipFlopD ?? 0).padStart(4)} FF  ${ms.toFixed(0).padStart(6)} ms`,
  );
  if (failures.length) {
    failed++;
    failures.slice(0, 6).forEach((f) => report.push(`       ${f}`));
  }
}

/** Every value of `bits` input bits, in order */
const all = (bits: number) => Array.from({ length: 2 ** bits }, (_, v) => v);
const bit = (v: number, k: number) => (v >>> k) & 1;
const rev = (v: number) => {
  let r = 0;
  for (let i = 0; i < 32; i++) r |= bit(v, i) << (31 - i);
  return r >>> 0;
};

// ---- small blocks, exhaustive ----

check(lib('ha'), (b, f) => all(2).forEach((v) => f(`${v}`, b.set({ A: bit(v, 0), B: bit(v, 1) }), { S: bit(v, 0) ^ bit(v, 1), C: bit(v, 0) & bit(v, 1) })));
check(lib('fa'), (b, f) =>
  all(3).forEach((v) => {
    const s = bit(v, 0) + bit(v, 1) + bit(v, 2);
    f(`${v}`, b.set({ A: bit(v, 0), B: bit(v, 1), CI: bit(v, 2) }), { S: s & 1, CO: s >> 1 });
  }),
);
check(lib('mux2'), (b, f) => all(3).forEach((v) => f(`${v}`, b.set({ D0: bit(v, 0), D1: bit(v, 1), S: bit(v, 2), SN: 1 - bit(v, 2) }), { Y: bit(v, 2) ? bit(v, 1) : bit(v, 0) })));
check(lib('mux4'), (b, f) =>
  all(6).forEach((v) => {
    const sel = v >> 4;
    f(`${v}`, b.set({ D0: bit(v, 0), D1: bit(v, 1), D2: bit(v, 2), D3: bit(v, 3), S0: bit(sel, 0), S0N: 1 - bit(sel, 0), S1: bit(sel, 1), S1N: 1 - bit(sel, 1) }), { Y: bit(v, sel) });
  }),
);
for (const n of [6, 8]) {
  check(lib(`ao${n}`), (b, f) =>
    all(n).forEach((d) => {
      const k = rnd(n + 1);
      const ins: Record<string, number> = {};
      for (let i = 0; i < n; i++) {
        ins[`D${i}`] = bit(d, i);
        ins[`S${i}`] = i === k ? 1 : 0;
      }
      f(`d ${d} k ${k}`, b.set(ins), { Y: k < n ? bit(d, k) : 0 });
    }),
  );
}
for (const en of [false, true]) {
  check(lib(en ? 'dec2en' : 'dec2'), (b, f) =>
    all(en ? 3 : 2).forEach((v) => {
      const a = v & 3;
      const on = en ? bit(v, 2) : 1;
      const want: Record<string, number> = {};
      for (let k = 0; k < 4; k++) want[`Y${k}`] = on && k === a ? 1 : 0;
      f(`${v}`, b.set(en ? { A: a, EN: on } : { A: a }), want);
    }),
  );
  check(lib(en ? 'dec5en' : 'dec5'), (b, f) =>
    all(en ? 6 : 5).forEach((v) => {
      const a = v & 31;
      const on = en ? bit(v, 5) : 1;
      f(`${v}`, b.set(en ? { A: a, EN: on } : { A: a }), { Y: on ? 2 ** a : 0 });
    }),
  );
}
check(lib('dec3'), (b, f) =>
  all(3).forEach((a) => {
    const want: Record<string, number> = {};
    for (let k = 0; k < 8; k++) want[`Y${k}`] = k === a ? 1 : 0;
    f(`${a}`, b.set({ A: a }), want);
  }),
);
check(lib('lt'), (b, f) =>
  all(5).forEach((v) => {
    const [a31, b31, s31, co, u] = [0, 1, 2, 3, 4].map((k) => bit(v, k));
    f(`${v}`, b.set({ A31: a31, B31: b31, S31: s31, CO: co, U: u }), { LT: u ? 1 - co : a31 !== b31 ? a31 : s31 });
  }),
);
check(lib('aluctl'), (b, f) =>
  all(4).forEach((op) => {
    const sel = [0, 8].includes(op) ? 1 : [1, 5, 9, 13].includes(op) ? 2 : [2, 3].includes(op) ? 4 : op === 4 ? 8 : op === 6 ? 16 : op === 7 ? 32 : 0;
    const want = { SUB: [2, 3].includes(op) || op >= 8 ? 1 : 0, LEFT: bit(op, 2) ? 0 : 1, ARITH: bit(op, 3), U: bit(op, 0) };
    // (SEL for the codes the decoder gives; 9..12, 14, 15 select something, as the RTL ALU's open bus gives x)
    f(`op ${op}`, b.set({ ALUOP: op }), [0, 1, 2, 3, 4, 5, 6, 7, 8, 13].includes(op) ? { ...want, SEL: sel } : want);
  }),
);

// ---- words, random and edge values ----

const repeat = (n: number, body: (k: number) => void) => {
  for (let k = 0; k < n; k++) body(k);
};
check(lib('add8'), (b, f) =>
  repeat(VECTORS, (k) => {
    const [x, y, c] = [rnd(256), rnd(256), rnd(2)];
    const s = x + y + c;
    f(`${k}`, b.set({ A: x, B: y, CI: c }), { S: s & 255, CO: s >> 8 });
  }),
);
check(lib('inv32'), (b, f) => repeat(VECTORS, (k) => {
  const [x, i] = [word(), rnd(2)];
  f(`${k}`, b.set({ IN: x, INV: i }), { OUT: i ? ~x >>> 0 : x });
}));
check(lib('addsub32'), (b, f) =>
  repeat(VECTORS, (k) => {
    const [x, y, sub] = [word(), word(), rnd(2)];
    const s = sub ? x + (~y >>> 0) + 1 : x + y;
    f(`${k} ${x} ${sub ? '-' : '+'} ${y}`, b.set({ A: x, B: y, SUB: sub }), { S: s >>> 0, CO: s >= 2 ** 32 ? 1 : 0 });
  }),
);
for (const op of ['and', 'or', 'xor'] as const) {
  check(lib(`${op}32`), (b, f) =>
    repeat(VECTORS, (k) => {
      const [x, y] = [word(), word()];
      f(`${k}`, b.set({ A: x, B: y }), { Y: (op === 'and' ? x & y : op === 'or' ? x | y : x ^ y) >>> 0 });
    }),
  );
}
check(lib('eq32'), (b, f) => repeat(VECTORS, (k) => {
  const x = word();
  const y = rnd(3) === 0 ? x : rnd(2) ? (x ^ (1 << rnd(32))) >>> 0 : word();
  f(`${k}`, b.set({ A: x, B: y }), { EQ: x === y ? 1 : 0 });
}));
check(lib('mux2x32'), (b, f) => repeat(VECTORS, (k) => {
  const [x, y, s] = [word(), word(), rnd(2)];
  f(`${k}`, b.set({ D0: x, D1: y, S: s }), { Y: s ? y : x });
}));
check(lib('mux4x32'), (b, f) => repeat(VECTORS, (k) => {
  const d = [word(), word(), word(), word()];
  const s = rnd(4);
  f(`${k}`, b.set({ D0: d[0], D1: d[1], D2: d[2], D3: d[3], S: s }), { Y: d[s] });
}));
check(lib('rev32'), (b, f) => repeat(VECTORS, (k) => {
  const [x, s] = [word(), rnd(2)];
  f(`${k}`, b.set({ IN: x, S: s }), { OUT: s ? rev(x) : x });
}));
for (let st = 0; st < 5; st++) {
  const d = 1 << st;
  check(lib(`shr${d}`), (b, f) =>
    repeat(VECTORS, (k) => {
      const [x, s, fill] = [word(), rnd(2), rnd(2)];
      const want = s ? ((x >>> d) | (fill ? (0xffffffff << (32 - d)) >>> 0 : 0)) >>> 0 : x;
      f(`${k}`, b.set({ IN: x, S: s, FILL: fill }), { OUT: want });
    }),
  );
}
check(lib('shift32'), (b, f) =>
  repeat(VECTORS, (k) => {
    const [x, sh, kind] = [word(), rnd(32), rnd(3)];
    const want = kind === 0 ? (x << sh) >>> 0 : kind === 1 ? x >>> sh : (x >> sh) >>> 0;
    f(`${k} kind ${kind}`, b.set({ A: x, SH: sh, LEFT: kind === 0 ? 1 : 0, ARITH: kind === 2 ? 1 : 0 }), { Y: want });
  }),
);
for (const n of [6, 8]) {
  check(lib(`sel${n}x32`), (b, f) =>
    repeat(VECTORS, (k) => {
      const w = Array.from({ length: n }, word);
      const pick = rnd(n + 1);
      const ins: Record<string, number> = { S: pick < n ? 2 ** pick : 0 };
      w.forEach((x, i) => (ins[`W${i}`] = x));
      f(`${k} pick ${pick}`, b.set(ins), { Y: pick < n ? w[pick] : 0 });
    }),
  );
}
check(lib('or4x32'), (b, f) => repeat(VECTORS, (k) => {
  const w = [word(), word(), word(), word()];
  f(`${k}`, b.set({ W0: w[0], W1: w[1], W2: w[2], W3: w[3] }), { Y: (w[0] | w[1] | w[2] | w[3]) >>> 0 });
}));
check(lib('read32'), (b, f) => {
  const x = Array.from({ length: 32 }, word);
  const ins: Record<string, number> = { RS: 0 };
  x.forEach((v, r) => (ins[`X${r}`] = v));
  b.set(ins);
  repeat(VECTORS, (k) => {
    const rs = rnd(32);
    const changed: Record<string, number> = { RS: rs };
    if (rnd(2)) {
      const r = rnd(32);
      x[r] = word();
      changed[`X${r}`] = x[r];
    }
    f(`${k} rs ${rs}`, b.set(changed), { R: x[rs] });
  });
});

// ---- registers: clocked sequences against a model ----

for (const [name, w] of [['reg8', 8], ['reg32', 32]] as const) {
  check(lib(name), (b, f) => {
    let q = 0;
    const mask = w === 32 ? 0xffffffff : 255;
    f('reset', b.set({ CLK: 0, RST: 1, EN: 0, D: 0 }), { Q: 0 });
    repeat(VECTORS, (k) => {
      const rst = rnd(16) === 0 ? 1 : 0;
      const en = rnd(3) === 0 ? 0 : 1;
      const d = word() & mask;
      if (rst) q = 0;
      f(`${k} low`, b.set({ CLK: 0, RST: rst, EN: en, D: d >>> 0 }), { Q: q >>> 0 });
      if (en && !rst) q = d;
      f(`${k} edge en ${en}`, b.set({ CLK: 1 }), { Q: q >>> 0 });
    });
  });
}

// ---- the gate-level units (the RTL units' references, tests/rv32i/units.ts) ----

function aluRef(a: number, b: number, op: number): number {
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
  throw new Error(`no ALU op ${op}`);
}
check(byId.get(RV32I_GATE_IC_IDS.alu)!, (b, f) =>
  repeat(VECTORS * 3, (k) => {
    const [x, y] = [word(), rnd(4) === 0 ? word() & 31 : word()];
    const op = [0, 1, 2, 3, 4, 5, 6, 7, 8, 13][rnd(10)];
    f(`${k} op ${op} a ${x} b ${y}`, b.set({ A: x, B: y, ALUOP: op }), { Y: aluRef(x, y, op) });
  }),
);
check(byId.get(RV32I_GATE_IC_IDS.regs)!, (b, f) => {
  const model = new Array<number>(32).fill(0);
  b.set({ CLK: 0, RST: 1, WE: 0, RD: 0, WD: 0, RS1: 0, RS2: 0 });
  b.set({ RST: 0 });
  repeat(VECTORS * 2, (k) => {
    const we = rnd(3) === 0 ? 0 : 1;
    const rd = rnd(32);
    const wd = word();
    const rs1 = rnd(32);
    const rs2 = rnd(4) === 0 ? rd : rnd(32);
    const ins = { CLK: 0, WE: we, RD: rd, WD: wd, RS1: rs1, RS2: rs2 };
    f(`${k} before the edge`, b.set(ins), { R1: model[rs1], R2: model[rs2] });
    if (we && rd !== 0) model[rd] = wd >>> 0;
    f(`${k} after the edge rd ${rd} we ${we}`, b.set({ CLK: 1 }), { R1: model[rs1], R2: model[rs2] });
  });
});

// ---- phase 3 blocks ----

check(lib('inc4'), (b, f) => repeat(VECTORS, (k) => {
  const x = word();
  f(`${k} ${x}`, b.set({ A: x }), { Y: (x + 4) >>> 0 });
}));
for (const n of [2, 3]) {
  check(lib(`ao${n}`), (b, f) =>
    all(2 * n).forEach((v) => {
      const ins: Record<string, number> = {};
      let y = 0;
      for (let i = 0; i < n; i++) {
        ins[`D${i}`] = bit(v, i);
        ins[`S${i}`] = bit(v, n + i);
        y |= bit(v, i) & bit(v, n + i);
      }
      // (any select pattern: the cell is an OR of ANDs, one-hot or not)
      f(`${v}`, b.set(ins), { Y: y });
    }),
  );
}
for (const [left, d] of [[true, 8], [true, 16], [false, 8], [false, 16]] as const) {
  check(lib(left ? `shl${d}` : `shrz${d}`), (b, f) =>
    repeat(VECTORS, (k) => {
      const [x, s] = [word(), rnd(2)];
      f(`${k}`, b.set({ IN: x, S: s }), { OUT: s ? (left ? (x << d) >>> 0 : x >>> d) : x });
    }),
  );
}
const sx = (v: number, w: number) => (v << (32 - w)) >> (32 - w);
check(lib('ldext'), (b, f) =>
  repeat(VECTORS, (k) => {
    const [x, f3] = [word(), [0, 1, 2, 4, 5][rnd(5)]];
    const want = [sx(x & 0xff, 8), sx(x & 0xffff, 16), x, 0, x & 0xff, x & 0xffff][f3] >>> 0;
    f(`${k} f3 ${f3}`, b.set({ D: x, F3: f3 }), { Y: want });
  }),
);

// ---- the other gate-level units against the RTL units (units.ts), side by side on the same inputs ----

const rtl = rv32iUnits();
Object.values(rtl).forEach(registerSubcircuit);
/** The gate-level unit `unit` and the RTL one on the same input steps: every output equal after every step */
function twin(unit: Exclude<Rv32iUnitName, 'alu' | 'regs'>, steps: () => Record<string, number>[]) {
  check(byId.get(RV32I_GATE_IC_IDS[unit])!, (b, f) => {
    const ref = new Bench(rtl[unit]);
    steps().forEach((ins, k) => {
      const want = ref.set(ins);
      for (const [name, v] of Object.entries(want)) if (Number.isNaN(v)) throw new Error(`${unit} ${k}: the RTL unit gives no value on ${name}`);
      f(`${k} ${JSON.stringify(ins)}`, b.set(ins), want);
    });
  });
}
const OPCODES = Object.values(OPC);
const many = <T,>(n: number, make: (k: number) => T): T[] => Array.from({ length: n }, (_, k) => make(k));
twin('dec', () => many(VECTORS * 2, () => {
  const r = rnd32();
  return { INSTR: rnd(8) === 0 ? r : ((r & ~0x7f) | (OPCODES[rnd(OPCODES.length)] << 2) | 3) >>> 0 };
}));
twin('imm', () => many(VECTORS * 2, () => ({ INSTR: rnd32(), IMMT: rnd(8) })));
twin('bru', () => many(VECTORS * 2, () => {
  const a = word();
  return { A: a, B: rnd(4) === 0 ? a : rnd(4) === 0 ? (a ^ 0x80000000) >>> 0 : word(), F3: [0, 1, 4, 5, 6, 7][rnd(6)], BRANCH: rnd(4) === 0 ? 0 : 1 };
}));
twin('lsu', () => many(VECTORS * 2, () => ({ ADDR: rnd32(), F3: [0, 1, 2, 4, 5][rnd(5)], RS2: rnd32(), RDATA: rnd32() })));
twin('bus', () => many(VECTORS * 2, () => ({ ADDR: ((rnd(16) << 28) | (rnd32() & 0x0fffffff)) >>> 0, MEMW: rnd(2) })));
twin('pcu', () => {
  const steps: Record<string, number>[] = [{ CLK: 0, RST: 1, RUN: 1, TAKEN: 0, JAL: 0, JALR: 0, IMM: 0, ALUY: 0 }, { RST: 0 }];
  for (let k = 0; k < VECTORS; k++) {
    const kind = rnd(4);
    const ins = { CLK: 0, RST: rnd(40) === 0 ? 1 : 0, RUN: rnd(6) === 0 ? 0 : 1, TAKEN: kind === 1 ? 1 : 0, JAL: kind === 2 ? 1 : 0, JALR: kind === 3 ? 1 : 0, IMM: sx(rnd32() & 0x1ffe, 13) >>> 0, ALUY: rnd32() };
    steps.push(ins, { CLK: 1 });
  }
  return steps;
});

// ---- every IC tested, every sheet small and of gate-level parts only ----

for (const def of defs) {
  if (!tested.has(def.id)) {
    failed++;
    report.push(`FAIL ${def.id}: no test`);
  }
  const big = def.components.length > MAX_SHEET;
  const foreign = [...new Set(def.components.map((c) => c.type).filter((t) => !GATE_TYPES.has(t)))];
  const unknownIc = def.components.filter((c) => c.type === 'subcircuit' && !byId.has(c.state.subcircuitId as string));
  if (big || foreign.length || unknownIc.length) {
    failed++;
    report.push(`FAIL ${def.id}: ${big ? `${def.components.length} parts on its sheet ` : ''}${foreign.length ? `parts ${foreign.join(', ')} ` : ''}${unknownIc.length ? 'an IC not in the library' : ''}`);
  }
}

// V3_ROUTE=1: how long the wire router takes on each sheet (what an edit inside the opened IC costs)
if (process.env.V3_ROUTE === '1') {
  for (const def of defs) {
    const t0 = process.hrtime.bigint();
    repairWires(def.wires, def.components);
    report.push(`route ${def.chipCode!.padEnd(8)} ${String(def.wires.length).padStart(4)} wires ${(Number(process.hrtime.bigint() - t0) / 1e6).toFixed(0).padStart(6)} ms`);
  }
}

console.log(report.join('\n'));
console.log(failed ? `\n${failed} library IC(s) differ` : `\nall ${defs.length} library ICs match their references on the kernel, flattened`);
process.exitCode = failed ? 1 : 0;
