// The parser of the C subset (v2.0 step B): tokens (lexer.ts) to the syntax tree (ast.ts). Recursive descent with
// C's operator precedence. Array sizes are constant expressions, folded here with the target's sizes.
import { CError, type CToken } from './lexer';
import { CHAR, INT, UINT, VOID, type CType, type Expr, type FuncDecl, type Init, type Pos, type Program, type Stmt, type Target, type VarDecl } from './ast';
import { constValue } from './consteval';

const BINARY: Record<string, number> = {
  '||': 1, '&&': 2, '|': 3, '^': 4, '&': 5, '==': 6, '!=': 6, '<': 7, '<=': 7, '>': 7, '>=': 7,
  '<<': 8, '>>': 8, '+': 9, '-': 9, '*': 10, '/': 10, '%': 10,
};
const ASSIGN = new Set(['=', '+=', '-=', '*=', '/=', '%=', '&=', '|=', '^=', '<<=', '>>=']);
const UNSUPPORTED = new Set(['struct', 'union', 'enum', 'typedef', 'switch', 'case', 'default', 'goto', 'float', 'double', 'long', 'short']);
const MAX_DEPTH = 200;
const MAX_ARRAY = 1 << 20;

export function parseProgram(tokens: CToken[], target: Target): Program {
  let pos = 0;
  let depth = 0;
  const peek = (k = 0) => tokens[Math.min(pos + k, tokens.length - 1)];
  const at = (t: CToken): Pos => ({ line: t.line, col: t.col });
  const is = (text: string, k = 0) => {
    const t = peek(k);
    return (t.kind === 'punct' || t.kind === 'keyword') && t.text === text;
  };
  const next = () => tokens[pos < tokens.length - 1 ? pos++ : pos];
  const expect = (text: string): CToken => {
    const t = peek();
    if (!is(text)) throw new CError('expected', at(t), { what: text, got: t.kind === 'eof' ? 'end of file' : t.text });
    return next();
  };
  const accept = (text: string) => (is(text) ? (next(), true) : false);
  const deeper = (t: CToken) => {
    if (++depth > MAX_DEPTH) throw new CError('tooDeep', at(t));
  };

  const refuse = (t: CToken) => {
    if (t.kind === 'keyword' && UNSUPPORTED.has(t.text)) throw new CError('unsupported', at(t), { what: t.text });
  };

  // ---- types

  const startsType = (k = 0) => {
    const t = peek(k);
    return t.kind === 'keyword' && ['int', 'unsigned', 'signed', 'char', 'void', 'const', 'volatile', 'static', 'register', 'auto', 'extern', '__interrupt'].includes(t.text);
  };

  /** What the last specifiers() saw besides the type: `extern`, and the `__interrupt` token */
  const spec: { extern: boolean; interrupt: CToken | null } = { extern: false, interrupt: null };

  /** Declaration specifiers: the base type; `__interrupt` only where a function is declared (top level) */
  function specifiers(allowInterrupt = false): CType {
    const first = peek();
    spec.extern = false;
    spec.interrupt = null;
    let unsigned = false;
    let signed = false;
    let base: 'int' | 'char' | 'void' | null = null;
    for (;;) {
      const t = peek();
      refuse(t);
      if (t.kind !== 'keyword') break;
      if (t.text === '__interrupt') {
        if (!allowInterrupt) throw new CError('interruptNotFunction', at(t));
        spec.interrupt = t;
        next();
        continue;
      }
      if (t.text === 'extern') spec.extern = true;
      if (t.text === 'const' || t.text === 'volatile' || t.text === 'static' || t.text === 'register' || t.text === 'auto' || t.text === 'extern') {
        next();
        continue;
      }
      if (t.text === 'unsigned' || t.text === 'signed') {
        if (unsigned || signed) throw new CError('badType', at(t));
        unsigned = t.text === 'unsigned';
        signed = t.text === 'signed';
        next();
        continue;
      }
      if (t.text === 'int' || t.text === 'char' || t.text === 'void') {
        if (base) throw new CError('badType', at(t));
        base = t.text;
        next();
        continue;
      }
      break;
    }
    if (!base && !unsigned && !signed) throw new CError('expectedType', at(first));
    if (base === 'void') {
      if (unsigned || signed) throw new CError('badType', at(first));
      return VOID;
    }
    if (base === 'char') {
      if (signed) throw new CError('signedChar', at(first));
      return CHAR;
    }
    return unsigned ? UINT : INT;
  }

  /** Pointer stars and qualifiers */
  function pointers(t: CType): CType {
    while (is('*')) {
      next();
      t = { k: 'ptr', to: t };
      while (is('const') || is('volatile')) next();
    }
    return t;
  }

  /** An abstract declarator for casts and sizeof: just pointers */
  function typeName(): CType {
    const t = pointers(specifiers());
    if (is('[') || is('(')) throw new CError('unsupported', at(peek()), { what: 'declarator' });
    return t;
  }

  function arraySize(): number {
    const open = expect('[');
    if (is(']')) throw new CError('arraySize', at(open));
    const e = expression();
    expect(']');
    const v = constValue(e, target);
    if (v === null || v.v < 1 || v.v > MAX_ARRAY) throw new CError('arraySize', at(open));
    if (is('[')) throw new CError('unsupported', at(peek()), { what: 'multi-dimensional arrays' });
    return v.v;
  }

  // ---- expressions

  function primary(): Expr {
    const t = peek();
    refuse(t);
    if (t.kind === 'number') {
      next();
      const v = t.value!;
      const sMax = 2 ** (target.intBits - 1) - 1;
      const uMax = 2 ** target.intBits - 1;
      if (v > uMax) throw new CError('numberTooLarge', at(t), { text: t.text });
      // C: a decimal constant that is too big for int is not unsigned (it would be long); we take unsigned
      const unsigned = t.unsigned || v > sMax;
      return { k: 'num', v, t: unsigned ? UINT : INT, ...at(t) };
    }
    if (t.kind === 'char') {
      next();
      return { k: 'num', v: t.value!, t: INT, ...at(t) };
    }
    if (t.kind === 'string') {
      next();
      const codes = [...t.codes!];
      // adjacent literals join
      while (peek().kind === 'string') codes.push(...next().codes!);
      return { k: 'str', codes, ...at(t) };
    }
    if (t.kind === 'ident') {
      next();
      if (is('(')) {
        next();
        const args: Expr[] = [];
        if (!is(')')) {
          do args.push(assignment());
          while (accept(','));
        }
        expect(')');
        return { k: 'call', name: t.text, args, ...at(t) };
      }
      return { k: 'name', name: t.text, ...at(t) };
    }
    if (is('(')) {
      next();
      const e = expression();
      expect(')');
      return e;
    }
    throw new CError('expectedExpression', at(t), { got: t.kind === 'eof' ? 'end of file' : t.text });
  }

  function postfix(): Expr {
    let e = primary();
    for (;;) {
      const t = peek();
      if (is('[')) {
        next();
        const i = expression();
        expect(']');
        e = { k: 'index', a: e, i, ...at(t) };
      } else if (is('++') || is('--')) {
        next();
        e = { k: 'incdec', op: t.text as '++' | '--', post: true, a: e, ...at(t) };
      } else if (is('(')) {
        throw new CError('unsupported', at(t), { what: 'calls through pointers' });
      } else if (is('.') || is('->')) {
        throw new CError('unsupported', at(t), { what: 'struct' });
      } else return e;
    }
  }

  function unary(): Expr {
    const t = peek();
    deeper(t);
    try {
      if (is('++') || is('--')) {
        next();
        return { k: 'incdec', op: t.text as '++' | '--', post: false, a: unary(), ...at(t) };
      }
      if (is('-') || is('+') || is('!') || is('~') || is('*') || is('&')) {
        next();
        return { k: 'unary', op: t.text as '-', a: unary(), ...at(t) };
      }
      if (is('sizeof')) {
        next();
        if (is('(') && startsType(1)) {
          next();
          const ty = typeName();
          expect(')');
          return { k: 'sizeof', t: ty, ...at(t) };
        }
        return { k: 'sizeofExpr', a: unary(), ...at(t) };
      }
      if (is('(') && startsType(1)) {
        next();
        const ty = typeName();
        expect(')');
        return { k: 'cast', t: ty, a: unary(), ...at(t) };
      }
      return postfix();
    } finally {
      depth--;
    }
  }

  function binary(min: number): Expr {
    let left = unary();
    for (;;) {
      const t = peek();
      const p = t.kind === 'punct' ? BINARY[t.text] : undefined;
      if (p === undefined || p < min) return left;
      next();
      deeper(t);
      const right = binary(p + 1);
      depth--;
      left = { k: 'binary', op: t.text, a: left, b: right, ...at(t) };
    }
  }

  function conditional(): Expr {
    const c = binary(1);
    const t = peek();
    if (!is('?')) return c;
    next();
    deeper(t);
    const a = expression();
    expect(':');
    const b = conditional();
    depth--;
    return { k: 'cond', c, a, b, ...at(t) };
  }

  function assignment(): Expr {
    const left = conditional();
    const t = peek();
    if (t.kind === 'punct' && ASSIGN.has(t.text)) {
      next();
      deeper(t);
      const right = assignment();
      depth--;
      return { k: 'assign', op: t.text, a: left, b: right, ...at(t) };
    }
    return left;
  }

  function expression(): Expr {
    let e = assignment();
    while (is(',')) {
      const t = next();
      e = { k: 'comma', a: e, b: assignment(), ...at(t) };
    }
    return e;
  }

  // ---- declarations

  function initializer(): Init {
    if (is('{')) {
      const open = next();
      const items: Expr[] = [];
      while (!is('}')) {
        items.push(assignment());
        if (!accept(',')) break;
      }
      expect('}');
      return { k: 'list', items, at: at(open) };
    }
    return { k: 'expr', e: assignment() };
  }

  /** "name", "name[n]", "name[]" (size from the initializer) after the pointers */
  function varDeclarator(base: CType): VarDecl {
    const t = pointers(base);
    const name = peek();
    if (name.kind !== 'ident') throw new CError('expectedName', at(name), { got: name.text || 'end of file' });
    next();
    let ty = t;
    let open = false;
    if (is('[')) {
      if (is(']', 1)) {
        next();
        next();
        open = true;
        ty = { k: 'array', of: t, n: 0 };
      } else ty = { k: 'array', of: t, n: arraySize() };
    }
    const d: VarDecl = { name: name.text, t: ty, ...at(name) };
    if (accept('=')) d.init = initializer();
    if (open) {
      const n = d.init?.k === 'list' ? d.init.items.length : d.init?.e.k === 'str' ? d.init.e.codes.length + 1 : 0;
      if (n < 1) throw new CError('arraySize', at(name));
      d.t = { k: 'array', of: t, n };
    }
    if (ty.k === 'void' || (ty.k === 'array' && ty.of.k === 'void')) throw new CError('voidObject', at(name), { name: name.text });
    return d;
  }

  function params(): FuncDecl['params'] {
    expect('(');
    const out: FuncDecl['params'] = [];
    if (is('void') && is(')', 1)) {
      next();
      next();
      return out;
    }
    if (accept(')')) return out;
    do {
      const start = peek();
      if (is('...')) throw new CError('unsupported', at(start), { what: '...' });
      let t = pointers(specifiers());
      const name = peek();
      let n = '';
      if (name.kind === 'ident') {
        next();
        n = name.text;
      }
      if (is('[')) {
        next();
        if (!is(']')) expression();
        expect(']');
        t = { k: 'ptr', to: t };
      }
      if (t.k === 'void') throw new CError('voidObject', at(start), { name: n });
      out.push({ name: n, t, ...at(name.kind === 'ident' ? name : start) });
    } while (accept(','));
    expect(')');
    return out;
  }

  function declaration(): Stmt {
    const start = peek();
    const base = specifiers();
    const vars: VarDecl[] = [];
    do vars.push(varDeclarator(base));
    while (accept(','));
    expect(';');
    return { k: 'decl', vars, ...at(start) };
  }

  // ---- statements

  function statement(): Stmt {
    const t = peek();
    refuse(t);
    deeper(t);
    try {
      const p = at(t);
      if (is('{')) return block();
      if (is(';')) {
        next();
        return { k: 'empty', ...p };
      }
      if (startsType()) return declaration();
      if (is('if')) {
        next();
        expect('(');
        const c = expression();
        expect(')');
        const then = statement();
        const els = accept('else') ? statement() : undefined;
        return { k: 'if', c, then, ...(els ? { else: els } : {}), ...p };
      }
      if (is('while')) {
        next();
        expect('(');
        const c = expression();
        expect(')');
        return { k: 'while', c, body: statement(), ...p };
      }
      if (is('do')) {
        next();
        const body = statement();
        expect('while');
        expect('(');
        const c = expression();
        expect(')');
        expect(';');
        return { k: 'do', body, c, ...p };
      }
      if (is('for')) {
        next();
        expect('(');
        let init: Stmt | undefined;
        if (startsType()) init = declaration();
        else if (!accept(';')) {
          const e = expression();
          init = { k: 'expr', e, ...p };
          expect(';');
        }
        const c = is(';') ? undefined : expression();
        expect(';');
        const step = is(')') ? undefined : expression();
        expect(')');
        return { k: 'for', ...(init ? { init } : {}), ...(c ? { c } : {}), ...(step ? { step } : {}), body: statement(), ...p };
      }
      if (is('break') || is('continue')) {
        next();
        expect(';');
        return { k: t.text as 'break', ...p };
      }
      if (is('return')) {
        next();
        if (accept(';')) return { k: 'return', ...p };
        const e = expression();
        expect(';');
        return { k: 'return', e, ...p };
      }
      const e = expression();
      expect(';');
      return { k: 'expr', e, ...p };
    } finally {
      depth--;
    }
  }

  function block(): Stmt {
    const open = expect('{');
    const body: Stmt[] = [];
    while (!is('}')) {
      if (peek().kind === 'eof') throw new CError('expected', at(peek()), { what: '}', got: 'end of file' });
      body.push(statement());
    }
    next();
    return { k: 'block', body, ...at(open) };
  }

  // ---- the program

  const program: Program = { globals: [], funcs: [] };
  while (peek().kind !== 'eof') {
    const start = peek();
    refuse(start);
    const base = specifiers(true);
    const { extern, interrupt } = spec;
    // a function: pointers, a name and "("
    let k = 0;
    while (peek(k).kind === 'punct' && peek(k).text === '*') k++;
    if (peek(k).kind === 'ident' && peek(k + 1).kind === 'punct' && peek(k + 1).text === '(') {
      const ret = pointers(base);
      const name = next();
      const ps = params();
      const fn: FuncDecl = { name: name.text, t: { k: 'func', ret, params: ps.map((q) => q.t) }, params: ps, body: null, ...at(name) };
      if (interrupt) {
        if (ret.k !== 'void') throw new CError('interruptReturn', at(name), { name: name.text });
        if (ps.length) throw new CError('interruptParams', at(name), { name: name.text });
        fn.interrupt = true;
      }
      if (is('{')) {
        if (ps.some((q) => !q.name)) throw new CError('paramName', at(name));
        fn.body = block();
      } else expect(';');
      program.funcs.push(fn);
      continue;
    }
    if (interrupt) throw new CError('interruptNotFunction', at(interrupt));
    do program.globals.push({ ...varDeclarator(base), ...(extern ? { extern: true } : {}) });
    while (accept(','));
    expect(';');
  }
  return program;
}
