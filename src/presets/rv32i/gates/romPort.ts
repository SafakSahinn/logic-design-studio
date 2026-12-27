// The gate-level twins of the ROM data port's two ICs (src/presets/rv32i/romPort.ts, docs/design/v4-gate-priv.md):
// the RTL ROMP's and AFAULT's ports, built of gates, so the option runs on the gate-level templates too. ROMP is a NOR
// of the four region bits and an AND; AFAULT a NOR of the 32 bits of mtvec, a few AND / OR gates and a gate a cause
// bit (cause 7 sets bits 2:0 and clears the rest), with no constant part: the chips stay pure as the other twins.
import type { CustomSubcircuit } from '../../../types/circuit';
import type { Pin } from '../sheet';
import { bitsOf, busOf, gateIc } from './lib';
import { RV32I_ROM_PORT_GATE_IC_IDS } from './privIds';

/** The gate-level ROMP */
export function gateRomp(): CustomSubcircuit {
  return gateIc(
    {
      name: 'rv32i_romp',
      id: RV32I_ROM_PORT_GATE_IC_IDS.romp,
      prefix: 'romp',
      title: 'RV32I ROM Data Port Select (gates)',
      chipCode: 'RV-ROMP',
      description: 'Gate-level ROM data port select, the same pins as the RTL one: a NOR of address bits 31:28 gives ROMSEL (the ROM region, 0x0xxx_xxxx), so a load reads the ROM\'s data port; an AND of it and MEMW gives SFAULT (a store to the ROM).',
      color: '#a16207',
    },
    (s) => {
      const addr = s.input('ADDR', 32);
      const memw = s.input('MEMW');
      s.col(1);
      const region = s.slice(addr, 32, [[28, 28], [29, 29], [30, 30], [31, 31]], 'addr[31:28]');
      s.col(2);
      const romSel = s.gate('nor', region, 1, [], 'ROM region');
      s.col(3);
      const fault = s.gate('and', [memw, romSel], 1, [], 'store to ROM');
      s.output('ROMSEL', romSel, 1, 4);
      s.output('SFAULT', fault, 1, 4);
    },
  );
}

/** The gate-level AFAULT */
export function gateAfault(): CustomSubcircuit {
  return gateIc(
    {
      name: 'rv32i_afault',
      id: RV32I_ROM_PORT_GATE_IC_IDS.afault,
      prefix: 'afault',
      title: 'RV32I Store Access Fault (gates)',
      chipCode: 'RV-AFAULT',
      description: 'Gate-level store access fault, the same pins as the RTL one: a store to the ROM (SFAULT) while TRAP takes no exception and does not halt (AND with NOT EXC, NOT HALT) is the fault; a NOR of the 32 bits of mtvec says there is no handler. OR gates add it to EXC (with a handler), KILL, HALT and HOLD (without one); the cause word is ECAUSE with bits 2:0 set (OR) and the others cleared (AND NOT) while it faults: cause 7. FAULT shows the fault.',
      color: '#b91c1c',
    },
    (s) => {
      const exc = s.input('EXC');
      const eCause = s.input('ECAUSE', 32);
      const kill = s.input('KILL');
      const halt = s.input('HALT');
      const hold = s.input('HOLD');
      const sfault = s.input('SFAULT');
      const mtvec = s.input('MTVEC', 32);
      s.col(1);
      const tv = bitsOf(s, mtvec, 32, 'mtvec bits');
      const ec = bitsOf(s, eCause, 32, 'cause bits');
      const nexc = s.not(exc);
      const nhalt = s.not(halt);
      s.col(2);
      const tvz = s.gate('nor', tv, 1, [], 'mtvec = 0: no handler');
      const fault = s.gate('and', [sfault, nexc, nhalt], 1, [], 'store access fault');
      s.col(3);
      const handler = s.not(tvz);
      const nfault = s.not(fault);
      const taken = s.gate('and', [fault, handler], 1, [], 'take it');
      const stop = s.gate('and', [fault, tvz], 1, [], 'no handler');
      s.col(4);
      const cause: Pin[] = ec.map((b, i) => (i < 3 ? s.gate('or', [b, fault], 1, [], `${i}`) : s.gate('and', [b, nfault], 1, [], `${i}`)));
      s.col(5);
      s.output('EXC', s.gate('or', [exc, taken], 1, [], 'EXC'), 1, 6);
      s.output('ECAUSE', busOf(s, cause, 'cause'), 32, 6);
      s.output('KILL', s.gate('or', [kill, fault], 1, [], 'KILL'), 1, 6);
      s.output('HALT', s.gate('or', [halt, stop], 1, [], 'HALT'), 1, 6);
      s.output('HOLD', s.gate('or', [hold, stop], 1, [], 'HOLD'), 1, 6);
      s.output('FAULT', fault, 1, 6);
    },
  );
}
