// Table-driven encoder, decoder and disassembler of a compiled ISA description (v2.0 C-1). Nothing here knows a
// particular instruction set: RV32I (src/isa/rv32i.json) and the user's own sets (step B) run through the same code.
import { evalExpr } from './expr';
import { extractField, modelEnv, placeField, type FieldInfo, type Form, type InstructionModel, type IsaModel, type OperandType, type PseudoModel } from './model';

/** i18n namespace of the ISA texts (assembler errors) */
export const ISA_NAMESPACE = 'isa';

export interface IsaError {
  key: string;
  args?: Record<string, string | number>;
  /** 0-based operand the error is about */
  operand?: number;
}

/** A resolved operand: a register number, a value, or offset(base) */
export type OperandValue = { reg: number } | { imm: number } | { mem: number; base: number };

const mask = (bits: number) => (bits >= 32 ? 0xffffffff : (1 << bits) - 1) >>> 0;
const signExtend = (v: number, bits: number) => (bits >= 32 ? v | 0 : ((v << (32 - bits)) >> (32 - bits)));

/** Range of values an operand type takes in a field: [min, max] */
export function operandRange(type: OperandType, f: FieldInfo): [number, number] {
  if (type.kind === 'simm' || type.kind === 'pcrel') return [-(2 ** (f.width - 1)), 2 ** (f.width - 1) - 1];
  if (type.kind === 'name') return [0, Math.min(type.set.count, 2 ** f.width) - 1];
  return [0, 2 ** f.width - 1];
}

/**
 * Field value of an operand, or an error. A pc-relative operand is the target address; `address` is the
 * instruction's own.
 */
function fieldValue(type: OperandType, f: FieldInfo, value: number, address: number, operand: number): number | IsaError {
  if (type.kind === 'pcrel') {
    const [min, max] = operandRange(type, f);
    if (!Number.isFinite(value) || value < -0x80000000 || value > 0xffffffff) return { key: 'asm.targetRange', args: { min, max }, operand };
    const off = (Math.trunc(value) - address) | 0;
    if (off < min || off > max) return { key: 'asm.targetRange', args: { min, max }, operand };
    if ((off & ~f.covered & mask(f.width)) !== 0) return { key: 'asm.targetAlign', args: { n: alignment(f) }, operand };
    return off;
  }
  const [min, max] = operandRange(type, f);
  if (!Number.isFinite(value) || !Number.isInteger(value) || value < min || value > max) return { key: 'asm.range', args: { min, max }, operand };
  if ((value & ~f.covered & mask(f.width)) !== 0) return { key: 'asm.align', args: { n: alignment(f) }, operand };
  return value;
}

/** 2^(lowest bit a segment holds): the step of the field's values */
function alignment(f: FieldInfo): number {
  let n = 0;
  while (n < 32 && ((f.covered >>> n) & 1) === 0) n++;
  return 2 ** n;
}

/** Encodes a base instruction from operand values in the order of `form`; registers are numbers already */
export function encodeInstruction(model: IsaModel, inst: InstructionModel, form: Form, ops: OperandValue[], address: number): { word: number } | { error: IsaError } {
  let word = inst.fixedBits;
  const put = (field: string, v: number) => {
    word |= placeField(inst.format.fields.get(field)!, v);
  };
  for (let k = 0; k < form.tokens.length; k++) {
    const t = form.tokens[k];
    const o = ops[k];
    if (t.kind === 'reg') {
      const r = (o as { reg: number }).reg;
      if (!(r >= 0 && r < model.registerCount)) return { error: { key: 'asm.register', operand: k } };
      const f = inst.format.fields.get(t.name)!;
      if (r > mask(f.width)) return { error: { key: 'asm.register', operand: k } };
      put(t.name, r);
      continue;
    }
    const value = t.kind === 'imm' ? (o as { imm: number }).imm : (o as { mem: number }).mem;
    const f = inst.format.fields.get(t.name)!;
    const v = fieldValue(inst.types.get(t.name)!, f, value, address, k);
    if (typeof v !== 'number') return { error: v };
    put(t.name, v & mask(f.width));
    if (t.kind === 'mem') {
      const r = (o as { base: number }).base;
      const bf = inst.format.fields.get(t.base)!;
      if (!(r >= 0 && r < model.registerCount) || r > mask(bf.width)) return { error: { key: 'asm.register', operand: k } };
      put(t.base, r);
    }
  }
  return { word: word >>> 0 };
}

export interface DecodedWord {
  inst: InstructionModel;
  /** Operand values by field: register numbers, sign-extended signed and pc-relative values, raw unsigned ones */
  values: Map<string, number>;
  /** A reserved field is not 0 (the word decodes, but no assembly line gives it back) */
  reserved: boolean;
}

/** The first instruction (in file order) whose fixed fields match the word, or null */
export function decodeWord(model: IsaModel, word: number): DecodedWord | null {
  const w = word >>> 0;
  for (const inst of model.instructions) {
    if (((w & inst.fixedMask) >>> 0) !== inst.fixedBits) continue;
    const values = new Map<string, number>();
    for (const [name, type] of inst.types) {
      const f = inst.format.fields.get(name)!;
      const raw = extractField(f, w);
      values.set(name, type.kind === 'simm' || type.kind === 'pcrel' ? signExtend(raw, f.width) : raw);
    }
    return { inst, values, reserved: ((w & inst.reservedMask) >>> 0) !== 0 };
  }
  return null;
}

/** Text of one operand value */
export function formatOperand(model: IsaModel, type: OperandType, v: number, pc: number): string {
  switch (type.kind) {
    case 'reg':
      return model.registerNames[v] ?? `?${v}`;
    case 'hex':
      return '0x' + (v >>> 0).toString(16);
    case 'name':
      return type.set.display[v] ?? String(v);
    case 'pcrel':
      return '0x' + ((pc + v) >>> 0).toString(16).padStart(model.wordUnits === 1 ? Math.max(4, model.wordBits / 4) : 8, '0');
    case 'set': {
      const n = type.letters.length;
      let s = '';
      for (let i = 0; i < n; i++) if ((v >>> (n - 1 - i)) & 1) s += type.letters[i];
      return s || '0';
    }
    default:
      return String(v);
  }
}

function line(model: IsaModel, mnemonic: string, operands: string): string {
  return operands ? `${mnemonic.padEnd(model.mnemonicPad)} ${operands}` : mnemonic;
}

function formatForm(model: IsaModel, form: Form, types: Map<string, OperandType>, values: Map<string, number>, pc: number): string {
  return form.tokens
    .map((t) => {
      const text = formatOperand(model, types.get(t.name)!, values.get(t.name)!, pc);
      return t.kind === 'mem' ? `${text}(${formatOperand(model, { kind: 'reg' }, values.get(t.base)!, pc)})` : text;
    })
    .join(', ');
}

/** Values of an alias pseudo's operands when it stands for the decoded word, or null */
function aliasValues(model: IsaModel, p: PseudoModel, d: DecodedWord): Map<string, number> | null {
  const v0 = p.variants[0];
  const e = v0.expand[0];
  if (e.inst !== d.inst) return null;
  const bound = new Map<string, number>();
  const bind = (name: string, v: number) => {
    if (bound.has(name) && bound.get(name) !== v) return false;
    bound.set(name, v);
    return true;
  };
  const env = modelEnv(model, () => undefined);
  for (let k = 0; k < e.form.tokens.length; k++) {
    const t = e.form.tokens[k];
    const a = e.args[k];
    const got = d.values.get(t.name)!;
    if (a.kind === 'reg') {
      if (typeof a.reg === 'number' ? a.reg !== got : !bind(a.reg, got)) return null;
      continue;
    }
    if (a.expr.k === 'name') {
      if (!bind(a.expr.name, got)) return null;
    } else if (evalExpr(a.expr, env) !== got) return null;
    if (a.kind === 'mem') {
      const base = d.values.get((t as { base: string }).base)!;
      if (typeof a.base === 'number' ? a.base !== base : !bind(a.base, base)) return null;
    }
  }
  if (v0.when && evalExpr(v0.when, modelEnv(model, (n) => bound.get(n))) === 0) return null;
  return bound;
}

/** Disassembly of one word at `pc` (aliases first, in file order), or null when no instruction matches */
export function disassemble(model: IsaModel, word: number, pc: number): string | null {
  const d = decodeWord(model, word);
  if (!d) return null;
  const hexDigits = model.wordBits / 4;
  if (d.reserved) return `.word 0x${(word >>> 0).toString(16).padStart(hexDigits, '0')}`;
  for (const p of model.pseudos) {
    if (!p.alias) continue;
    const vals = aliasValues(model, p, d);
    if (vals) return line(model, p.name, formatForm(model, p.form, p.types, vals, pc));
  }
  return line(model, d.inst.name, formatForm(model, d.inst.forms[0], d.inst.types, d.values, pc));
}
