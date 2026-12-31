// Code generation of the C subset (v2.0 step B): the syntax tree becomes assembly of the user's processor, written
// only with the templates of the C mapping (mapping.ts). Expressions are evaluated into the mapping's temp
// registers; when they run out, the oldest value goes to a spill slot in the function's frame and comes back when
// it is used. Before a call and before a branch inside an expression every held value is spilled, so both sides of
// a branch meet with the same registers.
//
// The frame (stack grows down, S = int size in units):
//   fp + S * (1 + returnSlots + i)   argument i (the caller pushes them right to left)
//   fp + S .. fp + S * returnSlots    what "call" + "enter" saved (the return address)
//   fp + 0                            the caller's fp
//   fp - 1 ..                         locals and spill slots
// The caller pops its arguments after the call; the return value is in the ret register.
//
// An interrupt handler (`__interrupt void f(void)`, 6.x) has its own frame: it stores every register the compiler
// may use (savedRegisters: scratch, fp, the temps, ret) just below the interrupted program's sp, scratch nearest,
// moves sp below them and sets fp = sp; its locals follow as usual. On the way out it reloads them (scratch last,
// with sp still below them, so a nested interrupt cannot overwrite them) and ends with the mapping's "iret". A
// function's name used as a value is its address (pointer to the function): `__mtc(3, handler)` puts a handler
// into a machine register; calls through pointers stay unsupported.
import { CError } from './lexer';
import {
  CHAR, INT, UINT, decay, isInt, isPtr, isScalar, promote, sizeOf, typeName,
  type CType, type Expr, type FuncDecl, type Pos, type Program, type Stmt, type Target, type VarDecl,
} from './ast';
import { wrap } from './arith';
import { arithType, constValue } from './consteval';
import { fillTemplate, type CMapping, type OpName } from './mapping';
import { RUNTIME_ROUTINE } from './runtime';

type Fields = Record<string, string | number>;

/** The built-ins (6.x) and their argument counts; each is the mapping operation of its name without "__" */
const BUILTINS: Record<string, number> = { __ei: 0, __di: 0, __trap: 0, __mfc: 1, __mtc: 2 };

/** A value in a temp register (reg >= 0) or in a spill slot */
interface Handle {
  reg: number;
  slot: number;
  age: number;
}

/** A value with its C type */
interface Val {
  h: Handle;
  t: CType;
}

/** Where an object is */
type LValue =
  | { kind: 'frame'; off: number; t: CType }
  | { kind: 'global'; label: string; t: CType }
  | { kind: 'ptr'; h: Handle; t: CType };

type Binding = { kind: 'frame'; off: number; t: CType } | { kind: 'global'; label: string; t: CType };

export interface FunctionInfo {
  decl: FuncDecl;
  label: string;
  defined: boolean;
}

/** Symbol names in the generated assembly */
export const cLabel = (name: string): string => `_${name}`;

export class CodeGen {
  readonly out: string[] = [];
  readonly data: string[] = [];
  /** String literals, placed after the globals */
  readonly stringData: string[] = [];
  private readonly m: CMapping;
  private readonly target: Target;
  private readonly S: number;
  private readonly bits: number;
  private uid = 0;
  /** Runtime routines the program called */
  readonly needed = new Set<string>();
  readonly funcs = new Map<string, FunctionInfo>();
  private readonly globals = new Map<string, Binding>();
  private readonly strings = new Map<string, string>();
  private sourceLines: string[];
  /** Functions called or whose address is taken, with the first use's place */
  readonly calls = new Map<string, Pos>();
  /** Labels the assembly tab defines (C + assembly build): extern globals without storage */
  private readonly externals: ReadonlySet<string>;
  /** Names of the program's functions (global initializers may take their addresses) */
  private programFuncs = new Set<string>();

  // per function
  private body: string[] = [];
  private scopes: Map<string, Binding>[] = [];
  private frame = 0;
  private freeSlots: number[] = [];
  private slotOff: number[] = [];
  private regs: (Handle | null)[] = [];
  private held: Handle[] = [];
  private pinned = new Set<Handle>();
  private age = 0;
  private loops: { brk: string; cont: string }[] = [];
  private retLabel = '';
  private retType: CType = INT;
  private lastLine = -1;

  constructor(mapping: CMapping, target: Target, source: string, externals: ReadonlySet<string> = new Set()) {
    this.m = mapping;
    this.externals = externals;
    this.target = target;
    this.S = target.intBits / target.unitBits;
    this.bits = target.intBits;
    this.sourceLines = source.split('\n');
  }

  /** Line comments from now on quote this source (the runtime's) */
  setSource(source: string) {
    this.sourceLines = source.split('\n');
  }

  // ---------- emitting

  private has(op: OpName): boolean {
    return !!this.m.ops[op];
  }

  private emit(...lines: string[]) {
    for (const l of lines) this.body.push(l.endsWith(':') ? l : `    ${l}`);
  }

  private label(l: string) {
    this.body.push(`${l}:`);
  }

  newLabel(): string {
    return `.L${++this.uid}`;
  }

  /** One operation through its template (the caller made sure it exists and its immediate fits) */
  private op(name: OpName, f: Fields) {
    this.emit(...fillTemplate(this.m.ops[name]!, f, ++this.uid));
  }

  private fits(name: OpName, imm: number): boolean {
    const t = this.m.ops[name];
    return !!t && (!t.imm || (imm >= t.imm[0] && imm <= t.imm[1]));
  }

  private get scratch() {
    return this.m.registers.scratch;
  }

  li(d: string, v: number) {
    this.op('li', { d, imm: v });
  }

  la(d: string, label: string) {
    if (this.has('la')) this.op('la', { d, label });
    else this.op('li', { d, imm: label });
  }

  mov(d: string, a: string) {
    if (d !== a) this.op('mov', { d, a });
  }

  addi(d: string, a: string, imm: number) {
    imm = wrap(imm, this.bits, false);
    if (imm === 0) return this.mov(d, a);
    if (this.fits('addi', imm)) return this.op('addi', { d, a, imm });
    this.li(this.scratch, imm);
    this.op('add', { d, a, b: this.scratch });
  }

  private memOp(name: 'load' | 'store' | 'loadb' | 'storeb', r: string, a: string, imm: number, at: Pos) {
    if (!this.has(name)) throw new CError('missingOp', at, { name });
    const f = name.startsWith('load') ? 'd' : 'b';
    if (this.fits(name, imm)) return this.op(name, { [f]: r, a, imm });
    this.li(this.scratch, imm);
    this.op('add', { d: this.scratch, a, b: this.scratch });
    this.op(name, { [f]: r, a: this.scratch, imm: 0 });
  }

  /** A load of an object of type t (char: one unit, zero-extended) */
  load(d: string, a: string, imm: number, t: CType, at: Pos) {
    this.memOp(this.narrow(t) ? 'loadb' : 'load', d, a, imm, at);
  }

  store(b: string, a: string, imm: number, t: CType, at: Pos) {
    this.memOp(this.narrow(t) ? 'storeb' : 'store', b, a, imm, at);
  }

  /** A char narrower than int (byte-addressed targets) */
  private narrow(t: CType) {
    return t.k === 'char' && this.target.unitBits < this.target.intBits;
  }

  jmp(label: string) {
    this.op('jmp', { label });
  }

  bz(a: string, label: string) {
    this.op('bz', { a, label });
  }

  bnz(a: string, label: string) {
    if (this.has('bnz')) return this.op('bnz', { a, label });
    const skip = this.newLabel();
    this.bz(a, skip);
    this.jmp(label);
    this.label(skip);
  }

  /** d = a < b, signed or unsigned; may change a and b (they are temps the caller owns) */
  private less(d: string, a: string, b: string, unsigned: boolean) {
    const want: OpName = unsigned ? 'sltu' : 'slt';
    if (this.has(want)) return this.op(want, { d, a, b });
    // flipping the sign bit of both turns one comparison into the other
    this.li(this.scratch, -(2 ** (this.bits - 1)));
    this.op('add', { d: a, a, b: this.scratch });
    this.op('add', { d: b, a: b, b: this.scratch });
    this.op(unsigned ? 'slt' : 'sltu', { d, a, b });
  }

  /** d = (d != 0) */
  private toBool(d: string) {
    const skip = this.newLabel();
    this.bz(d, skip);
    this.li(d, 1);
    this.label(skip);
  }

  /** d = (d == 0) */
  private toNot(d: string) {
    const zero = this.newLabel();
    const end = this.newLabel();
    this.bz(d, zero);
    this.li(d, 0);
    this.jmp(end);
    this.label(zero);
    this.li(d, 1);
    this.label(end);
  }

  // ---------- registers

  private get temps() {
    return this.m.registers.temps;
  }

  private slot(): number {
    const s = this.freeSlots.pop();
    if (s !== undefined) return s;
    this.frame += this.S;
    this.slotOff.push(-this.frame);
    return this.slotOff.length - 1;
  }

  private spill(h: Handle) {
    const s = this.slot();
    this.emitStoreWord(this.temps[h.reg], this.m.registers.fp, this.slotOff[s]);
    this.regs[h.reg] = null;
    h.reg = -1;
    h.slot = s;
  }

  private emitStoreWord(r: string, base: string, off: number) {
    this.memOp('store', r, base, off, { line: 0, col: 0 });
  }

  private freeReg(): number {
    const i = this.regs.indexOf(null);
    if (i >= 0) return i;
    const victim = this.held.find((h) => h.reg >= 0 && !this.pinned.has(h));
    if (!victim) throw new Error('codegen: out of registers');
    const r = victim.reg;
    this.spill(victim);
    return r;
  }

  private alloc(): Handle {
    const r = this.freeReg();
    const h: Handle = { reg: r, slot: -1, age: ++this.age };
    this.regs[r] = h;
    this.held.push(h);
    return h;
  }

  /** The registers of the handles, reloading spilled ones */
  private use(...hs: Handle[]): string[] {
    for (const h of hs) this.pinned.add(h);
    for (const h of hs) {
      if (h.reg >= 0) continue;
      const r = this.freeReg();
      this.memOp('load', this.temps[r], this.m.registers.fp, this.slotOff[h.slot], { line: 0, col: 0 });
      this.freeSlots.push(h.slot);
      h.slot = -1;
      h.reg = r;
      this.regs[r] = h;
    }
    for (const h of hs) this.pinned.delete(h);
    return hs.map((h) => this.temps[h.reg]);
  }

  private free(h: Handle) {
    if (h.reg >= 0) this.regs[h.reg] = null;
    else if (h.slot >= 0) this.freeSlots.push(h.slot);
    this.held = this.held.filter((x) => x !== h);
  }

  private spillAll() {
    for (const h of this.held) if (h.reg >= 0) this.spill(h);
  }

  /** A handle that takes over register r (after a call or a branch join) */
  private claim(r: number): Handle {
    if (this.regs[r]) this.spill(this.regs[r]!);
    const h: Handle = { reg: r, slot: -1, age: ++this.age };
    this.regs[r] = h;
    this.held.push(h);
    return h;
  }

  // ---------- names

  private lookup(name: string, at: Pos): Binding {
    for (let i = this.scopes.length - 1; i >= 0; i--) {
      const b = this.scopes[i].get(name);
      if (b) return b;
    }
    const g = this.globals.get(name);
    if (g) return g;
    if (this.funcs.has(name)) throw new CError('functionAsValue', at, { name });
    throw new CError('unknownName', at, { name });
  }

  private declareLocal(d: VarDecl) {
    const scope = this.scopes[this.scopes.length - 1];
    if (scope.has(d.name)) throw new CError('redeclared', d, { name: d.name });
    const size = Math.ceil(sizeOf(d.t, this.target) / this.S) * this.S;
    this.frame += size;
    const b: Binding = { kind: 'frame', off: -this.frame, t: d.t };
    scope.set(d.name, b);
    return b;
  }

  private stringLabel(codes: number[]): string {
    const key = codes.join(',');
    let l = this.strings.get(key);
    if (!l) {
      l = `.S${this.strings.size + 1}`;
      this.strings.set(key, l);
      this.stringData.push(`${l}:`);
      this.stringData.push(...this.dataLines([...codes.map((c) => wrap(c, this.target.unitBits, true)), 0], this.target.unitBits));
    }
    return l;
  }

  /** Data directives for values of `bits` bits, a few per line */
  dataLines(values: (number | string)[], bits: number): string[] {
    const dir = bits === this.target.unitBits ? '.cell' : bits === 8 ? '.byte' : bits === 16 ? '.half' : '.long';
    const out: string[] = [];
    for (let i = 0; i < values.length; i += 8) out.push(`    ${dir} ${values.slice(i, i + 8).join(', ')}`);
    return out;
  }

  // ---------- types of expressions (for sizeof expr)

  typeOf(e: Expr): CType {
    switch (e.k) {
      case 'num':
        return e.t;
      case 'str':
        return { k: 'array', of: CHAR, n: e.codes.length + 1 };
      case 'name':
        return this.isFunctionName(e.name) ? { k: 'ptr', to: this.funcs.get(e.name)!.decl.t } : this.lookup(e.name, e).t;
      case 'unary': {
        if (e.op === '&' && e.a.k === 'name' && this.isFunctionName(e.a.name)) return this.typeOf(e.a);
        const a = this.typeOf(e.a);
        if (e.op === '*') {
          const p = decay(a);
          return p.k === 'ptr' ? p.to : INT;
        }
        if (e.op === '&') return { k: 'ptr', to: a };
        if (e.op === '!') return INT;
        return promote(a, this.target);
      }
      case 'incdec':
        return this.typeOf(e.a);
      case 'binary': {
        const a = decay(this.typeOf(e.a));
        const b = decay(this.typeOf(e.b));
        if (['<', '<=', '>', '>=', '==', '!=', '&&', '||'].includes(e.op)) return INT;
        if (e.op === '-' && isPtr(a) && isPtr(b)) return INT;
        if (isPtr(a)) return a;
        if (isPtr(b)) return b;
        if (e.op === '<<' || e.op === '>>') return promote(a, this.target);
        return arithType(a, b, this.target);
      }
      case 'assign':
        return this.typeOf(e.a);
      case 'cond': {
        const a = decay(this.typeOf(e.a));
        return isPtr(a) ? a : isInt(a) ? arithType(a, decay(this.typeOf(e.b)), this.target) : a;
      }
      case 'call':
        return this.funcs.get(e.name)?.decl.t.ret ?? INT;
      case 'index': {
        const a = decay(this.typeOf(e.a));
        const i = decay(this.typeOf(e.i));
        return a.k === 'ptr' ? a.to : i.k === 'ptr' ? i.to : INT;
      }
      case 'cast':
        return e.t;
      case 'sizeof':
      case 'sizeofExpr':
        return UINT;
      case 'comma':
        return this.typeOf(e.b);
    }
  }

  // ---------- expressions

  private constOf(e: Expr) {
    return constValue(e, this.target);
  }

  /** Value of an expression; null for a void call */
  private gen(e: Expr): Val | null {
    const c = e.k === 'num' || e.k === 'binary' || e.k === 'unary' || e.k === 'cast' || e.k === 'cond' || e.k === 'sizeof' ? this.constOf(e) : null;
    if (c) {
      const h = this.alloc();
      this.li(this.temps[h.reg], c.v);
      return { h, t: c.t };
    }
    switch (e.k) {
      case 'str': {
        const h = this.alloc();
        this.la(this.temps[h.reg], this.stringLabel(e.codes));
        return { h, t: { k: 'ptr', to: CHAR } };
      }
      case 'name':
      case 'index': {
        if (e.k === 'name' && this.isFunctionName(e.name)) return this.functionAddress(e.name, e);
        const lv = this.lvalue(e);
        if (lv.t.k === 'array') return this.address(lv);
        return this.loadLv(lv, e);
      }
      case 'sizeof':
        throw new Error('unreachable');
      case 'sizeofExpr': {
        const h = this.alloc();
        this.li(this.temps[h.reg], sizeOf(this.typeOf(e.a), this.target));
        return { h, t: UINT };
      }
      case 'cast': {
        const v = this.gen(e.a);
        if (e.t.k === 'void') {
          if (v) this.free(v.h);
          return null;
        }
        const val = this.need(v, e.a);
        if (!isScalar(e.t)) throw new CError('badCast', e, { type: typeName(e.t) });
        return this.convert(val, e.t, e);
      }
      case 'unary':
        return this.unary(e);
      case 'incdec':
        return this.incdec(e);
      case 'binary':
        return this.binary(e);
      case 'assign':
        return this.assign(e);
      case 'cond':
        return this.cond(e);
      case 'call':
        return this.call(e);
      case 'comma': {
        const a = this.gen(e.a);
        if (a) this.free(a.h);
        return this.gen(e.b);
      }
      case 'num':
        throw new Error('unreachable');
    }
  }

  /** A value that must exist (not a void call) */
  private need(v: Val | null, at: Pos): Val {
    if (!v) throw new CError('voidValue', at);
    return { h: v.h, t: decay(v.t) };
  }

  private value(e: Expr): Val {
    return this.need(this.gen(e), e);
  }

  /** The value as type t (char: cut to its width) */
  private convert(v: Val, t: CType, at: Pos): Val {
    if (t.k === 'char' && this.narrow(t)) {
      if (!isInt(v.t) && !isPtr(v.t)) throw new CError('badConversion', at, { from: typeName(v.t), to: 'char' });
      const m = this.alloc();
      const [mr] = this.use(m);
      this.li(mr, 2 ** this.target.unitBits - 1);
      return { h: this.arith('and', v.h, m, at), t: promote(CHAR, this.target) };
    }
    if (t.k === 'void' || t.k === 'array' || t.k === 'func') throw new CError('badConversion', at, { from: typeName(v.t), to: typeName(t) });
    return { h: v.h, t: t.k === 'char' ? promote(t, this.target) : t };
  }

  private lvalue(e: Expr): LValue {
    if (e.k === 'name') {
      const b = this.lookup(e.name, e);
      return b;
    }
    if (e.k === 'unary' && e.op === '*') {
      const p = this.value(e.a);
      if (p.t.k !== 'ptr') throw new CError('derefNonPointer', e, { type: typeName(p.t) });
      if (p.t.to.k === 'void') throw new CError('derefVoid', e);
      if (p.t.to.k === 'func') throw new CError('derefFunction', e);
      return { kind: 'ptr', h: p.h, t: p.t.to };
    }
    if (e.k === 'index') {
      const sum = this.pointerAdd(this.value(e.a), this.value(e.i), '+', e);
      if (sum.t.k !== 'ptr') throw new CError('indexNonPointer', e);
      return { kind: 'ptr', h: sum.h, t: sum.t.to };
    }
    if (e.k === 'str') {
      const h = this.alloc();
      this.la(this.temps[h.reg], this.stringLabel(e.codes));
      return { kind: 'ptr', h, t: { k: 'array', of: CHAR, n: e.codes.length + 1 } };
    }
    throw new CError('notLvalue', e);
  }

  /** The address of an object as a pointer value */
  private address(lv: LValue): Val {
    const to = lv.t.k === 'array' ? lv.t.of : lv.t;
    const t: CType = { k: 'ptr', to };
    if (lv.kind === 'ptr') return { h: lv.h, t };
    const h = this.alloc();
    const d = this.temps[h.reg];
    if (lv.kind === 'frame') this.addi(d, this.m.registers.fp, lv.off);
    else this.la(d, lv.label);
    return { h, t };
  }

  private loadLv(lv: LValue, at: Pos): Val {
    const t = lv.t.k === 'char' ? promote(CHAR, this.target) : lv.t;
    if (lv.kind === 'ptr') {
      const [a] = this.use(lv.h);
      this.load(a, a, 0, lv.t, at);
      return { h: lv.h, t };
    }
    const h = this.alloc();
    const d = this.temps[h.reg];
    if (lv.kind === 'frame') this.load(d, this.m.registers.fp, lv.off, lv.t, at);
    else {
      this.la(d, lv.label);
      this.load(d, d, 0, lv.t, at);
    }
    return { h, t };
  }

  /** Stores v into the object; v stays held. The lvalue's own handle is freed. */
  private storeLv(lv: LValue, v: Val, at: Pos) {
    if (lv.t.k === 'array' || lv.t.k === 'func' || lv.t.k === 'void') throw new CError('notAssignable', at);
    if (lv.kind === 'ptr') {
      const [a, r] = this.use(lv.h, v.h);
      this.store(r, a, 0, lv.t, at);
      this.free(lv.h);
      return;
    }
    if (lv.kind === 'frame') {
      const [r] = this.use(v.h);
      this.store(r, this.m.registers.fp, lv.off, lv.t, at);
      return;
    }
    const a = this.alloc();
    const [ar, r] = this.use(a, v.h);
    this.la(ar, lv.label);
    this.store(r, ar, 0, lv.t, at);
    this.free(a);
  }

  private unary(e: Extract<Expr, { k: 'unary' }>): Val {
    if (e.op === '&') {
      if (e.a.k === 'name' && this.isFunctionName(e.a.name)) return this.functionAddress(e.a.name, e.a);
      const lv = this.lvalue(e.a);
      if (lv.kind !== 'ptr' && lv.t.k === 'func') throw new CError('notLvalue', e);
      const v = this.address(lv);
      return { h: v.h, t: { k: 'ptr', to: lv.t } };
    }
    if (e.op === '*') {
      const lv = this.lvalue(e);
      if (lv.t.k === 'array') return this.address(lv);
      return this.loadLv(lv, e);
    }
    const v = this.value(e.a);
    if (e.op === '!') {
      const [d] = this.use(v.h);
      this.toNot(d);
      return { h: v.h, t: INT };
    }
    if (!isInt(v.t)) throw new CError('badOperand', e, { op: e.op, type: typeName(v.t) });
    const t = promote(v.t, this.target);
    const [d] = this.use(v.h);
    if (e.op === '-') {
      if (this.has('neg')) this.op('neg', { d, a: d });
      else {
        this.li(this.scratch, 0);
        this.op('sub', { d, a: this.scratch, b: d });
      }
    } else if (e.op === '~') {
      if (this.has('not')) this.op('not', { d, a: d });
      else {
        this.li(this.scratch, -1);
        this.op('sub', { d, a: this.scratch, b: d });
      }
    }
    return { h: v.h, t };
  }

  /** p +/- n (n scaled by the pointee size), n + p, or plain integer arithmetic */
  private pointerAdd(a: Val, b: Val, op: '+' | '-', at: Pos): Val {
    if (isPtr(a.t) && isInt(b.t)) {
      this.scale(b.h, this.elemSize(a.t, at));
      const [d, r] = this.use(a.h, b.h);
      this.op(op === '+' ? 'add' : 'sub', { d, a: d, b: r });
      this.free(b.h);
      return { h: a.h, t: a.t };
    }
    if (op === '+' && isInt(a.t) && isPtr(b.t)) return this.pointerAdd(b, a, '+', at);
    if (op === '-' && isPtr(a.t) && isPtr(b.t)) {
      const size = this.elemSize(a.t, at);
      const [d, r] = this.use(a.h, b.h);
      this.op('sub', { d, a: d, b: r });
      this.free(b.h);
      if (size > 1) return { h: this.shiftConst(a.h, Math.log2(size), 'sra', at), t: INT };
      return { h: a.h, t: INT };
    }
    if (!isInt(a.t) || !isInt(b.t)) throw new CError('badOperands', at, { op, a: typeName(a.t), b: typeName(b.t) });
    const [d, r] = this.use(a.h, b.h);
    this.op(op === '+' ? 'add' : 'sub', { d, a: d, b: r });
    this.free(b.h);
    return { h: a.h, t: arithType(a.t, b.t, this.target) };
  }

  private elemSize(t: CType, at: Pos): number {
    const to = (t as { to: CType }).to;
    if (to.k === 'void' || to.k === 'func') throw new CError('voidPointerArith', at);
    return sizeOf(to, this.target);
  }

  /** h *= n for a power of two n, by doubling */
  private scale(h: Handle, n: number) {
    const [d] = this.use(h);
    for (let k = n; k > 1; k /= 2) this.op('add', { d, a: d, b: d });
  }

  /** h shifted by a constant: shl by doubling, shr / sra through the template or the runtime */
  private shiftConst(h: Handle, n: number, op: 'shl' | 'shr' | 'sra', at: Pos): Handle {
    if (n === 0) return h;
    if (op === 'shl' && !this.has('shl') && n < this.bits) {
      const [d] = this.use(h);
      for (let k = 0; k < n; k++) this.op('add', { d, a: d, b: d });
      return h;
    }
    const c = this.alloc();
    this.li(this.temps[c.reg], n);
    return this.arith(op, h, c, at);
  }

  /** d = a op b for an operation that may come from the runtime */
  private arith(op: 'and' | 'or' | 'xor' | 'shl' | 'shr' | 'sra' | 'mul' | 'div' | 'divu' | 'rem' | 'remu', a: Handle, b: Handle, at: Pos): Handle {
    if (this.has(op)) {
      const [d, r] = this.use(a, b);
      this.op(op, { d, a: d, b: r });
      this.free(b);
      return a;
    }
    return this.runtime(op, [a, b], at);
  }

  /** Calls the runtime routine of an operation with the held values as arguments (freed) */
  private runtime(op: keyof typeof RUNTIME_ROUTINE, args: Handle[], at: Pos): Handle {
    const name = RUNTIME_ROUTINE[op];
    this.needed.add(name);
    void at;
    return this.callWith(cLabel(name), args);
  }

  /** Pushes the argument handles (right to left), calls, pops; the result is a new handle */
  private callWith(label: string, args: Handle[]): Handle {
    // values that are not arguments go to their slots: the callee uses every temp
    for (const h of this.held) if (h.reg >= 0 && !args.includes(h)) this.spill(h);
    const sp = this.m.registers.sp;
    for (let i = args.length - 1; i >= 0; i--) {
      const [r] = this.use(args[i]);
      this.addi(sp, sp, -this.S);
      this.store(r, sp, 0, INT, { line: 0, col: 0 });
      this.free(args[i]);
    }
    this.spillAll();
    this.op('call', { label });
    if (args.length) this.addi(sp, sp, this.S * args.length);
    const ret = this.temps.findIndex((t) => t.toLowerCase() === this.m.registers.ret.toLowerCase());
    if (ret >= 0) return this.claim(ret);
    const h = this.alloc();
    this.mov(this.temps[h.reg], this.m.registers.ret);
    return h;
  }

  /** A name that means a function here (no variable hides it) */
  private isFunctionName(name: string): boolean {
    return this.funcs.has(name) && !this.globals.has(name) && !this.scopes.some((s) => s.has(name));
  }

  /** The address of a function as a pointer to it */
  private functionAddress(name: string, at: Pos): Val {
    const f = this.funcs.get(name)!;
    if (!this.calls.has(name)) this.calls.set(name, { line: at.line, col: at.col });
    const h = this.alloc();
    this.la(this.temps[h.reg], f.label);
    return { h, t: { k: 'ptr', to: f.decl.t } };
  }

  /** A built-in: __ei(), __di(), __trap(), __mfc(n), __mtc(n, v); null when the name is not one */
  private builtin(e: Extract<Expr, { k: 'call' }>): { v: Val | null } | null {
    const want = BUILTINS[e.name];
    if (want === undefined) return null;
    if (e.args.length !== want) throw new CError('argCount', e, { name: e.name, want, got: e.args.length });
    const op = e.name.slice(2) as OpName;
    if (!this.has(op)) throw new CError('missingOp', e, { name: op });
    if (op === 'ei' || op === 'di' || op === 'trap') {
      this.op(op, {});
      return { v: null };
    }
    const n = this.constOf(e.args[0]);
    if (!n || n.v < 0 || n.v > 7) throw new CError('machineRegister', e.args[0], { name: e.name });
    if (op === 'mfc') {
      const h = this.alloc();
      this.op('mfc', { d: this.temps[h.reg], imm: n.v });
      return { v: { h, t: UINT } };
    }
    const v = this.convertForAssign(this.value(e.args[1]), UINT, e.args[1]);
    const [a] = this.use(v.h);
    this.op('mtc', { imm: n.v, a });
    this.free(v.h);
    return { v: null };
  }

  private call(e: Extract<Expr, { k: 'call' }>): Val | null {
    const b = this.builtin(e);
    if (b) return b.v;
    const f = this.funcs.get(e.name);
    if (!f) {
      if (this.globals.has(e.name) || this.scopes.some((s) => s.has(e.name))) throw new CError('notFunction', e, { name: e.name });
      throw new CError('unknownFunction', e, { name: e.name });
    }
    if (f.decl.interrupt) throw new CError('interruptCalled', e, { name: e.name });
    if (!this.calls.has(e.name)) this.calls.set(e.name, { line: e.line, col: e.col });
    const ps = f.decl.t.params;
    if (ps.length !== e.args.length) throw new CError('argCount', e, { name: e.name, want: ps.length, got: e.args.length });
    // arguments are evaluated left to right and held (spilled as needed), then pushed
    const args: Handle[] = [];
    e.args.forEach((a, i) => {
      const v = this.convertForAssign(this.value(a), ps[i], a);
      args.push(v.h);
    });
    const h = this.callWith(f.label, args);
    if (f.decl.t.ret.k === 'void') {
      this.free(h);
      return null;
    }
    return { h, t: f.decl.t.ret.k === 'char' ? promote(CHAR, this.target) : f.decl.t.ret };
  }

  /** Checks an assignment of v to type t and converts */
  private convertForAssign(v: Val, t: CType, at: Pos): Val {
    if (isPtr(t) && !(isPtr(v.t) || isInt(v.t))) throw new CError('badConversion', at, { from: typeName(v.t), to: typeName(t) });
    if (isInt(t) && !(isInt(v.t) || isPtr(v.t))) throw new CError('badConversion', at, { from: typeName(v.t), to: typeName(t) });
    return this.convert(v, t, at);
  }

  private compare(op: string, a: Val, b: Val): Handle {
    const common = isPtr(a.t) || isPtr(b.t) ? UINT : arithType(a.t, b.t, this.target);
    const unsigned = common.k === 'int' && common.unsigned;
    const [x, y] = this.use(a.h, b.h);
    switch (op) {
      case '==':
      case '!=':
        this.op('sub', { d: x, a: x, b: y });
        if (op === '==') this.toNot(x);
        else this.toBool(x);
        break;
      case '<':
        this.less(x, x, y, unsigned);
        break;
      case '>':
        this.less(x, y, x, unsigned);
        break;
      case '<=':
        this.less(x, y, x, unsigned);
        this.toNot(x);
        break;
      case '>=':
        this.less(x, x, y, unsigned);
        this.toNot(x);
        break;
    }
    this.free(b.h);
    return a.h;
  }

  private binary(e: Extract<Expr, { k: 'binary' }>): Val {
    if (e.op === '&&' || e.op === '||') {
      this.spillAll();
      const no = this.newLabel();
      const end = this.newLabel();
      this.branch(e, no, false);
      const h = this.alloc();
      const d = this.temps[h.reg];
      this.li(d, 1);
      this.jmp(end);
      this.label(no);
      this.li(d, 0);
      this.label(end);
      return { h, t: INT };
    }
    const a = this.value(e.a);
    const b = this.value(e.b);
    return this.binaryVals(e.op, a, b, e, this.constOf(e.b));
  }

  /** a op b on held values; kb is b's value when it is a constant */
  private binaryVals(op: string, a: Val, b: Val, e: Pos, kb: ReturnType<typeof constValue>): Val {
    if (['==', '!=', '<', '<=', '>', '>='].includes(op)) {
      if (!isScalar(a.t) || !isScalar(b.t)) throw new CError('badOperands', e, { op, a: typeName(a.t), b: typeName(b.t) });
      return { h: this.compare(op, a, b), t: INT };
    }
    if (op === '+' || op === '-') return this.pointerAdd(a, b, op, e);
    if (!isInt(a.t) || !isInt(b.t)) throw new CError('badOperands', e, { op: op, a: typeName(a.t), b: typeName(b.t) });
    if (op === '<<' || op === '>>') {
      const t = promote(a.t, this.target);
      const sop = op === '<<' ? 'shl' : t.k === 'int' && t.unsigned ? 'shr' : 'sra';
      const k = kb;
      if (k && k.v >= 0 && k.v < this.bits) {
        this.free(b.h);
        return { h: this.shiftConst(a.h, k.v, sop, e), t };
      }
      return { h: this.arith(sop, a.h, b.h, e), t };
    }
    const t = arithType(a.t, b.t, this.target);
    const unsigned = t.k === 'int' && t.unsigned;
    const ops: Record<string, 'mul' | 'and' | 'or' | 'xor'> = { '*': 'mul', '&': 'and', '|': 'or', '^': 'xor' };
    if (op === '*') {
      const k = kb;
      if (k && k.v > 0 && (k.v & (k.v - 1)) === 0) {
        this.free(b.h);
        return { h: this.shiftConst(a.h, Math.log2(k.v), 'shl', e), t };
      }
    }
    if (ops[op]) return { h: this.arith(ops[op], a.h, b.h, e), t };
    if (op === '/') return { h: this.arith(unsigned ? 'divu' : 'div', a.h, b.h, e), t };
    if (op === '%') return { h: this.arith(unsigned ? 'remu' : 'rem', a.h, b.h, e), t };
    throw new CError('badOperands', e, { op: op, a: typeName(a.t), b: typeName(b.t) });
  }

  /** Jumps to `to` when the truth of e is `when`; holds nothing afterwards */
  private branch(e: Expr, to: string, when: boolean): void {
    const c = this.constOf(e);
    if (c) {
      if ((c.v !== 0) === when) this.jmp(to);
      return;
    }
    if (e.k === 'unary' && e.op === '!') return this.branch(e.a, to, !when);
    if (e.k === 'binary' && (e.op === '&&' || e.op === '||')) {
      if ((e.op === '&&') !== when) {
        // && jumping when false, || jumping when true: both sides jump to `to`
        this.branch(e.a, to, when);
        this.branch(e.b, to, when);
      } else {
        const skip = this.newLabel();
        this.branch(e.a, skip, !when);
        this.branch(e.b, to, when);
        this.label(skip);
      }
      return;
    }
    if (e.k === 'binary' && (e.op === '==' || e.op === '!=')) {
      const a = this.value(e.a);
      const zero = this.constOf(e.b);
      let r: string;
      if (zero && zero.v === 0) {
        [r] = this.use(a.h);
      } else {
        const b = this.value(e.b);
        const [x, y] = this.use(a.h, b.h);
        this.op('sub', { d: x, a: x, b: y });
        this.free(b.h);
        r = x;
      }
      this.free(a.h);
      if ((e.op === '==') === when) this.bz(r, to);
      else this.bnz(r, to);
      return;
    }
    const v = this.value(e);
    const [r] = this.use(v.h);
    this.free(v.h);
    if (when) this.bnz(r, to);
    else this.bz(r, to);
  }

  private cond(e: Extract<Expr, { k: 'cond' }>): Val | null {
    this.spillAll();
    const no = this.newLabel();
    const end = this.newLabel();
    this.branch(e.c, no, false);
    const a = this.gen(e.a);
    let reg = -1;
    if (a) {
      this.use(a.h);
      reg = a.h.reg;
      this.free(a.h);
    }
    this.jmp(end);
    this.label(no);
    const b = this.gen(e.b);
    if (!a !== !b) throw new CError('condTypes', e);
    if (!a || !b) {
      this.label(end);
      return null;
    }
    const [rb] = this.use(b.h);
    this.free(b.h);
    this.mov(this.temps[reg], rb);
    this.label(end);
    const h = this.claim(reg);
    const ta = decay(a.t);
    const tb = decay(b.t);
    const t = isPtr(ta) ? ta : isPtr(tb) ? tb : arithType(ta, tb, this.target);
    return { h, t };
  }

  private assign(e: Extract<Expr, { k: 'assign' }>): Val {
    const lv = this.lvalue(e.a);
    if (lv.t.k === 'array') throw new CError('notAssignable', e);
    if (e.op === '=') {
      const v = this.convertForAssign(this.value(e.b), lv.t, e);
      this.storeLv(lv, v, e);
      return v;
    }
    // compound: the address is used twice
    const op = e.op.slice(0, -1);
    let addr: LValue = lv;
    let again: LValue = lv;
    if (lv.kind === 'ptr') {
      const copy = this.alloc();
      const [c, a] = this.use(copy, lv.h);
      this.mov(c, a);
      addr = { kind: 'ptr', h: copy, t: lv.t };
      again = lv;
    }
    const old = this.loadLv(addr, e);
    const b = this.value(e.b);
    const r = this.binaryVals(op, old, b, e, this.constOf(e.b));
    const v = this.convertForAssign(r, lv.t, e);
    this.storeLv(again, v, e);
    return v;
  }

  private incdec(e: Extract<Expr, { k: 'incdec' }>): Val {
    const lv = this.lvalue(e.a);
    if (!isScalar(lv.t)) throw new CError('badOperand', e, { op: e.op, type: typeName(lv.t) });
    let addr: LValue = lv;
    if (lv.kind === 'ptr') {
      const copy = this.alloc();
      const [c, a] = this.use(copy, lv.h);
      this.mov(c, a);
      addr = { kind: 'ptr', h: copy, t: lv.t };
    }
    const old = this.loadLv(addr, e);
    const step = isPtr(lv.t) ? this.elemSize(lv.t, e) : 1;
    const nv = this.alloc();
    const [n, o] = this.use(nv, old.h);
    this.addi(n, o, e.op === '++' ? step : -step);
    const v = this.convert({ h: nv, t: old.t }, lv.t, e);
    this.storeLv(lv, v, e);
    if (e.post) {
      this.free(v.h);
      return old;
    }
    this.free(old.h);
    return v;
  }

  // ---------- statements

  private stmt(s: Stmt) {
    this.lineComment(s.line);
    switch (s.k) {
      case 'block':
        this.scopes.push(new Map());
        for (const x of s.body) this.stmt(x);
        this.scopes.pop();
        return;
      case 'decl':
        for (const d of s.vars) this.localDecl(d);
        return;
      case 'expr': {
        const v = this.gen(s.e);
        if (v) this.free(v.h);
        return;
      }
      case 'if': {
        const no = this.newLabel();
        this.branch(s.c, no, false);
        this.stmt(s.then);
        if (s.else) {
          const end = this.newLabel();
          this.jmp(end);
          this.label(no);
          this.stmt(s.else);
          this.label(end);
        } else this.label(no);
        return;
      }
      case 'while': {
        const top = this.newLabel();
        const end = this.newLabel();
        this.label(top);
        this.branch(s.c, end, false);
        this.loops.push({ brk: end, cont: top });
        this.stmt(s.body);
        this.loops.pop();
        this.jmp(top);
        this.label(end);
        return;
      }
      case 'do': {
        const top = this.newLabel();
        const cont = this.newLabel();
        const end = this.newLabel();
        this.label(top);
        this.loops.push({ brk: end, cont });
        this.stmt(s.body);
        this.loops.pop();
        this.label(cont);
        this.branch(s.c, top, true);
        this.label(end);
        return;
      }
      case 'for': {
        this.scopes.push(new Map());
        if (s.init) this.stmt(s.init);
        const top = this.newLabel();
        const cont = this.newLabel();
        const end = this.newLabel();
        this.label(top);
        if (s.c) this.branch(s.c, end, false);
        this.loops.push({ brk: end, cont });
        this.stmt(s.body);
        this.loops.pop();
        this.label(cont);
        if (s.step) {
          const v = this.gen(s.step);
          if (v) this.free(v.h);
        }
        this.jmp(top);
        this.label(end);
        this.scopes.pop();
        return;
      }
      case 'break':
      case 'continue': {
        const l = this.loops[this.loops.length - 1];
        if (!l) throw new CError(s.k === 'break' ? 'breakOutside' : 'continueOutside', s);
        this.jmp(s.k === 'break' ? l.brk : l.cont);
        return;
      }
      case 'return': {
        if (s.e) {
          if (this.retType.k === 'void') throw new CError('returnValue', s);
          const v = this.convertForAssign(this.value(s.e), this.retType, s);
          const [r] = this.use(v.h);
          this.mov(this.m.registers.ret, r);
          this.free(v.h);
        } else if (this.retType.k !== 'void') throw new CError('returnNoValue', s);
        this.jmp(this.retLabel);
        return;
      }
      case 'empty':
        return;
    }
  }

  private localDecl(d: VarDecl) {
    const b = this.declareLocal(d);
    if (!d.init) return;
    if (d.t.k === 'array') {
      const elem = d.t.of;
      const es = sizeOf(elem, this.target);
      let items: Expr[];
      if (d.init.k === 'expr' && d.init.e.k === 'str') {
        if (elem.k !== 'char') throw new CError('badInit', d, { name: d.name });
        const codes = d.init.e.codes;
        if (codes.length > d.t.n) throw new CError('initTooLong', d, { name: d.name });
        items = codes.map((v) => ({ k: 'num', v, t: INT, line: d.line, col: d.col }) as Expr);
      } else if (d.init.k === 'list') items = d.init.items;
      else throw new CError('badInit', d, { name: d.name });
      if (items.length > d.t.n) throw new CError('initTooLong', d, { name: d.name });
      for (let i = 0; i < d.t.n; i++) {
        const v = this.convertForAssign(i < items.length ? this.value(items[i]) : this.zero(), elem, d);
        this.storeLv({ kind: 'frame', off: b.kind === 'frame' ? b.off + i * es : 0, t: elem }, v, d);
        this.free(v.h);
      }
      return;
    }
    if (d.init.k !== 'expr') throw new CError('badInit', d, { name: d.name });
    const v = this.convertForAssign(this.value(d.init.e), d.t, d);
    this.storeLv(b, v, d);
    this.free(v.h);
  }

  private zero(): Val {
    const h = this.alloc();
    this.li(this.temps[h.reg], 0);
    return { h, t: INT };
  }

  private lineComment(line: number) {
    if (line === this.lastLine) return;
    this.lastLine = line;
    const text = (this.sourceLines[line] ?? '').trim();
    if (text) this.body.push(`    ; ${line + 1}: ${text.length > 70 ? text.slice(0, 67) + '...' : text}`);
  }

  // ---------- functions and the program

  declareFunction(f: FuncDecl) {
    if (this.globals.has(f.name)) throw new CError('redeclared', f, { name: f.name });
    const old = this.funcs.get(f.name);
    if (old) {
      if (JSON.stringify(old.decl.t) !== JSON.stringify(f.t) || !old.decl.interrupt !== !f.interrupt) throw new CError('conflictingTypes', f, { name: f.name });
      if (old.defined && f.body) throw new CError('redefined', f, { name: f.name });
      if (f.body) this.funcs.set(f.name, { decl: f, label: old.label, defined: true });
      return;
    }
    this.funcs.set(f.name, { decl: f, label: cLabel(f.name), defined: !!f.body });
  }

  function(f: FuncDecl) {
    this.body = [];
    this.scopes = [new Map()];
    this.frame = 0;
    this.freeSlots = [];
    this.slotOff = [];
    this.regs = this.temps.map(() => null);
    this.held = [];
    this.loops = [];
    this.lastLine = -1;
    this.retLabel = this.newLabel();
    this.retType = f.t.ret;
    const S = this.S;
    f.params.forEach((p, i) => {
      if (this.scopes[0].has(p.name)) throw new CError('redeclared', p, { name: p.name });
      this.scopes[0].set(p.name, { kind: 'frame', off: S * (1 + this.m.returnSlots + i), t: p.t });
    });
    this.lineComment(f.line);
    this.stmt(f.body!);
    if (this.held.length) throw new Error('codegen: values left in registers');
    const body = this.body;
    const r = this.m.registers;
    if (f.interrupt) return this.interruptFrame(f, body);
    this.body = [];
    this.label(cLabel(f.name));
    if (this.m.ops.enter) this.op('enter', {});
    this.addi(r.sp, r.sp, -S);
    this.store(r.fp, r.sp, 0, INT, f);
    this.mov(r.fp, r.sp);
    if (this.frame) this.addi(r.sp, r.sp, -this.frame);
    const prologue = this.body;
    this.body = [];
    this.label(this.retLabel);
    this.mov(r.sp, r.fp);
    this.load(r.fp, r.sp, 0, INT, f);
    this.addi(r.sp, r.sp, S);
    this.op('ret', {});
    this.out.push(...prologue, ...body, ...this.body);
  }

  /** Registers an interrupted program may have live that the compiler uses: scratch first, then fp, temps, ret */
  savedRegisters(): string[] {
    const r = this.m.registers;
    const out: string[] = [];
    for (const n of [r.scratch, r.fp, ...r.temps, r.ret]) if (!out.some((x) => x.toLowerCase() === n.toLowerCase())) out.push(n);
    return out;
  }

  /** Prologue and epilogue of an interrupt handler around its compiled body (see the top of the file) */
  private interruptFrame(f: FuncDecl, body: string[]) {
    const r = this.m.registers;
    const S = this.S;
    if (!this.m.interrupt) throw new CError('missingInterrupt', f);
    if (!this.has('iret')) throw new CError('missingOp', f, { name: 'iret' });
    const saved = this.savedRegisters();
    const n = saved.length;
    // the stores before sp moves and the loads before it moves back must not need the scratch register
    const direct = this.fits('addi', S * n);
    if (!this.fits('store', -S * n) || !this.fits('load', direct ? S * (n - 1) : -S * n)) throw new CError('interruptStack', f, { name: f.name });
    this.body = [];
    this.label(cLabel(f.name));
    this.emit(...fillTemplate({ lines: this.m.interrupt.enter }, {}, ++this.uid));
    saved.forEach((reg, i) => this.op('store', { b: reg, a: r.sp, imm: -S * (i + 1) }));
    this.addi(r.sp, r.sp, -S * n);
    this.mov(r.fp, r.sp);
    if (this.frame) this.addi(r.sp, r.sp, -this.frame);
    const prologue = this.body;
    this.body = [];
    this.label(this.retLabel);
    this.mov(r.sp, r.fp);
    if (direct) {
      for (let i = n - 1; i >= 0; i--) this.op('load', { d: saved[i], a: r.sp, imm: S * (n - 1 - i) });
      this.addi(r.sp, r.sp, S * n);
    } else {
      // without an addi that fits, sp moves back through the scratch register first
      this.addi(r.sp, r.sp, S * n);
      for (let i = n - 1; i >= 0; i--) this.op('load', { d: saved[i], a: r.sp, imm: -S * (i + 1) });
    }
    this.emit(...fillTemplate({ lines: this.m.interrupt.leave }, {}, ++this.uid));
    this.op('iret', {});
    this.out.push(...prologue, ...body, ...this.body);
  }

  global(d: VarDecl) {
    if (this.globals.has(d.name) || this.funcs.has(d.name)) throw new CError('redeclared', d, { name: d.name });
    const label = cLabel(d.name);
    this.globals.set(d.name, { kind: 'global', label, t: d.t });
    // an extern the assembly tab defines: no storage here
    if (d.extern && !d.init && this.externals.has(label)) return;
    const unit = this.target.unitBits;
    const elem = d.t.k === 'array' ? d.t.of : d.t;
    const n = d.t.k === 'array' ? d.t.n : 1;
    const bits = elem.k === 'char' ? unit : this.bits;
    let items: Expr[] = [];
    if (d.init) {
      if (d.t.k === 'array') {
        if (d.init.k === 'expr' && d.init.e.k === 'str' && elem.k === 'char') items = d.init.e.codes.map((v) => ({ k: 'num', v, t: INT, line: d.line, col: d.col }) as Expr);
        else if (d.init.k === 'list') items = d.init.items;
        else throw new CError('badInit', d, { name: d.name });
        if (items.length > n) throw new CError('initTooLong', d, { name: d.name });
      } else {
        if (d.init.k !== 'expr') throw new CError('badInit', d, { name: d.name });
        items = [d.init.e];
      }
    }
    const values: (number | string)[] = [];
    for (let i = 0; i < n; i++) values.push(i < items.length ? this.staticValue(items[i], elem, bits) : 0);
    if (elem.k !== 'char' && this.S > 1) this.data.push(`    .align ${this.S}`);
    this.data.push(`${label}:`);
    if (values.every((v) => v === 0) && n > 8) this.data.push(`    .space ${(n * bits) / unit}`);
    else this.data.push(...this.dataLines(values, bits));
  }

  /** A constant initializer: a number, or an address ("label + offset") */
  private staticValue(e: Expr, t: CType, bits: number): number | string {
    const c = this.constOf(e);
    if (c) return wrap(c.v, bits, true);
    if (isPtr(t) || (t.k === 'int' && bits === this.bits)) {
      if (e.k === 'cast' && (isPtr(e.t) || e.t.k === 'int')) return this.staticValue(e.a, t, bits);
      const a = this.staticAddress(e);
      if (a) return a.offset ? `${a.label} + ${a.offset}` : a.label;
    }
    throw new CError('notConstant', e);
  }

  private staticAddress(e: Expr): { label: string; offset: number } | null {
    if (e.k === 'str') return { label: this.stringLabel(e.codes), offset: 0 };
    if (e.k === 'cast' && isPtr(e.t)) return this.staticAddress(e.a);
    if (e.k === 'name' || (e.k === 'unary' && e.op === '&' && e.a.k === 'name')) {
      const name = e.k === 'name' ? e.name : (e.a as { name: string }).name;
      // globals come before the functions are declared: any function of the program counts
      if ((this.funcs.has(name) || this.programFuncs.has(name)) && !this.globals.has(name)) {
        if (!this.calls.has(name)) this.calls.set(name, { line: e.line, col: e.col });
        return { label: cLabel(name), offset: 0 };
      }
    }
    if (e.k === 'name') {
      const g = this.globals.get(e.name);
      return g && g.kind === 'global' && g.t.k === 'array' ? { label: g.label, offset: 0 } : null;
    }
    if (e.k === 'unary' && e.op === '&') {
      if (e.a.k === 'name') {
        const g = this.globals.get(e.a.name);
        return g && g.kind === 'global' ? { label: g.label, offset: 0 } : null;
      }
      if (e.a.k === 'index') {
        const base = this.staticAddress(e.a.a);
        const i = this.constOf(e.a.i);
        const g = e.a.a.k === 'name' ? this.globals.get(e.a.a.name) : null;
        if (!base || !i || !g || g.t.k !== 'array') return null;
        return { label: base.label, offset: base.offset + i.v * sizeOf(g.t.of, this.target) };
      }
      return null;
    }
    if (e.k === 'binary' && (e.op === '+' || e.op === '-')) {
      const base = this.staticAddress(e.a);
      const i = this.constOf(e.b);
      if (!base || !i) return null;
      const g = e.a.k === 'name' ? this.globals.get(e.a.name) : null;
      const size = g && g.t.k === 'array' ? sizeOf(g.t.of, this.target) : 1;
      return { label: base.label, offset: base.offset + (e.op === '+' ? 1 : -1) * i.v * size };
    }
    return null;
  }

  /** Compiles a whole program's functions (the caller adds the runtime) */
  program(p: Program, only?: Set<string>) {
    this.programFuncs = new Set(p.funcs.map((f) => f.name));
    for (const g of p.globals) this.global(g);
    for (const f of p.funcs) this.declareFunction(f);
    for (const f of p.funcs) if (f.body && (!only || only.has(f.name))) this.function(f);
  }
}

