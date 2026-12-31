// "Brick game" lesson 6: the complete game (docs/brick-game.md step 6): the 4 x 4 NEXT matrix on slots 20-23, then
// the game itself (the Brick 6 sample, as its preset loads it) runs to its title screen.
import type { Lesson } from '../../types';
import { BRICK_DOCS, presetStarter, program } from './check';
import { brickImageWords } from './circuits';
import { BRICK_NEXT_FILL, BRICK_NEXT_ROWS } from './programs';

/** The field the game shows on its title screen (tests/rv32i-games/brick.ts TITLE), and a cycle count it stands at */
export const TITLE_ROWS = [0, 0, 0, 0x020, 0x070, 0, 0, 0, 0, 0, 0, 0, 0, 0x200, 0x301, 0x383, 0x3cf, 0x3ef, 0x3fb, 0x3fe];
export const TITLE_CYCLES = 4000;

export const brick6Lesson: Lesson = {
  id: 'brickGame.game',
  version: 1,
  titleKey: 'game.title',
  summaryKey: 'game.summary',
  minutes: 20,
  requires: ['brickGame.sound'],
  docs: BRICK_DOCS,
  starter: presetStarter(5),
  roles: [],
  palette: { suggest: ['register', 'dotMatrix'] },
  steps: [
    {
      id: 'next',
      textKey: 'game.next.text',
      hints: [
        { key: 'game.next.hint1', level: 1, when: 'programSetup' },
        { key: 'game.next.hint2', level: 2, when: 'programResult' },
      ],
      highlight: [{ kind: 'toolbox', part: 'dotMatrix' }],
      checks: [program(BRICK_NEXT_FILL, [{ kind: 'matrix', label: 'NEXT', rows: BRICK_NEXT_ROWS }])],
    },
    {
      id: 'play',
      textKey: 'game.play.text',
      learnedKey: 'game.play.learned',
      hints: [{ key: 'game.play.hint1', level: 1, when: 'programResult' }],
      checks: [{ kind: 'partCount', part: 'dotMatrix', min: 2 }, { kind: 'program', program: { words: () => brickImageWords(6) }, cycles: TITLE_CYCLES, until: 'cycles', expect: [{ kind: 'matrix', label: 'FIELD', rows: TITLE_ROWS }] }],
    },
  ],
};
