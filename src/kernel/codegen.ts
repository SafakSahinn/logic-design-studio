// Generated JavaScript for the compiled kernel (experiment, off by default). With the flag on, a KernelEngine built
// afterwards resolves its nets and evaluates its flat gates (types.ts: FLAT_GATE) through functions generated from its
// netlist with `new Function`: one switch on the net (or part) index whose cases are straight-line code with the
// net's driver slots, the gate's input nets, negations, mask, output mode and output slot as constants, instead of
// the loops over the shared argument arrays that read them on every evaluation.
//
// What is generated, and what still runs the usual way:
//   - nets: a net of one signal (kind 0), and a wide net whose threads are its own (kind 1, a single driver as a
//     plain copy of the slot's planes) or with a width error (kind 3). A net a splitter joins (kind 2) is resolved
//     the usual way;
//   - flat parts: a gate with an output slot. A flip-flop, or a gate without a slot, is evaluated the usual way.
// The generated code computes the very same planes as the engine's loops (resolveNets, evalGate) and hands them to the
// same assign / setOne / setWide, so marks, stale lists and the objects are kept as before.
//
// Measured (RV32I Snake and Blocks, both kernels in one process, alternating batches): 1 to 6% slower than the
// loops. A kernel cycle is ~250 part evaluations, of which ~20 are flat gates, and ~120 net resolutions mostly of one
// driver; the time goes to the machinery around them (registers, IC ports and inner runs, marks, waves), which this
// does not touch.
import { BIT_E, BIT_X, BIT_Z, FLAT_AND, FLAT_GATE, FLAT_ODD, FLAT_ONE, FLAT_OR, FLAT_OUT_0Z, FLAT_OUT_Z1 } from './types';

let codegenOn = false;
/** Generated net resolution and gate evaluation in the compiled kernel (experiment): off by default */
export function setKernelCodegen(on: boolean): void {
  codegenOn = on;
}
export function kernelCodegen(): boolean {
  return codegenOn;
}

/** What the generated code calls on the engine (its own methods, as resolveNets and evalGate call them) */
export interface CodegenTarget {
  assign(ni: number, d: number, v: number, z: number, e: number, conf: number): void;
  setOne(j: number, code: number): void;
  setWide(j: number, d: number, v: number, z: number, e: number, len: number): void;
}

/** A net resolver: true when it resolved net ni, false when the net is left to the engine (kind 2) */
export type NetResolver = (ni: number) => boolean;

/**
 * The resolver of an engine's nets. kind, mask: per net (KernelEngine.nKind, nMask); drvStart, drvSlot: the driver
 * slots per net; the slot planes and value codes; resolve: codes seen to the resolved code and conflict flag
 */
export function genNetResolver(
  k: CodegenTarget,
  kind: Uint8Array,
  mask: Int32Array,
  drvStart: Int32Array,
  drvSlot: Int32Array,
  slots: { sd: Int32Array; sv: Int32Array; sz: Int32Array; se: Int32Array; sVal: Uint8Array },
  resolve: (seen: number) => number,
): NetResolver {
  const cases: string[] = [];
  for (let ni = 0; ni < kind.length; ni++) {
    const from = drvStart[ni];
    const to = drvStart[ni + 1];
    if (kind[ni] === 0) {
      const seen = [];
      for (let q = from; q < to; q++) seen.push(`(1 << sVal[${drvSlot[q]}])`);
      cases.push(
        `case ${ni}: { const r = R(${seen.join(' | ') || '0'}); const c = r & 7; ` +
          `k.assign(${ni}, c === 0 || c === 1 ? 1 : 0, c === 1 ? 1 : 0, c === ${BIT_Z} ? 1 : 0, c === ${BIT_E} ? 1 : 0, r >> 3); return true; }`,
      );
    } else if (kind[ni] === 1) {
      if (to - from === 1) {
        // One driver: no conflict, the net takes the slot's planes (assign masks them as the loop's planes)
        const j = drvSlot[from];
        cases.push(`case ${ni}: k.assign(${ni}, sd[${j}], sv[${j}], sz[${j}], se[${j}], 0); return true;`);
        continue;
      }
      const body = ['let a0 = 0, a1 = 0, aE = 0, aX = 0, d = 0, v = 0, u = 0, e = 0;'];
      for (let q = from; q < to; q++) {
        const j = drvSlot[q];
        body.push(`d = sd[${j}]; v = sv[${j}]; e = se[${j}]; u = ~d & ~sz[${j}]; a0 |= d & ~v; a1 |= d & v; aE |= u & e; aX |= u & ~e;`);
      }
      body.push(
        'const cf = (a0 & a1) | (a0 & aE) | (a1 & aE); const dr = a0 | a1 | aE;',
        `k.assign(${ni}, (a0 | a1) & ~cf, a1 & ~cf, ~dr & ~aX, aE | cf, cf & ${mask[ni]} ? 1 : 0); return true;`,
      );
      cases.push(`case ${ni}: { ${body.join(' ')} }`);
    } else if (kind[ni] === 3) cases.push(`case ${ni}: k.assign(${ni}, 0, 0, 0, 0, 0); return true;`);
  }
  const src = `return function resolveNet(ni) { switch (ni) { ${cases.join('\n')}\ndefault: return false; } };`;
  return new Function('k', 'R', 'sd', 'sv', 'sz', 'se', 'sVal', src)(k, resolve, slots.sd, slots.sv, slots.sz, slots.se, slots.sVal) as NetResolver;
}

/** A flat-part evaluator: 0 or 1 (the part's state changed) when it evaluated part ci, 2 when it left it to the engine */
export type FlatEvaluator = (ci: number) => number;

/**
 * The evaluator of an engine's flat gates. op, argAt: per part its flat op and where its arguments start in args;
 * the net planes; slotWidth: per output slot, its pin's width (as drive reads it)
 */
export function genFlatEvaluator(
  k: CodegenTarget,
  op: Uint8Array,
  argAt: Int32Array,
  args: Int32Array,
  nets: { nd: Int32Array; nv: Int32Array; ne: Int32Array },
  slotWidth: Int32Array,
): FlatEvaluator {
  const cases: string[] = [];
  for (let ci = 0; ci < op.length; ci++) {
    if (op[ci] !== FLAT_GATE) continue;
    const code = gateCode(args, argAt[ci], slotWidth);
    if (code) cases.push(`case ${ci}: { ${code} return 0; }`);
  }
  const src = `return function evalFlat(ci) { switch (ci) { ${cases.join('\n')}\ndefault: return 2; } };`;
  return new Function('k', 'nd', 'nv', 'ne', src)(k, nets.nd, nets.nv, nets.ne) as FlatEvaluator;
}

/** Straight-line code of the gate whose arguments start at a (as KernelEngine.evalGate), or '' to leave it */
function gateCode(g: Int32Array, a: number, slotWidth: Int32Array): string {
  const kind = g[a];
  const invert = g[a + 1];
  const mode = g[a + 2];
  const m = g[a + 3];
  const slot = g[a + 4];
  const n = g[a + 5];
  if (slot < 0) return '';
  const lines: string[] = ['let d = 0, v = 0, e = 0;'];
  if (n === 1 && kind !== FLAT_ONE) {
    const ni = g[a + 6];
    if (ni >= 0) lines.push(`d = nd[${ni}] & ${m}; v = nv[${ni}] & d; e = ne[${ni}] & ${m} & ~d;`);
    if (g[a + 7]) lines.push(`v = ~v & d; e = ${m} & ~d;`);
  } else {
    // Only the accumulators the kind reads (evalGate keeps all of them)
    const acc =
      kind === FLAT_AND ? ['any0', 'all1'] : kind === FLAT_OR ? ['any1', 'all0'] : kind === FLAT_ODD ? ['allD', 'par'] : kind === FLAT_ONE ? ['allD', 'any1', 'twice'] : ['allD', 'par'];
    const init: Record<string, string> = { any0: '0', any1: '0', allD: `${m}`, all1: `${m}`, all0: `${m}`, par: '0', twice: '0' };
    lines.push(`let ${acc.map((x) => `${x} = ${init[x]}`).join(', ')}, di = 0, vi = 0;`);
    for (let i = 0; i < n; i++) {
      const ni = g[a + 6 + 2 * i];
      const neg = g[a + 7 + 2 * i];
      lines.push(ni >= 0 ? `di = nd[${ni}] & ${m}; vi = nv[${ni}] & di;` : 'di = 0; vi = 0;');
      if (neg) lines.push('vi = ~vi & di;');
      const lo = '(di & ~vi)';
      // (twice reads any1 before this input joins it)
      if (acc.includes('twice')) lines.push('twice |= any1 & vi;');
      if (acc.includes('any0')) lines.push(`any0 |= ${lo};`);
      if (acc.includes('any1')) lines.push('any1 |= vi;');
      if (acc.includes('allD')) lines.push('allD &= di;');
      if (acc.includes('all1')) lines.push('all1 &= vi;');
      if (acc.includes('all0')) lines.push(`all0 &= ${lo};`);
      if (acc.includes('par')) lines.push('par ^= vi;');
    }
    if (kind === FLAT_AND) lines.push('d = any0 | all1; v = all1;');
    else if (kind === FLAT_OR) lines.push('d = any1 | all0; v = any1;');
    else lines.push(`d = allD; v = ${kind === FLAT_ONE ? 'any1 & ~twice' : 'par'} & allD;`);
    lines.push(`e = ${m} & ~d;`);
  }
  if (invert) lines.push(`v = ~v & d; e = ${m} & ~d;`);
  lines.push(mode === FLAT_OUT_0Z ? 'const z = d & v;' : mode === FLAT_OUT_Z1 ? 'const z = d & ~v;' : 'const z = 0;');
  // drive: a 1-bit slot takes bit 0's code (bitCode), a wider one the planes
  if (slotWidth[slot] === 1)
    lines.push(
      `const dd = d & ~z; k.setOne(${slot}, dd & 1 ? (v & ~z) & 1 : z & 1 ? ${BIT_Z} : e & 1 ? ${BIT_E} : ${BIT_X});`,
    );
  else lines.push(`k.setWide(${slot}, d & ~z, v & ~z, z, e, ${slotWidth[slot]});`);
  return lines.join(' ');
}
