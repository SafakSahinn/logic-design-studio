// Hand encoder of LDS-16 instruction words for the tests (system.ts, circuit.ts): the formats of circuit.ts and the
// 6.x system instructions of docs/design/v6x-own-isa-os.md section 4, without the assembler, so a test does not
// depend on the assembler knowing a mnemonic.
const f = (v: number, bits: number) => v & ((1 << bits) - 1);

/** The R layout op:4 rd:3 rs:3 rt:3 fn:3 */
export const R = (op: number, rd: number, rs: number, rt: number, fn: number) =>
  (f(op, 4) << 12) | (f(rd, 3) << 9) | (f(rs, 3) << 6) | (f(rt, 3) << 3) | f(fn, 3);
const I6 = (op: number, rd: number, rs: number, imm: number) => (op << 12) | (f(rd, 3) << 9) | (f(rs, 3) << 6) | f(imm, 6);
const I8 = (op: number, rd: number, imm: number) => (op << 12) | (f(rd, 3) << 9) | f(imm, 8);

export const ALU = { add: 0, sub: 1, and: 2, or: 3, xor: 4, slt: 5, sltu: 6, zero: 7 } as const;
export const E = {
  alu: (fn: number, rd: number, rs: number, rt: number) => R(0, rd, rs, rt, fn),
  nop: 0,
  addi: (rd: number, rs: number, imm: number) => I6(1, rd, rs, imm),
  lw: (rd: number, rs: number, imm: number) => I6(2, rd, rs, imm),
  /** sw rt, imm(rs): the stored register in bits 11:9 */
  sw: (rt: number, rs: number, imm: number) => I6(3, rt, rs, imm),
  ldi: (rd: number, imm: number) => I8(4, rd, imm),
  lui: (rd: number, imm: number) => I8(5, rd, imm),
  ori: (rd: number, imm: number) => I8(6, rd, imm),
  bz: (rs: number, off: number) => (7 << 12) | (f(rs, 3) << 9) | f(off, 9),
  bnz: (rs: number, off: number) => (8 << 12) | (f(rs, 3) << 9) | f(off, 9),
  jmp: (a: number) => (9 << 12) | f(a, 12),
  jal: (a: number) => (10 << 12) | f(a, 12),
  jr: (rs: number) => (11 << 12) | (f(rs, 3) << 6),
  halt: 0xf000,
  eret: R(12, 0, 0, 0, 0),
  ei: R(12, 0, 0, 0, 1),
  di: R(12, 0, 0, 0, 2),
  trap: R(12, 0, 0, 0, 3),
  /** mfc rd, cN: N in the rt field */
  mfc: (rd: number, n: number) => R(13, rd, 0, n, 0),
  /** mtc cN, rs */
  mtc: (n: number, rs: number) => R(13, 0, rs, n, 1),
  /** lui + ori: any 16-bit value in two words */
  li: (rd: number, v: number) => [I8(5, rd, (v >>> 8) & 0xff), I8(6, rd, v & 0xff)],
};

/** Every illegal word shape: opcode 12 fn 4-7, opcode 13 fn 2-7, opcode 14 (any fields) */
export function illegalWords(fields = (k: number) => k): number[] {
  const words: number[] = [];
  for (let fn = 4; fn < 8; fn++) words.push(R(12, fields(fn), fields(fn + 1), fields(fn + 2), fn));
  for (let fn = 2; fn < 8; fn++) words.push(R(13, fields(fn), fields(fn + 1), fields(fn + 2), fn));
  for (let fn = 0; fn < 8; fn++) words.push(R(14, fields(fn), fields(fn + 1), fields(fn + 2), fn));
  return words;
}
