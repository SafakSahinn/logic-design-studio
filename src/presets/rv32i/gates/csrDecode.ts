// The CSR address decoders of the gate library (the privileged variant's CSR file, docs/design/v4-gate-priv.md): the
// group decoder of csr[11:4] and the CSR address decoder that turns a CSR number into "known / bad access", the write
// selects of the writable CSRs and the one-hot read select of the read multiplexer. Pure: gates only.
import type { CustomSubcircuit } from '../../../types/circuit';
import type { Pin } from '../sheet';
import { decoder2 } from './decoder';
import { bitsOf, busOf, GATE_COLORS, gateIc, place } from './lib';

/** The CSR groups (csr[11:4]) of the profile's CSRs */
export const CSR_GROUPS = [0x30, 0x34, 0xb0, 0xb8, 0xc0, 0xc8, 0xf1] as const;
const groupName = (g: number) => `G${g.toString(16).toUpperCase()}`;

/**
 * CSRGRP: one line per CSR group: G30 (mstatus .. mtvec), G34 (mscratch .. mip), GB0 / GB8 (mcycle, minstret and their
 * high halves), GC0 / GC8 (cycle, time, instret, high halves), GF1 (the ID CSRs): G = csr[11:4] is that number
 */
export function csrGroupDecoder(): CustomSubcircuit {
  return gateIc(
    {
      name: 'csrgrp',
      title: 'CSR Group Decoder',
      chipCode: 'CSRGRP',
      description: 'One line per group of the CSRs the privileged variant has, from G = csr[11:4]: G30 (0x300 - 0x30F), G34 (0x340 - 0x34F), GB0, GB8, GC0, GC8 and GF1. Each nibble of G is decoded once (an AND of its bits or their inverses for each value the groups use: 0, 1, 4, 8 below, 3, B, C, F above), and an AND2 of a high and a low line gives each group.',
      color: GATE_COLORS.decode,
    },
    (s) => {
      const G = s.input('G', 8);
      s.col(1);
      const g = bitsOf(s, G, 8, 'G bits');
      s.col(2);
      const n = g.map((x) => s.not(x));
      s.col(3);
      /** nibble `k` (0 low, 1 high) is `v` */
      const nib = (k: number, v: number) => s.gate('and', [0, 1, 2, 3].map((i) => ((v >> i) & 1 ? g[4 * k + i] : n[4 * k + i])), 1, [], `${k ? 'high' : 'low'} ${v.toString(16).toUpperCase()}`);
      const lows = new Map([0, 1, 4, 8].map((v) => [v, nib(0, v)] as const));
      const highs = new Map([3, 0xb, 0xc, 0xf].map((v) => [v, nib(1, v)] as const));
      s.col(4);
      const lines = CSR_GROUPS.map((grp) => s.gate('and', [highs.get(grp >> 4)!, lows.get(grp & 15)!], 1, [], groupName(grp)));
      CSR_GROUPS.forEach((grp, i) => s.output(groupName(grp), lines[i], 1, 5));
    },
  );
}

/** The writable CSRs, in the order of CSRADDR's W bits */
export const CSR_WRITABLE = ['mstatus', 'mie', 'mtvec', 'mscratch', 'mepc', 'mcause'] as const;
/** The words of the CSR read multiplexer, in the order of CSRADDR's RSEL bits */
export const CSR_READ_WORDS = ['mstatus', 'misa', 'mie', 'mtvec', 'mscratch', 'mepc', 'mcause', 'mip', 'timeLo', 'timeHi', 'instretLo', 'instretHi'] as const;

/**
 * CSRADDR: the CSR number A of a CSR instruction decoded: BAD (CSR = 1 and the CSR is not implemented, or CSRW = 1 on a
 * read-only one: csr[11:10] = 3), W (one line per writable CSR, CSR_WRITABLE, while WE = 1) and RSEL (the one-hot read
 * select, CSR_READ_WORDS: what the RTL CSR file's read multiplexers pick; none for the CSRs that read 0)
 */
export function csrAddressDecoder(): CustomSubcircuit {
  const grp = csrGroupDecoder();
  const dec2 = decoder2(false);
  return gateIc(
    {
      name: 'csraddr',
      title: 'CSR Address Decoder',
      chipCode: 'CSRADDR',
      description: 'Decodes the CSR number A (instruction bits 31:20): the group decoder of A[11:4] and two 2-to-4 decoders of A[3:0] give the CSRs the file has; BAD = 1 for a CSR instruction (CSR) on a CSR it has not, or a write (CSRW) to a read-only one (A[11:10] = 3). W has a line per writable CSR (mstatus, mie, mtvec, mscratch, mepc, mcause), gated by WE; RSEL is the one-hot select of the read multiplexer: mstatus, misa, mie, mtvec, mscratch, mepc, mcause, mip, then the low and high words of time (= mcycle, cycle) and of instret; the CSRs that read 0 select none.',
      color: GATE_COLORS.decode,
    },
    (s) => {
      const A = s.input('A', 12);
      const isCsr = s.input('CSR');
      const csrw = s.input('CSRW');
      const we = s.input('WE');
      s.col(1);
      const [loLo, loHi, G] = s.slice(A, 12, [[0, 1], [2, 3], [4, 11]], 'A[1:0] A[3:2] A[11:4]');
      const [a6, a7, a9, a10, a11] = s.slice(A, 12, [[6, 6], [7, 7], [9, 9], [10, 10], [11, 11]], 'A bits');
      s.col(2);
      const gp = place(s, grp, 'A[11:4]', 'grp', { G });
      const g = new Map(CSR_GROUPS.map((v) => [v, gp(groupName(v))] as const));
      const L = place(s, dec2, 'A[1:0]', 'lo', { A: loLo });
      const H = place(s, dec2, 'A[3:2]', 'hi', { A: loHi });
      const na11 = s.not(a11);
      const na6 = s.not(a6);
      const na7 = s.not(a7);
      s.col(3);
      // d_k: A[3:0] = k
      const d: Pin[] = [0, 1, 2, 3, 4, 5].map((k) => s.gate('and', [H(`Y${k >> 2}`), L(`Y${k & 3}`)], 1, [], `A[3:0] = ${k}`));
      const low30 = s.gate('and', [na11, na6], 1, [], '0x0xx, A[6] = 0');
      const low34 = s.gate('and', [na11, a6], 1, [], '0x0xx, A[6] = 1');
      const cnt = s.gate('and', [a11, s.gate('nand', [a10, a9])], 1, [], 'counters');
      const time = s.gate('or', [L('Y0'), L('Y1')], 1, [], 'cycle / time');
      s.col(4);
      const known = s.gate('or', [
        s.gate('and', [g.get(0x30)!, s.gate('or', [d[0], d[1], d[4], d[5]])], 1, [], 'mstatus misa mie mtvec'),
        s.gate('and', [g.get(0x34)!, s.gate('or', [d[0], d[1], d[2], d[3], d[4]])], 1, [], 'mscratch .. mip'),
        s.gate('and', [s.gate('or', [g.get(0xb0)!, g.get(0xb8)!]), s.gate('or', [d[0], d[2]])], 1, [], 'mcycle minstret (h)'),
        s.gate('and', [s.gate('or', [g.get(0xc0)!, g.get(0xc8)!]), s.gate('or', [d[0], d[1], d[2]])], 1, [], 'cycle time instret (h)'),
        s.gate('and', [g.get(0xf1)!, s.gate('or', [d[1], d[2], d[3], d[4]])], 1, [], 'IDs'),
      ], 1, [], 'implemented');
      const readOnly = s.gate('and', [a11, a10], 1, [], 'A[11:10] = 3');
      const cntLo = s.gate('and', [cnt, na7], 1, [], 'low words');
      const cntHi = s.gate('and', [cnt, a7], 1, [], 'high words');
      s.col(5);
      const bad = s.gate('and', [isCsr, s.gate('or', [s.not(known), s.gate('and', [csrw, readOnly])])], 1, [], 'bad CSR access');
      const w = ([[0x30, 0], [0x30, 4], [0x30, 5], [0x34, 0], [0x34, 1], [0x34, 2]] as const).map(([grpNo, k], i) =>
        s.gate('and', [we, g.get(grpNo)!, d[k]], 1, [], `write ${CSR_WRITABLE[i]}`),
      );
      const rsel = [
        ...[0, 1, 4, 5].map((k) => s.gate('and', [low30, d[k]], 1, [], CSR_READ_WORDS[[0, 1, 4, 5].indexOf(k)])),
        ...[0, 1, 2, 4].map((k, i) => s.gate('and', [low34, d[k]], 1, [], CSR_READ_WORDS[4 + i])),
        s.gate('and', [cntLo, time], 1, [], 'time'),
        s.gate('and', [cntHi, time], 1, [], 'timeh'),
        s.gate('and', [cntLo, L('Y2')], 1, [], 'instret'),
        s.gate('and', [cntHi, L('Y2')], 1, [], 'instreth'),
      ];
      s.col(6);
      s.output('BAD', bad, 1, 7);
      s.output('W', busOf(s, w, 'W'), CSR_WRITABLE.length, 7);
      s.output('RSEL', busOf(s, rsel, 'RSEL'), CSR_READ_WORDS.length, 7);
    },
  );
}
