// Shifter model: logical left / right, arithmetic right, rotate left / right by D bits; its HDL
// function, the shift type row and the shift glyphs.
import { widthMask } from '../../kernel/types';
import { bitsToNumber, type SignalValue } from '../../types/logic';
import { fillBits, getArithConfig, shifterDistBits } from '../shared/arith';
import type { ArithSpec } from '../shared/arithPart';
import type { PartAttribute } from '../registry';

type ShiftType = 'll' | 'lr' | 'ar' | 'rl' | 'rr';
const SHIFT_TYPES: ShiftType[] = ['ll', 'lr', 'ar', 'rl', 'rr'];

const shiftTypeRow: PartAttribute = {
  key: 'shiftType',
  kind: 'select',
  options: SHIFT_TYPES.map((value) => ({ value, labelKey: `attributes.shiftType.options.${value}` })),
  get: (c) => c.state.shiftType ?? 'll',
  set: (c, v) => ((c.state.shiftType ?? 'll') === v ? null : { comp: { ...c, state: { ...c.state, shiftType: v as ShiftType } }, stateOnly: true }),
};

export const shifterSpec: ArithSpec = {
  // A distance with any undefined bit gives all E. Logical shifts fill 0, arithmetic right fills the top bit,
  // rotations move bits round (a distance past the width wraps once); undefined data bits move along
  compute: (comp, ins) => {
    const { width: w } = getArithConfig(comp);
    const x = ins[0];
    const dv = bitsToNumber(ins[1]);
    if (dv === undefined) return [fillBits(w, 'E')];
    let d = dv;
    if (d === 0) return [x];
    const t = comp.state.shiftType ?? 'll';
    const y = new Array<SignalValue>(w);
    if (t === 'lr' || t === 'll' || t === 'ar') {
      if (d >= w) d = w;
      for (let i = 0; i < w; i++) {
        if (t === 'll') y[i] = i < d ? 0 : x[i - d];
        else y[i] = i < w - d ? x[i + d] : t === 'ar' ? x[w - 1] : 0;
      }
    } else {
      if (d >= w) d -= w;
      for (let i = 0; i < w; i++) y[i] = t === 'rr' ? x[(i + d) % w] : x[(i - d + w) % w];
    }
    return [y];
  },
  // Kernel: fully defined data and distance, shifted as compute shifts them, on words
  kernelFast: (comp, k, [xNet, dNet], [outSlot]) => {
    const { width: w } = getArithConfig(comp);
    const mask = widthMask(w) | 0;
    const dMask = widthMask(comp.inputs[1]?.width ?? 1) | 0;
    if (outSlot === undefined) return () => false;
    return () => {
      if (xNet < 0 || dNet < 0 || (k.d[xNet] & mask) !== mask || (k.d[dNet] & dMask) !== dMask) return false;
      const x = k.v[xNet] & mask;
      let d = (k.v[dNet] & dMask) >>> 0;
      let y = x;
      if (d !== 0) {
        const t = comp.state.shiftType ?? 'll';
        if (t === 'll') y = d >= w ? 0 : x << d;
        else if (t === 'lr') y = d >= w ? 0 : x >>> d;
        else if (t === 'ar') y = (x << (32 - w)) >> (32 - w) >> Math.min(d, w, 31);
        else {
          // (a distance still past the width, from a distance pin wider than the part's own, goes to compute)
          if (d >= w) d -= w;
          if (d >= w) return false;
          if (d !== 0) y = t === 'rr' ? (x >>> d) | (x << (w - d)) : (x << d) | (x >>> (w - d));
        }
      }
      k.out(outSlot, mask, y & mask, 0, 0);
      return true;
    };
  },
  // Logical shifts past the width give 0, arithmetic right fills the top bit; rotations wrap a distance past the width
  // once (the distance is below 2w), numeric_std rotates modulo the length
  hdl: ({ comp, w }) => {
    const W2 = 2 * w;
    const s = shifterDistBits(w);
    const t = comp.state.shiftType ?? 'll';
    const vBody: Record<string, string[]> = {
      ll: ['$R = p0 << p1;'],
      lr: ['$R = p0 >> p1;'],
      ar: [`k = (p1 >= ${w}) ? ${w} : p1;`, `t = {{${w}{p0[${w - 1}]}}, p0} >> k;`, `$R = t[${w - 1}:0];`],
      rl: [`k = (p1 >= ${w}) ? p1 - ${w} : p1;`, 't = {p0, p0} << k;', `$R = t[${W2 - 1}:${w}];`],
      rr: [`k = (p1 >= ${w}) ? p1 - ${w} : p1;`, 't = {p0, p0} >> k;', `$R = t[${w - 1}:0];`],
    };
    const hCall: Record<string, string> = {
      ll: 'shift_left(unsigned(p0), n)',
      lr: 'shift_right(unsigned(p0), n)',
      ar: 'shift_right(signed(p0), n)',
      rl: 'rotate_left(unsigned(p0), n)',
      rr: 'rotate_right(unsigned(p0), n)',
    };
    return {
      params: [w, s],
      outWidths: [w],
      vLocals: t === 'll' || t === 'lr' ? [] : [`reg [${W2 - 1}:0] t`, `reg [${s}:0] k`],
      vBody: vBody[t] ?? vBody.ll,
      hLocals: ['n : natural'],
      hBody: ['n := to_integer(unsigned(p1));', `return std_logic_vector(${hCall[t] ?? hCall.ll});`],
    };
  },
  decorate: ({ comp, sx, sy, strokeColor }) => {
    // The shift glyphs, drawn from x0 = location - 15
    const x0 = sx - 5;
    const r = (x: number, y: number, w: number, h: number, k: string) => <rect key={k} x={x0 + x} y={sy + y} width={w} height={h} fill={strokeColor} />;
    const arrow = (x: number, d: number) => <polygon key="arr" points={`${x0 + x + d},${sy + d} ${x0 + x},${sy} ${x0 + x + d},${sy - d}`} fill={strokeColor} />;
    const t = comp.state.shiftType ?? 'll';
    if (t === 'lr') return { symbol: [r(0, -1, 8, 3, 'a'), arrow(10, -4)] };
    if (t === 'ar') return { symbol: [r(0, -1, 2, 3, 'a'), r(3, -1, 5, 3, 'b'), arrow(10, -4)] };
    if (t === 'rr') return { symbol: [r(0, -1, 5, 3, 'a'), r(8, -7, 2, 8, 'b'), r(0, -7, 2, 8, 'c'), r(0, -7, 10, 2, 'd'), arrow(8, -4)] };
    if (t === 'rl') return { symbol: [r(6, -1, 4, 3, 'a'), r(8, -7, 2, 8, 'b'), r(0, -7, 2, 8, 'c'), r(0, -7, 10, 2, 'd'), arrow(3, 4)] };
    return { symbol: [r(2, -1, 8, 3, 'a'), arrow(0, 4)] };
  },
  // Barrel shifter: a 2:1 MUX (14) per data bit per distance bit
  transistors: (c) => {
    const w = getArithConfig(c).width;
    return 14 * w * shifterDistBits(w);
  },
  rows: [shiftTypeRow],
};
