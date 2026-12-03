// Exponentiator model: A to the power B over twice the data width (low half and upper half), unsigned or signed
// (evolution's Exponentiator); its HDL function and labels.
import { badOf, bigToBits, bitsToBig, bitsToSignedBig, definedBits, fillBits, getArithConfig, getArithMode } from '../shared/arith';
import { arithHdlTools, arithModeRow, type ArithSpec } from '../shared/arithPart';

/** base^exp mod `mod` (exp >= 0) */
export const powModBig = (base: bigint, exp: bigint, mod: bigint): bigint => {
  let r = 1n % mod;
  let b = ((base % mod) + mod) % mod;
  let e = exp;
  while (e > 0n) {
    if (e & 1n) r = (r * b) % mod;
    e >>= 1n;
    if (e > 0n) b = (b * b) % mod;
  }
  return r;
};

export const exponentiatorSpec: ArithSpec = {
  // A^B, low half and high half of the (wrapped) result; signed: a negative exponent gives 0. An undefined operand
  // gives E / x (evolution outputs all ones there, a bug not copied)
  compute: (comp, ins) => {
    const { width: w } = getArithConfig(comp);
    const [a, b] = ins;
    if (!definedBits(a) || !definedBits(b)) {
      const bad = badOf(a, b);
      return [fillBits(w, bad), fillBits(w, bad)];
    }
    const signed = getArithMode(comp) !== 'unsigned';
    const base = signed ? bitsToSignedBig(a) : bitsToBig(a);
    const exp = signed ? bitsToSignedBig(b) : bitsToBig(b);
    const r = bitsToBig(a) === 1n ? 1n : exp < 0n ? 0n : powModBig(base, exp, 1n << BigInt(2 * w));
    return [bigToBits(r, w), bigToBits(r >> BigInt(w), w)];
  },
  // Square and multiply over 2w bits (low half = result, high half = upper). Signed: A = 1 gives 1, otherwise a
  // negative exponent gives 0
  hdl: ({ lang, w, mode }) => {
    const { ext, vec } = arithHdlTools(lang, w);
    const W2 = 2 * w;
    const sg = mode !== 'unsigned';
    const vSpecial = sg ? [`if (p0 == 1) r = 1; else if (p1[${w - 1}]) r = 0;`] : [];
    const hSpecial = sg
      ? [`if unsigned(p0) = 1 then r := to_unsigned(1, ${W2}); elsif p1(${w - 1}) = '1' then r := (others => '0'); end if;`]
      : [];
    return {
      params: [w, w],
      outWidths: [w, w],
      vLocals: [`reg [${W2 - 1}:0] r, b`, 'integer i'],
      vBody: [`b = ${ext(sg, 'p0', W2)};`, 'r = 1;', `for (i = 0; i < ${w}; i = i + 1) begin`, '  if (p1[i]) r = r * b;', '  b = b * b;', 'end', ...vSpecial, '$R = r;'],
      hLocals: [`r, b : ${vec(W2)}`],
      hBody: [
        `b := ${ext(sg, 'p0', W2)};`,
        `r := to_unsigned(1, ${W2});`,
        `for i in 0 to ${w - 1} loop`,
        `  if p1(i) = '1' then r := resize(r * b, ${W2}); end if;`,
        `  b := resize(b * b, ${W2});`,
        'end loop;',
        ...hSpecial,
        'return std_logic_vector(r);',
      ],
    };
  },
  decorate: ({ portLabel }) => ({ labels: [portLabel('out', 'yˣ', false), portLabel('upper', 'upper', true)] }),
  // Square-and-multiply
  transistors: (c) => 68 * getArithConfig(c).width ** 3,
  rows: [arithModeRow()],
};
