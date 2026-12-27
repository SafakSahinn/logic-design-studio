// RV32IM processor (Aşama 6f): decoder, disassembler, assembler ISA, core, PLIC and (v4) the timer / CLINT, the Sv32 MMU and the PMP. Exported through 'src/soc'.
import { registerNamespace } from '../../i18n';
import en from './locales/en.json';
import tr from './locales/tr.json';
import { RV32IM_NAMESPACE } from './assembler';

registerNamespace(RV32IM_NAMESPACE, { en, tr });

export { RV32IM_NAMESPACE, rv32imAssembler } from './assembler';
export { ABI_NAMES, REGISTER_NAMES, CSR_NAMES, csrName, registerIndex, decode } from './isa';
export type { Decoded, Op } from './isa';
export { disassembleWord, formatDecoded } from './disasm';
export { Rv32imCore, TRACE_ENTRIES, Cause, RV32IMA, RV32IMA_SU } from './cpu';
export type { RunState, TraceEntry, HaltInfo, Rv32imBusPort, RunResult, RunStopReason, Rv32imCoreOptions, PrivilegeLevel } from './cpu';
export { CsrFile, IMPLEMENTED_CSRS, SUPERVISOR_CSRS, MISA_VALUE, MIP_MEIP, MIP_MSIP, MIP_MTIP, MIP_SEIP, MIP_SSIP, MIP_STIP } from './csr';
export { Sv32Mmu, PRV_M, PRV_S, PRV_U } from './mmu';
export { Pmp, PMP_ENTRIES } from './pmp';
export { Rv32imClint, LDS_T_TIMER_BASE, LDS_T_TIMER_SIZE, LDS_T_TIMER_REGS, CLINT_DEFAULT_BASE, CLINT_SIZE, CLINT_REGS } from './clint';
export type { TimerLayout, Timebase, TimerOptions } from './clint';
export { Rv32imPlic, PLIC_DEFAULT_BASE, PLIC_SIZE, MAX_IRQS, PLIC_MAX_SOURCES, PLIC_CONTEXTS, PLIC_MAX_PRIORITY, PLIC_DEFAULT_PRIORITY, PLIC_REGS } from './plic';
