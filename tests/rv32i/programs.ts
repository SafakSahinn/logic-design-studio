// The lockstep test programs (tests/rv32i/lockstep.ts): hand-written and generated (every instruction type, edge
// values, every load / store width and byte lane, every branch taken and not, JAL / JALR, a sort in RAM, the ROM data
// port's loads). The generators share one random sequence from a fixed seed, so a test that makes them in the same
// order gets the same programs; tests/v6-cpu runs them on the generated CPUs too.

let seed = 99;
const rnd32 = () => {
  seed ^= seed << 13;
  seed ^= seed >>> 17;
  seed ^= seed << 5;
  return seed >>> 0;
};
const rnd = (n: number) => rnd32() % n;
const pick = <T>(a: readonly T[]): T => a[rnd(a.length)];
export const hex = (n: number) => '0x' + (n >>> 0).toString(16).padStart(8, '0');

// ---- programs ----

export const EDGE = [0, 1, -1, 0x7fffffff, -0x80000000, 31, 32, 0x12345678, -0x6543211, 2048, -2048, 4095];

export const ALU_HAND = `
_start:
  li x1, 0x7fffffff
  li x2, 0x80000000
  li x3, -1
  li x4, 5
  li x5, 0x12345678
  add x6, x1, x4
  sub x7, x2, x4
  sll x8, x5, x4
  slt x9, x2, x1
  sltu x10, x2, x1
  xor x11, x5, x3
  srl x12, x2, x4
  sra x13, x2, x4
  or x14, x5, x4
  and x15, x5, x3
  addi x16, x1, 1
  slti x17, x3, 0
  sltiu x18, x3, -1
  xori x19, x5, -1
  ori x20, x5, 0x7ff
  andi x21, x5, -2048
  slli x22, x5, 31
  srli x23, x3, 1
  srai x24, x2, 31
  lui x25, 0xabcde
  auipc x26, 0x1
  sub x27, x4, x5
  sll x28, x5, x3
  sra x29, x5, x3
  srl x30, x3, x0
  sltu x31, x0, x5
  addi x0, x1, 1
  add x1, x0, x0
  fence
  ecall
`;

export const R_OPS = ['add', 'sub', 'sll', 'slt', 'sltu', 'xor', 'srl', 'sra', 'or', 'and'];
export const I_OPS = ['addi', 'slti', 'sltiu', 'xori', 'ori', 'andi'];
export const SHIFT_I = ['slli', 'srli', 'srai'];

export function aluRandom(n: number): string {
  const lines = ['_start:'];
  for (let r = 1; r < 32; r++) lines.push(`  li x${r}, ${rnd(3) === 0 ? pick(EDGE) : rnd32() | 0}`);
  for (let k = 0; k < n; k++) {
    const rd = rnd(32);
    const a = rnd(32);
    const b = rnd(32);
    switch (rnd(6)) {
      case 0:
      case 1:
        lines.push(`  ${pick(R_OPS)} x${rd}, x${a}, x${b}`);
        break;
      case 2:
        lines.push(`  ${pick(I_OPS)} x${rd}, x${a}, ${rnd(4096) - 2048}`);
        break;
      case 3:
        lines.push(`  ${pick(SHIFT_I)} x${rd}, x${a}, ${rnd(32)}`);
        break;
      case 4:
        lines.push(`  ${pick(['lui', 'auipc'])} x${rd}, ${rnd(1 << 20)}`);
        break;
      default:
        lines.push(`  li x${rd}, ${pick(EDGE)}`);
    }
  }
  lines.push('  ebreak');
  return lines.join('\n');
}

export const MEM_HAND = `
_start:
  lui s0, 0x10000
  li t0, 0x89abcdef
  sw t0, 0(s0)
  sb t0, 4(s0)
  sb t0, 5(s0)
  sb t0, 7(s0)
  sh t0, 8(s0)
  sh t0, 14(s0)
  lb a0, 0(s0)
  lb a1, 1(s0)
  lb a2, 2(s0)
  lb a3, 3(s0)
  lbu a4, 0(s0)
  lbu a5, 3(s0)
  lh a6, 0(s0)
  lh a7, 2(s0)
  lhu s1, 2(s0)
  lw s2, 4(s0)
  lw s3, 8(s0)
  lw s4, 12(s0)
  addi s5, s0, 64
  sw t0, -4(s5)
  lw s6, -4(s5)
  li t1, 0xffff
  sh t1, 2(s0)
  lw s7, 0(s0)
  li t2, 0x7f
  sb t2, 3(s0)
  lw s8, 0(s0)
  lb s9, 3(s0)
  ecall
`;

export function memRandom(n: number): string {
  const lines = ['_start:', '  lui s0, 0x10000'];
  const regs = ['t0', 't1', 't2', 'a0', 'a1', 'a2', 'a3', 'a4', 'a5', 's1', 's2', 's3'];
  for (const r of regs) lines.push(`  li ${r}, ${rnd32() | 0}`);
  for (let k = 0; k < n; k++) {
    const size = rnd(3);
    const off = (rnd(64) << 2) + (size === 2 ? 0 : size === 1 ? 2 * rnd(2) : rnd(4));
    const store = rnd(2) === 0;
    if (store) lines.push(`  ${['sb', 'sh', 'sw'][size]} ${pick(regs)}, ${off}(s0)`);
    else lines.push(`  ${pick([['lb', 'lbu'], ['lh', 'lhu'], ['lw']][size])} ${pick(regs)}, ${off}(s0)`);
    if (rnd(4) === 0) lines.push(`  ${pick(R_OPS)} ${pick(regs)}, ${pick(regs)}, ${pick(regs)}`);
  }
  lines.push('  ecall');
  return lines.join('\n');
}

export function branches(): string {
  const lines = ['_start:', '  li s1, 0', '  li s2, 0'];
  const values = [0, 1, -1, 0x7fffffff, -0x80000000, 5];
  let k = 0;
  for (const op of ['beq', 'bne', 'blt', 'bge', 'bltu', 'bgeu']) {
    for (const a of values) {
      for (const b of [a, ...values.filter((v) => v !== a).slice(0, 3)]) {
        k++;
        lines.push(`  li t0, ${a}`, `  li t1, ${b}`, `  ${op} t0, t1, taken${k}`, '  addi s1, s1, 1', `  j next${k}`, `taken${k}:`, '  addi s2, s2, 1', `next${k}:`);
      }
    }
  }
  // backward branches: a loop; JAL / JALR with links, JALR with an odd target (bit 0 is cleared)
  lines.push('  li t0, 10', 'back:', '  addi s3, s3, 3', '  addi t0, t0, -1', '  bnez t0, back');
  lines.push('  jal ra, func', '  la t1, func2', '  addi t1, t1, 1', '  jalr s4, 0(t1)', '  jal x0, end');
  lines.push('func:', '  addi s5, s5, 7', '  jalr x0, 0(ra)');
  lines.push('func2:', '  addi s5, s5, 11', '  jalr x0, 0(s4)');
  lines.push('end:', '  auipc s6, 0', '  ecall');
  return lines.join('\n');
}

export const SORT = `
  .text
_start:
  la a0, arr
  li a1, 16
outer:
  addi a1, a1, -1
  blez a1, done
  mv t0, a0
  li t1, 0
inner:
  lw t2, 0(t0)
  lw t3, 4(t0)
  ble t2, t3, noswap
  sw t3, 0(t0)
  sw t2, 4(t0)
noswap:
  addi t0, t0, 4
  addi t1, t1, 1
  blt t1, a1, inner
  j outer
done:
  ecall
  .data
  .org 0x10000000
arr:
  .word 9, -3, 17, 0, 0x7fffffff, -0x80000000, 42, 5, 5, -1, 100, 8, 3, 2, 1, 77
`;

// The ROM data port: loads from a table in the ROM, a copy of it into the RAM, the first instruction word, stores to
// the ROM (ignored) and loads after them
export const ROM_HAND = `
_start:
  la s0, table
  lw a0, 0(s0)
  lw a1, 4(s0)
  lb a2, 0(s0)
  lb a3, 1(s0)
  lb a4, 2(s0)
  lb a5, 3(s0)
  lbu a6, 1(s0)
  lbu a7, 3(s0)
  lh s1, 0(s0)
  lh s2, 2(s0)
  lhu s3, 2(s0)
  lhu s4, 6(s0)
  lw s5, 0(zero)
  sw a0, 4(s0)
  sh a0, 8(s0)
  sb a0, 13(s0)
  lw s6, 4(s0)
  lw s7, 8(s0)
  lw s8, 12(s0)
  lui s9, 0x10000
  li t0, 4
copy:
  lw t1, 0(s0)
  sw t1, 0(s9)
  addi s0, s0, 4
  addi s9, s9, 4
  addi t0, t0, -1
  bnez t0, copy
  ecall
table:
  .word 0x89abcdef, 0x7f80ff01, 0x12345678, 0x80000000
`;

// The 128 KB ROM: a jump to code above 64 KB, which reads a table there (and the same words through the ROM's
// repeat at 0x2_xxxx, and a word below 64 KB at its 64 KB alias, which a 64 KB ROM would read as the table), a call
// back down and a return up
export const ROM_128K = `
_start:
  li s0, 0x18000
  jr s0
low:
  li s11, 0x5a5a
  ret
lowword:
  .word 0x0badf00d
  .org 0x18000
high:
  la s1, table
  lw a0, 0(s1)
  lw a1, 4(s1)
  lb a2, 3(s1)
  lhu a3, 6(s1)
  li t0, 0x20000
  add t1, s1, t0
  lw a4, 0(t1)
  la t2, lowword
  lw a5, 0(t2)
  li t3, 0x10000
  add t3, t2, t3
  lw a6, 0(t3)
  lui s2, 0x10000
  sw a0, 0(s2)
  sw a6, 4(s2)
  jal low
  ecall
table:
  .word 0x13579bdf, 0x8000ff7f
`;

export function romRandom(n: number): string {
  const lines = ['_start:', '  la s0, table', '  lui s1, 0x10000'];
  const regs = ['t0', 't1', 't2', 'a0', 'a1', 'a2', 'a3', 'a4', 'a5', 's2', 's3', 's4'];
  for (const r of regs) lines.push(`  li ${r}, ${rnd32() | 0}`);
  for (let k = 0; k < n; k++) {
    const size = rnd(3);
    const off = (rnd(64) << 2) + (size === 2 ? 0 : size === 1 ? 2 * rnd(2) : rnd(4));
    const r = rnd(8);
    if (r === 0) lines.push(`  ${['sb', 'sh', 'sw'][size]} ${pick(regs)}, ${off}(s0)`);
    else if (r === 1) lines.push(`  ${['sb', 'sh', 'sw'][size]} ${pick(regs)}, ${off}(s1)`);
    else lines.push(`  ${pick([['lb', 'lbu'], ['lh', 'lhu'], ['lw']][size])} ${pick(regs)}, ${off}(${r === 2 ? 's1' : 's0'})`);
    if (rnd(4) === 0) lines.push(`  ${pick(R_OPS)} ${pick(regs)}, ${pick(regs)}, ${pick(regs)}`);
  }
  lines.push('  ecall', 'table:');
  for (let i = 0; i < 65; i++) lines.push(`  .word ${rnd32()}`);
  return lines.join('\n');
}
