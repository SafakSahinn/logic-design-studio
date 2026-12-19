// The fixed 1-bit adders and subtractors (half / full adder, half / full subtractor) as registry parts (Aşama 7e-7):
// they share the bit-level sum / difference, a generic DIP chip body, their gate-level HDL and their Boolean
// formulas; each part module (src/parts/<id>) gives only its kind and its texts.
import { BIT_E, readBit, type KernelIo, type KernelPart, type KernelValues } from '../../kernel/types';
import type { CircuitComponentInstance, PinDefinition } from '../../types/circuit';
import type { SignalValue } from '../../types/logic';
import type { PartId } from '../ids';
import type { DrawContext, PartDefinition } from '../registry';
import { bitDiff, bitSum } from './arith';

export interface OneBitKind {
  /** Subtractor (difference / borrow) instead of adder (sum / carry) */
  sub: boolean;
  /** Has a carry / borrow input */
  full: boolean;
}

// Pins of the old catalog entries: A, B (and Cin / Bin) on the left, the result and the carry / borrow on the right
function pinsOf({ sub, full }: OneBitKind): { width: number; height: number; inputs: PinDefinition[]; outputs: PinDefinition[] } {
  const w = full ? 96 : 90;
  const inputs: PinDefinition[] = [
    { id: 'inA', name: 'A', type: 'input', relX: 0, relY: 20 },
    { id: 'inB', name: 'B', type: 'input', relX: 0, relY: 40 },
  ];
  if (full) inputs.push(sub ? { id: 'inBin', name: 'Bin', type: 'input', relX: 0, relY: 60 } : { id: 'inCin', name: 'Cin', type: 'input', relX: 0, relY: 60 });
  const outY = full ? 50 : 40;
  const outputs: PinDefinition[] = sub
    ? [
        { id: 'outD', name: 'D', type: 'output', relX: w, relY: 20 },
        full ? { id: 'outBout', name: 'Bout', type: 'output', relX: w, relY: outY } : { id: 'outB', name: 'B', type: 'output', relX: w, relY: outY },
      ]
    : [
        { id: 'outS', name: 'S', type: 'output', relX: w, relY: 20 },
        full ? { id: 'outCout', name: 'Cout', type: 'output', relX: w, relY: outY } : { id: 'outC', name: 'C', type: 'output', relX: w, relY: outY },
      ];
  return { width: w, height: full ? 76 : 64, inputs, outputs };
}

/** Generic chip body: no real chip code, the part's own code and title etched on it */
function drawChip(width: number, height: number, code: string, title: string, { isSelected }: DrawContext) {
  const pinLegsCount = Math.floor(width / 14);
  return (
    <g filter="url(#gateShadow)">
      {/* Metallic Silver IC Pins extending top & bottom */}
      {Array.from({ length: pinLegsCount }).map((_, i) => (
        <g key={i}>
          <rect x={12 + i * 14} y={-4} width={5} height={6} rx={1} fill="url(#icPin)" stroke="#64748b" strokeWidth={0.5} />
          <rect x={12 + i * 14} y={height - 2} width={5} height={6} rx={1} fill="url(#icPin)" stroke="#64748b" strokeWidth={0.5} />
        </g>
      ))}

      {/* Molded Charcoal Epoxy Body */}
      <rect x={0} y={2} width={width} height={height - 4} rx={6} fill="url(#icBody)" stroke={isSelected ? '#3b82f6' : '#334155'} strokeWidth={isSelected ? 2.5 : 1.5} />

      {/* Left Orientation Notch */}
      <path d={`M 0,${height / 2 - 6} A 6,6 0 0,0 0,${height / 2 + 6} Z`} fill="#020617" stroke="#334155" strokeWidth={1} />

      {/* Pin 1 Indent Dot */}
      <circle cx={10} cy={10} r={2} fill="#020617" stroke="#1e293b" strokeWidth={0.8} />

      {/* Laser-Etched Serigraphy Text */}
      <text x={width / 2} y={height / 2 - 2} textAnchor="middle" className="text-[11px] font-mono font-extrabold fill-slate-200 tracking-wider select-none">
        {code}
      </text>
      <text x={width / 2} y={height / 2 + 12} textAnchor="middle" className="text-[9px] font-mono font-bold fill-slate-400 tracking-widest select-none">
        {title}
      </text>
    </g>
  );
}

/**
 * The part on the compiled kernel: A, B (and Cin / Bin) read as 1-bit inputs (a floating bit reads x, so an open carry
 * / borrow in counts as 0, as raw 'Z' does); defined bits in plain arithmetic, the others through bitSum / bitDiff
 */
function compileOneBit(sub: boolean) {
  return (comp: CircuitComponentInstance, k: KernelValues, io: KernelIo): KernelPart | undefined => {
    const nets: number[] = [];
    for (let i = 0; i < comp.inputs.length; i++) {
      const ni = io.readAt(i, 1);
      if (ni === undefined) return undefined;
      nets.push(ni);
    }
    const [aNet, bNet] = nets;
    const cNet = nets.length > 2 ? nets[2] : -1;
    const [s0, s1] = io.outSlot;
    const sig = (b: number): SignalValue => (b === 0 || b === 1 ? b : b === BIT_E ? 'E' : 'X');
    const put = (slot: number, b: SignalValue) => {
      if (b === 0 || b === 1) k.out(slot, 1, b, 0, 0);
      else k.out(slot, 0, 0, 0, b === 'E' ? 1 : 0);
    };
    return {
      eval(): boolean {
        const a = readBit(k, aNet);
        const b = readBit(k, bNet);
        // An undefined carry / borrow in counts as 0 unless it is E
        let c = readBit(k, cNet);
        if (c !== 0 && c !== 1 && c !== BIT_E) c = 0;
        if ((a === 0 || a === 1) && (b === 0 || b === 1) && (c === 0 || c === 1)) {
          const r = sub ? a - b - c : a + b + c;
          k.out(s0, 1, r & 1, 0, 0);
          k.out(s1, 1, sub ? (r < 0 ? 1 : 0) : r >> 1, 0, 0);
          return false;
        }
        if (sub) {
          const { diff, borrow } = bitDiff([sig(a)], [sig(b)], sig(c));
          put(s0, diff[0]);
          put(s1, borrow);
        } else {
          const { sum, carry } = bitSum([sig(a)], [sig(b)], sig(c));
          put(s0, sum[0]);
          put(s1, carry);
        }
        return false;
      },
    };
  };
}

/** A 1-bit adder or subtractor; `id` is one of halfAdder, fullAdder, halfSubtractor, fullSubtractor */
export function oneBitArithPart(id: PartId, kind: OneBitKind): PartDefinition {
  const { sub, full } = kind;
  const pins = pinsOf(kind);
  const code = `${full ? 'F' : 'H'}${sub ? 'S' : 'A'}-1`;
  const title = `${full ? 'FULL' : 'HALF'} ${sub ? 'SUB' : 'ADDER'}`;
  return {
    id,
    category: 'arithmetic',
    group: 'arithmetic',
    ...pins,
    // Timed simulation: 1-bit adder (w + 2) and subtractor (w + 4)
    delay: () => (sub ? 5 : 3),
    // 1-bit adder / subtractor; a half one is a full one with its carry / borrow in left open
    pure: true,
    simulate: (_comp, { raw, setOut }) => {
      if (sub) {
        const { diff, borrow } = bitDiff([raw[0]], [raw[1]], raw[2] ?? 'Z');
        setOut(0, diff[0]);
        setOut(1, borrow);
      } else {
        const { sum, carry } = bitSum([raw[0]], [raw[1]], raw[2] ?? 'Z');
        setOut(0, sum[0]);
        setOut(1, carry);
      }
    },
    kernel: { compile: compileOneBit(sub) },
    // Gates; an open carry / borrow in reads 0 without a note, like the simulator
    hdl: (_comp, ctx) => {
      if (!full) {
        ctx.assign(0, ctx.xor([ctx.input(0), ctx.input(1)]));
        ctx.assign(1, ctx.and([sub ? ctx.not(ctx.input(0)) : ctx.input(0), ctx.input(1)]));
        return;
      }
      const [a, b, ci] = [ctx.input(0), ctx.input(1), ctx.input(2, false, ctx.zero)];
      ctx.assign(0, ctx.xor([a, b, ci]));
      ctx.assign(1, sub ? ctx.or([ctx.and([ctx.not(a), b]), ctx.and([ctx.not(ctx.xor([a, b])), ci])]) : ctx.or([ctx.and([a, b]), ctx.and([ci, ctx.xor([a, b])])]));
    },
    boolean: {
      expr: (_comp, pinIndex, [a, b, c]) => {
        if (pinIndex !== 1) return full ? `(${a} ⊕ ${b} ⊕ ${c})` : `(${a} ⊕ ${b})`;
        if (!full) return sub ? `(${a}' · ${b})` : `(${a} · ${b})`;
        return sub ? `(${a}'·${b} + (${a}⊕${b})'·${c})` : `(${a}·${b} + ${c}·(${a}⊕${b}))`;
      },
    },
    // CMOS estimate: half adder 12, full adder 28, half subtractor 14, full subtractor 32
    analysis: { transistors: () => (full ? (sub ? 32 : 28) : sub ? 14 : 12) },
    draw: (_comp, ctx) => drawChip(pins.width, pins.height, code, title, ctx),
  };
}
