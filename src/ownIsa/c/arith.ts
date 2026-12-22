// Integer arithmetic of the C subset (v2.0 step B) on intBits-wide values, as the generated code computes it:
// two's complement wrap-around, division toward zero, the remainder takes the dividend's sign, and a shift by the
// width or more gives 0 (or all sign bits for a signed right shift). Constant folding and the tests' reference
// interpreter both use these, so they agree with the code the compiler emits.

/** A value as `bits` wide signed or unsigned number */
export function wrap(v: number | bigint, bits: number, unsigned: boolean): number {
  const b = typeof v === 'bigint' ? v : BigInt(Math.trunc(v));
  return Number(unsigned ? BigInt.asUintN(bits, b) : BigInt.asIntN(bits, b));
}

/** Result of a binary operator on two values of the same width; null when dividing by zero */
export function binop(op: string, a: number, b: number, bits: number, unsigned: boolean): number | null {
  const A = BigInt(wrap(a, bits, unsigned));
  const B = BigInt(wrap(b, bits, unsigned));
  const w = (v: bigint) => wrap(v, bits, unsigned);
  switch (op) {
    case '+':
      return w(A + B);
    case '-':
      return w(A - B);
    case '*':
      return w(A * B);
    case '/':
      return B === 0n ? null : w(A / B);
    case '%':
      return B === 0n ? null : w(A % B);
    case '&':
      return w(A & B);
    case '|':
      return w(A | B);
    case '^':
      return w(A ^ B);
    case '<<': {
      const n = BigInt.asUintN(bits, B);
      return n >= BigInt(bits) ? 0 : w(A << n);
    }
    case '>>': {
      const n = BigInt.asUintN(bits, B);
      if (n >= BigInt(bits)) return unsigned || A >= 0n ? 0 : w(-1n);
      return w(A >> n);
    }
    case '<':
      return A < B ? 1 : 0;
    case '<=':
      return A <= B ? 1 : 0;
    case '>':
      return A > B ? 1 : 0;
    case '>=':
      return A >= B ? 1 : 0;
    case '==':
      return A === B ? 1 : 0;
    case '!=':
      return A !== B ? 1 : 0;
  }
  throw new Error(`no operator ${op}`);
}
