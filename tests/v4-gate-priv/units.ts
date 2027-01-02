import '../fast-diff/det';
// The gate-level privileged variant's ICs (src/presets/rv32i/gates: PDEC, TRAP, CSR, PPCU, TIMER, the ROM data
// port's ROMP and AFAULT, and the library blocks they hold, docs/design/v4-gate-priv.md) on the compiled kernel, each
// on a bench (a switch on every input port, compiled once, run by changing the switches: a warm start of the same
// engine):
//   - every new library block against a reference function (exhaustive for the small ones, random and edge values
//     for the words, clocked sequences against a model for the registers and counters);
//   - each of the seven gate-level units side by side with its RTL unit (privUnits.ts, romPort.ts) on the same input
//     steps: random and edge vectors, clocked sequences with resets for the units with state; every output equal after
//     every step wherever the RTL unit gives a value (an RTL multiplexer with an open input gives none: a CSR number
//     the file has not, which traps anyway);
//   - every new IC flattens on the kernel, its sheet holds at most MAX_SHEET parts, of gate-level types only.
// Prints each IC's gates and flip-flops with every level opened. Exits with code 1 on any difference.
// usage (bundled by run.mjs): node units.js [vectors]
import type { CircuitComponentInstance, CircuitWire, CustomSubcircuit } from '../../src/types/circuit';
import type { SignalValue } from '../../src/types/logic';
import { setKernelRuns } from '../../src/utils/circuitEngine';
import { createComponentInstance, setBitWidth, updatePinPositions } from '../../src/utils/componentModel';
import { createSubcircuitInstance, registerSubcircuit } from '../../src/utils/subcircuitManager';
import { KernelEngine, kernelSimulate } from '../../src/kernel/engine';
import { allGateIcs, allPrivGateIcs, gateIcId, RV32I_PRIV_GATE_IC_IDS, RV32I_ROM_PORT_GATE_IC_IDS, rv32iPrivGateUnits, rv32iRomPortGateUnits, type Rv32iPrivUnitName } from '../../src/presets/rv32i/gates';
import { rv32iRomPortUnits } from '../../src/presets/rv32i/romPort';
import { CSR_READ_WORDS, CSR_WRITABLE } from '../../src/presets/rv32i/gates/csrDecode';
import { PRIV_CSR, PRIV_MISA, rv32iPrivUnits } from '../../src/presets/rv32i/privUnits';

type C = CircuitComponentInstance;
setKernelRuns(false);

const VECTORS = Number(process.argv[2] ?? process.env.V4_VECTORS ?? 400);
const MAX_SHEET = 70;
const GATE_TYPES = new Set(['and', 'or', 'xor', 'not', 'nand', 'nor', 'xnor', 'buffer', 'flipFlopD', 'splitter', 'switch', 'led', 'subcircuit', 'constant', 'bitExtender']);

let seed = 2027;
const rnd32 = () => {
  seed ^= seed << 13;
  seed ^= seed >>> 17;
  seed ^= seed << 5;
  return seed >>> 0;
};
const rnd = (n: number) => rnd32() % n;
const pick = <T,>(a: readonly T[]): T => a[rnd(a.length)];
const edge = () => [0, 1, 0xffffffff, 0x80000000, 0x7fffffff, 3, 4, 0xfffffffc, 0x55555555][rnd(9)];
const word = () => (rnd(4) === 0 ? edge() : rnd(3) === 0 ? rnd(64) : rnd32());
const bit = (v: number, k: number) => (v >>> k) & 1;
const all = (bits: number) => Array.from({ length: 2 ** bits }, (_, v) => v);
const repeat = (n: number, body: (k: number) => void) => {
  for (let k = 0; k < n; k++) body(k);
};
const hex = (n: number) => '0x' + (n >>> 0).toString(16);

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

/** An IC on a bench, compiled once; set() changes the switches and runs */
class Bench {
  readonly engine: KernelEngine;
  readonly flat: boolean;
  private readonly ins = new Map<string, number>();
  private readonly icIndex: number;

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
    engine.run(200, true);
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
    this.engine.run(400, true);
    const ic = this.engine.view().components[this.icIndex];
    const out: Record<string, number> = {};
    this.def.ports.filter((p) => p.type === 'output').forEach((port, i) => (out[port.name] = num(ic.outputs[i])));
    return out;
  }

  /** Flip-flops of the flat circuit whose id ends with `suffix` + a bit number: preset to `value`'s bits (a run follows with set()) */
  preload(match: RegExp, value: number): number {
    const touched = new Set<number>();
    let n = 0;
    this.engine.components.forEach((c, ci) => {
      const m = c.type === 'flipFlopD' ? match.exec(c.id) : null;
      if (!m) return;
      const q = bit(value, Number(m[1])) as SignalValue;
      this.engine.setPartState(ci, { ...c.state, q, qBar: q ? 0 : 1 }, touched);
      n++;
    });
    if (!this.engine.warmRestart(touched)) this.engine.restart();
    return n;
  }
}

const defs = allPrivGateIcs();
const plain = new Set(allGateIcs().map((d) => d.id));
const fresh = defs.filter((d) => !plain.has(d.id));
defs.forEach(registerSubcircuit);
const rtl = rv32iPrivUnits();
Object.values(rtl).forEach(registerSubcircuit);
const gates = rv32iPrivGateUnits();
const rtlRomPort = rv32iRomPortUnits();
Object.values(rtlRomPort).forEach(registerSubcircuit);
const gateRomPort = rv32iRomPortGateUnits();
type Rv32iRomPortUnitName = keyof typeof gateRomPort;
const byId = new Map(defs.map((d) => [d.id, d]));
const lib = (name: string) => {
  const d = byId.get(gateIcId(name));
  if (!d) throw new Error(`no library IC ${name}`);
  return d;
};

const report: string[] = [];
let failed = 0;
const tested = new Set<string>();

/** Counts of the parts an IC runs as, all levels opened */
function deepCount(def: CustomSubcircuit, into: Record<string, number> = {}): Record<string, number> {
  for (const c of def.components) {
    if (c.type === 'subcircuit') deepCount(byId.get(c.state.subcircuitId as string)!, into);
    else into[c.type] = (into[c.type] ?? 0) + 1;
  }
  return into;
}
const gatesOf = (deep: Record<string, number>) => Object.entries(deep).filter(([t]) => !['switch', 'led', 'splitter', 'flipFlopD', 'constant', 'bitExtender'].includes(t)).reduce((s, [, n]) => s + n, 0);

type Fail = (what: string, got: Record<string, number>, want: Record<string, number | undefined>) => void;
function check(def: CustomSubcircuit, body: (b: Bench, fail: Fail, compared: () => void) => void) {
  tested.add(def.id);
  const failures: string[] = [];
  let b: Bench | undefined;
  let n = 0;
  const t0 = process.hrtime.bigint();
  try {
    b = new Bench(def);
  } catch (e) {
    failures.push(String(e));
  }
  if (b && !b.flat) failures.push('the kernel does not flatten it');
  if (b)
    body(
      b,
      (what, got, want) => {
        for (const [name, v] of Object.entries(want)) if (v !== undefined && got[name] !== v >>> 0) failures.push(`${what}: ${name} got ${hex(got[name])} want ${hex(v)}`);
      },
      () => n++,
    );
  const ms = Number(process.hrtime.bigint() - t0) / 1e6;
  const deep = deepCount(def);
  report.push(
    `${failures.length ? 'FAIL' : 'ok  '} ${def.chipCode!.padEnd(9)} ${String(def.components.length).padStart(3)} on its sheet, ${String(gatesOf(deep)).padStart(5)} gates ${String(deep.flipFlopD ?? 0).padStart(4)} FF${n ? `, ${String(n).padStart(5)} steps compared` : ''}  ${ms.toFixed(0).padStart(6)} ms`,
  );
  if (failures.length) {
    failed++;
    failures.slice(0, 6).forEach((f) => report.push(`       ${f}`));
  }
}

// ---- library blocks against references ----

check(lib('inc32'), (b, f) =>
  repeat(VECTORS, (k) => {
    const [x, ci] = [word(), rnd(4) ? 1 : 0];
    const s = x + ci;
    f(`${k} ${hex(x)} + ${ci}`, b.set({ A: x, CI: ci }), { Y: s >>> 0, CO: s >= 2 ** 32 ? 1 : 0 });
  }),
);
check(lib('reg32s'), (b, f) => {
  let q = 0xffffffff;
  f('power-up', b.set({ CLK: 0, RST: 0, EN: 0, D: 0 }), { Q: q });
  f('reset', b.set({ CLK: 0, RST: 1, EN: 0, D: 0 }), { Q: q });
  repeat(VECTORS, (k) => {
    const rst = rnd(16) === 0 ? 1 : 0;
    const en = rnd(3) === 0 ? 0 : 1;
    const d = word();
    if (rst) q = 0xffffffff;
    f(`${k} low`, b.set({ CLK: 0, RST: rst, EN: en, D: d }), { Q: q });
    if (en && !rst) q = d;
    f(`${k} edge en ${en}`, b.set({ CLK: 1 }), { Q: q });
  });
});
/** A counter on its bench: `steps` clocked cycles against a model; `start` preloads Q (a test of the wrap) */
function counterSteps(b: Bench, f: Fail, wide: boolean, start: bigint) {
  const mask = wide ? (1n << 64n) - 1n : 0xffffffffn;
  let q = 0n;
  const outs = () => (wide ? { LO: Number(q & 0xffffffffn), HI: Number(q >> 32n) } : { Q: Number(q), CO: q === 0xffffffffn && ci ? 1 : 0 });
  let ci = 1;
  const base = wide ? { CLK: 0, RST: 0, CT: 0 } : { CLK: 0, RST: 0, CT: 0, CI: 1 };
  f('reset', b.set({ ...base, RST: 1 }), outs());
  b.set(base);
  if (start) {
    const pre = wide
      ? b.preload(/lo\/.*_b(\d+)$/, Number(start & 0xffffffffn)) + b.preload(/hi\/.*_b(\d+)$/, Number(start >> 32n))
      : b.preload(/_b(\d+)$/, Number(start));
    if (pre !== (wide ? 64 : 32)) f(`preload: ${pre} flip-flops found`, { n: pre }, { n: wide ? 64 : 32 });
    q = start;
  }
  f('start', b.set(base), outs());
  repeat(VECTORS, (k) => {
    const ct = rnd(5) ? 1 : 0;
    const rst = rnd(60) === 0 ? 1 : 0;
    if (!wide) ci = rnd(6) ? 1 : 0;
    const ins: Record<string, number> = { CLK: 0, RST: rst, CT: ct, ...(wide ? {} : { CI: ci }) };
    if (rst) q = 0n;
    f(`${k} low`, b.set(ins), outs());
    if (ct && !rst) q = (q + (wide ? 1n : BigInt(ci))) & mask;
    f(`${k} edge ct ${ct}`, b.set({ CLK: 1 }), outs());
  });
}
check(lib('or2x32'), (b, f) => repeat(VECTORS, (k) => {
  const [x, y] = [word(), word()];
  f(`${k}`, b.set({ W0: x, W1: y }), { Y: (x | y) >>> 0 });
}));
check(lib('not32'), (b, f) => repeat(VECTORS, (k) => {
  const x = word();
  f(`${k}`, b.set({ A: x }), { Y: ~x >>> 0 });
}));
check(lib('cnt32'), (b, f) => counterSteps(b, f, false, 0xffffffffn - 20n));
check(lib('cnt64'), (b, f) => counterSteps(b, f, true, 0x00000001ffffffffn - 20n));
check(lib('sysdec'), (b, f) =>
  all(12).forEach((v) => f(hex(v), b.set({ F12: v }), { ECALL: v === 0 ? 1 : 0, EBREAK: v === 1 ? 1 : 0, MRET: v === 0x302 ? 1 : 0, WFI: v === 0x105 ? 1 : 0 })),
);
const GROUPS = [0x30, 0x34, 0xb0, 0xb8, 0xc0, 0xc8, 0xf1];
check(lib('csrgrp'), (b, f) =>
  all(8).forEach((g) => f(hex(g), b.set({ G: g }), Object.fromEntries(GROUPS.map((x) => [`G${x.toString(16).toUpperCase()}`, g === x ? 1 : 0])))),
);

const KNOWN: readonly number[] = Object.values(PRIV_CSR);
const WRITABLE: Record<(typeof CSR_WRITABLE)[number], number> = { mstatus: PRIV_CSR.mstatus, mie: PRIV_CSR.mie, mtvec: PRIV_CSR.mtvec, mscratch: PRIV_CSR.mscratch, mepc: PRIV_CSR.mepc, mcause: PRIV_CSR.mcause };
/** The word the RTL CSR file's read multiplexers pick for CSR number a (an index into CSR_READ_WORDS), -1 for 0, undefined where an RTL input is open */
function readWordOf(a: number): number | undefined {
  const lo = a & 15;
  if (!bit(a, 11)) {
    const map = bit(a, 6) ? { 0: 4, 1: 5, 2: 6, 3: -1, 4: 7 } : { 0: 0, 1: 1, 2: -1, 3: -1, 4: 2, 5: 3 };
    return (map as Record<number, number>)[lo];
  }
  if (bit(a, 10) && bit(a, 9)) return -1;
  const k = lo & 3;
  return k === 3 ? -1 : (k === 2 ? 10 : 8) + bit(a, 7);
}
check(lib('csraddr'), (b, f) =>
  all(12).forEach((a) => {
    const [isCsr, csrw, we] = [rnd(4) ? 1 : 0, rnd(2), rnd(3) ? 1 : 0];
    const known = KNOWN.includes(a);
    const r = readWordOf(a);
    const want: Record<string, number | undefined> = {
      BAD: isCsr && (!known || (csrw && a >>> 10 === 3)) ? 1 : 0,
      W: CSR_WRITABLE.reduce((w, n, i) => w | (we && a === WRITABLE[n] ? 1 << i : 0), 0),
      RSEL: r === undefined ? undefined : r < 0 ? 0 : 1 << r,
    };
    f(`${hex(a)} csr ${isCsr} csrw ${csrw} we ${we}`, b.set({ A: a, CSR: isCsr, CSRW: csrw, WE: we }), want);
    // (an RSEL the RTL leaves open: one select at most)
    if (r === undefined) {
      const got = b.set({})['RSEL'];
      if (got & (got - 1)) f(`${hex(a)} RSEL one-hot`, { RSEL: got }, { RSEL: 0 });
    }
  }),
);
check(lib('csralu'), (b, f) =>
  repeat(VECTORS, (k) => {
    const [old, rs1, uimm, f3] = [word(), word(), rnd(32), rnd(8)];
    const src = f3 & 4 ? uimm : rs1;
    const want = [0, src, old | src, old & ~src][f3 & 3] >>> 0;
    f(`${k} f3 ${f3}`, b.set({ OLD: old, RS1: rs1, UIMM: uimm, F3: f3 }), { VALUE: want });
  }),
);
check(lib('mstat'), (b, f) =>
  all(8).forEach((v) => {
    const [mieQ, mpieQ, intr, exc, ws, mret, v3, v7] = [0, 1, 2, 3, 4, 5, 6, 7].map((k) => bit(v, k));
    const mie1 = intr ? 0 : mieQ;
    const mpie1 = intr ? mieQ : mpieQ;
    f(`${v}`, b.set({ MIEQ: mieQ, MPIEQ: mpieQ, INTR: intr, EXC: exc, WS: ws, MRET: mret, V3: v3, V7: v7 }), {
      MIE1: mie1,
      MPIE1: mpie1,
      MIEN: exc ? 0 : ws ? v3 : mret ? mpie1 : mie1,
      MPIEN: exc ? mie1 : ws ? v7 : mret ? 1 : mpie1,
    });
  }),
);
check(lib('trapreg'), (b, f) => {
  let q = 0;
  f('reset', b.set({ CLK: 0, RST: 1, EN: 0, INTR: 0, IV: 0, W: 0, WV: 0, EXC: 0, EV: 0 }), { SEEN: 0 });
  repeat(VECTORS, (k) => {
    const ins = { CLK: 0, RST: rnd(30) === 0 ? 1 : 0, EN: rnd(5) ? 1 : 0, INTR: rnd(4) === 0 ? 1 : 0, IV: word(), W: rnd(3) === 0 ? 1 : 0, WV: word(), EXC: rnd(5) === 0 ? 1 : 0, EV: word() };
    if (ins.RST) q = 0;
    const seen = ins.INTR ? ins.IV : q;
    f(`${k} low`, b.set(ins), { SEEN: seen });
    if (ins.EN && !ins.RST) q = ins.EXC ? ins.EV : ins.W ? ins.WV : seen;
    f(`${k} edge`, b.set({ CLK: 1 }), { SEEN: ins.INTR ? ins.IV : q });
  });
});
for (const n of [3, 4]) {
  check(lib(`ao${n}`), (b, f) =>
    repeat(VECTORS, (k) => {
      const d = rnd(2 ** n);
      const one = rnd(n + 1);
      const ins: Record<string, number> = {};
      for (let i = 0; i < n; i++) {
        ins[`D${i}`] = bit(d, i);
        ins[`S${i}`] = i === one ? 1 : 0;
      }
      f(`${k}`, b.set(ins), { Y: one < n ? bit(d, one) : 0 });
    }),
  );
  check(lib(`sel${n}x32`), (b, f) =>
    repeat(VECTORS, (k) => {
      const w = Array.from({ length: n }, word);
      const p = rnd(n + 1);
      const ins: Record<string, number> = { S: p < n ? 2 ** p : 0 };
      w.forEach((x, i) => (ins[`W${i}`] = x));
      f(`${k} pick ${p}`, b.set(ins), { Y: p < n ? w[p] : 0 });
    }),
  );
}

// ---- the five units side by side with the RTL ones ----

/** The gate-level unit and the RTL one on the same input steps: every output the RTL unit gives equal after every step */
function twin(unit: Rv32iPrivUnitName | Rv32iRomPortUnitName, steps: () => Record<string, number>[], need: (k: number, ins: Record<string, number>, want: Record<string, number>) => string | null = () => null) {
  const ref = new Bench(unit === 'romp' || unit === 'afault' ? rtlRomPort[unit] : rtl[unit]);
  check(unit === 'romp' || unit === 'afault' ? gateRomPort[unit] : gates[unit], (b, f, compared) => {
    const ins: Record<string, number> = {};
    steps().forEach((step, k) => {
      Object.assign(ins, step);
      const want = ref.set(step);
      const missing = need(k, ins, want);
      if (missing) f(`${k}: the RTL unit gives no ${missing}`, {}, { [missing]: 0 });
      const defined = Object.fromEntries(Object.entries(want).map(([n, v]) => [n, Number.isNaN(v) ? undefined : v]));
      f(`${unit} ${k} ${JSON.stringify(step)}`, b.set(step), defined);
      compared();
    });
  });
}

const OPCODES = [0x03, 0x0f, 0x13, 0x17, 0x23, 0x33, 0x37, 0x63, 0x67, 0x6f, 0x73];
const SYSTEM_WORDS = [0x00000073, 0x00100073, 0x30200073, 0x10500073, 0x0000100f, 0x0ff0000f, 0x8330000f, 0x00000000, 0xffffffff, 0x302000f3, 0x00102073, 0x00004073];
const CSR_OTHER = [0x302, 0x303, 0x306, 0x310, 0x320, 0x7a0, 0x7b0, 0x7c0, 0x001, 0xc03, 0xb03, 0xf15, 0x345, 0x3a0, 0xfff, 0x000, 0x800, 0xb81, 0xc83];
const csrWord = (a: number, rs1: number, f3: number, rd: number) => ((a << 20) | (rs1 << 15) | (f3 << 12) | (rd << 7) | 0x73) >>> 0;

twin('pdec', () => {
  const steps: Record<string, number>[] = [];
  // every opcode (low 7 bits) with every funct3 and funct7 = 0, 0x20, 1 or random, the other fields random
  for (let op = 0; op < 128; op++) {
    for (let f3 = 0; f3 < 8; f3++) {
      for (const f7 of [0, 0x20, 1, rnd(128)]) steps.push({ INSTR: ((f7 << 25) | (rnd32() & 0x01ff0f80) | (f3 << 12) | op) >>> 0 });
    }
  }
  for (const w of SYSTEM_WORDS) steps.push({ INSTR: w });
  // SYSTEM with funct3 = 0: each funct12 of interest with rd / rs1 zero or not
  for (const f12 of [0, 1, 0x302, 0x105, 0x102, 0x7b2, 0x002, 0x101, 0x305, 0x300, 0x105 | 0x800]) {
    for (const [rs1, rd] of [[0, 0], [1, 0], [0, 1], [5, 9]]) steps.push({ INSTR: csrWord(f12, rs1, 0, rd) });
  }
  repeat(VECTORS * 4, () => {
    const k = rnd(3);
    steps.push({ INSTR: k === 0 ? rnd32() : k === 1 ? csrWord(rnd(2) ? pick(KNOWN) : pick(CSR_OTHER), rnd(4) ? rnd(32) : 0, rnd(8), rnd(32)) : ((rnd32() & ~0x7f) | pick(OPCODES)) >>> 0 });
  });
  return steps;
}, (_k, _ins, want) => Object.entries(want).find(([, v]) => Number.isNaN(v))?.[0] ?? null);

twin('trap', () => {
  const steps: Record<string, number>[] = [];
  for (const mtvec of [0, 4, 0x80000000, 0x100]) {
    for (let v = 0; v < 256; v++) {
      steps.push({ MIE: bit(v, 0), PEND: (v >> 1) & 7, ILL: bit(v, 4), BAD: bit(v, 5), ECALL: bit(v, 6), EBREAK: bit(v, 7), MTVEC: mtvec });
    }
  }
  repeat(VECTORS, () => steps.push({ MIE: rnd(2), PEND: rnd(8), ILL: rnd(4) === 0 ? 1 : 0, BAD: rnd(4) === 0 ? 1 : 0, ECALL: rnd(4) === 0 ? 1 : 0, EBREAK: rnd(4) === 0 ? 1 : 0, MTVEC: rnd(3) ? rnd32() & ~3 : 0 }));
  return steps;
}, (_k, _ins, want) => Object.entries(want).find(([, v]) => Number.isNaN(v))?.[0] ?? null);

twin('ppcu', () => {
  // (no reset first: the power-up state counts too)
  const steps: Record<string, number>[] = [{ CLK: 0, RST: 0, RUN: 1, HOLD: 0, TAKEN: 0, JAL: 0, JALR: 0, IMM: 0, ALUY: 0, INTR: 0, EXC: 0, MRET: 0, TVEC: 0, EPC: 0 }, { RST: 0 }];
  repeat(VECTORS * 2, () => {
    const kind = rnd(7);
    steps.push(
      {
        CLK: 0,
        RST: rnd(60) === 0 ? 1 : 0,
        RUN: rnd(8) === 0 ? 0 : 1,
        HOLD: rnd(8) === 0 ? 1 : 0,
        TAKEN: kind === 1 ? 1 : 0,
        JAL: kind === 2 ? 1 : 0,
        JALR: kind === 3 || rnd(10) === 0 ? 1 : 0,
        MRET: kind === 4 || rnd(10) === 0 ? 1 : 0,
        EXC: kind === 5 || rnd(10) === 0 ? 1 : 0,
        INTR: rnd(5) === 0 ? 1 : 0,
        IMM: (((rnd32() & 0x1ffe) << 19) >> 19) >>> 0,
        ALUY: word(),
        TVEC: word() & ~3,
        EPC: word() & ~3,
      },
      { CLK: 1 },
    );
  });
  return steps;
}, (_k, _ins, want) => Object.entries(want).find(([, v]) => Number.isNaN(v))?.[0] ?? null);

twin('timer', () => {
  const steps: Record<string, number>[] = [{ CLK: 0, RST: 0, RUN: 1, WD: 0, WCMPL: 0, WCMPH: 0, WMSIP: 0 }, { CLK: 1 }, { CLK: 0, RST: 1 }, { RST: 0 }];
  let t = 0;
  repeat(VECTORS * 2, () => {
    const w = rnd(6);
    const run = rnd(8) === 0 ? 0 : 1;
    // compare values near MTIME, so MTIP changes both ways
    const wd = w === 1 ? pick([0, 0, 1, 0xffffffff]) : rnd(3) ? (t + rnd(24) - 8) >>> 0 : word();
    steps.push({ CLK: 0, RST: rnd(80) === 0 ? 1 : 0, RUN: run, WD: wd, WCMPL: w === 0 ? 1 : 0, WCMPH: w === 1 ? 1 : 0, WMSIP: w === 2 ? 1 : 0 }, { CLK: 1 });
    t += run;
  });
  return steps;
}, (_k, _ins, want) => Object.entries(want).find(([, v]) => Number.isNaN(v))?.[0] ?? null);

twin('csr', () => {
  const base = { CLK: 0, RST: 0, RUN: 1, INSTR: 0, RS1: 0, CSR: 0, CSRW: 0, KILL: 0, MRET: 0, EXC: 0, ECAUSE: 0, INTR: 0, ICAUSE: 0, FPC: 0, PC: 0, MTIMEL: 0, MTIMEH: 0, MSIP: 0, MTIP: 0, MEIP: 0 };
  const steps: Record<string, number>[] = [base, { CLK: 1 }, { CLK: 0, RST: 1 }, { RST: 0 }];
  repeat(VECTORS * 3, () => {
    const kind = rnd(10);
    const a = rnd(6) ? pick(KNOWN) : pick(CSR_OTHER);
    const f3 = pick([1, 2, 3, 5, 6, 7]);
    const rs1f = rnd(3) ? rnd(32) : 0;
    const isCsr = kind < 6 ? 1 : 0;
    steps.push(
      {
        CLK: 0,
        RST: rnd(100) === 0 ? 1 : 0,
        RUN: rnd(12) === 0 ? 0 : 1,
        INSTR: isCsr || rnd(2) ? csrWord(a, rs1f, isCsr ? f3 : rnd(8), rnd(32)) : rnd32(),
        RS1: rnd(3) ? word() : pick([0, 0xffffffff, 0x888, 0x88, 8]),
        CSR: isCsr,
        CSRW: isCsr && ((f3 & 3) === 1 || rs1f !== 0) ? 1 : rnd(10) === 0 ? 1 : 0,
        KILL: rnd(8) === 0 ? 1 : 0,
        MRET: kind === 6 || rnd(20) === 0 ? 1 : 0,
        EXC: kind === 7 || rnd(16) === 0 ? 1 : 0,
        ECAUSE: pick([2, 3, 11]),
        INTR: kind === 8 || rnd(12) === 0 ? 1 : 0,
        ICAUSE: pick([0x80000003, 0x80000007, 0x8000000b]),
        FPC: word() & ~3,
        PC: word() & ~3,
        MTIMEL: word(),
        MTIMEH: word(),
        MSIP: rnd(2),
        MTIP: rnd(2),
        MEIP: rnd(2),
      },
      { CLK: 1 },
    );
  });
  return steps;
  // (RDATA may be open on an RTL multiplexer input for a CSR the file has not; for a known one it must have a value)
}, (_k, ins, want) => {
  const a = (ins.INSTR >>> 20) & 0xfff;
  const open = Object.entries(want).find(([n, v]) => Number.isNaN(v) && !(n === 'RDATA' && !KNOWN.includes(a)));
  return open?.[0] ?? null;
});

// the ROM data port's two ICs (romPort.ts) and their twins (gates/romPort.ts)
twin('romp', () => {
  const steps: Record<string, number>[] = [];
  for (let r = 0; r < 16; r++) for (const memw of [0, 1]) steps.push({ ADDR: ((r << 28) | rnd(0x10000000)) >>> 0, MEMW: memw });
  repeat(VECTORS, () => steps.push({ ADDR: pick([rnd32(), rnd32() & 0x0fffffff, rnd(0x20000), 0x10000000 | rnd(0x10000), 0xf0000000 | rnd(0x2000), 0x0fffffff, 0x10000000]) >>> 0, MEMW: rnd(2) }));
  return steps;
});

twin('afault', () => {
  const steps: Record<string, number>[] = [];
  for (const mtvec of [0, 4, 0x80000000, 0x100]) {
    for (let v = 0; v < 64; v++) steps.push({ EXC: bit(v, 0), KILL: bit(v, 1), HALT: bit(v, 2), HOLD: bit(v, 3), SFAULT: bit(v, 4), ECAUSE: bit(v, 5) ? 11 : 2, MTVEC: mtvec });
  }
  repeat(VECTORS, () => steps.push({ EXC: rnd(3) === 0 ? 1 : 0, ECAUSE: rnd(2) ? pick([2, 3, 11]) : word(), KILL: rnd(3) === 0 ? 1 : 0, HALT: rnd(5) === 0 ? 1 : 0, HOLD: rnd(5) === 0 ? 1 : 0, SFAULT: rnd(2), MTVEC: rnd(3) === 0 ? 0 : word() }));
  return steps;
});

// ---- every new IC tested, flat (checked above), every sheet small and of gate-level parts only ----

for (const def of fresh) {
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
const ids = [...Object.values(RV32I_PRIV_GATE_IC_IDS), ...Object.values(RV32I_ROM_PORT_GATE_IC_IDS)];
if (ids.some((id) => !byId.has(id))) {
  failed++;
  report.push('FAIL a gate-level unit is not in allPrivGateIcs()');
}

console.log(report.join('\n'));
const units = [...(Object.keys(gates) as Rv32iPrivUnitName[]).map((u) => [u, gates[u]] as const), ...Object.entries(gateRomPort)].map(([u, def]) => {
  const deep = deepCount(def);
  return `${u} ${gatesOf(deep)} gates / ${deep.flipFlopD ?? 0} FF`;
});
console.log(`\nunits, every level opened: ${units.join(', ')}`);
console.log(failed ? `\n${failed} IC(s) differ` : `\nall ${fresh.length} new ICs match their references / RTL units on the kernel, flattened (misa ${hex(PRIV_MISA)}, ${CSR_READ_WORDS.length} read words)`);
process.exitCode = failed ? 1 : 0;
