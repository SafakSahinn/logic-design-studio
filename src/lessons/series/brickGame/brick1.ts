// "Brick game" lesson 1: processor and memory (docs/brick-game.md step 1): the clock, RESET, HALTED and the CPU clock,
// the CPU IC with its ROM and RAM, the region decoder and one LED row on the I/O region.
import type { Lesson } from '../../types';
import { BRICK_DOCS, program } from './check';
import { brick1Starter, brickIcs } from './circuits';
import { BRICK_LEDROW, BRICK_LEDROW_ROW, BRICK_RAM, BRICK_RUN } from './programs';

export const brick1Lesson: Lesson = {
  id: 'brickGame.cpu',
  version: 1,
  titleKey: 'cpu.title',
  summaryKey: 'cpu.summary',
  minutes: 40,
  docs: BRICK_DOCS,
  starter: { kind: 'build', build: brick1Starter, ics: brickIcs },
  roles: [],
  palette: { suggest: ['register', 'and', 'not', 'splitter', 'decoder', 'dotMatrix'] },
  steps: [
    {
      id: 'run',
      textKey: 'cpu.run.text',
      hints: [
        { key: 'cpu.run.hint1', level: 1, when: 'programSetup' },
        { key: 'cpu.run.hint2', level: 2, when: 'programTimeout' },
        { key: 'cpu.run.hint3', level: 3 },
      ],
      highlight: [{ kind: 'starterPart', id: 'rv_cpu' }, { kind: 'starterPart', id: 'rv_imem' }, { kind: 'toolbox', part: 'register' }],
      checks: [program(BRICK_RUN, [{ kind: 'lockstep' }])],
    },
    {
      id: 'ram',
      textKey: 'cpu.ram.text',
      hints: [
        { key: 'cpu.ram.hint1', level: 1 },
        { key: 'cpu.ram.hint2', level: 2, when: 'programDiverged' },
        { key: 'cpu.ram.hint3', level: 3 },
      ],
      highlight: [{ kind: 'starterPart', id: 'rv_dmem' }, { kind: 'toolbox', part: 'decoder' }],
      checks: [program(BRICK_RAM, [{ kind: 'lockstep' }])],
    },
    {
      id: 'ledrow',
      textKey: 'cpu.ledrow.text',
      learnedKey: 'cpu.ledrow.learned',
      hints: [
        { key: 'cpu.ledrow.hint1', level: 1, when: 'programSetup' },
        { key: 'cpu.ledrow.hint2', level: 2, when: 'programResult' },
      ],
      highlight: [{ kind: 'toolbox', part: 'dotMatrix' }],
      checks: [program(BRICK_LEDROW, [{ kind: 'matrix', label: 'LED ROW', rows: [BRICK_LEDROW_ROW] }])],
    },
  ],
};
