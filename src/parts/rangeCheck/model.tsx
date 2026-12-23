// Range check model: 1 when lo <= A <= hi for two constants of the part (lo = hi: A equals a constant), unsigned by
// default or signed; its HDL function, the bound rows and the symbol.
import { widthMask } from '../../kernel/types';
import type { PartAttribute } from '../registry';
import { bitsToBig, bitsToSignedBig, definedBits, getArithConfig, getArithMode } from '../shared/arith';
import { arithModeRow, type ArithSpec } from '../shared/arithPart';

/**
 * The bounds as numbers in the part's mode: a stored bound counts by its low `width` bits only (two's complement), so
 * -1 is 255 in 8 unsigned bits and 200 is -56 in 8 signed bits
 */
export function rangeBounds(comp: Parameters<typeof getArithConfig>[0]): { w: number; signed: boolean; lo: number; hi: number } {
  const w = getArithConfig(comp).width;
  const signed = getArithMode(comp) === 'signed';
  const m = 2 ** w;
  const val = (n: number | undefined) => {
    const p = (((Math.trunc(n ?? 0) % m) + m) % m) as number;
    return signed && p >= m / 2 ? p - m : p;
  };
  return { w, signed, lo: val(comp.state.rangeLo), hi: val(comp.state.rangeHi) };
}

/** A bound row: any whole number from -2^31 to 2^32 - 1 is kept as typed (rangeBounds reads it at the width) */
const boundRow = (key: 'rangeLo' | 'rangeHi'): PartAttribute => ({
  key,
  kind: 'int',
  get: (c) => c.state[key] ?? 0,
  set: (c, v) => {
    const raw = Math.round(Number(v));
    const n = Number.isFinite(raw) ? Math.max(-(2 ** 31), Math.min(2 ** 32 - 1, raw)) : 0;
    return (c.state[key] ?? 0) === n ? null : { comp: { ...c, state: { ...c.state, [key]: n === 0 ? undefined : n } }, stateOnly: true };
  },
});

/** A bound as an unsigned pattern of w bits whose order is the mode's (signed: the sign bit inverted) */
const orderedPattern = (v: number, w: number, signed: boolean): number => (signed ? v + 2 ** (w - 1) : v);

export const rangeCheckSpec: ArithSpec = {
  // An E bit of A gives E, another undefined bit x; a defined A gives 1 inside the bounds, 0 outside (and for lo > hi)
  compute: (comp, ins) => {
    const x = ins[0];
    if (x.includes('E')) return [['E']];
    if (!definedBits(x)) return [['X']];
    const { signed, lo, hi } = rangeBounds(comp);
    const a = Number(signed ? bitsToSignedBig(x) : bitsToBig(x));
    return [[lo <= a && a <= hi ? 1 : 0]];
  },
  // Kernel: a fully defined A compared as a number (signed: sign-extended from the top bit)
  kernelFast: (comp, k, [aNet], [hitSlot]) => {
    const { w, signed, lo, hi } = rangeBounds(comp);
    const mask = widthMask(w);
    const sh = 32 - w;
    return () => {
      if (aNet < 0 || (k.d[aNet] & mask) !== mask) return false;
      const a = signed ? (k.v[aNet] << sh) >> sh : (k.v[aNet] & mask) >>> 0;
      k.out(hitSlot, 1, lo <= a && a <= hi ? 1 : 0, 0, 0);
      return true;
    };
  },
  // Signed: inverting the sign bit of A and of both bounds turns the signed order into the unsigned one
  hdl: ({ comp, w }) => {
    const { signed, lo, hi } = rangeBounds(comp);
    const loP = orderedPattern(lo, w, signed);
    const hiP = orderedPattern(hi, w, signed);
    const bin = (n: number) => n.toString(2).padStart(w, '0');
    return {
      params: [w],
      outWidths: [1],
      vLocals: [`reg [${w - 1}:0] x`],
      vBody: ['x = p0;', ...(signed ? [`x[${w - 1}] = ~x[${w - 1}];`] : []), `$R = (x >= ${w}'b${bin(loP)}) && (x <= ${w}'b${bin(hiP)});`],
      hLocals: [`x : unsigned(${w - 1} downto 0)`],
      hBody: [
        'x := unsigned(p0);',
        ...(signed ? [`x(${w - 1}) := not x(${w - 1});`] : []),
        `if x >= unsigned'("${bin(loP)}") and x <= unsigned'("${bin(hiP)}") then return "1"; end if;`,
        'return "0";',
      ],
    };
  },
  decorate: ({ comp, W, H, upright, gateTextClass, portLabel }) => {
    const { lo, hi } = rangeBounds(comp);
    const lines = lo === hi ? ['=', String(lo)] : [`≥${lo}`, `≤${hi}`];
    return {
      free: true,
      symbol: (
        <g transform={upright(W / 2, H / 2)}>
          {lines.map((s, i) => (
            <text key={i} x={W / 2} y={H / 2 - 6 + i * 12} textAnchor="middle" dominantBaseline="central" fontSize={s.length > 6 ? 6 : 8} fontFamily="monospace" className={`${gateTextClass} select-none`}>
              {s}
            </text>
          ))}
        </g>
      ),
      labels: [portLabel('in', 'A', false)],
    };
  },
  // Two magnitude comparators against constants and an AND
  transistors: (c) => 32 * getArithConfig(c).width + 6,
  rows: [arithModeRow(), boundRow('rangeLo'), boundRow('rangeHi')],
  groupKey: () => 'analysis.groupDetail',
  groupParams: (c) => {
    const { lo, hi } = rangeBounds(c);
    return { lo, hi };
  },
};
