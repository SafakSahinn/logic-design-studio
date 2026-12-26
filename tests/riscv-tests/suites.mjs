// The riscv-tests suites of the LDS-M profile (docs/design/lds-m-profile.md section 9), shared by build.mjs and
// run.ts: the tests of each suite (the vendor Makefrag lists, in their order), the -march each is built with, and
// the tests a layer skips, with the reason.

/** The -march of each suite: profile T, M only where the suite needs it (T-fast) */
export const MARCH = {
  rv32ui: 'rv32i_zicsr_zifencei',
  rv32um: 'rv32im_zicsr_zifencei',
  rv32mi: 'rv32i_zicsr_zifencei',
};

export const TESTS = {
  rv32ui: [
    'simple', 'add', 'addi', 'and', 'andi', 'auipc', 'beq', 'bge', 'bgeu', 'blt', 'bltu', 'bne', 'fence', 'fence_i',
    'jal', 'jalr', 'lb', 'lbu', 'lh', 'lhu', 'lw', 'ld_st', 'lui', 'ma_data', 'or', 'ori', 'sb', 'sh', 'sw', 'st_ld',
    'sll', 'slli', 'slt', 'slti', 'sltiu', 'sltu', 'sra', 'srai', 'srl', 'srli', 'sub', 'xor', 'xori',
  ],
  rv32um: ['div', 'divu', 'mul', 'mulh', 'mulhsu', 'mulhu', 'rem', 'remu'],
  rv32mi: [
    'breakpoint', 'csr', 'mcsr', 'illegal', 'ma_fetch', 'ma_addr', 'scall', 'sbreak', 'shamt', 'lw-misaligned',
    'lh-misaligned', 'sh-misaligned', 'sw-misaligned', 'zicntr', 'instret_overflow', 'pmpaddr',
  ],
};
