// Lesson 7 of "From gates to RV32I": one-bit memory to a register (docs/design/lesson-mode.md section 8). An SR latch
// of two NOR gates, the D latch, the rising-edge D flip-flop of two latches (packaged), then the 4-bit register with
// enable and reset made of four of those flip-flops (packaged for the register file). Each part names its own
// signals; the checks are clocked sequences.
import type { Lesson, PartForbid, RoleSpec, SeqStep } from '../../types';
import { ioSheet, type IoSpec } from './blocks';

const ROLE_D: RoleSpec = { role: 'D', dir: 'in', width: 1, aliases: ['DATA', 'IN'] };
const ROLE_Q: RoleSpec = { role: 'Q', dir: 'out', width: 1, aliases: ['OUT'] };
const ROLE_CLK: RoleSpec = { role: 'CLK', dir: 'clock', width: 1, aliases: ['CLOCK', 'CK', 'SAAT'] };

export const LATCH_PORTS: RoleSpec[] = [
  { role: 'S', dir: 'in', width: 1, aliases: ['SET'] },
  { role: 'R', dir: 'in', width: 1, aliases: ['RESET'] },
  ROLE_Q,
];
export const D_LATCH_PORTS: RoleSpec[] = [ROLE_D, { role: 'EN', dir: 'in', width: 1, aliases: ['E', 'ENABLE', 'G'] }, ROLE_Q];
export const DFF_PORTS: RoleSpec[] = [ROLE_D, ROLE_CLK, ROLE_Q];

const REG_D: RoleSpec = { role: 'D', dir: 'in', width: 4, aliases: ['DATA', 'IN', 'DIN'] };
const REG_Q: RoleSpec = { role: 'Q', dir: 'out', width: 4, aliases: ['OUT', 'DOUT'] };
const REG_EN: RoleSpec = { role: 'EN', dir: 'in', width: 1, aliases: ['E', 'ENABLE', 'LOAD', 'LD', 'WE'] };
const REG_RST: RoleSpec = { role: 'RST', dir: 'in', width: 1, aliases: ['RESET', 'CLR', 'CLEAR'] };
export const REG4_PORTS: RoleSpec[] = [REG_D, REG_EN, REG_RST, ROLE_CLK, REG_Q];

export const REGISTER_PREFIX = 'l7';
export const LATCH_IO: { ins: IoSpec[]; outs: IoSpec[] } = { ins: [{ role: 'S' }, { role: 'R' }], outs: [{ role: 'Q' }] };

/** Built-in memory parts: the lesson builds memory from gates */
export const BUILT_IN_MEMORY: PartForbid[] = (['srLatch', 'flipFlopD', 'flipFlopT', 'flipFlopJK', 'flipFlopSR', 'register', 'counter', 'shiftRegister', 'ram', 'dualRam'] as const).map((part) => ({
  part,
  reasonKey: 'forbid.builtInMemory',
}));
const BUILT_IN_LATCH_IC: PartForbid = { ic: 'sub_builtin_sr_latch', reasonKey: 'forbid.builtInMemory' };

const s = (set: Record<string, bigint>, expect?: Record<string, bigint>, tick = false): SeqStep => ({ set, expect, tick });

/** SR latch: reset, hold, set, hold, reset, hold, set, hold */
export const LATCH_SEQ: SeqStep[] = [
  s({ R: 1n }, { Q: 0n }),
  s({ R: 0n }, { Q: 0n }),
  s({ S: 1n }, { Q: 1n }),
  s({ S: 0n }, { Q: 1n }),
  s({ R: 1n }, { Q: 0n }),
  s({ R: 0n }, { Q: 0n }),
  s({ S: 1n }, { Q: 1n }),
  s({ S: 0n }, { Q: 1n }),
];

/** D latch: Q follows D while EN = 1 and holds while EN = 0 */
export const D_LATCH_SEQ: SeqStep[] = [
  s({ EN: 1n, D: 0n }, { Q: 0n }),
  s({ D: 1n }, { Q: 1n }),
  s({ D: 0n }, { Q: 0n }),
  s({ D: 1n }, { Q: 1n }),
  s({ EN: 0n }, { Q: 1n }),
  s({ D: 0n }, { Q: 1n }),
  s({ D: 1n }, { Q: 1n }),
  s({ D: 0n }, { Q: 1n }),
  s({ EN: 1n }, { Q: 0n }),
  s({ EN: 0n }, { Q: 0n }),
  s({ D: 1n }, { Q: 0n }),
];

/**
 * D flip-flop: Q takes D at the rising edge only. D changes while CLK is low (a latch open on 0 would follow) and
 * while CLK is held high (a latch open on 1 would follow), and the falling edge must not load either.
 */
export const DFF_SEQ: SeqStep[] = [
  s({ D: 0n }, { Q: 0n }, true),
  s({ D: 1n }, { Q: 0n }),
  s({}, { Q: 1n }, true),
  s({ D: 0n }, { Q: 1n }),
  s({}, { Q: 0n }, true),
  s({ D: 1n }, { Q: 1n }, true),
  s({ CLK: 1n }, { Q: 1n }),
  s({ D: 0n }, { Q: 1n }),
  s({ CLK: 0n }, { Q: 1n }),
  s({}, { Q: 0n }, true),
  s({ D: 1n }, { Q: 0n }),
  s({}, { Q: 1n }, true),
  s({}, { Q: 1n }, true),
];

/** Four flip-flops side by side: Q takes D at every rising edge */
export const REG_BITS_SEQ: SeqStep[] = [0x5n, 0xan, 0xfn, 0x0n, 0x9n, 0x6n, 0x3n, 0xcn].flatMap((d, i) => [
  s({ D: d }, i === 0 ? undefined : { Q: [0x5n, 0xan, 0xfn, 0x0n, 0x9n, 0x6n, 0x3n][i - 1] }),
  s({}, { Q: d }, true),
]);

/** Enable: EN = 0 keeps Q through clock edges, EN = 1 loads D */
export const REG_ENABLE_SEQ: SeqStep[] = [
  s({ EN: 1n, D: 0x3n }, { Q: 0x3n }, true),
  s({ EN: 0n, D: 0xcn }, { Q: 0x3n }, true),
  s({}, { Q: 0x3n }, true),
  s({ EN: 1n }, { Q: 0xcn }, true),
  s({ D: 0x7n }, { Q: 0xcn }),
  s({}, { Q: 0x7n }, true),
  s({ EN: 0n, D: 0x0n }, { Q: 0x7n }, true),
  s({ EN: 1n, D: 0xan }, { Q: 0xan }, true),
  s({ EN: 0n, D: 0x5n }, { Q: 0xan }, true),
];

/** Reset: RST = 1 clears Q at the clock edge, with EN = 0 as well; it comes first, from power-up */
export const REG_RESET_SEQ: SeqStep[] = [
  s({ RST: 1n }, { Q: 0n }, true),
  s({ RST: 0n, EN: 1n, D: 0x9n }, { Q: 0x9n }, true),
  s({ RST: 1n }, { Q: 0x9n }),
  s({}, { Q: 0n }, true),
  s({ RST: 0n, D: 0xen }, { Q: 0xen }, true),
  s({ EN: 0n, D: 0x1n }, { Q: 0xen }, true),
  s({ RST: 1n }, { Q: 0n }, true),
  s({ RST: 0n }, { Q: 0n }, true),
  s({ EN: 1n, D: 0xfn }, { Q: 0xfn }, true),
  s({ RST: 1n, D: 0x6n }, { Q: 0n }, true),
];

/** The packaged register: reset, then the enable sequence */
export const REG4_SEQ: SeqStep[] = [...REG_RESET_SEQ, s({ RST: 0n }), ...REG_ENABLE_SEQ];

const forbid: PartForbid[] = [...BUILT_IN_MEMORY, BUILT_IN_LATCH_IC];

export const registerLesson: Lesson = {
  id: 'gatesToCpu.register',
  version: 1,
  titleKey: 'register.title',
  summaryKey: 'register.summary',
  minutes: 40,
  docs: [{ doc: 'guide', chapter: 9 }],
  starter: { kind: 'build', build: () => ioSheet(REGISTER_PREFIX, LATCH_IO.ins, LATCH_IO.outs) },
  roles: LATCH_PORTS,
  palette: { suggest: ['nor', 'and', 'not', 'multiplexer'], forbid },
  steps: [
    {
      id: 'latch',
      textKey: 'register.latch.text',
      hints: [
        { key: 'register.latch.hint1', level: 1 },
        { key: 'register.latch.hint2', level: 2, when: 'wrongSequence' },
        { key: 'register.latch.hint3', level: 3 },
      ],
      highlight: [{ kind: 'toolbox', part: 'nor' }],
      checks: [
        { kind: 'forbid' },
        { kind: 'partCount', part: ['nor', 'norSmall'], min: 2 },
        { kind: 'sequence', inputs: ['S', 'R'], outputs: ['Q'], steps: LATCH_SEQ },
      ],
    },
    {
      id: 'dLatch',
      textKey: 'register.dLatch.text',
      roles: D_LATCH_PORTS,
      hints: [
        { key: 'register.dLatch.hint1', level: 1 },
        { key: 'register.dLatch.hint2', level: 2, when: 'wrongSequence' },
      ],
      highlight: [{ kind: 'toolbox', part: 'and' }],
      checks: [
        { kind: 'forbid' },
        { kind: 'sequence', inputs: ['D', 'EN'], outputs: ['Q'], steps: D_LATCH_SEQ },
      ],
    },
    {
      id: 'flipFlop',
      textKey: 'register.flipFlop.text',
      learnedKey: 'register.flipFlop.learned',
      roles: DFF_PORTS,
      hints: [
        { key: 'register.flipFlop.hint1', level: 1 },
        { key: 'register.flipFlop.hint2', level: 2, when: 'wrongSequence' },
        { key: 'register.flipFlop.hint3', level: 3 },
      ],
      checks: [
        { kind: 'forbid' },
        { kind: 'sequence', inputs: ['D'], clock: 'CLK', outputs: ['Q'], steps: DFF_SEQ },
      ],
    },
    {
      id: 'packageFlipFlop',
      textKey: 'register.packageFlipFlop.text',
      roles: DFF_PORTS,
      hints: [{ key: 'register.packageFlipFlop.hint1', level: 1, when: 'icMissing' }],
      checks: [
        { kind: 'icDefined', id: 'dff', ports: DFF_PORTS },
        { kind: 'sequence', on: { kind: 'ic', ic: 'dff' }, inputs: ['D'], clock: 'CLK', outputs: ['Q'], steps: DFF_SEQ },
        { kind: 'forbid' },
      ],
    },
    {
      id: 'bits',
      textKey: 'register.bits.text',
      roles: [REG_D, ROLE_CLK, REG_Q],
      hints: [
        { key: 'register.bits.hint1', level: 1, when: 'roleMissing' },
        { key: 'register.bits.hint2', level: 2, when: 'wrongSequence' },
      ],
      highlight: [{ kind: 'toolboxIc', ic: 'dff' }],
      checks: [
        { kind: 'icUsed', ic: 'dff', min: 4 },
        { kind: 'sequence', inputs: ['D'], clock: 'CLK', outputs: ['Q'], steps: REG_BITS_SEQ },
      ],
    },
    {
      id: 'enable',
      textKey: 'register.enable.text',
      roles: [REG_D, REG_EN, ROLE_CLK, REG_Q],
      hints: [
        { key: 'register.enable.hint1', level: 1 },
        { key: 'register.enable.hint2', level: 2, when: 'wrongSequence' },
        { key: 'register.enable.hint3', level: 3 },
      ],
      highlight: [{ kind: 'toolbox', part: 'multiplexer' }],
      checks: [
        { kind: 'forbid' },
        { kind: 'sequence', inputs: ['D', 'EN'], clock: 'CLK', outputs: ['Q'], steps: REG_ENABLE_SEQ },
      ],
    },
    {
      id: 'reset',
      textKey: 'register.reset.text',
      roles: REG4_PORTS,
      hints: [
        { key: 'register.reset.hint1', level: 1 },
        { key: 'register.reset.hint2', level: 2, when: 'wrongSequence' },
      ],
      checks: [
        { kind: 'forbid' },
        { kind: 'sequence', inputs: ['D', 'EN', 'RST'], clock: 'CLK', outputs: ['Q'], steps: REG_RESET_SEQ },
      ],
    },
    {
      id: 'package',
      textKey: 'register.package.text',
      learnedKey: 'register.package.learned',
      roles: REG4_PORTS,
      hints: [{ key: 'register.package.hint1', level: 1, when: 'icPorts' }],
      checks: [
        { kind: 'icDefined', id: 'reg4', ports: REG4_PORTS },
        { kind: 'sequence', on: { kind: 'ic', ic: 'reg4' }, inputs: ['D', 'EN', 'RST'], clock: 'CLK', outputs: ['Q'], steps: REG4_SEQ },
        { kind: 'forbid' },
      ],
    },
  ],
};
