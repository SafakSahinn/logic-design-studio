// "Brick game" lesson 5: sound (docs/brick-game.md step 5): the SOUND register and the buzzer: bit 4 turns it on,
// bits 3:0 are the note.
import type { Lesson } from '../../types';
import { BRICK_DOCS, presetStarter, program, reg } from './check';
import { BRICK_SOUND, BRICK_SOUND_VALUE } from './programs';

const pin = (name: string, value: number) => ({ kind: 'register' as const, label: 'BUZZER', part: 'buzzer' as const, pin: name, value });

export const brick5Lesson: Lesson = {
  id: 'brickGame.sound',
  version: 1,
  titleKey: 'sound.title',
  summaryKey: 'sound.summary',
  minutes: 15,
  requires: ['brickGame.digits'],
  docs: BRICK_DOCS,
  starter: presetStarter(4),
  roles: [],
  palette: { suggest: ['register', 'splitter', 'buzzer'] },
  steps: [
    {
      id: 'register',
      textKey: 'sound.register.text',
      hints: [{ key: 'sound.register.hint1', level: 1, when: 'programSetup' }],
      checks: [program(BRICK_SOUND, [reg('SOUND', BRICK_SOUND_VALUE)])],
    },
    {
      id: 'buzzer',
      textKey: 'sound.buzzer.text',
      learnedKey: 'sound.buzzer.learned',
      hints: [
        { key: 'sound.buzzer.hint1', level: 1, when: 'programSetup' },
        { key: 'sound.buzzer.hint2', level: 2, when: 'programResult' },
      ],
      highlight: [{ kind: 'toolbox', part: 'buzzer' }],
      checks: [program(BRICK_SOUND, [pin('in', 1), pin('pitch0', 1), pin('pitch1', 1), pin('pitch2', 1), pin('pitch3', 0)])],
    },
  ],
};
