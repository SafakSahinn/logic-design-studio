// "Brick game" lesson 3: buttons and time (docs/brick-game.md step 3): the six buttons as the KEYS word, the TIMER
// counter, and the read path (two multiplexers) that lets the program load them.
import type { Lesson } from '../../types';
import { BRICK_DOCS, presetStarter, program, reg } from './check';
import { BRICK_KEYS_HELD, BRICK_KEYS_READ, BRICK_KEYS_ROW, BRICK_TIMER_DIFF, BRICK_TIMER_READ } from './programs';

export const brick3Lesson: Lesson = {
  id: 'brickGame.keys',
  version: 1,
  titleKey: 'keys.title',
  summaryKey: 'keys.summary',
  minutes: 35,
  requires: ['brickGame.field'],
  docs: BRICK_DOCS,
  starter: presetStarter(2),
  roles: [],
  palette: { suggest: ['pushbutton', 'splitter', 'bitExtender', 'counter', 'multiplexer'] },
  steps: [
    {
      id: 'keys',
      textKey: 'keys.keys.text',
      hints: [
        { key: 'keys.keys.hint1', level: 1, when: 'programSetup' },
        { key: 'keys.keys.hint2', level: 2, when: 'programResult' },
        { key: 'keys.keys.hint3', level: 3 },
      ],
      highlight: [{ kind: 'toolbox', part: 'pushbutton' }, { kind: 'toolbox', part: 'multiplexer' }],
      checks: [{ kind: 'partCount', part: 'pushbutton', min: 7 }, program(BRICK_KEYS_READ, [reg('ROW 0', BRICK_KEYS_ROW), reg('ROW 1', 0x2a)], BRICK_KEYS_HELD)],
    },
    {
      id: 'timer',
      textKey: 'keys.timer.text',
      learnedKey: 'keys.timer.learned',
      hints: [
        { key: 'keys.timer.hint1', level: 1, when: 'programSetup' },
        { key: 'keys.timer.hint2', level: 2, when: 'programResult' },
      ],
      highlight: [{ kind: 'toolbox', part: 'counter' }],
      checks: [program(BRICK_TIMER_READ, [reg('ROW 0', BRICK_TIMER_DIFF)])],
    },
  ],
};
