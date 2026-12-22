// ISA description files (v2.0 C-1): an instruction set written as data (src/isa/rv32i.json is the RV32I one) and
// compiled here into the model the table-driven encoder, decoder, disassembler and assembler share. Step C ships the
// RV32I file; step B lets the user write one for their own processor and reuses all of this unchanged.
//
// File shape (IsaFile below):
// - formats: bit layouts from the most significant bit down, e.g. "imm[12] imm[10:5] rs2:5 rs1:5 funct3:3 imm[4:1]
//   imm[11] opcode:7" (the RISC-V manual's notation; "name:w" is name[w-1:0]). Bits of a field that no segment
//   holds must be 0 (the B/J offsets are even).
// - operands: the kind of each field when it is an operand (reg, simm, uimm, hex, pcrel, set:letters), file-wide,
//   per format or per instruction.
// - instructions: name, format, fixed field values, syntax (one or more forms, e.g. "rd, imm(rs1)"), and fields the
//   decoder ignores. A field that is neither fixed, an operand nor ignored is reserved: any value decodes, but the
//   disassembler shows the word as ".word" because no assembly line gives it back.
// - pseudo: assembler-only forms expanded into base instructions, with conditional variants ("when") and, when
//   "alias" is set, also shown by the disassembler for the base instruction they expand to.
import { evalExpr, exprCalls, exprNames, parseExpr, parseNumber, ExprError, type Expr, type ExprEnv } from './expr';

// ---------- the file

export interface IsaFile {
  name: string;
  /** Instruction width in bits (8..32, a multiple of 8) */
  wordBits: number;
  endian?: 'little' | 'big';
  /**
   * What one address step is: 'byte' (default; a word takes wordBits / 8 addresses) or 'word' (memory of whole
   * words: each instruction takes one address, so pc-relative offsets and labels count words)
   */
  addressUnit?: 'byte' | 'word';
  registers: {
    count: number;
    /** Display name of each register, in number order (the disassembler shows these) */
    names?: string[];
    /** Numbered names "<prefix>0".."<prefix>n-1" the assembler also accepts, e.g. "x" */
    numberedPrefix?: string;
    /** Extra names, e.g. { "fp": 8 } */
    aliases?: Record<string, number>;
  };
  operands?: Record<string, string>;
  formats: Record<string, { layout: string; operands?: Record<string, string> }>;
  /** Relocation functions usable as %name(x) in assembly and in expansions, as expressions of x */
  functions?: Record<string, string>;
  instructions: IsaFileInstruction[];
  pseudo?: IsaFilePseudo[];
  /** Disassembly style: the mnemonic is padded to this width before the operands (objdump: 7) */
  mnemonicPad?: number;
}

export interface IsaFileInstruction {
  name: string;
  format: string;
  fixed?: Record<string, number | string>;
  syntax: string | string[];
  operands?: Record<string, string>;
  ignore?: string[];
}

export interface IsaFilePseudo {
  name: string;
  syntax: string;
  /** Types of the pseudo's own operands; an operand passed unchanged to a base operand takes that one's type */
  operands?: Record<string, string>;
  /** One expansion, or variants tried in order (the first whose "when" holds) */
  expand?: string[];
  variants?: { when?: string; expand: string[] }[];
  alias?: boolean;
}

// ---------- the model

export type OperandType =
  | { kind: 'reg' }
  /** signed, shown in decimal */
  | { kind: 'simm' }
  /** unsigned, shown in decimal */
  | { kind: 'uimm' }
  /** unsigned, shown in hex */
  | { kind: 'hex' }
  /** pc-relative offset; written and shown as the target address */
  | { kind: 'pcrel' }
  /** bit set written with letters, most significant first ("iorw"), or a number */
  | { kind: 'set'; letters: string }
  /** any 32-bit value, signed or unsigned (pseudo operands only); used as int32 */
  | { kind: 'imm32' };

export interface Segment {
  field: string;
  /** Field bits hi..lo */
  hi: number;
  lo: number;
  /** Word bit of the segment's lowest bit */
  at: number;
}

export interface FieldInfo {
  name: string;
  /** 1 + the highest field bit a segment holds */
  width: number;
  /** Field bits held by some segment (bit i = field bit i) */
  covered: number;
  segments: Segment[];
}

export interface FormatModel {
  name: string;
  fields: Map<string, FieldInfo>;
}

export type FormToken =
  | { kind: 'reg'; name: string }
  | { kind: 'imm'; name: string }
  | { kind: 'mem'; name: string; base: string };

export interface Form {
  text: string;
  tokens: FormToken[];
  /** "r" / "i" / "m" per operand, e.g. "rm" for "rd, imm(rs1)" */
  shape: string;
}

export interface InstructionModel {
  name: string;
  format: FormatModel;
  /** Word bits the fixed fields set, and their values */
  fixedMask: number;
  fixedBits: number;
  /** Fixed field values by field */
  fixed: Map<string, number>;
  forms: Form[];
  /** Operand fields and their types */
  types: Map<string, OperandType>;
  /** Word bits of reserved fields (see the header) */
  reservedMask: number;
}

export type ExpArg =
  | { kind: 'reg'; reg: number | string }
  | { kind: 'imm'; expr: Expr }
  | { kind: 'mem'; expr: Expr; base: number | string };

export interface Expansion {
  inst: InstructionModel;
  form: Form;
  args: ExpArg[];
}

export interface PseudoVariant {
  when?: Expr;
  expand: Expansion[];
  /** Bytes the variant takes */
  size: number;
}

export interface PseudoModel {
  name: string;
  form: Form;
  types: Map<string, OperandType>;
  variants: PseudoVariant[];
  alias: boolean;
}

export interface IsaModel {
  name: string;
  wordBits: number;
  wordBytes: number;
  /** Addresses one instruction word takes: wordBytes, or 1 for a word-addressed set */
  wordUnits: number;
  /** Bits of one address step: 8, or wordBits for a word-addressed set */
  unitBits: number;
  littleEndian: boolean;
  registerCount: number;
  /** Display names by number */
  registerNames: string[];
  /** Every accepted name (lower case) to its number */
  registerIndex: Map<string, number>;
  functions: Map<string, Expr>;
  /** In file order: the decoder takes the first match */
  instructions: InstructionModel[];
  pseudos: PseudoModel[];
  mnemonicPad: number;
}

/** A problem in an ISA file; `where` names the entry ("instructions[3] (add)") */
export class IsaFileError extends Error {
  readonly where: string;
  constructor(where: string, detail: string) {
    super(`${where}: ${detail}`);
    this.where = where;
  }
}

const mask = (bits: number) => (bits >= 32 ? 0xffffffff : (1 << bits) - 1) >>> 0;

function parseType(text: string, where: string): OperandType {
  if (text === 'reg' || text === 'simm' || text === 'uimm' || text === 'hex' || text === 'pcrel' || text === 'imm32') return { kind: text };
  const m = /^set:([a-z]+)$/.exec(text);
  if (m) return { kind: 'set', letters: m[1] };
  throw new IsaFileError(where, `unknown operand type "${text}"`);
}

function parseLayout(name: string, layout: string, wordBits: number): FormatModel {
  const where = `formats.${name}`;
  const parts = layout.trim().split(/\s+/);
  const segs: { field: string; hi: number; lo: number }[] = [];
  for (const p of parts) {
    let m = /^([A-Za-z_][A-Za-z0-9_]*):([0-9]+)$/.exec(p);
    if (m) {
      const w = Number(m[2]);
      if (w < 1) throw new IsaFileError(where, `"${p}" has no bits`);
      segs.push({ field: m[1], hi: w - 1, lo: 0 });
      continue;
    }
    m = /^([A-Za-z_][A-Za-z0-9_]*)\[([0-9]+)(?::([0-9]+))?\]$/.exec(p);
    if (m) {
      const hi = Number(m[2]);
      const lo = m[3] === undefined ? hi : Number(m[3]);
      if (lo > hi) throw new IsaFileError(where, `"${p}": the high bit comes first`);
      segs.push({ field: m[1], hi, lo });
      continue;
    }
    throw new IsaFileError(where, `cannot read "${p}" (write name:width or name[hi:lo])`);
  }
  const total = segs.reduce((n, s) => n + s.hi - s.lo + 1, 0);
  if (total !== wordBits) throw new IsaFileError(where, `the layout has ${total} bits, the word ${wordBits}`);
  const fields = new Map<string, FieldInfo>();
  let at = wordBits;
  for (const s of segs) {
    at -= s.hi - s.lo + 1;
    const f = fields.get(s.field) ?? { name: s.field, width: 0, covered: 0, segments: [] };
    const bits = (mask(s.hi - s.lo + 1) << s.lo) >>> 0;
    if ((f.covered & bits) !== 0) throw new IsaFileError(where, `bits of "${s.field}" appear twice`);
    if (s.hi >= 32) throw new IsaFileError(where, `"${s.field}" is wider than 32 bits`);
    f.covered = (f.covered | bits) >>> 0;
    f.width = Math.max(f.width, s.hi + 1);
    f.segments.push({ ...s, at });
    fields.set(s.field, f);
  }
  return { name, fields };
}

/** Word bits of a field value (bits no segment holds are dropped) */
export function placeField(f: FieldInfo, value: number): number {
  let w = 0;
  for (const s of f.segments) w |= ((value >>> s.lo) & mask(s.hi - s.lo + 1)) << s.at;
  return w >>> 0;
}

/** Raw (unsigned) field value of a word */
export function extractField(f: FieldInfo, word: number): number {
  let v = 0;
  for (const s of f.segments) v |= ((word >>> s.at) & mask(s.hi - s.lo + 1)) << s.lo;
  return v >>> 0;
}

/** Word bits a field occupies */
export function fieldMask(f: FieldInfo): number {
  return placeField(f, 0xffffffff);
}

function parseForm(text: string, where: string, isRegister: (name: string) => boolean): Form {
  const t = text.trim();
  const tokens: FormToken[] = [];
  if (t !== '') {
    for (const raw of t.split(',')) {
      const p = raw.trim();
      let m = /^([A-Za-z_][A-Za-z0-9_]*)\(([A-Za-z_][A-Za-z0-9_]*)\)$/.exec(p);
      if (m) {
        tokens.push({ kind: 'mem', name: m[1], base: m[2] });
        continue;
      }
      m = /^[A-Za-z_][A-Za-z0-9_]*$/.exec(p);
      if (!m) throw new IsaFileError(where, `cannot read operand "${p}" of "${text}"`);
      tokens.push({ kind: isRegister(p) ? 'reg' : 'imm', name: p });
    }
  }
  return { text: t, tokens, shape: tokens.map((k) => (k.kind === 'reg' ? 'r' : k.kind === 'imm' ? 'i' : 'm')).join('') };
}

/** Splits an expansion line "addi rd, rd, %lo(imm)" into the mnemonic and its operand texts (commas at depth 0) */
function splitLine(line: string): { name: string; args: string[] } {
  const t = line.trim();
  const sp = t.search(/\s/);
  const name = sp < 0 ? t : t.slice(0, sp);
  const rest = sp < 0 ? '' : t.slice(sp).trim();
  const args: string[] = [];
  let depth = 0;
  let cur = '';
  for (const ch of rest) {
    if (ch === '(') depth++;
    if (ch === ')') depth--;
    if (ch === ',' && depth === 0) {
      args.push(cur.trim());
      cur = '';
    } else cur += ch;
  }
  if (cur.trim() !== '' || args.length) args.push(cur.trim());
  return { name: name.toLowerCase(), args };
}

export function compileIsa(file: IsaFile): IsaModel {
  if (!file || typeof file !== 'object') throw new IsaFileError('file', 'not an object');
  const wordBits = file.wordBits;
  if (!Number.isInteger(wordBits) || wordBits < 8 || wordBits > 32 || wordBits % 8 !== 0) {
    throw new IsaFileError('wordBits', 'must be 8, 16, 24 or 32');
  }
  if (file.addressUnit !== undefined && file.addressUnit !== 'byte' && file.addressUnit !== 'word') {
    throw new IsaFileError('addressUnit', 'must be "byte" or "word"');
  }
  const wordUnits = file.addressUnit === 'word' ? 1 : wordBits / 8;
  // registers
  const r = file.registers;
  if (!r || !Number.isInteger(r.count) || r.count < 1 || r.count > 1024) throw new IsaFileError('registers.count', 'must be 1..1024');
  const prefix = r.numberedPrefix ?? '';
  const registerNames = Array.from({ length: r.count }, (_, i) => r.names?.[i] ?? `${prefix || 'r'}${i}`);
  const registerIndex = new Map<string, number>();
  const addReg = (name: string, n: number) => {
    const k = name.toLowerCase();
    if (registerIndex.has(k) && registerIndex.get(k) !== n) throw new IsaFileError('registers', `"${name}" names two registers`);
    registerIndex.set(k, n);
  };
  if (prefix) for (let i = 0; i < r.count; i++) addReg(`${prefix}${i}`, i);
  registerNames.forEach((n, i) => addReg(n, i));
  for (const [n, i] of Object.entries(r.aliases ?? {})) {
    if (!Number.isInteger(i) || i < 0 || i >= r.count) throw new IsaFileError(`registers.aliases.${n}`, 'no such register');
    addReg(n, i);
  }
  const isRegister = (n: string) => registerIndex.has(n.toLowerCase());

  // functions
  const functions = new Map<string, Expr>();
  for (const [n, text] of Object.entries(file.functions ?? {})) {
    try {
      const e = parseExpr(text);
      const names = [...exprNames(e)].filter((x) => x !== 'x');
      if (names.length) throw new IsaFileError(`functions.${n}`, `uses "${names[0]}" (only x is known)`);
      functions.set(n.toLowerCase(), e);
    } catch (err) {
      if (err instanceof ExprError) throw new IsaFileError(`functions.${n}`, err.message);
      throw err;
    }
  }

  // formats and operand types
  const globalTypes = new Map<string, OperandType>();
  for (const [n, t] of Object.entries(file.operands ?? {})) globalTypes.set(n, parseType(t, `operands.${n}`));
  const formats = new Map<string, { model: FormatModel; types: Map<string, OperandType> }>();
  for (const [n, f] of Object.entries(file.formats ?? {})) {
    const model = parseLayout(n, f.layout, wordBits);
    const types = new Map(globalTypes);
    for (const [k, t] of Object.entries(f.operands ?? {})) types.set(k, parseType(t, `formats.${n}.operands.${k}`));
    formats.set(n, { model, types });
  }

  // instructions
  const instructions: InstructionModel[] = [];
  const byName = new Map<string, InstructionModel>();
  (file.instructions ?? []).forEach((ins, idx) => {
    const where = `instructions[${idx}] (${ins.name})`;
    const name = String(ins.name ?? '').toLowerCase();
    if (!/^[a-z_][a-z0-9_.]*$/.test(name)) throw new IsaFileError(where, 'invalid name');
    if (byName.has(name)) throw new IsaFileError(where, 'the name appears twice (give extra syntax forms instead)');
    const fmt = formats.get(ins.format);
    if (!fmt) throw new IsaFileError(where, `unknown format "${ins.format}"`);
    const types = new Map(fmt.types);
    for (const [k, t] of Object.entries(ins.operands ?? {})) types.set(k, parseType(t, `${where}.operands.${k}`));
    const fixed = new Map<string, number>();
    let fixedMask = 0;
    let fixedBits = 0;
    for (const [k, v] of Object.entries(ins.fixed ?? {})) {
      const f = fmt.model.fields.get(k);
      if (!f) throw new IsaFileError(where, `the format has no field "${k}"`);
      const n = typeof v === 'number' ? v : parseNumber(v);
      if (n === undefined || !Number.isInteger(n)) throw new IsaFileError(where, `"${k}": cannot read the value ${JSON.stringify(v)}`);
      if (n < 0 || n > mask(f.width) || ((n >>> 0) & ~f.covered) !== 0) throw new IsaFileError(where, `"${k}": ${n} does not fit the field`);
      fixed.set(k, n >>> 0);
      fixedMask |= fieldMask(f);
      fixedBits |= placeField(f, n);
    }
    const forms = (Array.isArray(ins.syntax) ? ins.syntax : [ins.syntax ?? '']).map((s) => parseForm(s, where, () => false));
    const operandFields = new Set<string>();
    const resolved: Form[] = forms.map((form) => {
      const tokens: FormToken[] = form.tokens.map((t) => {
        const names = t.kind === 'mem' ? [t.name, t.base] : [t.name];
        for (const n of names) {
          if (!fmt.model.fields.has(n)) throw new IsaFileError(where, `"${form.text}": the format has no field "${n}"`);
          if (fixed.has(n)) throw new IsaFileError(where, `"${n}" is both fixed and an operand`);
          if (!types.has(n)) throw new IsaFileError(where, `"${n}" has no operand type`);
          operandFields.add(n);
        }
        if (t.kind === 'mem') {
          if (types.get(t.base)!.kind !== 'reg') throw new IsaFileError(where, `"${t.base}" in "${form.text}" must be a register`);
          if (types.get(t.name)!.kind === 'reg') throw new IsaFileError(where, `"${t.name}" in "${form.text}" must be a value`);
          return t;
        }
        return { kind: types.get(t.name)!.kind === 'reg' ? 'reg' : 'imm', name: t.name };
      });
      return { text: form.text, tokens, shape: tokens.map((k) => (k.kind === 'reg' ? 'r' : k.kind === 'imm' ? 'i' : 'm')).join('') };
    });
    const first = [...operandFields].sort().join(',');
    for (const f of resolved) {
      const used = new Set(f.tokens.flatMap((t) => (t.kind === 'mem' ? [t.name, t.base] : [t.name])));
      if ([...used].sort().join(',') !== first) throw new IsaFileError(where, `the forms "${resolved[0].text}" and "${f.text}" use different fields`);
      if (used.size !== f.tokens.reduce((n, t) => n + (t.kind === 'mem' ? 2 : 1), 0)) throw new IsaFileError(where, `"${f.text}" names a field twice`);
    }
    const ignored = new Set(ins.ignore ?? []);
    let reservedMask = 0;
    for (const f of fmt.model.fields.values()) {
      if (ignored.has(f.name) && !fmt.model.fields.has(f.name)) throw new IsaFileError(where, `ignore: no field "${f.name}"`);
      if (!fixed.has(f.name) && !operandFields.has(f.name) && !ignored.has(f.name)) reservedMask |= fieldMask(f);
    }
    for (const n of ignored) if (!fmt.model.fields.has(n)) throw new IsaFileError(where, `ignore: no field "${n}"`);
    const m: InstructionModel = {
      name,
      format: fmt.model,
      fixedMask: fixedMask >>> 0,
      fixedBits: fixedBits >>> 0,
      fixed,
      forms: resolved,
      types: new Map([...types].filter(([k]) => operandFields.has(k))),
      reservedMask: reservedMask >>> 0,
    };
    instructions.push(m);
    byName.set(name, m);
  });

  // pseudo-instructions
  const pseudos: PseudoModel[] = [];
  (file.pseudo ?? []).forEach((p, idx) => {
    const where = `pseudo[${idx}] (${p.name})`;
    const name = String(p.name ?? '').toLowerCase();
    if (!/^[a-z_][a-z0-9_.]*$/.test(name)) throw new IsaFileError(where, 'invalid name');
    const form0 = parseForm(p.syntax ?? '', where, isRegister);
    const rawVariants = p.variants ?? (p.expand ? [{ expand: p.expand }] : []);
    if (!rawVariants.length) throw new IsaFileError(where, 'needs "expand" or "variants"');
    const declared = new Map<string, OperandType>();
    for (const [k, t] of Object.entries(p.operands ?? {})) declared.set(k, parseType(t, `${where}.operands.${k}`));
    const own = new Set(form0.tokens.flatMap((t) => (t.kind === 'mem' ? [t.name, t.base] : [t.name])));
    const inferred = new Map<string, OperandType>(declared);
    /** A register in an expansion: one of the pseudo's names, or a register name of the file */
    const regName = (text: string): number | string | null => {
      if (own.has(text)) return text;
      const n = registerIndex.get(text.toLowerCase());
      return n === undefined ? null : n;
    };
    const parse = (text: string, w: string): Expr => {
      try {
        const e = parseExpr(text);
        for (const n of exprNames(e)) if (n !== 'pc' && !own.has(n)) throw new IsaFileError(w, `"${text}" uses unknown name "${n}"`);
        for (const c of exprCalls(e)) if (!functions.has(c)) throw new IsaFileError(w, `"${text}" calls unknown function "%${c}"`);
        return e;
      } catch (err) {
        if (err instanceof ExprError) throw new IsaFileError(w, err.message);
        throw err;
      }
    };
    const variants: PseudoVariant[] = rawVariants.map((v, vi) => {
      const w = `${where}.variants[${vi}]`;
      const expand: Expansion[] = (v.expand ?? []).map((line) => {
        const { name: iname, args: texts } = splitLine(line);
        const inst = byName.get(iname);
        if (!inst) throw new IsaFileError(w, `"${line}": no base instruction "${iname}"`);
        // an operand that is one of the pseudo's own names is a register or a value depending on where it goes
        const pre = texts.map((a): ExpArg | { kind: 'own'; name: string } => {
          const mm = /^(.*)\(\s*([A-Za-z_][A-Za-z0-9_]*)\s*\)$/.exec(a);
          if (mm && regName(mm[2]) !== null && mm[1].trim() !== '' && !/^%[A-Za-z_]+$/.test(mm[1].trim())) {
            return { kind: 'mem', expr: parse(mm[1], w), base: regName(mm[2])! };
          }
          if (/^[A-Za-z_][A-Za-z0-9_]*$/.test(a)) {
            if (own.has(a)) {
              const d = declared.get(a);
              if (d) return d.kind === 'reg' ? { kind: 'reg', reg: a } : { kind: 'imm', expr: { k: 'name', name: a } };
              return { kind: 'own', name: a };
            }
            const n = registerIndex.get(a.toLowerCase());
            if (n !== undefined) return { kind: 'reg', reg: n };
          }
          return { kind: 'imm', expr: parse(a, w) };
        });
        const form = inst.forms.find(
          (f) => f.tokens.length === pre.length && f.tokens.every((t, k) => (pre[k].kind === 'own' ? t.kind !== 'mem' : pre[k].kind === t.kind)),
        );
        if (!form) throw new IsaFileError(w, `"${line}" matches no syntax of ${inst.name} (${inst.forms.map((f) => f.text).join(' | ')})`);
        const args: ExpArg[] = pre.map((a, k) => {
          if (a.kind !== 'own') return a;
          return form.tokens[k].kind === 'reg' ? { kind: 'reg', reg: a.name } : { kind: 'imm', expr: { k: 'name', name: a.name } };
        });
        // operand types of plain names come from the base operand they fill
        form.tokens.forEach((t, k) => {
          const a = args[k];
          const set = (n: string, ty: OperandType) => {
            if (!inferred.has(n)) inferred.set(n, ty);
          };
          if (t.kind === 'reg' && a.kind === 'reg' && typeof a.reg === 'string') set(a.reg, { kind: 'reg' });
          if (t.kind === 'imm' && a.kind === 'imm' && a.expr.k === 'name') set(a.expr.name, inst.types.get(t.name)!);
          if (t.kind === 'mem' && a.kind === 'mem') {
            if (a.expr.k === 'name') set(a.expr.name, inst.types.get(t.name)!);
            if (typeof a.base === 'string') set(a.base, { kind: 'reg' });
          }
        });
        return { inst, form, args };
      });
      if (!expand.length) throw new IsaFileError(w, 'expands to nothing');
      const when = v.when === undefined ? undefined : parse(v.when, w);
      return { when, expand, size: expand.length * (wordBits / 8) };
    });
    for (const n of own) if (!inferred.has(n)) throw new IsaFileError(where, `the type of "${n}" is not known (give it in "operands")`);
    const tokens: FormToken[] = form0.tokens.map((t) => {
      const ty = inferred.get(t.name)!;
      if (t.kind === 'mem') return t;
      return { kind: ty.kind === 'reg' ? 'reg' : 'imm', name: t.name };
    });
    const form: Form = { text: form0.text, tokens, shape: tokens.map((k) => (k.kind === 'reg' ? 'r' : k.kind === 'imm' ? 'i' : 'm')).join('') };
    const alias = p.alias === true;
    if (alias) {
      const v0 = variants[0];
      if (v0.expand.length !== 1) throw new IsaFileError(where, 'an alias must expand to one instruction');
      for (const a of v0.expand[0].args) {
        const e = a.kind === 'reg' ? null : a.expr;
        if (e && e.k !== 'name' && exprNames(e).size) throw new IsaFileError(where, 'an alias may pass names or constants only');
      }
    }
    pseudos.push({ name, form, types: inferred, variants, alias });
  });

  // every form of one mnemonic must take the same bytes, unless it is a single pseudo with conditional variants
  const names = new Set([...instructions.map((i) => i.name), ...pseudos.map((p) => p.name)]);
  for (const n of names) {
    const sizes = new Set<number>();
    if (byName.has(n)) sizes.add(wordBits / 8);
    const ps = pseudos.filter((p) => p.name === n);
    for (const p of ps) for (const v of p.variants) sizes.add(v.size);
    if (sizes.size > 1 && (byName.has(n) || ps.length > 1)) throw new IsaFileError(`pseudo (${n})`, 'forms of different sizes need their own mnemonic');
  }

  return {
    name: String(file.name ?? 'ISA'),
    wordBits,
    wordBytes: wordBits / 8,
    wordUnits,
    unitBits: file.addressUnit === 'word' ? wordBits : 8,
    littleEndian: (file.endian ?? 'little') === 'little',
    registerCount: r.count,
    registerNames,
    registerIndex,
    functions,
    instructions,
    pseudos,
    mnemonicPad: file.mnemonicPad ?? 7,
  };
}

/** Expression environment of a model: names from `names`, functions from the file */
export function modelEnv(model: IsaModel, names: (n: string) => number | undefined): ExprEnv {
  const env: ExprEnv = {
    name: names,
    call(fn, arg) {
      const e = model.functions.get(fn.toLowerCase());
      return e === undefined ? undefined : evalExpr(e, { name: (n) => (n === 'x' ? arg : undefined), call: env.call });
    },
  };
  return env;
}
