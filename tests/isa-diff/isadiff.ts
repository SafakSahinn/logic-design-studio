// v2.0 C-1 check: the RV32I description file run through the table-driven code (src/isa) must agree bit for bit with
// the hand-written RV32IM tools (src/soc/rv32im) on everything RV32I covers:
//   1. disassembly of targeted and random words (and null for words that are not RV32I),
//   2. the disassembly text assembles back to the same word,
//   3. encode() and instructionSize() of every mnemonic on random operands (same bytes, or both an error),
//   4. set operands written as letters, the %hi / %lo functions, and whole programs through the generic assembler,
//   5. a 16-bit big-endian toy set (what step B's own files look like) and the errors of malformed files.
import { assemble } from '../../src/soc/asm/assembler';
import type { AsmInstruction, AsmOperand } from '../../src/soc/asm/isa';
import { rv32imAssembler } from '../../src/soc/rv32im/assembler';
import { disassembleWord } from '../../src/soc/rv32im/disasm';
import { decode, REGISTER_NAMES } from '../../src/soc/rv32im/isa';
import { compileIsa, disassemble, isaAssembler, IsaFileError, rv32iModel, type IsaFile } from '../../src/isa';

let seed = 0x2545f491;
const rnd = () => {
  seed ^= seed << 13;
  seed ^= seed >>> 17;
  seed ^= seed << 5;
  return seed >>> 0;
};
const pick = <T>(xs: readonly T[]): T => xs[rnd() % xs.length];
const hex = (n: number) => '0x' + (n >>> 0).toString(16).padStart(8, '0');

const RV32I = new Set([
  'lui', 'auipc', 'jal', 'jalr', 'beq', 'bne', 'blt', 'bge', 'bltu', 'bgeu', 'lb', 'lh', 'lw', 'lbu', 'lhu', 'sb', 'sh', 'sw',
  'addi', 'slti', 'sltiu', 'xori', 'ori', 'andi', 'slli', 'srli', 'srai', 'add', 'sub', 'sll', 'slt', 'sltu', 'xor', 'srl',
  'sra', 'or', 'and', 'fence', 'fence.tso', 'ecall', 'ebreak',
]);
const OPCODES = [0x03, 0x0f, 0x13, 0x17, 0x23, 0x33, 0x37, 0x63, 0x67, 0x6f, 0x73];

const model = rv32iModel();
const gen = isaAssembler(model);
let failures = 0;
const fail = (what: string) => {
  failures++;
  if (failures <= 30) console.log('  DIFF ' + what);
};

// ---------- 1 + 2. disassembly
let disasmChecked = 0;
let disasmRv32i = 0;
let roundTrips = 0;
const words: number[] = [];
for (let i = 0; i < 200000; i++) {
  let w = rnd();
  if (i % 2 === 0) w = ((w & ~0x7f) | pick(OPCODES)) >>> 0;
  if (i % 8 === 1) w = (w & 0x0ff00000) | (0x0f | (rnd() & 0x80000000 ? 0x80000000 : 0)); // fences with and without fm
  if (i % 8 === 3) w = (w & 0xfff00000) >>> 0 | 0x13; // addi from x0 to x0 (nop/li)
  if (i % 8 === 5) w = ((w & 0xfe0fff80) | 0x33) >>> 0; // R ops with rs2 = x0
  if (i % 16 === 7) w = pick([0x00000073, 0x00100073, 0x30200073, 0x10500073, 0x8330000f, 0x0ff0000f, 0x8330008f, 0x00008067, 0x00100013]);
  words.push(w >>> 0);
}
for (const w of words) {
  const pc = (rnd() & ~3) >>> 0;
  const d = decode(w);
  const want = d && RV32I.has(d.op) ? disassembleWord(w, pc) : null;
  const got = disassemble(model, w, pc);
  disasmChecked++;
  if (want !== null) disasmRv32i++;
  if (want !== got) fail(`disasm ${hex(w)} @${hex(pc)}: want ${JSON.stringify(want)}, got ${JSON.stringify(got)}`);
  if (got !== null && !got.startsWith('.word') && roundTrips < 30000) {
    roundTrips++;
    const r = assemble(`.org ${hex(pc)}\n${got}\n`, gen);
    const bytes = r.ok ? r.image!.chunks.flatMap((c) => [...c.data]) : [];
    const back = bytes.length === 4 ? (bytes[0] | (bytes[1] << 8) | (bytes[2] << 16) | (bytes[3] << 24)) >>> 0 : null;
    // a word with ignored fields (fence.tso's rd / rs1) gives back the clean encoding
    const clean = got === 'fence.tso' ? 0x8330000f : w;
    if (back !== clean) fail(`round trip ${hex(w)} "${got}" -> ${back === null ? JSON.stringify(r.diagnostics.map((x) => x.key)) : hex(back)}`);
  }
}
console.log(`disassembly: ${disasmChecked} words (${disasmRv32i} RV32I), ${roundTrips} assembled back`);

// ---------- 3. encode and instructionSize
const opcodes = gen.opcodes;
const oldOpcodes = new Set(rv32imAssembler.opcodes);
for (const op of opcodes) if (!oldOpcodes.has(op)) fail(`opcode ${op} is not an RV32IM opcode`);
const EXPECTED = [...RV32I, 'nop', 'li', 'la', 'lla', 'mv', 'not', 'neg', 'seqz', 'snez', 'sltz', 'sgtz', 'zext.b',
  'beqz', 'bnez', 'blez', 'bgez', 'bltz', 'bgtz', 'bgt', 'ble', 'bgtu', 'bleu', 'j', 'jr', 'ret', 'call', 'tail'];
for (const op of EXPECTED) if (!opcodes.includes(op)) fail(`opcode ${op} missing`);

const VALUES = [0, 1, -1, 2, 4, 15, 16, 31, 32, 255, 2047, 2048, -2048, -2049, 4094, 4095, 4096, -4096, -4097, 0x7ff, 0x800,
  0xfff, 0x1000, 0xfffff, 0x100000, -0x100000, 0xffffe, 0x7ffff000, 0x80000000, 0xffffffff, -0x80000000, 0x100000000, -0x80000001, 0x12345678];
const value = (pc: number) => {
  switch (rnd() % 5) {
    case 0: return pick(VALUES);
    case 1: return (rnd() | 0) >> (rnd() % 32);
    case 2: return rnd() >>> (rnd() % 32);
    case 3: return pc + ((((rnd() | 0) >> (rnd() % 31)) & ~1) | (rnd() % 8 === 0 ? 1 : 0)); // near targets
    default: return pc + pick(VALUES);
  }
};
const operand = (kind: string, pc: number): AsmOperand => {
  if (kind === 'r') return { kind: 'reg', name: pick(REGISTER_NAMES) };
  if (kind === 'i') return { kind: 'imm', value: value(pc) };
  return { kind: 'mem', offset: value(0), base: pick(REGISTER_NAMES) };
};
const SHAPES: string[] = [''];
for (let n = 1; n <= 3; n++) for (const s of SHAPES.filter((x) => x.length === n - 1)) for (const k of 'rim') SHAPES.push(s + k);
/** Operand shapes of each mnemonic's own forms (most random instructions use one of them) */
const FORMS = new Map<string, string[]>();
for (const i of model.instructions) FORMS.set(i.name, [...(FORMS.get(i.name) ?? []), ...i.forms.map((f) => f.shape)]);
for (const p of model.pseudos) FORMS.set(p.name, [...(FORMS.get(p.name) ?? []), p.form.shape]);
let encChecked = 0;
let encOk = 0;
for (const op of opcodes) {
  for (let i = 0; i < 6000; i++) {
    const pc = (rnd() & ~3) >>> 0;
    const shape = i < 4000 ? pick(FORMS.get(op)!) : pick(SHAPES);
    const operands = [...shape].map((k) => operand(k, pc));
    const constant = (k: number) => (operands[k]?.kind === 'imm' ? BigInt((operands[k] as { value: number }).value) : undefined);
    const size = rv32imAssembler.instructionSize(op, constant);
    const gsize = gen.instructionSize(op, constant);
    const inRange = operands.every((o) => o.kind !== 'imm' || (o.value >= -0x80000000 && o.value <= 0xffffffff));
    if (inRange && size !== gsize) fail(`size ${op} ${JSON.stringify(operands)}: want ${size}, got ${gsize}`);
    const instr: AsmInstruction = { opcode: op, operands, address: pc, size };
    const a = rv32imAssembler.encode(instr);
    const b = gen.encode(instr);
    encChecked++;
    if ('bytes' in a) encOk++;
    const sa = 'bytes' in a ? a.bytes.join(',') : 'error';
    const sb = 'bytes' in b ? b.bytes.join(',') : 'error';
    if (sa !== sb) fail(`encode ${op} ${JSON.stringify(operands)} @${hex(pc)} size ${size}: want ${sa}, got ${sb} ${'error' in b ? JSON.stringify(b.error) : ''}`);
  }
}
console.log(`encode: ${encChecked} instructions on ${opcodes.length} mnemonics (${encOk} valid)`);

// ---------- 4. set letters, %hi / %lo, whole programs
for (const name of ['', 'i', 'o', 'r', 'w', 'rw', 'iorw', 'io', 'wr', 'ii', 'x', 'iow', 'or']) {
  for (const k of [0, 1]) {
    const want = rv32imAssembler.namedOperand!('fence', name, k);
    const got = gen.namedOperand!('fence', name, k);
    if (want !== got) fail(`fence set "${name}": want ${want}, got ${got}`);
  }
}
for (let i = 0; i < 20000; i++) {
  const v = BigInt(rnd() | 0) * (i % 3 === 0 ? 1n : 1n) + (i % 2 ? 0n : 0x100000000n);
  for (const f of ['hi', 'lo'] as const) {
    const ctx = { here: 0n, memo: new Map<string, bigint>() };
    const want = rv32imAssembler.functions![f](v, ctx);
    const got = gen.functions![f](v, ctx);
    if (want !== got) fail(`%${f}(${v}): want ${want}, got ${got}`);
  }
}
const PROGRAM = `
  .equ BIG, 0x12345678
  .text
  .org 0x100
start:
  li a0, 5
  li a1, -2048
  li a2, 4096
  li a3, BIG
  li a4, later_value
  la sp, stack_top
  lla t0, data
  call func
  call ra, func
  tail func
  jal func
  j start
  jal ra, start
  jr t0
  jr 8(t0)
  jalr t1
  jalr ra, t1
  jalr ra, t1, -4
  jalr 12(t1)
  jalr ra, -12(t1)
  ret
loop:
  beq a0, a1, loop
  bnez a0, done
  bgt a0, a1, loop
  bleu a0, a1, done
  blez a2, loop
  bgtz a2, done
  lw a0, 0(sp)
  sb a1, -1(sp)
  lui a0, %hi(data)
  addi a0, a0, %lo(data)
  sw a0, %lo(data)(a0)
  slli a0, a0, 31
  srai a1, a1, 7
  sub a0, zero, a1
  neg a0, a1
  not a0, a1
  seqz a0, a1
  snez a0, a1
  sltz a0, a1
  sgtz a0, a1
  zext.b a0, a1
  mv a0, a1
  nop
  fence
  fence rw, w
  fence.tso
  ecall
  ebreak
func:
  ret
done:
  .align 4
  nop
  .data
data:
  .word 1, 2, 3
  .space 64
stack_top:
  .equ later_value, 0x800
`;
const pa = assemble(PROGRAM, rv32imAssembler);
const pb = assemble(PROGRAM, gen);
const flat = (r: ReturnType<typeof assemble>) => (r.ok ? r.image!.chunks.map((c) => `${hex(c.address)}:${[...c.data].join(',')}`).join('|') : 'error ' + JSON.stringify(r.diagnostics.map((d) => d.key)));
if (!pa.ok) fail('the test program does not assemble with RV32IM: ' + flat(pa));
if (flat(pa) !== flat(pb)) fail(`program: want ${flat(pa).slice(0, 200)}, got ${flat(pb).slice(0, 200)}`);
else console.log(`program: ${pa.image!.chunks.reduce((n, c) => n + c.data.length, 0)} bytes identical`);

// ---------- 5. a toy 16-bit big-endian set: multi-word pc-relative expansions, byte order, file errors
const TOY: IsaFile = {
  name: 'TOY16',
  wordBits: 16,
  endian: 'big',
  registers: { count: 8, numberedPrefix: 'r' },
  operands: { rd: 'reg', rs: 'reg' },
  formats: {
    A: { layout: 'op:4 rd:3 rs:3 imm:6', operands: { imm: 'simm' } },
    B: { layout: 'op:4 cond:3 imm[9:1]', operands: { imm: 'pcrel', cond: 'uimm' } },
  },
  instructions: [
    { name: 'addi', format: 'A', fixed: { op: 1 }, syntax: 'rd, rs, imm' },
    { name: 'br', format: 'B', fixed: { op: 2 }, syntax: 'cond, imm' },
  ],
  pseudo: [
    { name: 'twice', syntax: 'target', expand: ['br 0, target', 'br 0, target'] },
    { name: 'inc', syntax: 'rd', expand: ['addi rd, rd, 1'], alias: true },
  ],
};
const toy = compileIsa(TOY);
const toyAsm = isaAssembler(toy);
const tw = toyAsm.encode({ opcode: 'twice', operands: [{ kind: 'imm', value: 0x120 }], address: 0x100, size: 4 });
// br at 0x100: offset 0x20 -> imm[9:1] = 0x10; at 0x102: offset 0x1e -> 0x0f; word = 0010 000 imm9
const twWant = [0x20, 0x10, 0x20, 0x0f].join(',');
if (!('bytes' in tw) || tw.bytes.join(',') !== twWant) fail(`toy twice: want ${twWant}, got ${JSON.stringify(tw)}`);
const odd = toyAsm.encode({ opcode: 'br', operands: [{ kind: 'imm', value: 0 }, { kind: 'imm', value: 0x103 }], address: 0x100, size: 2 });
if (!('error' in odd) || odd.error.key !== 'asm.targetAlign') fail(`toy odd target: ${JSON.stringify(odd)}`);
if (disassemble(toy, 0x1241, 0) !== 'inc     r1') fail(`toy alias: ${JSON.stringify(disassemble(toy, 0x1241, 0))}`);
if (disassemble(toy, 0x1242, 0) !== 'addi    r1, r1, 2') fail(`toy addi: ${JSON.stringify(disassemble(toy, 0x1242, 0))}`);
if (disassemble(toy, 0x2010, 0x40) !== 'br      0, 0x00000060') fail(`toy br: ${JSON.stringify(disassemble(toy, 0x2010, 0x40))}`);
if (disassemble(toy, 0xf000, 0) !== null) fail('toy: an unknown word must not decode');
const toyProg = assemble('.org 0x10\nloop: addi r2, r3, -5\n twice loop\n inc r7\n', toyAsm);
const toyBytes = toyProg.ok ? toyProg.image!.chunks.flatMap((c) => [...c.data]).join(',') : 'error';
// addi r2,r3,-5: 0001 010 011 111011 = 0x14fb; twice at 0x12: offsets -2, -4 (0010 000 imm[9:1] = 0x21ff, 0x21fe); inc r7: 0001 111 111 000001 = 0x1fc1
const toyWant = [0x14, 0xfb, 0x21, 0xff, 0x21, 0xfe, 0x1f, 0xc1].join(',');
if (toyBytes !== toyWant) fail(`toy program: want ${toyWant}, got ${toyBytes}`);
const BAD: [string, (f: IsaFile) => void][] = [
  ['layout bits', (f) => (f.formats.A.layout = 'op:4 rd:3 rs:3 imm:5')],
  ['unknown field', (f) => (f.instructions[0].syntax = 'rd, rx, imm')],
  ['unknown format', (f) => (f.instructions[1].format = 'C')],
  ['fixed too wide', (f) => (f.instructions[0].fixed = { op: 16 })],
  ['unknown base', (f) => (f.pseudo![1].expand = ['add rd, rd, 1'])],
  ['unknown name', (f) => (f.pseudo![1].expand = ['addi rd, rd, k'])],
  ['two names', (f) => f.instructions.push({ ...f.instructions[0] })],
  ['bad type', (f) => (f.operands!.rd = 'register')],
];
for (const [what, change] of BAD) {
  const f = JSON.parse(JSON.stringify(TOY)) as IsaFile;
  change(f);
  try {
    compileIsa(f);
    fail(`toy file error not found: ${what}`);
  } catch (err) {
    if (!(err instanceof IsaFileError)) fail(`toy file error ${what}: ${String(err)}`);
  }
}
console.log(`toy 16-bit set: checked (${BAD.length} malformed files)`);

if (failures) {
  console.log(`isa-diff: ${failures} differences`);
  process.exitCode = 1;
} else console.log('isa-diff: ok');
