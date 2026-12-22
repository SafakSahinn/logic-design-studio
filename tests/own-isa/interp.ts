// A reference interpreter of the C subset (v2.0 step B tests): runs the syntax tree directly with the target's int
// width and address unit, so a program's TTY output, exit code and globals can be compared with what the compiled
// code does on a processor. Memory is a map of units; globals and strings from 0x100 up, the stack below 0x7000.
import { binop, wrap } from '../../src/ownIsa/c/arith';
import { CHAR, INT, UINT, decay, promote, sizeOf, type CType, type Expr, type FuncDecl, type Program, type Stmt, type Target } from '../../src/ownIsa/c/ast';
import { arithType } from '../../src/ownIsa/c/consteval';

interface V {
  v: number;
  t: CType;
}

class Break {}
class Continue {}
class Return {
  constructor(readonly value: V | null) {}
}

export interface InterpResult {
  tty: number[];
  exit: number;
  /** Address of each global */
  globals: Map<string, number>;
  read(address: number, t: CType): number;
  steps: number;
}

export function interpret(p: Program, target: Target, mmio: { tty: number; exit: number }, maxSteps = 5_000_000): InterpResult {
  const bits = target.intBits;
  const unit = target.unitBits;
  const S = bits / unit;
  const mem = new Map<number, number>();
  const tty: number[] = [];
  let exit: number | null = null;
  let steps = 0;
  const isU = (t: CType) => t.k === 'ptr' || (t.k === 'int' && t.unsigned);

  const read = (a: number, t: CType): number => {
    if (t.k === 'char') return mem.get(a) ?? 0;
    let v = 0;
    for (let k = S - 1; k >= 0; k--) v = v * 2 ** unit + (mem.get(a + k) ?? 0);
    return wrap(v, bits, isU(t));
  };
  const write = (a: number, t: CType, value: number) => {
    const ua = wrap(a, bits, true);
    if (ua === mmio.tty) tty.push(value & 0x7f);
    if (ua === mmio.exit && exit === null) exit = wrap(value, bits, false);
    if (t.k === 'char') {
      mem.set(ua, wrap(value, unit, true));
      return;
    }
    let v = BigInt(wrap(value, bits, true));
    for (let k = 0; k < S; k++) {
      mem.set(ua + k, Number(BigInt.asUintN(unit, v)));
      v >>= BigInt(unit);
    }
  };

  // globals and strings
  let heap = 0x100;
  const globals = new Map<string, { a: number; t: CType }>();
  const strings = new Map<string, number>();
  const stringAt = (codes: number[]) => {
    const key = codes.join(',');
    let a = strings.get(key);
    if (a === undefined) {
      a = heap;
      [...codes, 0].forEach((c, i) => mem.set(a! + i, wrap(c, unit, true)));
      heap += codes.length + 1;
      strings.set(key, a);
    }
    return a;
  };
  const funcs = new Map<string, FuncDecl>();
  for (const f of p.funcs) if (f.body) funcs.set(f.name, f);

  const conv = (x: V, to: CType): V => {
    if (to.k === 'char') return { v: wrap(x.v, unit, true), t: promote(CHAR, target) };
    if (to.k === 'int') return { v: wrap(x.v, bits, to.unsigned), t: to };
    if (to.k === 'ptr') return { v: wrap(x.v, bits, true), t: to };
    return x;
  };

  // ---- frames
  let sp = 0x7000;
  let scopes: Map<string, { a: number; t: CType }>[] = [];
  const lookup = (name: string) => {
    for (let i = scopes.length - 1; i >= 0; i--) {
      const b = scopes[i].get(name);
      if (b) return b;
    }
    const g = globals.get(name);
    if (!g) throw new Error(`interp: unknown ${name}`);
    return g;
  };
  const alloc = (t: CType) => {
    sp -= Math.ceil(sizeOf(t, target) / S) * S;
    return sp;
  };

  const elemSize = (t: CType) => sizeOf((t as { to: CType }).to, target);

  const lvalue = (e: Expr): { a: number; t: CType } => {
    if (e.k === 'name') return lookup(e.name);
    if (e.k === 'unary' && e.op === '*') {
      const x = val(e.a);
      return { a: x.v, t: (x.t as { to: CType }).to };
    }
    if (e.k === 'index') {
      const x = add(val(e.a), val(e.i), '+');
      return { a: x.v, t: (x.t as { to: CType }).to };
    }
    if (e.k === 'str') return { a: stringAt(e.codes), t: { k: 'array', of: CHAR, n: e.codes.length + 1 } };
    throw new Error('interp: not an lvalue');
  };
  const load = (lv: { a: number; t: CType }): V => {
    if (lv.t.k === 'array') return { v: lv.a, t: { k: 'ptr', to: lv.t.of } };
    const v = read(lv.a, lv.t);
    return { v, t: lv.t.k === 'char' ? promote(CHAR, target) : lv.t };
  };
  const add = (a: V, b: V, op: '+' | '-'): V => {
    if (a.t.k === 'ptr' && b.t.k !== 'ptr') return { v: wrap(binop(op, a.v, b.v * elemSize(a.t), bits, true)!, bits, true), t: a.t };
    if (op === '+' && b.t.k === 'ptr') return add(b, a, '+');
    if (a.t.k === 'ptr' && b.t.k === 'ptr') {
      const d = wrap(a.v - b.v, bits, false);
      return { v: Math.floor(d / elemSize(a.t)), t: INT };
    }
    const t = arithType(a.t, b.t, target);
    return { v: binop(op, a.v, b.v, bits, isU(t))!, t };
  };

  const binary = (op: string, a: V, b: V): V => {
    if (['<', '<=', '>', '>=', '==', '!='].includes(op)) {
      const u = a.t.k === 'ptr' || b.t.k === 'ptr' || isU(arithType(a.t, b.t, target));
      return { v: binop(op, a.v, b.v, bits, u)!, t: INT };
    }
    if (op === '+' || op === '-') return add(a, b, op);
    if (op === '<<' || op === '>>') {
      const t = promote(a.t, target);
      return { v: binop(op, a.v, b.v, bits, isU(t))!, t };
    }
    const t = arithType(a.t, b.t, target);
    const v = binop(op, a.v, b.v, bits, isU(t));
    if (v === null) throw new Error('interp: division by zero');
    return { v, t };
  };

  function val(e: Expr): V {
    if (++steps > maxSteps) throw new Error('interp: too many steps');
    switch (e.k) {
      case 'num':
        return { v: wrap(e.v, bits, isU(e.t)), t: e.t };
      case 'str':
        return { v: stringAt(e.codes), t: { k: 'ptr', to: CHAR } };
      case 'name':
      case 'index':
        return load(lvalue(e));
      case 'unary': {
        if (e.op === '&') {
          const lv = lvalue(e.a);
          return { v: lv.a, t: { k: 'ptr', to: lv.t } };
        }
        if (e.op === '*') return load(lvalue(e));
        const x = val(e.a);
        if (e.op === '!') return { v: x.v === 0 ? 1 : 0, t: INT };
        const t = promote(x.t, target);
        if (e.op === '-') return { v: wrap(-x.v, bits, isU(t)), t };
        if (e.op === '~') return { v: wrap(~BigInt(x.v), bits, isU(t)), t };
        return { v: x.v, t };
      }
      case 'incdec': {
        const lv = lvalue(e.a);
        const old = load(lv);
        const step = old.t.k === 'ptr' ? elemSize(old.t) : 1;
        const nv = conv({ v: old.v + (e.op === '++' ? step : -step), t: old.t }, lv.t);
        write(lv.a, lv.t, nv.v);
        return e.post ? old : nv;
      }
      case 'binary': {
        if (e.op === '&&') return { v: val(e.a).v !== 0 && val(e.b).v !== 0 ? 1 : 0, t: INT };
        if (e.op === '||') return { v: val(e.a).v !== 0 || val(e.b).v !== 0 ? 1 : 0, t: INT };
        const a = val(e.a);
        const b = val(e.b);
        return binary(e.op, { v: a.v, t: decay(a.t) }, { v: b.v, t: decay(b.t) });
      }
      case 'assign': {
        const lv = lvalue(e.a);
        if (e.op === '=') {
          const x = conv(val(e.b), lv.t);
          write(lv.a, lv.t, x.v);
          return x;
        }
        const old = load(lv);
        const x = conv(binary(e.op.slice(0, -1), old, val(e.b)), lv.t);
        write(lv.a, lv.t, x.v);
        return x;
      }
      case 'cond': {
        const c = val(e.c).v !== 0;
        const x = val(c ? e.a : e.b);
        return x;
      }
      case 'call':
        return call(funcs.get(e.name)!, e.args.map(val)) ?? { v: 0, t: INT };
      case 'cast':
        return conv(val(e.a), e.t);
      case 'sizeof':
        return { v: sizeOf(e.t, target), t: UINT };
      case 'sizeofExpr': {
        const ty = (x: Expr): CType => {
          if (x.k === 'name') return lookup(x.name).t;
          if (x.k === 'str') return { k: 'array', of: CHAR, n: x.codes.length + 1 };
          const inner = decay(ty((x as { a: Expr }).a));
          if ((x.k === 'index' || (x.k === 'unary' && x.op === '*')) && inner.k === 'ptr') return inner.to;
          throw new Error('interp: sizeof of this expression');
        };
        return { v: sizeOf(ty(e.a), target), t: UINT };
      }
      case 'comma':
        val(e.a);
        return val(e.b);
    }
  }

  const declare = (name: string, t: CType, a: number) => scopes[scopes.length - 1].set(name, { a, t });

  function stmt(s: Stmt): void {
    if (++steps > maxSteps) throw new Error('interp: too many steps');
    switch (s.k) {
      case 'block':
        scopes.push(new Map());
        try {
          s.body.forEach(stmt);
        } finally {
          scopes.pop();
        }
        return;
      case 'decl':
        for (const d of s.vars) {
          const a = alloc(d.t);
          declare(d.name, d.t, a);
          if (!d.init) continue;
          if (d.t.k === 'array') {
            const of = d.t.of;
            const es = sizeOf(of, target);
            const items = d.init.k === 'list' ? d.init.items.map(val) : (d.init.e as { codes: number[] }).codes.map((c) => ({ v: c, t: INT }));
            for (let i = 0; i < d.t.n; i++) write(a + i * es, of, conv(items[i] ?? { v: 0, t: INT }, of).v);
          } else if (d.init.k === 'expr') write(a, d.t, conv(val(d.init.e), d.t).v);
        }
        return;
      case 'expr':
        val(s.e);
        return;
      case 'if':
        if (val(s.c).v !== 0) stmt(s.then);
        else if (s.else) stmt(s.else);
        return;
      case 'while':
        while (val(s.c).v !== 0) {
          try {
            stmt(s.body);
          } catch (x) {
            if (x instanceof Break) break;
            if (!(x instanceof Continue)) throw x;
          }
        }
        return;
      case 'do':
        do {
          try {
            stmt(s.body);
          } catch (x) {
            if (x instanceof Break) break;
            if (!(x instanceof Continue)) throw x;
          }
        } while (val(s.c).v !== 0);
        return;
      case 'for':
        scopes.push(new Map());
        try {
          if (s.init) stmt(s.init);
          for (; !s.c || val(s.c).v !== 0; s.step && val(s.step)) {
            try {
              stmt(s.body);
            } catch (x) {
              if (x instanceof Break) break;
              if (!(x instanceof Continue)) throw x;
            }
          }
        } finally {
          scopes.pop();
        }
        return;
      case 'break':
        throw new Break();
      case 'continue':
        throw new Continue();
      case 'return':
        throw new Return(s.e ? val(s.e) : null);
      case 'empty':
        return;
    }
  }

  function call(f: FuncDecl, args: V[]): V | null {
    const saved = scopes;
    const savedSp = sp;
    scopes = [new Map()];
    f.params.forEach((q, i) => {
      const a = alloc(q.t);
      declare(q.name, q.t, a);
      write(a, q.t, conv(args[i], q.t).v);
    });
    try {
      stmt(f.body!);
      return null;
    } catch (x) {
      if (x instanceof Return) return x.value && f.t.ret.k !== 'void' ? conv(x.value, f.t.ret) : null;
      throw x;
    } finally {
      scopes = saved;
      sp = savedSp;
    }
  }

  // global data
  for (const g of p.globals) {
    const a = heap;
    heap += Math.ceil(sizeOf(g.t, target) / S) * S;
    globals.set(g.name, { a, t: g.t });
    if (!g.init) continue;
    scopes = [];
    if (g.t.k === 'array') {
      const of = g.t.of;
      const es = sizeOf(of, target);
      const items = g.init.k === 'list' ? g.init.items.map(val) : (g.init.e as { codes: number[] }).codes.map((c) => ({ v: c, t: INT }));
      items.forEach((x, i) => write(a + i * es, of, conv(x, of).v));
    } else if (g.init.k === 'expr') write(a, g.t, conv(val(g.init.e), g.t).v);
  }

  const r = call(funcs.get('main')!, []);
  return {
    tty,
    exit: exit ?? wrap(r?.v ?? 0, bits, false),
    globals: new Map([...globals].map(([n, g]) => [n, g.a])),
    read,
    steps,
  };
}
