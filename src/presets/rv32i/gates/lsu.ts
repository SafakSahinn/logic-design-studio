// The gate-level load / store unit of the v3 template: the RTL unit's ports (units.ts), built from the gate library.
// Store: two zero-fill left shift stages move RS2 to the byte lane of the address (by 8 when ADDR[0], by 16 when
// ADDR[1]); the byte enables are the size's mask (1, 3 or 15) moved the same way, a few gates on a 2-to-4 decoder of
// the lane. Load: two right shift stages move the read word back, and the load extender sign- or zero-extends its
// byte or half word as funct3 says.
import type { CustomSubcircuit } from '../../../types/circuit';
import type { Pin } from '../sheet';
import { RV32I_GATE_IC_IDS } from './alu';
import { decoder2 } from './decoder';
import { and, bitsOf, busOf, GATE_COLORS, gateIc, or, place } from './lib';
import { aoCell } from './select';
import { zeroShiftStage } from './shifter';

/**
 * LDEXT: the loaded word D (already moved to the low bits) extended as F3 says: LB / LH (F3 0 / 1) copy bit 7 / 15 up,
 * LBU / LHU (4 / 5) put zeros there, LW (2) passes the word. Bits 7:0 always pass; bits 15:8 are D (half or word) or
 * the byte's sign; bits 31:16 are D (word), the byte's sign or the half's sign: an AND-OR cell per bit.
 */
export function loadExtend(): CustomSubcircuit {
  const ao2 = aoCell(2);
  const ao3 = aoCell(3);
  return gateIc(
    {
      name: 'ldext',
      title: 'Load Extender',
      chipCode: 'LDEXT',
      description: 'Extends a loaded byte, half word or word to 32 bits as funct3 says: LB / LH copy the sign bit (bit 7 / 15) into the bits above, LBU / LHU put zeros there, LW passes the word. Bits 7:0 pass; above them an AND-OR cell per bit picks D itself (a wide enough load), the byte\'s sign or the half word\'s sign (signed loads); none of them gives 0.',
      color: GATE_COLORS.arith,
    },
    (s) => {
      const D = s.input('D', 32);
      const F3 = s.input('F3', 3);
      s.col(1);
      const d = bitsOf(s, D, 32, 'D bits');
      const [f0, f1, f2] = bitsOf(s, F3, 3, 'funct3 bits');
      s.col(2);
      const nf1 = s.not(f1);
      const signed = s.not(f2);
      const byte = s.gate('and', [s.not(f0), nf1], 1, [], 'byte');
      const half = s.gate('and', [f0, nf1], 1, [], 'half');
      const halfUp = s.gate('or', [f0, f1], 1, [], 'half or word');
      const byteSign = s.gate('and', [byte, signed], 1, [], 'LB');
      const halfSign = s.gate('and', [half, signed], 1, [], 'LH');
      s.col(3);
      const y: Pin[] = d.slice(0, 8);
      for (let i = 8; i < 32; i++) {
        const ins: Record<string, Pin> = i < 16
          ? { S0: halfUp, D0: d[i], S1: byteSign, D1: d[7] }
          : { S0: f1, D0: d[i], S1: byteSign, D1: d[7], S2: halfSign, D2: d[15] };
        y.push(place(s, i < 16 ? ao2 : ao3, `bit ${i}`, `b${i}`, ins)('Y'));
      }
      s.col(4);
      s.output('Y', busOf(s, y, 'Y'), 32, 5);
    },
  );
}

/** The gate-level load / store unit */
export function gateLsu(): CustomSubcircuit {
  const [shl8, shl16, shr8, shr16] = [zeroShiftStage(3, true), zeroShiftStage(4, true), zeroShiftStage(3, false), zeroShiftStage(4, false)];
  const dec2 = decoder2(false);
  const ext = loadExtend();
  return gateIc(
    {
      name: 'rv32i_lsu',
      id: RV32I_GATE_IC_IDS.lsu,
      prefix: 'lsu',
      title: 'RV32I Load / Store Unit (gates)',
      chipCode: 'RV-LSU',
      description: 'Gate-level load / store unit, the same pins as the RTL one: two left shift stages (by 8 and 16 bits, as ADDR[0] and ADDR[1] say) move the store data to the byte lane of the address, gates on a 2-to-4 decoder of the lane make the byte enables (SB: one, SH: two, SW: four), two right shift stages move the loaded word back and the load extender sign- or zero-extends it (LB / LH / LW / LBU / LHU).',
      color: '#14b8a6',
    },
    (s) => {
      const addr = s.input('ADDR', 32);
      const F3 = s.input('F3', 3);
      const rs2 = s.input('RS2', 32);
      const rdata = s.input('RDATA', 32);
      s.col(1);
      const [l0, l1] = s.slice(addr, 32, [[0, 0], [1, 1]], 'lane bits');
      const [lane] = s.slice(addr, 32, [[0, 1]], 'byte lane');
      const [f0, f1] = s.slice(F3, 3, [[0, 0], [1, 1]], 'size bits');
      s.col(2);
      const w8 = place(s, shl8, 'store << 8', 'st8', { IN: rs2, S: l0 })('OUT');
      const r8 = place(s, shr8, 'load >> 8', 'ld8', { IN: rdata, S: l0 })('OUT');
      const L = place(s, dec2, 'lane', 'lane', { A: lane });
      s.col(3);
      const wdata = place(s, shl16, 'store << 16', 'st16', { IN: w8, S: l1 })('OUT');
      const shifted = place(s, shr16, 'load >> 16', 'ld16', { IN: r8, S: l1 })('OUT');
      // the size's mask m: bit 0 always, bit 1 for a half word or a word (m1), bits 2 and 3 for a word (F3[1])
      const m1 = s.gate('or', [f0, f1], 1, [], 'm1');
      const [L0, L1, L2, L3] = [0, 1, 2, 3].map((k) => L(`Y${k}`));
      const be = [
        L0,
        or(s, and(s, L0, m1), L1),
        or(s, and(s, L0, f1), and(s, L1, m1), L2),
        or(s, and(s, L0, f1), and(s, L1, f1), and(s, L2, m1), L3),
      ];
      s.col(4);
      const ldata = place(s, ext, 'extend', 'ext', { D: shifted, F3 })('Y');
      const BE = busOf(s, be, 'BE');
      s.output('WDATA', wdata, 32, 5);
      s.output('BE', BE, 4, 5);
      s.output('LDATA', ldata, 32, 5);
    },
  );
}
