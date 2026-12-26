// What the tracer names (v4 §3.5): the class of an RV32 instruction word for the instruction mix, and the name of a
// trap cause (mcause) as the LDS-M profile (docs/design/lds-m-profile.md §4) and the privileged spec give it.

/** Instruction classes of the mix, in the order the profile shows them */
export const INSTRUCTION_CLASSES = ['alu', 'muldiv', 'load', 'store', 'branch', 'jump', 'csr', 'system', 'fence', 'other'] as const;
export type InstructionClass = (typeof INSTRUCTION_CLASSES)[number];

/** Index into INSTRUCTION_CLASSES of an instruction word (by its major opcode; "other" for no instruction) */
export function classIndex(word: number): number {
  switch (word & 0x7f) {
    case 0x13: // OP-IMM
    case 0x37: // LUI
    case 0x17: // AUIPC
      return 0;
    case 0x33: // OP: funct7 = 1 is the M extension
      return (word >>> 25) === 1 ? 1 : 0;
    case 0x03:
      return 2;
    case 0x23:
      return 3;
    case 0x63:
      return 4;
    case 0x6f: // JAL
    case 0x67: // JALR
      return 5;
    case 0x73: // SYSTEM: funct3 = 0 is ecall / ebreak / mret / wfi, the rest Zicsr
      return ((word >>> 12) & 7) === 0 ? 7 : 6;
    case 0x0f:
      return 8;
    default:
      return 9;
  }
}

export const classOf = (word: number): InstructionClass => INSTRUCTION_CLASSES[classIndex(word)];

/** mcause bit 31: the trap is an interrupt */
export const CAUSE_INTERRUPT = 0x80000000;

/** Exception codes (mcause bit 31 clear): the profile's, and the S / U mode ones of the privileged spec */
const EXCEPTIONS: Record<number, string> = {
  0: 'instructionMisaligned',
  1: 'instructionAccessFault',
  2: 'illegalInstruction',
  3: 'breakpoint',
  4: 'loadMisaligned',
  5: 'loadAccessFault',
  6: 'storeMisaligned',
  7: 'storeAccessFault',
  8: 'ecallU',
  9: 'ecallS',
  11: 'ecallM',
  12: 'instructionPageFault',
  13: 'loadPageFault',
  15: 'storePageFault',
};

/** Interrupt codes (mcause bit 31 set) */
const INTERRUPTS: Record<number, string> = {
  1: 'supervisorSoftwareInterrupt',
  3: 'machineSoftwareInterrupt',
  5: 'supervisorTimerInterrupt',
  7: 'machineTimerInterrupt',
  9: 'supervisorExternalInterrupt',
  11: 'machineExternalInterrupt',
};

/** English names of the export formats (the UI translates the id through the "trace" namespace's cause.* keys) */
const ENGLISH: Record<string, string> = {
  instructionMisaligned: 'instruction address misaligned',
  instructionAccessFault: 'instruction access fault',
  illegalInstruction: 'illegal instruction',
  breakpoint: 'breakpoint',
  loadMisaligned: 'load address misaligned',
  loadAccessFault: 'load access fault',
  storeMisaligned: 'store address misaligned',
  storeAccessFault: 'store access fault',
  ecallU: 'environment call from U-mode',
  ecallS: 'environment call from S-mode',
  ecallM: 'environment call from M-mode',
  instructionPageFault: 'instruction page fault',
  loadPageFault: 'load page fault',
  storePageFault: 'store page fault',
  supervisorSoftwareInterrupt: 'supervisor software interrupt',
  machineSoftwareInterrupt: 'machine software interrupt',
  supervisorTimerInterrupt: 'supervisor timer interrupt',
  machineTimerInterrupt: 'machine timer interrupt',
  supervisorExternalInterrupt: 'supervisor external interrupt',
  machineExternalInterrupt: 'machine external interrupt',
  unknown: 'unknown cause',
};

export const isInterrupt = (mcause: number): boolean => (mcause & CAUSE_INTERRUPT) !== 0;

/** The id of a cause ("machineTimerInterrupt"; "unknown" for a code neither table has) */
export function causeId(mcause: number): string {
  const code = mcause & 0x7fffffff;
  return (isInterrupt(mcause) ? INTERRUPTS[code] : EXCEPTIONS[code]) ?? 'unknown';
}

/** The English name of a cause, for the text and JSON exports */
export const causeEnglish = (mcause: number): string => ENGLISH[causeId(mcause)];
