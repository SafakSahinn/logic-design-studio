// The syntax tree and the types of the C subset (v2.0 step B).
//
// Types: int, unsigned (int), char, void, pointers, one-dimensional arrays and functions. Sizes count address units
// of the target (a byte, or a whole word on a word-addressed processor): char is one unit, int and pointers are
// intBits / unitBits units. char is unsigned and unitBits wide; when it is as wide as int it promotes to unsigned.

export type CType =
  | { k: 'int'; unsigned: boolean }
  | { k: 'char' }
  | { k: 'void' }
  | { k: 'ptr'; to: CType }
  | { k: 'array'; of: CType; n: number }
  | { k: 'func'; ret: CType; params: CType[] };

export interface Target {
  /** Width of int, unsigned and pointers (16 or 32) */
  intBits: number;
  /** Bits of one address unit (8: byte-addressed) = the width of char */
  unitBits: number;
}

export const INT: CType = { k: 'int', unsigned: false };
export const UINT: CType = { k: 'int', unsigned: true };
export const CHAR: CType = { k: 'char' };
export const VOID: CType = { k: 'void' };

export interface Pos {
  line: number;
  col: number;
}

export type Expr = Pos &
  (
    | { k: 'num'; v: number; t: CType }
    | { k: 'str'; codes: number[] }
    | { k: 'name'; name: string }
    | { k: 'unary'; op: '-' | '+' | '!' | '~' | '*' | '&'; a: Expr }
    | { k: 'incdec'; op: '++' | '--'; post: boolean; a: Expr }
    | { k: 'binary'; op: string; a: Expr; b: Expr }
    | { k: 'assign'; op: string; a: Expr; b: Expr }
    | { k: 'cond'; c: Expr; a: Expr; b: Expr }
    | { k: 'call'; name: string; args: Expr[] }
    | { k: 'index'; a: Expr; i: Expr }
    | { k: 'cast'; t: CType; a: Expr }
    | { k: 'sizeof'; t: CType }
    | { k: 'sizeofExpr'; a: Expr }
    | { k: 'comma'; a: Expr; b: Expr }
  );

export type Init = { k: 'expr'; e: Expr } | { k: 'list'; items: Expr[]; at: Pos };

export interface VarDecl extends Pos {
  name: string;
  t: CType;
  init?: Init;
  /** Declared `extern` (a global): no storage when the assembly tab defines it (C + assembly build) */
  extern?: boolean;
}

export type Stmt = Pos &
  (
    | { k: 'block'; body: Stmt[] }
    | { k: 'decl'; vars: VarDecl[] }
    | { k: 'expr'; e: Expr }
    | { k: 'if'; c: Expr; then: Stmt; else?: Stmt }
    | { k: 'while'; c: Expr; body: Stmt }
    | { k: 'do'; body: Stmt; c: Expr }
    | { k: 'for'; init?: Stmt; c?: Expr; step?: Expr; body: Stmt }
    | { k: 'break' }
    | { k: 'continue' }
    | { k: 'return'; e?: Expr }
    | { k: 'empty' }
  );

export interface FuncDecl extends Pos {
  name: string;
  t: Extract<CType, { k: 'func' }>;
  params: { name: string; t: CType; line: number; col: number }[];
  /** null for a prototype */
  body: Stmt | null;
  /** `__interrupt`: an interrupt handler, entered by the processor and left with the mapping's "iret" */
  interrupt?: boolean;
}

export interface Program {
  globals: VarDecl[];
  funcs: FuncDecl[];
}

// ---- type helpers

export const isInt = (t: CType): boolean => t.k === 'int' || t.k === 'char';
export const isPtr = (t: CType): boolean => t.k === 'ptr';
export const isScalar = (t: CType): boolean => isInt(t) || isPtr(t);

/** Units an object of the type takes */
export function sizeOf(t: CType, target: Target): number {
  const word = target.intBits / target.unitBits;
  switch (t.k) {
    case 'int':
    case 'ptr':
      return word;
    case 'char':
      return 1;
    case 'array':
      return t.n * sizeOf(t.of, target);
    default:
      return 0;
  }
}

/** The type after the integer promotions (char to int, or to unsigned when char is as wide as int) */
export function promote(t: CType, target: Target): CType {
  if (t.k === 'char') return target.unitBits < target.intBits ? INT : UINT;
  return t;
}

/** Arrays become pointers to their first element */
export const decay = (t: CType): CType => (t.k === 'array' ? { k: 'ptr', to: t.of } : t);

export const sameType = (a: CType, b: CType): boolean => JSON.stringify(a) === JSON.stringify(b);

export function typeName(t: CType): string {
  switch (t.k) {
    case 'int':
      return t.unsigned ? 'unsigned' : 'int';
    case 'char':
    case 'void':
      return t.k;
    case 'ptr':
      return `${typeName(t.to)} *`;
    case 'array':
      return `${typeName(t.of)}[${t.n}]`;
    case 'func':
      return `${typeName(t.ret)} (${t.params.map(typeName).join(', ')})`;
  }
}
