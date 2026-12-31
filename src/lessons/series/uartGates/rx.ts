// "UART from gates" lesson 2: the receiver (docs/uart-from-gates.md step 2): start detection, sampling in the middle
// of each bit, a 9-stage shift register, the byte register DOUT and RXAV.
import type { Lesson } from '../../types';
import { BIT_CYCLES, RX_PORTS, rxStarter } from './circuits';
import { FORBID_UART } from './tx';

const BYTES = [0x41, 0x5a, 0x00, 0xff, 0x96];

export const rxLesson: Lesson = {
  id: 'uartGates.rx',
  version: 1,
  titleKey: 'rx.title',
  summaryKey: 'rx.summary',
  minutes: 40,
  requires: ['uartGates.tx'],
  docs: [{ doc: 'uart-from-gates' }],
  starter: { kind: 'build', build: rxStarter },
  roles: RX_PORTS,
  palette: { suggest: ['not', 'flipFlopJK', 'counter', 'shiftRegister', 'splitter', 'register'], forbid: FORBID_UART },
  steps: [
    {
      id: 'detect',
      textKey: 'rx.detect.text',
      hints: [{ key: 'rx.detect.hint1', level: 1, when: 'tooFewParts' }],
      highlight: [{ kind: 'toolbox', part: 'flipFlopJK' }],
      checks: [{ kind: 'forbid' }, { kind: 'partCount', part: 'flipFlopJK', min: 1 }, { kind: 'partCount', part: 'counter', min: 1 }],
    },
    {
      id: 'shift',
      textKey: 'rx.shift.text',
      hints: [{ key: 'rx.shift.hint1', level: 1, when: 'tooFewParts' }],
      highlight: [{ kind: 'toolbox', part: 'shiftRegister' }],
      checks: [{ kind: 'forbid' }, { kind: 'partCount', part: 'shiftRegister', min: 1 }, { kind: 'partCount', part: 'counter', min: 2 }],
    },
    {
      id: 'byte',
      textKey: 'rx.byte.text',
      hints: [
        { key: 'rx.byte.hint1', level: 1, when: 'serialFrame' },
        { key: 'rx.byte.hint2', level: 2, when: 'serialFrame' },
        { key: 'rx.byte.hint3', level: 3 },
      ],
      highlight: [{ kind: 'role', role: 'DOUT' }],
      checks: [{ kind: 'forbid' }, { kind: 'serial', mode: 'rx', bytes: BYTES, bitCycles: BIT_CYCLES, dout: 'DOUT', avail: 'RXAV' }],
    },
    {
      id: 'rxav',
      textKey: 'rx.rxav.text',
      learnedKey: 'rx.rxav.learned',
      hints: [{ key: 'rx.rxav.hint1', level: 1, when: 'serialFrame' }],
      highlight: [{ kind: 'role', role: 'RXAV' }, { kind: 'role', role: 'RD' }],
      checks: [{ kind: 'forbid' }, { kind: 'serial', mode: 'rx', bytes: BYTES, bitCycles: BIT_CYCLES, dout: 'DOUT', avail: 'RXAV', read: 'RD' }],
    },
  ],
};
