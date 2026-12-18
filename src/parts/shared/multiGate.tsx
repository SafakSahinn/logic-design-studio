// The multi-input logic gates (AND / OR / NAND / NOR / XOR / XNOR / Odd Parity / Even Parity): what
// the eight gates share. Moved out of circuitEngine, componentAttributes, circuitAnalyzer, hdlGenerator and
// CircuitSimulator in Aşama 7e-5c. Inputs 'in0'..'inN' on the left (2..32; the body grows past 5), output 'out' in the
// middle of the right side. Every input can be negated (state.negated, input slots from 0); XOR / XNOR can be
// "exactly one 1" with more than two inputs (state.xorMode 'one'); the gate width and output mode work as on every
// gate (./gate.ts).
import type { ReactNode } from 'react';
import type { CircuitComponentInstance } from '../../types/circuit';
import type { SignalValue } from '../../types/logic';
import type { PartId } from '../ids';
import type { DrawContext, PartAttribute, PartDefinition } from '../registry';
import { readInput, widthMask, type KernelIo, type KernelValues } from '../../kernel/types';
import { gateHdlAssign, gateOutKernel, gateOutput, gateText, gateWidth, outputModeRow, powerUpX } from './gate';
import { outputModeMark } from './outputModeMark';
import { changeGateInputCount, MAX_GATE_INPUTS, MIN_GATE_INPUTS, multiInputGateHeight, multiInputGatePinY } from './gateInputs';

export type MultiGateKind = 'and' | 'or' | 'nand' | 'nor' | 'xor' | 'xnor' | 'oddParity' | 'evenParity';

// Value algebra for gates: a floating or unknown input is not a valid level, so it turns into E unless a
// controlling value (0 for AND, 1 for OR) decides the output anyway
const isLevel = (v: SignalValue): v is 0 | 1 => v === 0 || v === 1;
const sigNot = (a: SignalValue): SignalValue => (isLevel(a) ? (a === 1 ? 0 : 1) : 'E');
const sigAnd = (a: SignalValue, b: SignalValue): SignalValue => (a === 0 || b === 0 ? 0 : a === 1 && b === 1 ? 1 : 'E');
const sigOr = (a: SignalValue, b: SignalValue): SignalValue => (a === 1 || b === 1 ? 1 : a === 0 && b === 0 ? 0 : 'E');
const sigXor = (a: SignalValue, b: SignalValue): SignalValue => (isLevel(a) && isLevel(b) ? ((a ^ b) as 0 | 1) : 'E');

// The parity gates: always the odd-parity rule, whatever the input count
const inverts = (k: MultiGateKind) => k === 'nand' || k === 'nor' || k === 'xnor' || k === 'evenParity';
const isAnd = (k: MultiGateKind) => k === 'and' || k === 'nand';
const isOr = (k: MultiGateKind) => k === 'or' || k === 'nor';
const isXor = (k: MultiGateKind) => k === 'xor' || k === 'xnor';
/** XOR / XNOR with "exactly one 1" (only those two gates offer the rule) */
const exactlyOne = (k: MultiGateKind, comp: CircuitComponentInstance) => isXor(k) && comp.state.xorMode === 'one';

const inputsRow: PartAttribute = {
  key: 'inputs',
  kind: 'select',
  options: Array.from({ length: MAX_GATE_INPUTS - MIN_GATE_INPUTS + 1 }, (_, i) => ({ value: MIN_GATE_INPUTS + i, label: String(MIN_GATE_INPUTS + i) })),
  get: (c) => c.inputs.length,
  set: (c, v, wires) => changeGateInputCount(c, wires, Number(v)),
  canonicalWires: true,
};

const negatedRow = (id: PartId): PartAttribute => ({
  key: 'negated',
  kind: 'flags',
  options: (c) => c.inputs.map((p, i) => ({ value: i, label: p.name || String(i + 1), title: gateText(id, 'attributes.negated.option', { n: i + 1 }) })),
  get: (c) => [...(c.state.negated ?? [])].sort((a, b) => a - b).join(','),
  set: (c, v) => {
    const op = String(v);
    const idx = Number(op.slice(1));
    if (!/^[+-]\d+$/.test(op) || idx >= c.inputs.length) return null;
    const cur = c.state.negated ?? [];
    const has = cur.includes(idx);
    if ((op[0] === '+') === has) return null;
    const next = op[0] === '+' ? [...cur, idx].sort((a, b) => a - b) : cur.filter((i) => i !== idx);
    const state: CircuitComponentInstance['state'] = { ...c.state, negated: next };
    if (next.length === 0) delete state.negated;
    return { comp: { ...c, state }, stateOnly: true };
  },
});

const xorModeRow: PartAttribute = {
  key: 'xorMode',
  kind: 'buttons',
  options: [
    { value: 'odd', labelKey: 'attributes.xorMode.options.odd', titleKey: 'attributes.xorMode.options.oddTitle' },
    { value: 'one', labelKey: 'attributes.xorMode.options.one', titleKey: 'attributes.xorMode.options.oneTitle' },
  ],
  get: (c) => c.state.xorMode ?? 'odd',
  set: (c, v) => ((c.state.xorMode ?? 'odd') === v ? null : { comp: { ...c, state: { ...c.state, xorMode: v as 'odd' | 'one' } }, stateOnly: true }),
};

/**
 * The gate on the compiled kernel: simulate's rules on bit planes, all bits at once. With two or more inputs a bit is
 * defined or E (never x): AND gives 0 on any 0 and 1 on all 1, OR the other way round, XOR the parity of defined bits;
 * a single input passes as it is (x stays x) unless something inverts it or "exactly one 1" reads it.
 */
function compileGate(kind: MultiGateKind, comp: CircuitComponentInstance, k: KernelValues, io: KernelIo) {
  const w = gateWidth(comp);
  const mask = widthMask(w);
  const slot = io.outSlot[0];
  const nets: number[] = [];
  const neg: boolean[] = [];
  for (let i = 0; i < comp.inputs.length; i++) {
    if (!io.connected[i]) continue;
    const ni = io.readAt(i, w);
    if (ni === undefined) return undefined;
    nets.push(ni);
    neg.push(!!comp.state.negated?.includes(i));
  }
  const one = exactlyOne(kind, comp);
  const invert = inverts(kind);
  const and = isAnd(kind);
  const or = isOr(kind);
  const n = nets.length;
  const buf = new Int32Array(3);
  return {
    eval(): boolean {
      if (n === 0) {
        k.out(slot, 0, 0, 0, mask);
        return false;
      }
      let d: number;
      let v: number;
      let e: number;
      if (n === 1 && !one) {
        readInput(k, nets[0], mask, buf);
        d = buf[0];
        v = buf[1];
        e = buf[2];
        if (neg[0]) {
          v = ~v & d;
          e = mask & ~d;
        }
      } else {
        // Per bit: some input 0 / 1, every input defined, every input 1 / 0, the parity, a second 1
        let any0 = 0;
        let any1 = 0;
        let allD = mask;
        let all1 = mask;
        let all0 = mask;
        let par = 0;
        let twice = 0;
        for (let i = 0; i < n; i++) {
          readInput(k, nets[i], mask, buf);
          const di = buf[0];
          const vi = neg[i] ? ~buf[1] & di : buf[1];
          const lo = di & ~vi;
          twice |= any1 & vi;
          any0 |= lo;
          any1 |= vi;
          allD &= di;
          all1 &= vi;
          all0 &= lo;
          par ^= vi;
        }
        if (and) {
          d = any0 | all1;
          v = all1;
        } else if (or) {
          d = any1 | all0;
          v = any1;
        } else {
          // Odd parity, or exactly one 1; either needs every bit defined
          d = allD;
          v = (one ? any1 & ~twice : par) & allD;
        }
        e = mask & ~d;
      }
      if (invert) {
        v = ~v & d;
        e = mask & ~d;
      }
      gateOutKernel(comp, k, slot, d, v, e);
      return false;
    },
  };
}

/** Everything of a multi-input gate of kind `id` */
export function multiGatePart(id: PartId & MultiGateKind): PartDefinition {
  const kind: MultiGateKind = id;
  return {
    id,
    category: 'gates',
    group: 'gates',
    width: 80,
    height: 60,
    inputs: [
      { id: 'in0', name: 'A', type: 'input', relX: 0, relY: 20 },
      { id: 'in1', name: 'B', type: 'input', relX: 0, relY: 40 },
    ],
    outputs: [{ id: 'out', name: 'Y', type: 'output', relX: 80, relY: 30 }],
    // The output powers up X, so a NAND latch only settles once something drives it
    create: powerUpX,
    // (pin ids always follow the gate's id, as before the move)
    canonicalPinIds: true,
    size: (comp) => ({ width: 80, height: multiInputGateHeight(comp.inputs.length) }),
    pinPoints: (comp) => ({
      inputs: comp.inputs.map((_, i) => ({ x: 0, y: multiInputGatePinY(comp.inputs.length, i) })),
      outputs: [{ x: 80, y: multiInputGateHeight(comp.inputs.length) / 2 }],
    }),
    // (the bit width row is the engine's, shared with the other gates)
    attributes: [inputsRow, negatedRow(id), ...(isXor(kind) ? [xorModeRow] : []), outputModeRow],
    // Every bit is computed with the 1-bit rules (and / or / xor / not), unconnected inputs left out;
    // with no input connected the output is E of the gate's width
    pure: true,
    kernel: { compile: (comp, k, io) => compileGate(kind, comp, k, io) },
    simulate: (comp, ctx) => {
      const w = gateWidth(comp);
      const connected = comp.inputs.flatMap((p, i) => (ctx.isConnected(p.id) ? [i] : []));
      if (connected.length === 0) {
        ctx.setBitsOut(0, new Array<SignalValue>(w).fill('E'));
        return;
      }
      const negated = comp.state.negated;
      const ins = connected.map((i) => {
        const bits = ctx.readBits(i, w);
        return negated?.includes(i) ? bits.map(sigNot) : bits;
      });
      const one = exactlyOne(kind, comp);
      const out: SignalValue[] = [];
      for (let b = 0; b < w; b++) {
        const col = ins.map((bits) => bits[b]);
        let v: SignalValue;
        if (isAnd(kind)) v = col.reduce((acc, x) => sigAnd(acc, x));
        else if (isOr(kind)) v = col.reduce((acc, x) => sigOr(acc, x));
        else if (one) {
          // Exactly one 1 (GateFunctions.computeExactlyOne): any undefined bit makes it E
          v = col.every(isLevel) ? (col.filter((x) => x === 1).length === 1 ? 1 : 0) : 'E';
        } else {
          // Odd parity; a single input passes as it is (x stays x)
          v = col.reduce((acc, x) => sigXor(acc, x));
        }
        out.push(gateOutput(comp, inverts(kind) ? sigNot(v) : v));
      }
      ctx.setBitsOut(0, out);
    },
    // Open inputs are left out like in the simulator (a 1-bit one without a note); a negated input is inverted first;
    // gates wider than 1 bit work on vectors (the operators are bitwise in both languages)
    hdl: (comp, ctx) => {
      const w = gateWidth(comp);
      const negated = comp.state.negated ?? [];
      const ins = comp.inputs.flatMap((_, i) => {
        if (!ctx.attached(i)) return [];
        const e = ctx.input(i, w === 1);
        return [negated.includes(i) ? ctx.not(e) : e];
      });
      if (ins.length === 0) {
        ctx.comment(gateText(id, 'hdl.noInputs'));
        ctx.floating();
        ctx.assign(0, w > 1 ? ctx.concat(new Array(w).fill(ctx.bit(ctx.zero))) : ctx.zero);
        return;
      }
      let base: string;
      if (isAnd(kind)) base = ctx.and(ins);
      else if (isOr(kind)) base = ctx.or(ins);
      else if (exactlyOne(kind, comp) && ins.length > 2) {
        // Exactly one 1: some input is 1 while every other one is 0
        base = ctx.or(ins.map((_, i) => ctx.and(ins.map((y, j) => (i === j ? y : ctx.not(y))))));
      } else base = ctx.xor(ins); // odd parity: XOR / XNOR in parity mode and the Odd / Even Parity gates
      gateHdlAssign(comp, ctx, inverts(kind) ? ctx.not(base) : base);
    },
    // Open collector / emitter: the output net can float (tri-state net, pull resistors)
    hdlIo: { canFloat: (c) => !!c.state.outputMode && c.state.outputMode !== '01' },
    boolean: {
      // Like the simulator, the gate leaves inputs without a driver out
      openInputs: 'skip',
      expr: (comp, _pin, inputs) => {
        // "Exactly one 1" over three or more inputs is no XOR chain (the analyzer refuses it too)
        if (exactlyOne(kind, comp) && inputs.length > 2) return null;
        const product = () => inputs.map((e) => (e.includes('+') || e.includes('⊕') ? `(${e})` : e)).join(' · ');
        const parity = () => inputs.map((e) => (e.includes('+') ? `(${e})` : e)).join(' ⊕ ');
        if (kind === 'and') return inputs.length === 0 ? '0' : inputs.length === 1 ? inputs[0] : product();
        if (kind === 'nand') return `(${product()})'`;
        if (kind === 'or') return inputs.join(' + ');
        if (kind === 'nor') return `(${inputs.join(' + ')})'`;
        return inverts(kind) ? `(${parity()})'` : parity();
      },
    },
    // CMOS estimate: n-input NAND / NOR 2n (n series + n parallel), AND / OR one inverter more, XOR-like gates a chain
    // of 2-input stages (a parity gate is an XOR / XNOR chain)
    analysis: {
      role: 'gate',
      transistors: (comp) => {
        const n = Math.max(1, comp.inputs.length);
        return kind === 'nand' || kind === 'nor' ? 2 * n : isAnd(kind) || isOr(kind) ? 2 * n + 2 : 8 * Math.max(1, n - 1);
      },
      groupName: (comp) => gateText(id, 'analysis.group', { type: comp.type.toUpperCase(), n: comp.inputs.length }),
    },
    chrono: { rows: (c, name) => [{ key: c.id, name: `${name} (${gateText(id, 'chrono.gate')})`, kind: 'gate', width: 1, value: c.outputs[0]?.value ?? 0 }] },
    draw: (comp, ctx) => (
      <>
        {drawMultiGate(comp, ctx, id)}
        {outputModeMark(comp, 80, multiInputGateHeight(comp.inputs.length))}
      </>
    ),
  };
}

/**
 * One drawing for every multi-input gate: the body grows with the input count (more than 5 inputs), a wide gate has
 * thick leads and a negated input a bubble where its lead meets the body
 */
function drawMultiGate(comp: CircuitComponentInstance, ctx: DrawContext, id: PartId & MultiGateKind): ReactNode {
  const t: MultiGateKind = id;
  const { strokeColor, strokeWidth, fillColor } = ctx;
  const n = comp.inputs.length;
  const H = multiInputGateHeight(n);
  const top = 10;
  const bot = H - 10;
  const mid = H / 2;
  const isOrShape = t === 'or' || t === 'nor';
  const isXorShape = t === 'xor' || t === 'xnor';
  const bubbleOut = t === 'nand' || t === 'nor' || t === 'xnor';
  // The parity gates are a plain box with a label: 2k+1 (odd count of 1s) or 2k (even), no bubble
  const isParity = t === 'oddParity' || t === 'evenParity';
  // Where an input lead meets the back of the body: the OR/XOR back is a quadratic curve
  // (x = start + 2·bulge·t(1-t) over t = 0..1 from top to bottom), the AND back is straight
  const leadEndAt = (y: number) => {
    const u = Math.min(1, Math.max(0, (y - top) / (bot - top)));
    return isXorShape ? 6 + 28 * u * (1 - u) : isOrShape ? 12 + 24 * u * (1 - u) : 12;
  };
  const leadW = gateWidth(comp) > 1 ? 4.5 : 2;
  const negated = comp.state.negated ?? [];
  const bodyEnd = isXorShape ? 72 : isOrShape ? 68 : 65;
  const bubbleCx = t === 'nand' ? 70 : t === 'nor' ? 73 : 75;
  const bubbleR = t === 'xnor' ? 4.5 : 5;
  const body = isXorShape
    ? `M 14,${top} Q 28,${mid} 14,${bot} Q 50,${bot} 72,${mid} Q 50,${top} 14,${top} Z`
    : isOrShape
      ? `M 12,${top} Q 24,${mid} 12,${bot} Q 48,${bot} 68,${mid} Q 48,${top} 12,${top} Z`
      : isParity
        ? `M 12,${top} L 65,${top} L 65,${bot} L 12,${bot} Z`
        : `M 12,${top} L 45,${top} A 20,${(bot - top) / 2} 0 0,1 45,${bot} L 12,${bot} Z`;
  const name = t === 'oddParity' ? '2k+1' : t === 'evenParity' ? '2k' : t.toUpperCase();
  return (
    <g filter="url(#gateShadow)">
      {comp.inputs.map((pin, idx) => {
        const relY = multiInputGatePinY(n, idx);
        return <line key={pin.id} x1={0} y1={relY} x2={leadEndAt(relY) + 1} y2={relY} stroke="#64748b" strokeWidth={leadW} />;
      })}
      {isXorShape && <path d={`M 6,${top} Q 20,${mid} 6,${bot}`} fill="none" stroke={strokeColor} strokeWidth={strokeWidth} />}
      <path d={body} fill={fillColor} stroke={strokeColor} strokeWidth={strokeWidth} />
      {comp.inputs.map((pin, idx) =>
        negated.includes(idx) ? (
          <circle
            key={`neg_${pin.id}`}
            cx={leadEndAt(multiInputGatePinY(n, idx)) + (isXorShape ? 4 : -3.5)}
            cy={multiInputGatePinY(n, idx)}
            r={3.5}
            fill="#ffffff"
            stroke={strokeColor}
            strokeWidth={1.4}
          >
            <title>{gateText(id, 'draw.negated', { name: pin.name })}</title>
          </circle>
        ) : null
      )}
      {bubbleOut && <circle cx={bubbleCx} cy={mid} r={bubbleR} fill="#ffffff" stroke={strokeColor} strokeWidth={strokeWidth} />}
      <line x1={bubbleOut ? bubbleCx + bubbleR : bodyEnd} y1={mid} x2={80} y2={mid} stroke="#64748b" strokeWidth={leadW} />
      <text
        x={isXorShape ? 38 : isOrShape ? 36 : isParity ? 38.5 : 35}
        y={mid + 4}
        textAnchor="middle"
        className={`${name.length > 3 ? (name.length > 4 ? 'text-[10px]' : 'text-[11px]') : 'text-xs'} font-bold fill-slate-800 select-none`}
      >
        {name}
        {n > 2 && !isParity ? ` (${n})` : ''}
        {isParity && <title>{gateText(id, t === 'oddParity' ? 'draw.odd' : 'draw.even')}</title>}
      </text>
      {isXorShape && comp.state.xorMode === 'one' && (
        <text x={38} y={mid + 14} textAnchor="middle" className="text-[8px] font-mono font-bold fill-slate-600 select-none">
          =1
          <title>{gateText(id, 'draw.exactlyOne')}</title>
        </text>
      )}
    </g>
  );
}
