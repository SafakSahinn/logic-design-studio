// The C mapping of a processor (v2.0 step B): how the C compiler's intermediate operations are written in the
// processor's own assembly. The user writes it as JSON beside the ISA description:
//
//   {
//     "intBits": 16,
//     "registers": { "temps": ["r1", "r2", "r3", "r4"], "ret": "r1", "sp": "r7", "fp": "r5", "scratch": "r6" },
//     "returnSlots": 1,
//     "startup": ["li r7, 0x8000"],
//     "exit": ["halt"],
//     "defines": { "TTY": "0xFF00" },
//     "ops": {
//       "li": "li {d}, {imm}",
//       "addi": { "asm": "addi {d}, {a}, {imm}", "imm": [-32, 31] },
//       "load": { "asm": "lw {d}, {imm}({a})", "imm": [-32, 31] },
//       "enter": ["addi r7, r7, -1", "sw r6, 0(r7)"],
//       ...
//     }
//   }
//
// Placeholders: {d} the destination register, {a} / {b} source registers, {imm} a number, {label} a code or data
// label, {uid} a number unique to this use (for labels inside a template). An operation whose immediate has a range
// ("imm": [min, max]) is used only for values in it; the compiler builds other values in the scratch register.
//
// Registers: temps hold expression values (at least 3; ret may be one of them), ret the return value, sp the stack
// pointer (the stack grows down, sp points at the last word pushed), fp the frame pointer, scratch a register the
// compiler uses inside one operation (it may be the link register: "enter" saves that first). "returnSlots" is the
// number of int-sized words "call" + "enter" leave on the stack (the return address). "startup" runs before main
// (set sp there), "exit" after it returns (its value is in ret).
//
// Interrupts and machine registers (6.x, docs/design/v6x-own-isa-os.md section 7), all optional; a program that uses
// one without the mapping having it gets a compile diagnostic:
//
//   "interrupt": { "enter": [...], "leave": [...] },
//   "ops": { "iret": "eret", "ei": "ei", "di": "di", "trap": "trap", "mfc": "mfc {d}, c{imm}", "mtc": "mtc c{imm}, {a}" }
//
// An `__interrupt void f(void)` handler saves every register the compiler may use (the temps, ret, scratch and fp)
// on the stack, scratch first, and restores them before "iret" (its return from interrupt). "interrupt.enter" runs
// first in the handler and "interrupt.leave" last before "iret": they save and restore what else an interrupted
// program may have live that the compiler does not know about (a link register that is not the scratch, flags);
// on LDS-16, where the link register is the scratch, both are empty. The handler keeps sp balanced, so sp needs no
// saving. "ei" / "di" enable / disable interrupts, "trap" is the software trap, "mfc" reads machine register {imm}
// into {d} and "mtc" writes {a} into machine register {imm}: the built-ins __ei(), __di(), __trap(), __mfc(n),
// __mtc(n, v).
import type { IsaModel } from '../../isa';

export const OP_NAMES = [
  'li', 'la', 'mov', 'add', 'sub', 'and', 'or', 'xor', 'not', 'neg', 'slt', 'sltu', 'shl', 'shr', 'sra', 'mul', 'div', 'divu',
  'rem', 'remu', 'addi', 'load', 'store', 'loadb', 'storeb', 'jmp', 'bz', 'bnz', 'call', 'enter', 'ret',
  'iret', 'ei', 'di', 'trap', 'mfc', 'mtc',
] as const;
export type OpName = (typeof OP_NAMES)[number];

/** Operations every mapping needs; slt or sltu must be there too (the other is made from it) */
export const REQUIRED_OPS: readonly OpName[] = ['li', 'mov', 'add', 'sub', 'load', 'store', 'jmp', 'bz', 'call', 'ret'];

/** The placeholders each operation may use */
export const OP_FIELDS: Record<OpName, readonly string[]> = {
  li: ['d', 'imm'],
  la: ['d', 'label'],
  mov: ['d', 'a'],
  add: ['d', 'a', 'b'],
  sub: ['d', 'a', 'b'],
  and: ['d', 'a', 'b'],
  or: ['d', 'a', 'b'],
  xor: ['d', 'a', 'b'],
  not: ['d', 'a'],
  neg: ['d', 'a'],
  slt: ['d', 'a', 'b'],
  sltu: ['d', 'a', 'b'],
  shl: ['d', 'a', 'b'],
  shr: ['d', 'a', 'b'],
  sra: ['d', 'a', 'b'],
  mul: ['d', 'a', 'b'],
  div: ['d', 'a', 'b'],
  divu: ['d', 'a', 'b'],
  rem: ['d', 'a', 'b'],
  remu: ['d', 'a', 'b'],
  addi: ['d', 'a', 'imm'],
  load: ['d', 'a', 'imm'],
  store: ['b', 'a', 'imm'],
  loadb: ['d', 'a', 'imm'],
  storeb: ['b', 'a', 'imm'],
  jmp: ['label'],
  bz: ['a', 'label'],
  bnz: ['a', 'label'],
  call: ['label'],
  enter: [],
  ret: [],
  iret: [],
  ei: [],
  di: [],
  trap: [],
  mfc: ['d', 'imm'],
  mtc: ['imm', 'a'],
};

export interface OpTemplate {
  lines: string[];
  /** Immediates the template takes (inclusive); none = any */
  imm?: [number, number];
}

export interface CMapping {
  intBits: number;
  registers: { temps: string[]; ret: string; sp: string; fp: string; scratch: string };
  returnSlots: number;
  startup: string[];
  exit: string[];
  defines: Record<string, string>;
  ops: Partial<Record<OpName, OpTemplate>>;
  /** Extra lines around an interrupt handler's register saves; null: the mapping has no "interrupt" section */
  interrupt: { enter: string[]; leave: string[] } | null;
}

/** A problem in the mapping text: key "mapping.error.<key>" of the ownIsa namespace */
export interface MappingProblem {
  key: string;
  args?: Record<string, string | number>;
  /** 0-based line and column in the text, when known */
  line?: number;
  col?: number;
}

const MAX_TEMPLATE_LINES = 64;

/** Line and column of a character offset */
function lineCol(text: string, offset: number): { line: number; col: number } {
  const before = text.slice(0, offset).split('\n');
  return { line: before.length - 1, col: before[before.length - 1].length };
}

/** Line of the first `"name"` key in the text (to point problems at it) */
function keyLine(text: string, name: string): { line: number; col: number } | undefined {
  const i = text.indexOf(`"${name}"`);
  return i < 0 ? undefined : lineCol(text, i);
}

/** Reads JSON text, or the problem with its place */
export function readJson(text: string): { value: unknown } | { problem: MappingProblem } {
  try {
    return { value: JSON.parse(text) };
  } catch (e) {
    const msg = e instanceof Error ? e.message : String(e);
    const m = /position (\d+)/.exec(msg);
    const lc = m ? lineCol(text, Number(m[1])) : /line (\d+) column (\d+)/.exec(msg);
    const at = lc ? ('line' in lc ? lc : { line: Number(lc[1]) - 1, col: Number(lc[2]) - 1 }) : {};
    return { problem: { key: 'json', args: { detail: msg }, ...at } };
  }
}

const lines = (v: unknown): string[] | null => {
  if (typeof v === 'string') return v.split('\n');
  if (Array.isArray(v) && v.every((x) => typeof x === 'string')) return v.flatMap((x: string) => x.split('\n'));
  return null;
};

/** Reads and checks a mapping against the processor's ISA; problems list everything wrong */
export function parseMapping(text: string, model: IsaModel): { mapping: CMapping | null; problems: MappingProblem[] } {
  const problems: MappingProblem[] = [];
  const read = readJson(text);
  if ('problem' in read) return { mapping: null, problems: [read.problem] };
  const raw = read.value as Record<string, unknown>;
  const bad = (key: string, args: Record<string, string | number> = {}, near?: string) => problems.push({ key, args, ...(near ? keyLine(text, near) : {}) });
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) {
    bad('notObject');
    return { mapping: null, problems };
  }
  const intBits = raw.intBits;
  if (intBits !== 16 && intBits !== 32) bad('intBits', {}, 'intBits');
  else if (intBits < model.unitBits) bad('intUnit', { unit: model.unitBits }, 'intBits');

  const regs = (raw.registers ?? {}) as Record<string, unknown>;
  const reg = (role: string): string => {
    const v = regs[role];
    if (typeof v !== 'string' || !model.registerIndex.has(v.toLowerCase())) {
      bad('register', { role, name: typeof v === 'string' ? v : '' }, role);
      return '';
    }
    return v;
  };
  const temps = Array.isArray(regs.temps) ? (regs.temps as unknown[]).filter((x): x is string => typeof x === 'string') : [];
  if (temps.length < 3 || temps.length !== (regs.temps as unknown[] | undefined)?.length) bad('temps', {}, 'temps');
  for (const t of temps) if (!model.registerIndex.has(t.toLowerCase())) bad('register', { role: 'temps', name: t }, 'temps');
  const ret = reg('ret');
  const sp = reg('sp');
  const fp = reg('fp');
  const scratch = reg('scratch');
  const num = (n: string) => model.registerIndex.get(n.toLowerCase());
  const tempNums = new Set(temps.map(num));
  if (tempNums.size !== temps.length) bad('tempsTwice', {}, 'temps');
  const special: [string, string][] = [['sp', sp], ['fp', fp], ['scratch', scratch]];
  for (const [role, name] of special) if (name && tempNums.has(num(name))) bad('roleIsTemp', { role, name }, role);
  for (let i = 0; i < special.length; i++)
    for (let j = i + 1; j < special.length; j++)
      if (special[i][1] && special[j][1] && num(special[i][1]) === num(special[j][1])) bad('sameRegister', { a: special[i][0], b: special[j][0] }, special[j][0]);
  if (ret && [sp, fp, scratch].some((n) => n && num(n) === num(ret))) bad('retRegister', {}, 'ret');

  const returnSlots = raw.returnSlots ?? 1;
  if (!Number.isInteger(returnSlots) || (returnSlots as number) < 0 || (returnSlots as number) > 8) bad('returnSlots', {}, 'returnSlots');

  const startup = lines(raw.startup ?? []);
  const exit = lines(raw.exit ?? []);
  if (!startup) bad('lines', { name: 'startup' }, 'startup');
  if (!exit) bad('lines', { name: 'exit' }, 'exit');

  const defines: Record<string, string> = {};
  if (raw.defines !== undefined) {
    if (!raw.defines || typeof raw.defines !== 'object') bad('defines', {}, 'defines');
    else
      for (const [k, v] of Object.entries(raw.defines as Record<string, unknown>)) {
        if (!/^[A-Za-z_][A-Za-z0-9_]*$/.test(k) || (typeof v !== 'string' && typeof v !== 'number')) bad('defines', {}, k);
        else defines[k] = String(v);
      }
  }

  let interrupt: CMapping['interrupt'] = null;
  if (raw.interrupt !== undefined) {
    const iv = raw.interrupt as Record<string, unknown> | null;
    const enter = iv && typeof iv === 'object' && !Array.isArray(iv) ? lines(iv.enter ?? []) : null;
    const leave = iv && typeof iv === 'object' && !Array.isArray(iv) ? lines(iv.leave ?? []) : null;
    if (!enter || !leave || enter.length > MAX_TEMPLATE_LINES || leave.length > MAX_TEMPLATE_LINES) bad('interrupt', {}, 'interrupt');
    else {
      const clean = (ls: string[]) => ls.map((l) => l.trim()).filter((l) => l !== '');
      interrupt = { enter: clean(enter), leave: clean(leave) };
      for (const l of [...interrupt.enter, ...interrupt.leave])
        for (const m of l.matchAll(/\{([A-Za-z]+)\}/g)) if (m[1] !== 'uid') bad('placeholder', { name: 'interrupt', field: `{${m[1]}}`, fields: '—' }, 'interrupt');
    }
  }

  const ops: CMapping['ops'] = {};
  const rawOps = raw.ops;
  if (!rawOps || typeof rawOps !== 'object' || Array.isArray(rawOps)) bad('ops', {}, 'ops');
  else {
    for (const [name, v] of Object.entries(rawOps as Record<string, unknown>)) {
      if (!(OP_NAMES as readonly string[]).includes(name)) {
        bad('unknownOp', { name }, name);
        continue;
      }
      const op = name as OpName;
      const obj = v && typeof v === 'object' && !Array.isArray(v) ? (v as Record<string, unknown>) : null;
      const ls = lines(obj ? obj.asm : v);
      if (!ls || ls.length > MAX_TEMPLATE_LINES) {
        bad('template', { name }, name);
        continue;
      }
      const t: OpTemplate = { lines: ls.map((l) => l.trim()).filter((l) => l !== '') };
      if (obj && obj.imm !== undefined) {
        const r = obj.imm;
        if (!Array.isArray(r) || r.length !== 2 || !r.every(Number.isInteger) || r[0] > r[1] || !OP_FIELDS[op].includes('imm')) bad('immRange', { name }, name);
        else t.imm = [r[0], r[1]];
      }
      for (const l of t.lines)
        for (const m of l.matchAll(/\{([A-Za-z]+)\}/g))
          if (m[1] !== 'uid' && !OP_FIELDS[op].includes(m[1])) bad('placeholder', { name, field: `{${m[1]}}`, fields: OP_FIELDS[op].map((f) => `{${f}}`).join(' ') || '—' }, name);
      ops[op] = t;
    }
    for (const op of REQUIRED_OPS) if (!ops[op]) bad('missingOp', { name: op }, 'ops');
    if (!ops.slt && !ops.sltu) bad('missingOp', { name: 'slt / sltu' }, 'ops');
  }
  if (problems.length) return { mapping: null, problems };
  return {
    mapping: { intBits: intBits as number, registers: { temps, ret, sp, fp, scratch }, returnSlots: returnSlots as number, startup: startup!, exit: exit!, defines, ops, interrupt },
    problems,
  };
}

/** A template with its placeholders filled */
export function fillTemplate(t: OpTemplate, fields: Record<string, string | number>, uid: number): string[] {
  return t.lines.map((l) => l.replace(/\{([A-Za-z]+)\}/g, (_, f: string) => (f === 'uid' ? String(uid) : String(fields[f] ?? ''))));
}
