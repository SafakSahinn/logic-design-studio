// Lesson 8 of "From gates to RV32I": the register file (docs/design/lesson-mode.md section 8). Four 4-bit registers
// x0..x3, x0 always 0 as in RV32I: one write port (WA, WD, WE, written at the rising edge of CLK) and two read ports
// (RA1 -> RD1, RA2 -> RD2, combinational). Made of the student's register chips of lesson 7.
import type { Lesson, RoleSpec, SeqStep } from '../../types';
import { ioSheet, referenceDff, referenceReg4, type IoSpec } from './blocks';
import { BUILT_IN_MEMORY, REG4_PORTS } from './register';

export const REG_FILE_PORTS: RoleSpec[] = [
  { role: 'WA', dir: 'in', width: 2, aliases: ['WADDR', 'RD_ADDR', 'WRITE_ADDR'] },
  { role: 'WD', dir: 'in', width: 4, aliases: ['WDATA', 'WRITE_DATA', 'DIN'] },
  { role: 'WE', dir: 'in', width: 1, aliases: ['WEN', 'WRITE', 'EN'] },
  { role: 'CLK', dir: 'clock', width: 1, aliases: ['CLOCK', 'CK', 'SAAT'] },
  { role: 'RA1', dir: 'in', width: 2, aliases: ['RS1', 'RADDR1', 'A1'] },
  { role: 'RA2', dir: 'in', width: 2, aliases: ['RS2', 'RADDR2', 'A2'] },
  { role: 'RD1', dir: 'out', width: 4, aliases: ['DOUT1', 'Q1', 'R1'] },
  { role: 'RD2', dir: 'out', width: 4, aliases: ['DOUT2', 'Q2', 'R2'] },
];

export const REG_FILE_PREFIX = 'l8';
export const REG_FILE_IO: { ins: IoSpec[]; outs: IoSpec[] } = {
  ins: [{ role: 'WA', width: 2 }, { role: 'WD', width: 4 }, { role: 'WE' }, { role: 'CLK', part: 'clock' }, { role: 'RA1', width: 2 }, { role: 'RA2', width: 2 }],
  outs: [{ role: 'RD1', width: 4 }, { role: 'RD2', width: 4 }],
};

/** mulberry32, so the generated sequences are the same on every run */
function rng(seed: number) {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

interface RegFileSeq {
  seed: number;
  /** Random steps after the first writes */
  steps: number;
  /** Write and read x0 as well (else addresses 1..3 only) */
  zero: boolean;
  /** Read ports the steps read */
  ports: ('1' | '2')[];
}

/**
 * A sequence from the register file's model: first every register written once (read back on port 1), then random
 * writes (WE 0 or 1) and reads, some on a clock edge and some without one (a read is combinational). A read of a
 * register not written yet is not compared; x0 always reads 0.
 */
export function regFileSequence(o: RegFileSeq): SeqStep[] {
  const rand = rng(o.seed);
  const pick = (n: number) => Math.floor(rand() * n);
  const regs: (bigint | undefined)[] = [0n, undefined, undefined, undefined];
  const out: SeqStep[] = [];
  const read = (set: Record<string, bigint>, cur: Record<string, bigint>) => {
    const expect: Record<string, bigint> = {};
    for (const p of o.ports) {
      const v = regs[Number(set[`RA${p}`] ?? cur[`RA${p}`] ?? 0n)];
      if (v !== undefined) expect[`RD${p}`] = v;
    }
    return expect;
  };
  const cur: Record<string, bigint> = {};
  const step = (set: Record<string, bigint>, tick: boolean) => {
    if (tick && (set.WE ?? cur.WE) === 1n) {
      const wa = Number(set.WA ?? cur.WA ?? 0n);
      if (wa !== 0) regs[wa] = set.WD ?? cur.WD ?? 0n;
    }
    const expect = read(set, cur);
    Object.assign(cur, set);
    out.push({ set, tick, expect });
  };
  const lo = o.zero ? 0 : 1;
  for (const wa of [1, 2, 3]) step({ WA: BigInt(wa), WD: BigInt(1 + pick(15)), WE: 1n, RA1: BigInt(wa), ...(o.ports.includes('2') ? { RA2: BigInt(4 - wa) } : {}) }, true);
  for (let i = 0; i < o.steps; i++) {
    const set: Record<string, bigint> = {};
    if (rand() < 0.7) {
      set.WA = BigInt(lo + pick(4 - lo));
      set.WD = BigInt(pick(16));
      set.WE = rand() < 0.75 ? 1n : 0n;
    }
    for (const p of o.ports) set[`RA${p}`] = BigInt(lo + pick(4 - lo));
    step(set, rand() < 0.8);
  }
  if (o.zero) {
    step({ WA: 0n, WD: 0xfn, WE: 1n, RA1: 0n, ...(o.ports.includes('2') ? { RA2: 0n } : {}) }, true);
    step({ RA1: 1n }, false);
    step({ RA1: 0n }, true);
  }
  return out;
}

const WRITE_SEQ = regFileSequence({ seed: 81, steps: 24, zero: false, ports: ['1'] });
const ZERO_SEQ = regFileSequence({ seed: 82, steps: 24, zero: true, ports: ['1'] });
const FULL_SEQ = regFileSequence({ seed: 83, steps: 40, zero: true, ports: ['1', '2'] });

export const regFileLesson: Lesson = {
  id: 'gatesToCpu.regFile',
  version: 1,
  titleKey: 'regFile.title',
  summaryKey: 'regFile.summary',
  minutes: 35,
  requires: ['gatesToCpu.register'],
  docs: [{ doc: 'guide', chapter: 12 }],
  starter: {
    kind: 'continue',
    fromLesson: 'gatesToCpu.register',
    ic: 'reg4',
    build: () => ioSheet(REG_FILE_PREFIX, REG_FILE_IO.ins, REG_FILE_IO.outs),
    fallback: () => {
      const dff = referenceDff();
      return [dff, referenceReg4(dff)];
    },
  },
  roles: REG_FILE_PORTS,
  ics: [{ id: 'reg4', ports: REG4_PORTS, reference: true }],
  palette: {
    suggest: ['decoder', 'multiplexer', 'constant'],
    forbid: [...BUILT_IN_MEMORY, { ic: 'sub_rv32i_regs_v1', reasonKey: 'forbid.builtInMemory' }, { ic: 'sub_rv32i_regs_gate_v2', reasonKey: 'forbid.builtInMemory' }],
  },
  steps: [
    {
      id: 'registers',
      textKey: 'regFile.registers.text',
      hints: [
        { key: 'regFile.registers.hint1', level: 1 },
        { key: 'regFile.registers.hint2', level: 2, when: 'notConnected' },
      ],
      highlight: [{ kind: 'toolboxIc', ic: 'reg4' }],
      checks: [
        { kind: 'icUsed', ic: 'reg4', min: 3 },
        { kind: 'connected', from: { role: 'CLK' }, to: { ic: 'reg4', port: 'CLK' } },
        { kind: 'connected', from: { role: 'WD' }, to: { ic: 'reg4', port: 'D' } },
      ],
    },
    {
      id: 'write',
      textKey: 'regFile.write.text',
      hints: [
        { key: 'regFile.write.hint1', level: 1 },
        { key: 'regFile.write.hint2', level: 2, when: 'wrongSequence' },
        { key: 'regFile.write.hint3', level: 3 },
      ],
      highlight: [{ kind: 'toolbox', part: 'decoder' }, { kind: 'toolbox', part: 'multiplexer' }],
      checks: [
        { kind: 'forbid' },
        { kind: 'sequence', inputs: ['WA', 'WD', 'WE', 'RA1'], clock: 'CLK', outputs: ['RD1'], steps: WRITE_SEQ },
      ],
    },
    {
      id: 'zero',
      textKey: 'regFile.zero.text',
      hints: [
        { key: 'regFile.zero.hint1', level: 1 },
        { key: 'regFile.zero.hint2', level: 2, when: 'wrongSequence' },
      ],
      highlight: [{ kind: 'toolbox', part: 'constant' }],
      checks: [{ kind: 'sequence', inputs: ['WA', 'WD', 'WE', 'RA1'], clock: 'CLK', outputs: ['RD1'], steps: ZERO_SEQ }],
    },
    {
      id: 'read2',
      textKey: 'regFile.read2.text',
      learnedKey: 'regFile.read2.learned',
      hints: [{ key: 'regFile.read2.hint1', level: 1, when: 'wrongSequence' }],
      checks: [
        { kind: 'forbid' },
        { kind: 'sequence', inputs: ['WA', 'WD', 'WE', 'RA1', 'RA2'], clock: 'CLK', outputs: ['RD1', 'RD2'], steps: FULL_SEQ },
      ],
    },
    {
      id: 'package',
      textKey: 'regFile.package.text',
      hints: [{ key: 'regFile.package.hint1', level: 1, when: 'icPorts' }],
      checks: [
        { kind: 'icDefined', id: 'regfile', ports: REG_FILE_PORTS },
        { kind: 'sequence', on: { kind: 'ic', ic: 'regfile' }, inputs: ['WA', 'WD', 'WE', 'RA1', 'RA2'], clock: 'CLK', outputs: ['RD1', 'RD2'], steps: FULL_SEQ },
        { kind: 'forbid' },
      ],
    },
  ],
};
