// "UART from gates" lesson 1: the transmitter (docs/uart-from-gates.md step 1): a baud tick, BUSY, a 10-stage frame
// register, a bit counter, TX idling at 1, and one WR per button press.
import type { Lesson } from '../../types';
import { BIT_CYCLES, TX_PORTS, txStarter } from './circuits';

const UART_DOCS = [{ doc: 'uart-from-gates' }];
export const FORBID_UART = [{ part: 'uart' as const, reasonKey: 'forbid.uartPart' }];

export const txLesson: Lesson = {
  id: 'uartGates.tx',
  version: 1,
  titleKey: 'tx.title',
  summaryKey: 'tx.summary',
  minutes: 45,
  docs: UART_DOCS,
  starter: { kind: 'build', build: txStarter },
  roles: TX_PORTS,
  palette: { suggest: ['counter', 'flipFlopJK', 'shiftRegister', 'splitter', 'and', 'or', 'flipFlopD'], forbid: FORBID_UART },
  steps: [
    {
      id: 'timing',
      textKey: 'tx.timing.text',
      hints: [
        { key: 'tx.timing.hint1', level: 1, when: 'tooFewParts' },
        { key: 'tx.timing.hint2', level: 2 },
      ],
      highlight: [{ kind: 'toolbox', part: 'counter' }, { kind: 'toolbox', part: 'flipFlopJK' }],
      checks: [{ kind: 'forbid' }, { kind: 'partCount', part: 'counter', min: 1 }, { kind: 'partCount', part: 'flipFlopJK', min: 1 }],
    },
    {
      id: 'frame',
      textKey: 'tx.frame.text',
      hints: [
        { key: 'tx.frame.hint1', level: 1, when: 'tooFewParts' },
        { key: 'tx.frame.hint2', level: 2 },
      ],
      highlight: [{ kind: 'toolbox', part: 'shiftRegister' }],
      checks: [{ kind: 'forbid' }, { kind: 'partCount', part: 'shiftRegister', min: 1 }, { kind: 'partCount', part: 'counter', min: 2 }],
    },
    {
      id: 'send',
      textKey: 'tx.send.text',
      hints: [
        { key: 'tx.send.hint1', level: 1, when: 'serialFrame' },
        { key: 'tx.send.hint2', level: 2, when: 'serialFrame' },
        { key: 'tx.send.hint3', level: 3 },
      ],
      highlight: [{ kind: 'role', role: 'SEND' }],
      checks: [{ kind: 'forbid' }, { kind: 'serial', mode: 'tx', bytes: [0x41, 0x96, 0x00, 0xff], bitCycles: BIT_CYCLES, data: 'DIN', send: 'SEND' }],
    },
    {
      id: 'onePress',
      textKey: 'tx.onePress.text',
      learnedKey: 'tx.onePress.learned',
      hints: [
        { key: 'tx.onePress.hint1', level: 1, when: 'serialFrame' },
        { key: 'tx.onePress.hint2', level: 2 },
      ],
      highlight: [{ kind: 'toolbox', part: 'flipFlopD' }],
      checks: [{ kind: 'forbid' }, { kind: 'serial', mode: 'tx', bytes: [0x48, 0x69], bitCycles: BIT_CYCLES, data: 'DIN', send: 'SEND', hold: 60 }],
    },
  ],
};
