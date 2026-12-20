// ISA description files (v2.0 C-1): an instruction set as data, and the table-driven assembler, decoder and
// disassembler made from it. Ships the RV32I description; step B loads the user's own files through compileIsa.
import { registerNamespace } from '../i18n';
import { ISA_NAMESPACE } from './codec';
import { compileIsa, type IsaFile, type IsaModel } from './model';
import en from './locales/en.json';
import tr from './locales/tr.json';
import rv32iFile from './rv32i.json';

registerNamespace(ISA_NAMESPACE, { en, tr });

export { ISA_NAMESPACE, decodeWord, disassemble, encodeInstruction, formatOperand } from './codec';
export type { DecodedWord, IsaError, OperandValue } from './codec';
export { compileIsa, IsaFileError } from './model';
export type { IsaFile, IsaModel, InstructionModel, PseudoModel, OperandType } from './model';
export { isaAssembler } from './assembler';

let rv32i: IsaModel | null = null;

/** The compiled RV32I description (compiled on first use) */
export function rv32iModel(): IsaModel {
  rv32i ??= compileIsa(rv32iFile as unknown as IsaFile);
  return rv32i;
}
