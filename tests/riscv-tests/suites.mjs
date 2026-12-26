// The riscv-tests suites of the LDS-M profile (docs/design/lds-m-profile.md section 9) and of the v4 phase-D core
// (S / U modes, Sv32, A), shared by build.mjs and run.ts: the tests of each suite (the vendor Makefrag lists, in their
// order), the -march each is built with, and the builds (environment and memory layout) of each suite.

/** The -march of each suite: profile T, M only where the suite needs it (T-fast); A for the phase-D suites */
export const MARCH = {
  rv32ui: 'rv32i_zicsr_zifencei',
  rv32um: 'rv32im_zicsr_zifencei',
  rv32mi: 'rv32i_zicsr_zifencei',
  rv32si: 'rv32ima_zicsr_zifencei',
  rv32ua: 'rv32ima_zicsr_zifencei',
};

/**
 * The -march of the "v" builds: A (the environment's C code uses AMOs when the target has it), and F only so that the
 * assembler takes the one `fssr` the environment's trap handler compares a word with (it never executes it; nothing
 * is compiled to F instructions, the ABI stays ilp32)
 */
export const MARCH_V = 'rv32imaf_zicsr_zifencei';

/**
 * The builds: `env` p (physical memory, the test in M / S mode) or v (virtual memory: the test runs in U-mode on
 * demand-paged Sv32 pages, env/v), `layout` t (profile T: lds-t.ld, ROM 0 + RAM 0x1000_0000, Rv32imCore as profile
 * T) or dram (one RAM at 0x8000_0000, vendor env/p/link.ld; the core with S / U modes, Sv32, PMP and A). The ELF of
 * test `x` of suite `s` in env `e` is elf/s-e-x.elf.
 */
export const BUILDS = [
  { suite: 'rv32ui', env: 'p', layout: 't' },
  { suite: 'rv32um', env: 'p', layout: 't' },
  { suite: 'rv32mi', env: 'p', layout: 't' },
  { suite: 'rv32si', env: 'p', layout: 'dram' },
  { suite: 'rv32ua', env: 'p', layout: 'dram' },
  { suite: 'rv32ui', env: 'v', layout: 'dram' },
  { suite: 'rv32um', env: 'v', layout: 'dram' },
  { suite: 'rv32ua', env: 'v', layout: 'dram' },
];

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
  rv32si: ['csr', 'dirty', 'ma_fetch', 'scall', 'sbreak', 'wfi'],
  rv32ua: ['amoadd_w', 'amoand_w', 'amomax_w', 'amomaxu_w', 'amomin_w', 'amominu_w', 'amoor_w', 'amoxor_w', 'amoswap_w', 'lrsc'],
};
