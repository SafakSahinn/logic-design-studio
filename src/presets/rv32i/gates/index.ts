// The gate library and the gate-level unit ICs of the v3 RV32I template (docs/design/v3-gate-level-rv32i.md).
import type { CustomSubcircuit } from '../../../types/circuit';
import { addSub32, adder8, fullAdder, halfAdder, inverter32 } from './adder';
import { gateAlu } from './alu';
import { equal32, lessThan } from './compare';
import { decoder2, decoder3, decoder5 } from './decoder';
import { gateLibrary } from './lib';
import { bitwise32 } from './logic';
import { mux2Cell, mux2x32, mux4Cell } from './mux';
import { readPort32 } from './readPort';
import { gateRegs } from './regs';
import { register32, register8 } from './register';
import { aoCell, orWords, selectWords } from './select';
import { reverse32, shiftStage, shifter32 } from './shifter';

export { RV32I_GATE_IC_IDS } from './alu';
export { gateIcId, gateLibrary } from './lib';
export { gateAlu, gateRegs };

/** The gate-level unit ICs that replace RTL ones (same ports): the ALU and the register file */
export function rv32iGateUnits(): { alu: CustomSubcircuit; regs: CustomSubcircuit } {
  return { alu: gateAlu(), regs: gateRegs() };
}

/**
 * Every block of the library, made (the ones the units do not use too: the half adder, the 4:1 cell, the 32-bit 2:1
 * multiplexer, the equality comparator); each IC comes after the ICs it holds
 */
export function allGateIcs(): CustomSubcircuit[] {
  rv32iGateUnits();
  halfAdder();
  fullAdder();
  adder8();
  inverter32();
  addSub32();
  mux2Cell();
  mux4Cell();
  mux2x32();
  bitwise32('and');
  bitwise32('or');
  bitwise32('xor');
  shiftStage(0);
  reverse32();
  shifter32();
  aoCell(8);
  selectWords(8);
  orWords(4);
  decoder2(false);
  decoder2(true);
  decoder3();
  decoder5(false);
  decoder5(true);
  register8();
  register32();
  readPort32();
  lessThan();
  equal32();
  return gateLibrary();
}
