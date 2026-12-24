// The gate-level bus (address) decoder of the v3 template: the RTL decoder's ports (units.ts), built of gates: RAM is
// address region 0x1 (ADDR[31:28] = 0001), MMIO region 0xF (1111), each an AND of the four region bits or their
// inverses; the write enables add MEMW; the MMIO register number (ADDR[6:2]) is wiring.
import type { CustomSubcircuit } from '../../../types/circuit';
import { RV32I_MMIO_REG_BITS } from '../memoryMap';
import { RV32I_GATE_IC_IDS } from './alu';
import { gateIc } from './lib';

/** The gate-level bus decoder */
export function gateBus(): CustomSubcircuit {
  return gateIc(
    {
      name: 'rv32i_bus',
      id: RV32I_GATE_IC_IDS.bus,
      prefix: 'bus',
      title: 'RV32I Bus Decoder (gates)',
      chipCode: 'RV-BUS',
      description: 'Gate-level address decoder, the same pins as the RTL one: RAM is selected when ADDR[31:28] = 0001 (0x1000_0000), MMIO when it is 1111 (0xF000_0000), an AND gate of the four region bits or their inverses each; RAMWE and MMIOWE add MEMW. MMIOREG is address bits 6:2 (32 registers).',
      color: '#64748b',
    },
    (s) => {
      const addr = s.input('ADDR', 32);
      const memw = s.input('MEMW');
      s.col(1);
      const [reg, a28, a29, a30, a31] = s.slice(addr, 32, [[2, 2 + RV32I_MMIO_REG_BITS - 1], [28, 28], [29, 29], [30, 30], [31, 31]], 'region');
      s.col(2);
      const ram = s.gate('and', [a28, s.not(a29), s.not(a30), s.not(a31)], 1, [], 'RAM (0x1)');
      const mmio = s.gate('and', [a28, a29, a30, a31], 1, [], 'MMIO (0xF)');
      s.col(3);
      const ramWe = s.gate('and', [memw, ram], 1, [], 'RAMWE');
      const mmioWe = s.gate('and', [memw, mmio], 1, [], 'MMIOWE');
      s.output('RAMWE', ramWe, 1, 4);
      s.output('MMIOWE', mmioWe, 1, 4);
      s.output('MMIOSEL', mmio, 1, 4);
      s.output('MMIOREG', reg, RV32I_MMIO_REG_BITS, 4);
    },
  );
}
