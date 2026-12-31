// "Brick game" lesson 4: score digits (docs/brick-game.md step 4): SCORE, HISCORE, LEVEL and LINES registers on the
// slot decoder, each cut into 4-bit groups for hex digits (the program writes BCD).
import type { Lesson } from '../../types';
import { BRICK_DOCS, presetStarter, program, reg } from './check';
import { BRICK_NUMBERS, BRICK_NUMBER_VALUES as V } from './programs';

export const brick4Lesson: Lesson = {
  id: 'brickGame.digits',
  version: 1,
  titleKey: 'digits.title',
  summaryKey: 'digits.summary',
  minutes: 30,
  requires: ['brickGame.keys'],
  docs: BRICK_DOCS,
  starter: presetStarter(3),
  roles: [],
  palette: { suggest: ['register', 'splitter', 'hexDigit'] },
  steps: [
    {
      id: 'score',
      textKey: 'digits.score.text',
      hints: [
        { key: 'digits.score.hint1', level: 1, when: 'programSetup' },
        { key: 'digits.score.hint2', level: 2, when: 'tooFewParts' },
      ],
      highlight: [{ kind: 'toolbox', part: 'hexDigit' }],
      checks: [{ kind: 'partCount', part: 'hexDigit', min: 6 }, program(BRICK_NUMBERS, [reg('SCORE', V.SCORE)])],
    },
    {
      id: 'numbers',
      textKey: 'digits.numbers.text',
      learnedKey: 'digits.numbers.learned',
      hints: [
        { key: 'digits.numbers.hint1', level: 1, when: 'programResult' },
        { key: 'digits.numbers.hint2', level: 2 },
      ],
      checks: [{ kind: 'partCount', part: 'hexDigit', min: 18 }, program(BRICK_NUMBERS, [reg('SCORE', V.SCORE), reg('HISCORE', V.HISCORE), reg('LEVEL', V.LEVEL), reg('LINES', V.LINES)])],
    },
  ],
};
