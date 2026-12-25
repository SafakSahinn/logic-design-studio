// The gate library and the gate-level unit ICs of the v3 RV32I template (docs/design/v3-gate-level-rv32i.md).
import type { CustomSubcircuit } from '../../../types/circuit';
import { addSub32, adder8, fullAdder, halfAdder, increment4, inverter32 } from './adder';
import { gateAlu } from './alu';
import { gateBru } from './bru';
import { gateBus } from './bus';
import { gateDec } from './dec';
import { gateImm } from './imm';
import { gateLsu, loadExtend } from './lsu';
import { gatePcu } from './pcu';
import { equal32, lessThan } from './compare';
import { decoder2, decoder3, decoder5 } from './decoder';
import { gateLibrary } from './lib';
import { bitwise32 } from './logic';
import { mux2Cell, mux2x32, mux4Cell, mux4x32 } from './mux';
import { readPort32 } from './readPort';
import { gateRegs } from './regs';
import { register32, register8 } from './register';
import { aoCell, orWords, selectWords } from './select';
import { reverse32, shiftStage, shifter32, zeroShiftStage } from './shifter';

export { RV32I_GATE_IC_IDS } from './alu';
export { gateIcId, gateLibrary } from './lib';
export { gateAlu, gateBru, gateBus, gateDec, gateImm, gateLsu, gatePcu, gateRegs };
export { mux2x32, mux4x32 };

/** The names of the eight unit ICs */
export type Rv32iUnitName = 'pcu' | 'dec' | 'imm' | 'regs' | 'alu' | 'bru' | 'lsu' | 'bus';

/** The gate-level unit ICs that replace the RTL ones (the same ports): all eight */
export function rv32iGateUnits(): Record<Rv32iUnitName, CustomSubcircuit> {
  return { pcu: gatePcu(), dec: gateDec(), imm: gateImm(), regs: gateRegs(), alu: gateAlu(), bru: gateBru(), lsu: gateLsu(), bus: gateBus() };
}

/**
 * Every block of the library, made (the ones the units do not use too: the 4:1 cell, the 8-bit register); each IC comes after the ICs it holds
 */
export function allGateIcs(): CustomSubcircuit[] {
  rv32iGateUnits();
  halfAdder();
  fullAdder();
  adder8();
  inverter32();
  addSub32();
  increment4();
  mux2Cell();
  mux4Cell();
  mux2x32();
  mux4x32();
  bitwise32('and');
  bitwise32('or');
  bitwise32('xor');
  shiftStage(0);
  reverse32();
  shifter32();
  for (const left of [true, false]) {
    zeroShiftStage(3, left);
    zeroShiftStage(4, left);
  }
  aoCell(2);
  aoCell(3);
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
  loadExtend();
  return gateLibrary();
}
