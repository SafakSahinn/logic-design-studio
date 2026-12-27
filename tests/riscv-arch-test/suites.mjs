// The riscv-arch-test groups LDS runs (README.md), shared by build.mjs, golden.mjs and run.ts: the pinned suite, the
// tests of each group (the files of the suite's riscv-test-suite/rv32i_m/<group> folder), the -march each group is
// built with, and the runs (a group on a core, compared with the signature the reference model gives for that core's
// configuration).

/** The pinned riscv-arch-test release (the last one of the signature-based suite; 4.x is the self-checking ACT4) */
export const ARCH_TEST = {
  repo: 'https://github.com/riscv-non-isa/riscv-arch-test',
  tag: '3.10.0',
  commit: 'fc32e41d49480fd99ba0a192dfff9c3319b44873',
};

/** The pinned reference model: a Sail RISC-V release binary (Linux x86-64) */
export const SAIL = {
  version: '0.17.1',
  url: 'https://github.com/riscv/sail-riscv/releases/download/0.17.1/sail-riscv-Linux-x86_64.tar.gz',
};

/**
 * The ISA string the RVTEST_CASE conditions are checked against (the riscof ISA-YAML form): every extension of the
 * Linux-class core, no C, and misaligned data accesses trap (hw_data_misaligned_support False). A test is built when
 * one of its cases matches; the defines of all matching cases are passed (as riscof does).
 */
export const CASE_ISA = 'RV32IMASUZicsr_Zifencei';

/**
 * The groups: `dir` in the suite, `march` the -march of the build. The ELF of test `x` of group `g` is
 * elf/g-x.elf (a trailing dot of a file name, as in pmp-TOR-RW-priority-level-2..S, is dropped).
 */
export const GROUPS = {
  I: {
    dir: 'riscv-test-suite/rv32i_m/I/src',
    march: 'rv32i_zicsr',
    tests: [
      'add-01', 'addi-01', 'and-01', 'andi-01', 'auipc-01', 'beq-01', 'bge-01', 'bgeu-01', 'blt-01', 'bltu-01', 'bne-01',
      'fence-01', 'jal-01', 'jalr-01', 'lb-align-01', 'lbu-align-01', 'lh-align-01', 'lhu-align-01', 'lui-01',
      'lw-align-01', 'misalign1-jalr-01', 'or-01', 'ori-01', 'sb-align-01', 'sh-align-01', 'sll-01', 'slli-01', 'slt-01',
      'slti-01', 'sltiu-01', 'sltu-01', 'sra-01', 'srai-01', 'srl-01', 'srli-01', 'sub-01', 'sw-align-01', 'xor-01',
      'xori-01',
    ],
  },
  M: {
    dir: 'riscv-test-suite/rv32i_m/M/src',
    march: 'rv32im_zicsr',
    tests: ['div-01', 'divu-01', 'mul-01', 'mulh-01', 'mulhsu-01', 'mulhu-01', 'rem-01', 'remu-01'],
  },
  Zifencei: {
    dir: 'riscv-test-suite/rv32i_m/Zifencei/src',
    march: 'rv32i_zicsr_zifencei',
    tests: ['Fencei'],
  },
  privilege: {
    dir: 'riscv-test-suite/rv32i_m/privilege/src',
    march: 'rv32i_zicsr',
    tests: [
      'ebreak', 'ecall', 'misalign-beq-01', 'misalign-bge-01', 'misalign-bgeu-01', 'misalign-blt-01', 'misalign-bltu-01',
      'misalign-bne-01', 'misalign-jal-01', 'misalign-lh-01', 'misalign-lhu-01', 'misalign-lw-01', 'misalign-sh-01',
      'misalign-sw-01', 'misalign2-jalr-01',
    ],
  },
  A: {
    dir: 'riscv-test-suite/rv32i_m/A/src',
    march: 'rv32ia_zicsr',
    tests: ['amoadd.w-01', 'amoand.w-01', 'amomax.w-01', 'amomaxu.w-01', 'amomin.w-01', 'amominu.w-01', 'amoor.w-01', 'amoswap.w-01', 'amoxor.w-01'],
  },
  pmp32: {
    dir: 'riscv-test-suite/rv32i_m/pmp32',
    march: 'rv32i_zicsr',
    tests: [
      'PMP-CFG-reg', 'PMP-CSR-access',
      'pmp-NA4-R-priority-level-2', 'pmp-NA4-R-priority', 'pmp-NA4-R', 'pmp-NA4-RW-priority-level-2', 'pmp-NA4-RW-priority',
      'pmp-NA4-RW', 'pmp-NA4-RWX', 'pmp-NA4-RX-priority-level-2', 'pmp-NA4-RX-priority', 'pmp-NA4-RX',
      'pmp-NA4-X-priority-level-2', 'pmp-NA4-X-priority', 'pmp-NA4-X',
      'pmp-NAPOT-R-priority-level-2', 'pmp-NAPOT-R-priority', 'pmp-NAPOT-R', 'pmp-NAPOT-RW-priority-level-2',
      'pmp-NAPOT-RW-priority', 'pmp-NAPOT-RW', 'pmp-NAPOT-RWX', 'pmp-NAPOT-RX-priority-level-2', 'pmp-NAPOT-RX-priority',
      'pmp-NAPOT-RX', 'pmp-NAPOT-X-priority-level-2', 'pmp-NAPOT-X-priority', 'pmp-NAPOT-X',
      'pmp-TOR-R-priority-level-2', 'pmp-TOR-R-priority', 'pmp-TOR-R', 'pmp-TOR-RW-priority-level-2.', 'pmp-TOR-RW-priority',
      'pmp-TOR-RW', 'pmp-TOR-RWX', 'pmp-TOR-RX-priority-level-2', 'pmp-TOR-RX-priority', 'pmp-TOR-RX',
      'pmp-TOR-X-priority-level-2', 'pmp-TOR-X-priority', 'pmp-TOR-X',
    ],
  },
};

/** Tests of the suite that do not build (with any assembler): not built, reported as skipped by the runner */
export const BROKEN = {
  'pmp32-PMP-CSR-access': 'the source defines the label `main` twice (lines 34 and 37), which GNU as refuses as well',
};

/** The test's ELF / signature name: group-test, without a trailing dot */
export const testName = (group, test) => `${group}-${test.replace(/\.+$/, '')}`;

/**
 * The cores (and the reference model configurations that match them, golden.mjs): t the profile-T core (Rv32imCore
 * with no options: RV32IM, Zicsr, Zifencei, M-mode only, no PMP), su the Linux-class core (RV32IMA_SU: M / S / U,
 * Sv32, 16 PMP entries). The golden signatures of core c are golden/c/<name>.sig.
 */
export const CORES = ['t', 'su'];

/** The runs: each group on each core that has what it needs */
export const RUNS = [
  { group: 'I', core: 't' },
  { group: 'M', core: 't' },
  { group: 'Zifencei', core: 't' },
  { group: 'privilege', core: 't' },
  { group: 'I', core: 'su' },
  { group: 'M', core: 'su' },
  { group: 'Zifencei', core: 'su' },
  { group: 'privilege', core: 'su' },
  { group: 'A', core: 'su' },
  { group: 'pmp32', core: 'su' },
];

/**
 * The privileged template circuit (src/presets/rv32i/privTemplate.ts, run-template.ts): the I group built again for its
 * memory map (env/link-t.ld: code in the 64 KB ROM at 0, data in the 64 KB RAM at 0x1000_0000) into elf/tc/, with
 * Sail's signatures for that map (core tc: t on that map, golden/tc/). tooBig: the tests whose code does not fit the
 * ROM, nor the template's 128 KB ROM option (160 KB to 1.7 MB of code; build.mjs checks that they
 * still fit neither). Not the other groups: M and Zifencei are not in the template (it
 * fetches only from its ROM), and the trap handler of the privilege tests (arch_test.h) loads its dispatch table from
 * .text, which the template's data bus does not reach.
 */
export const TEMPLATE = {
  core: 'tc',
  groups: ['I'],
  tooBig: ['I-beq-01', 'I-bge-01', 'I-bgeu-01', 'I-blt-01', 'I-bltu-01', 'I-bne-01', 'I-jal-01'],
};

/**
 * riscv-arch-test 4.x (ACT4, act4.mjs): the pinned release, the test folders it takes tests from (every group under
 * them; a test is built for a core when the core has its REQUIRED_EXTENSIONS and its params match), and for each
 * core the UDB description the tests are selected and configured by: the implemented extensions with their versions
 * and the parameters, from which act4.mjs writes act4/<core>/rvtest_config.h in the udb-gen cfg-c-header form.
 */
export const ACT4 = {
  repo: 'https://github.com/riscv-non-isa/riscv-arch-test',
  tag: '4.1.0',
  commit: '6e8a45123f14cebfb3df151a0e7b849b4389b33b',
  folders: ['tests/rv32i', 'tests/priv'],
};

const T_EXTENSIONS = { I: '2.1', M: '2.0', Zmmul: '1.0.0', Zicsr: '2.0', Zicntr: '2.0.0', Zifencei: '2.0', Sm: '1.12.0' };
const T_PARAMS = {
  MXLEN: 32,
  PHYS_ADDR_WIDTH: 32,
  MISALIGNED_LDST: false,
  NUM_PMP_ENTRIES: 0,
  PMP_GRANULARITY: 2,
  MTVEC_MODES: [0, 1],
  MTVEC_BASE_ALIGNMENT_DIRECT: 4,
  MTVEC_BASE_ALIGNMENT_VECTORED: 4,
};

export const ACT4_CORES = {
  t: { extensions: T_EXTENSIONS, params: T_PARAMS },
  su: {
    extensions: { ...T_EXTENSIONS, A: '2.1.0', Zaamo: '1.0.0', Zalrsc: '1.0.0', S: '1.12.0', U: '1.0.0', Sv32: '1.11.0' },
    params: {
      ...T_PARAMS,
      PHYS_ADDR_WIDTH: 34,
      NUM_PMP_ENTRIES: 16,
      NUM_USABLE_PMP_ENTRIES: 16,
      PMP_TOR_SUPPORTED: true,
      PMP_NAPOT_SUPPORTED: true,
      PMP_NA4_SUPPORTED: true,
      STVEC_MODES: [0, 1],
      STVEC_BASE_ALIGNMENT_VECTORED: 4,
    },
  },
};
