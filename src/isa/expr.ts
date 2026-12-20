// Small integer expressions of an ISA description file (v2.0 C-1): pseudo-instruction conditions ("imm >= -2048"),
// expansion operands ("(imm >> 12) & 0xfffff", "%lo(sym - pc)") and the file's relocation functions. Every value is
// a 32-bit signed integer and every operator works as in C on int32 (JavaScript's |0 arithmetic); comparisons and
// && / || give 1 or 0.

export type Expr =
  | { k: 'num'; v: number }
  | { k: 'name'; name: string }
  | { k: 'un'; op: string; a: Expr }
  | { k: 'bin'; op: string; a: Expr; b: Expr }
  | { k: 'call'; fn: string; a: Expr };

/** Thrown for a malformed expression; `message` is English, for the file's author */
export class ExprError extends Error {}

const BINARY: Record<string, number> = {
  '||': 1, '&&': 2, '|': 3, '^': 4, '&': 5, '==': 6, '!=': 6,
  '<': 7, '<=': 7, '>': 7, '>=': 7, '<<': 8, '>>': 8, '>>>': 8, '+': 9, '-': 9, '*': 10, '/': 10, '%': 10,
};
const TOKEN = /\s*(0x[0-9a-fA-F_]+|0b[01_]+|[0-9][0-9_]*|%?[A-Za-z_.][A-Za-z0-9_.]*|>>>|<<|>>|<=|>=|==|!=|&&|\|\||[-+*/%&|^~!()<>])/y;

function tokenize(text: string): string[] {
  const out: string[] = [];
  TOKEN.lastIndex = 0;
  let at = 0;
  while (at < text.length) {
    if (/^\s*$/.test(text.slice(at))) break;
    TOKEN.lastIndex = at;
    const m = TOKEN.exec(text);
    if (!m) throw new ExprError(`unexpected "${text.slice(at).trim()[0]}" in "${text}"`);
    out.push(m[1]);
    at = TOKEN.lastIndex;
  }
  return out;
}

/** Value of a number literal (decimal, 0x hex, 0b binary; "_" separators allowed), or undefined */
export function parseNumber(text: string): number | undefined {
  const t = text.replace(/_/g, '');
  if (/^0x[0-9a-f]+$/i.test(t)) return Number.parseInt(t.slice(2), 16);
  if (/^0b[01]+$/i.test(t)) return Number.parseInt(t.slice(2), 2);
  if (/^[0-9]+$/.test(t)) return Number.parseInt(t, 10);
  return undefined;
}

export function parseExpr(text: string): Expr {
  const toks = tokenize(text);
  let i = 0;
  const peek = () => toks[i];
  const primary = (): Expr => {
    const t = toks[i++];
    if (t === undefined) throw new ExprError(`"${text}" ends too early`);
    if (t === '(') {
      const e = binary(0);
      if (toks[i++] !== ')') throw new ExprError(`missing ")" in "${text}"`);
      return e;
    }
    if (t === '-' || t === '~' || t === '!' || t === '+') return { k: 'un', op: t, a: primary() };
    if (t.startsWith('%')) {
      if (toks[i++] !== '(') throw new ExprError(`"${t}" needs "(" in "${text}"`);
      const a = binary(0);
      if (toks[i++] !== ')') throw new ExprError(`missing ")" in "${text}"`);
      return { k: 'call', fn: t.slice(1), a };
    }
    const n = parseNumber(t);
    if (n !== undefined) return { k: 'num', v: n | 0 };
    if (/^[A-Za-z_.]/.test(t)) return { k: 'name', name: t };
    throw new ExprError(`unexpected "${t}" in "${text}"`);
  };
  const binary = (min: number): Expr => {
    let a = primary();
    for (;;) {
      const op = peek();
      const p = op === undefined ? undefined : BINARY[op];
      if (p === undefined || p <= min) return a;
      i++;
      a = { k: 'bin', op, a, b: binary(p) };
    }
  };
  const e = binary(0);
  if (i !== toks.length) throw new ExprError(`unexpected "${toks[i]}" in "${text}"`);
  return e;
}

/** Names an expression reads (functions not included) */
export function exprNames(e: Expr, out = new Set<string>()): Set<string> {
  if (e.k === 'name') out.add(e.name);
  else if (e.k === 'un' || e.k === 'call') exprNames(e.a, out);
  else if (e.k === 'bin') {
    exprNames(e.a, out);
    exprNames(e.b, out);
  }
  return out;
}

/** Functions an expression calls */
export function exprCalls(e: Expr, out = new Set<string>()): Set<string> {
  if (e.k === 'call') {
    out.add(e.fn);
    exprCalls(e.a, out);
  } else if (e.k === 'un') exprCalls(e.a, out);
  else if (e.k === 'bin') {
    exprCalls(e.a, out);
    exprCalls(e.b, out);
  }
  return out;
}

export interface ExprEnv {
  name(n: string): number | undefined;
  call(fn: string, arg: number): number | undefined;
}

/** int32 value; throws ExprError for an unknown name or function, or a division by zero */
export function evalExpr(e: Expr, env: ExprEnv): number {
  switch (e.k) {
    case 'num':
      return e.v;
    case 'name': {
      const v = env.name(e.name);
      if (v === undefined) throw new ExprError(`unknown name "${e.name}"`);
      return v | 0;
    }
    case 'call': {
      const v = env.call(e.fn, evalExpr(e.a, env));
      if (v === undefined) throw new ExprError(`unknown function "%${e.fn}"`);
      return v | 0;
    }
    case 'un': {
      const a = evalExpr(e.a, env);
      return e.op === '-' ? -a | 0 : e.op === '~' ? ~a : e.op === '!' ? (a === 0 ? 1 : 0) : a;
    }
    case 'bin': {
      const a = evalExpr(e.a, env);
      if (e.op === '&&') return a !== 0 && evalExpr(e.b, env) !== 0 ? 1 : 0;
      if (e.op === '||') return a !== 0 || evalExpr(e.b, env) !== 0 ? 1 : 0;
      const b = evalExpr(e.b, env);
      switch (e.op) {
        case '|': return a | b;
        case '^': return a ^ b;
        case '&': return a & b;
        case '==': return a === b ? 1 : 0;
        case '!=': return a !== b ? 1 : 0;
        case '<': return a < b ? 1 : 0;
        case '<=': return a <= b ? 1 : 0;
        case '>': return a > b ? 1 : 0;
        case '>=': return a >= b ? 1 : 0;
        case '<<': return a << b;
        case '>>': return a >> b;
        case '>>>': return (a >>> b) | 0;
        case '+': return (a + b) | 0;
        case '-': return (a - b) | 0;
        case '*': return Math.imul(a, b);
        case '/':
        case '%':
          if (b === 0) throw new ExprError('division by zero');
          return e.op === '/' ? (a / b) | 0 : a % b | 0;
      }
    }
  }
  throw new ExprError('bad expression');
}
