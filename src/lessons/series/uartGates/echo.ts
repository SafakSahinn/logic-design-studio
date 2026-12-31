// "UART from gates" lesson 3: echo (docs/uart-from-gates.md step 3): the receiver's byte into the transmitter and one
// AND gate, ECHO = RXAV AND READY, on the receiver's RD and the transmitter's WR.
import type { Lesson } from '../../types';
import { BIT_CYCLES, echoStarter } from './circuits';
import { FORBID_UART } from './tx';

const text = (s: string) => Array.from(s, (ch) => ch.charCodeAt(0));

export const echoLesson: Lesson = {
  id: 'uartGates.echo',
  version: 1,
  titleKey: 'echo.title',
  summaryKey: 'echo.summary',
  minutes: 20,
  requires: ['uartGates.rx'],
  docs: [{ doc: 'uart-from-gates' }],
  starter: { kind: 'build', build: echoStarter },
  roles: [],
  palette: { suggest: ['and'], forbid: FORBID_UART },
  steps: [
    {
      id: 'loop',
      textKey: 'echo.loop.text',
      hints: [
        { key: 'echo.loop.hint1', level: 1, when: 'serialFrame' },
        { key: 'echo.loop.hint2', level: 2 },
      ],
      highlight: [{ kind: 'toolbox', part: 'and' }, { kind: 'starterPart', id: 'ge_rx_data' }],
      checks: [{ kind: 'forbid' }, { kind: 'serial', mode: 'echo', bytes: text('A'), bitCycles: BIT_CYCLES }],
    },
    {
      id: 'text',
      textKey: 'echo.text.text',
      learnedKey: 'echo.text.learned',
      hints: [{ key: 'echo.text.hint1', level: 1, when: 'serialFrame' }],
      checks: [{ kind: 'forbid' }, { kind: 'serial', mode: 'echo', bytes: text('Hi!\r\n'), bitCycles: BIT_CYCLES }],
    },
  ],
};
