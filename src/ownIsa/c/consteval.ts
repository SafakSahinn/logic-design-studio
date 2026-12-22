// Integer constant expressions of the C subset (v2.0 step B): array sizes, global initializers and folding.
import { binop, wrap } from './arith';
import { INT, UINT, promote, sizeOf, type CType, type Expr, type Target } from './ast';

export interface ConstValue {
  v: number;
  /** int or unsigned */
  t: CType;
}

/** The common type of two integer operands (the usual arithmetic conversions) */
export function arithType(a: CType, b: CType, target: Target): CType {
  const pa = promote(a, target);
  const pb = promote(b, target);
  return (pa.k === 'int' && pa.unsigned) || (pb.k === 'int' && pb.unsigned) ? UINT : INT;
}

const isUnsigned = (t: CType) => t.k === 'int' && t.unsigned;

/** Value of an integer constant expression, or null when it is not one (or divides by zero) */
export function constValue(e: Expr, target: Target): ConstValue | null {
  const bits = target.intBits;
  switch (e.k) {
    case 'num':
      return { v: wrap(e.v, bits, isUnsigned(e.t)), t: e.t };
    case 'sizeof':
      return { v: sizeOf(e.t, target), t: UINT };
    case 'cast': {
      if (e.t.k !== 'int' && e.t.k !== 'char') return null;
      const a = constValue(e.a, target);
      if (!a) return null;
      if (e.t.k === 'char') return { v: wrap(a.v, target.unitBits, true), t: promote(e.t, target) };
      return { v: wrap(a.v, bits, e.t.unsigned), t: e.t };
    }
    case 'unary': {
      const a = constValue(e.a, target);
      if (!a) return null;
      const t = promote(a.t, target);
      const u = isUnsigned(t);
      if (e.op === '-') return { v: wrap(-a.v, bits, u), t };
      if (e.op === '+') return { v: a.v, t };
      if (e.op === '~') return { v: wrap(~BigInt(a.v), bits, u), t };
      if (e.op === '!') return { v: a.v === 0 ? 1 : 0, t: INT };
      return null;
    }
    case 'binary': {
      const a = constValue(e.a, target);
      if (!a) return null;
      if (e.op === '&&' || e.op === '||') {
        if (e.op === '&&' && a.v === 0) return { v: 0, t: INT };
        if (e.op === '||' && a.v !== 0) return { v: 1, t: INT };
        const b = constValue(e.b, target);
        return b ? { v: b.v !== 0 ? 1 : 0, t: INT } : null;
      }
      const b = constValue(e.b, target);
      if (!b) return null;
      if (e.op === '<<' || e.op === '>>') {
        const t = promote(a.t, target);
        const v = binop(e.op, a.v, wrap(b.v, bits, true), bits, isUnsigned(t));
        return v === null ? null : { v, t };
      }
      const t = arithType(a.t, b.t, target);
      const v = binop(e.op, a.v, b.v, bits, isUnsigned(t));
      if (v === null) return null;
      return ['<', '<=', '>', '>=', '==', '!='].includes(e.op) ? { v, t: INT } : { v, t };
    }
    case 'cond': {
      const c = constValue(e.c, target);
      if (!c) return null;
      const a = constValue(e.a, target);
      const b = constValue(e.b, target);
      if (!a || !b) return null;
      const t = arithType(a.t, b.t, target);
      return { v: wrap(c.v !== 0 ? a.v : b.v, bits, isUnsigned(t)), t };
    }
    default:
      return null;
  }
}
