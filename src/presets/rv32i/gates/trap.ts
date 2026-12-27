// The gate-level trap control of the privileged variant (docs/design/v4-gate-priv.md): the RTL TRAP's ports
// (privUnits.ts), built of gates: a NOR of the 32 mtvec bits says there is no handler, a few AND / OR gates decide
// interrupt, exception, halt, kill and hold, and the cause words are wiring of the pending lines. The constant bits of
// the causes (bit 31 of an interrupt's, bit 1 of every one, the zeros) come from a tie cell, a gate pair on MIE that
// is always 1 and its inverse, not from a constant part: so the chip stays pure (no delay on its outputs) like the
// plain gate-level decoders.
import type { CustomSubcircuit } from '../../../types/circuit';
import type { Pin } from '../sheet';
import { bitsOf, busOf, gateIc } from './lib';
import { RV32I_PRIV_GATE_IC_IDS } from './privIds';

/** The gate-level TRAP */
export function gateTrap(): CustomSubcircuit {
  return gateIc(
    {
      name: 'rv32i_trap',
      id: RV32I_PRIV_GATE_IC_IDS.trap,
      prefix: 'trap',
      title: 'RV32I Trap Control (gates)',
      chipCode: 'RV-TRAP',
      description: 'Gate-level trap control, the same pins as the RTL one: a NOR of the 32 bits of mtvec says there is no handler; AND / OR gates take an interrupt (INTR: mstatus.MIE = 1 and a pending line of PEND) or an exception (EXC: ILL or BAD, ECALL, EBREAK), or HALT instead without a handler, KILL the instruction\'s writes and HOLD the PC. The causes are wiring of the lines (MEI before MSI before MTI; illegal 2, EBREAK 3, ECALL 11); their constant bits come from a tie cell (MIE OR NOT MIE is always 1), so the chip has no constant part and settles with its gates.',
      color: '#f43f5e',
    },
    (s) => {
      const mie = s.input('MIE');
      const pend = s.input('PEND', 3);
      const mtvec = s.input('MTVEC', 32);
      const ill = s.input('ILL');
      const bad = s.input('BAD');
      const ecall = s.input('ECALL');
      const ebreak = s.input('EBREAK');
      s.col(1);
      const [msi, mti, mei] = bitsOf(s, pend, 3, 'MSI MTI MEI');
      const tv = bitsOf(s, mtvec, 32, 'mtvec bits');
      const nmie = s.not(mie);
      s.col(2);
      const tvz = s.gate('nor', tv, 1, [], 'mtvec = 0: no handler');
      const want = s.gate('and', [mie, s.gate('or', [msi, mti, mei])], 1, [], 'interrupt pending');
      const illegal = s.gate('or', [ill, bad], 1, [], 'illegal');
      const exc = s.gate('or', [illegal, ecall, ebreak], 1, [], 'exception');
      const one = s.gate('or', [mie, nmie], 1, [], 'tie 1');
      s.col(3);
      const handler = s.not(tvz);
      const zero = s.not(one);
      const intr = s.gate('and', [want, handler], 1, [], 'take interrupt');
      const ihalt = s.gate('and', [want, tvz], 1, [], 'interrupt, no handler');
      const excTaken = s.gate('and', [exc, handler], 1, [], 'take exception');
      const xhalt = s.gate('and', [exc, tvz], 1, [], 'exception, no handler');
      const illHalt = s.gate('and', [illegal, tvz], 1, [], 'illegal, no handler');
      const nIllegal = s.not(illegal);
      s.col(4);
      const kill = s.gate('or', [exc, ihalt], 1, [], 'kill');
      const halt = s.gate('or', [xhalt, ihalt], 1, [], 'halt');
      // without a handler ECALL / EBREAK step past themselves (as the plain template); an illegal instruction or an
      // interrupt leaves the PC on the instruction
      const hold = s.gate('or', [ihalt, illHalt], 1, [], 'hold PC');
      // interrupt causes 0x8000000B (MEI), 0x80000003 (MSI), 0x80000007 (MTI): bit 2 is MTI's, bit 3 MEI's
      const iBit2 = s.gate('nor', [mei, msi], 1, [], 'MTI cause');
      // exception causes 2 (illegal), 3 (EBREAK), 11 (ECALL): bit 0 is not illegal, bit 3 ECALL's
      const eBit3 = s.gate('nor', [illegal, ebreak], 1, [], 'ECALL cause');
      s.col(5);
      const word = (low: readonly Pin[], top: Pin, label: string) => busOf(s, [...low, ...Array.from({ length: 31 - low.length }, () => zero), top], label);
      const iCause = word([one, one, iBit2, mei], one, 'interrupt cause');
      const eCause = word([nIllegal, one, zero, eBit3], zero, 'exception cause');
      s.output('INTR', intr, 1, 6);
      s.output('ICAUSE', iCause, 32, 6);
      s.output('EXC', excTaken, 1, 6);
      s.output('ECAUSE', eCause, 32, 6);
      s.output('KILL', kill, 1, 6);
      s.output('HALT', halt, 1, 6);
      s.output('HOLD', hold, 1, 6);
    },
  );
}
