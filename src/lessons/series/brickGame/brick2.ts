// "Brick game" lesson 2: the play field (docs/brick-game.md step 2): the slot decoder and 20 row registers on the
// 10 x 20 dot matrix FIELD.
import type { Lesson } from '../../types';
import { BRICK_DOCS, presetStarter, program, reg } from './check';
import { BRICK_FIELD_FILL, BRICK_FIELD_ROWS, BRICK_SLOTS } from './programs';

export const brick2Lesson: Lesson = {
  id: 'brickGame.field',
  version: 1,
  titleKey: 'field.title',
  summaryKey: 'field.summary',
  minutes: 40,
  requires: ['brickGame.cpu'],
  docs: BRICK_DOCS,
  starter: presetStarter(1),
  roles: [],
  palette: { suggest: ['decoder', 'register', 'dotMatrix', 'splitter'] },
  steps: [
    {
      id: 'slots',
      textKey: 'field.slots.text',
      hints: [
        { key: 'field.slots.hint1', level: 1, when: 'programSetup' },
        { key: 'field.slots.hint2', level: 2, when: 'programResult' },
        { key: 'field.slots.hint3', level: 3 },
      ],
      highlight: [{ kind: 'toolbox', part: 'decoder' }],
      checks: [program(BRICK_SLOTS, [reg('ROW 0', 0x201), reg('ROW 1', 0x102)])],
    },
    {
      id: 'field',
      textKey: 'field.field.text',
      learnedKey: 'field.field.learned',
      hints: [
        { key: 'field.field.hint1', level: 1 },
        { key: 'field.field.hint2', level: 2, when: 'programResult' },
      ],
      highlight: [{ kind: 'toolbox', part: 'dotMatrix' }],
      checks: [{ kind: 'partCount', part: 'register', min: 21 }, program(BRICK_FIELD_FILL, [{ kind: 'matrix', label: 'FIELD', rows: BRICK_FIELD_ROWS }])],
    },
  ],
};
