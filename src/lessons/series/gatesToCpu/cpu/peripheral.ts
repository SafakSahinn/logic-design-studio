// Lesson 12 of "From gates to RV32I": a peripheral of the student's own on the RV32I expansion bus (docs/expansion-bus.md
// section 6): an 8-bit LED register and an 8-bit counter in slot 0, built from standard parts next to the template's
// connector and reached through tunnels of the connector's names (EXP_CLK, EXP_CS0, EXP_Q0, ...). Each step's check
// runs a small test program on the student's circuit and reads what it left: the LEDS register, OUT, the TTY.
import type { Lesson } from '../../../types';
import { PERIPH_ALL, PERIPH_LEDS, PERIPH_READBACK, PERIPH_TIMER, PERIPH_TIMER_OUT } from './programs';

const CYCLES = 400;

export const peripheralLesson: Lesson = {
  id: 'gatesToCpu.peripheral',
  version: 1,
  titleKey: 'peripheral.title',
  summaryKey: 'peripheral.summary',
  minutes: 45,
  docs: [{ doc: 'expansion-bus', anchor: '6' }],
  starter: { kind: 'preset', presetId: 'rv32i_template' },
  roles: [],
  palette: { suggest: ['tunnel', 'register', 'counter', 'multiplexer', 'bitExtender', 'ledBar'] },
  steps: [
    {
      id: 'leds',
      textKey: 'peripheral.leds.text',
      hints: [
        { key: 'peripheral.leds.hint1', level: 1, when: 'programSetup' },
        { key: 'peripheral.leds.hint2', level: 2, when: 'programResult' },
        { key: 'peripheral.leds.hint3', level: 3 },
      ],
      highlight: [{ kind: 'toolbox', part: 'tunnel' }, { kind: 'toolbox', part: 'register' }],
      checks: [{ kind: 'program', program: { asm: PERIPH_LEDS }, cycles: CYCLES, expect: [{ kind: 'register', label: 'LEDS', value: 0x5a }, { kind: 'register', label: 'OUT', value: 0x77 }] }],
    },
    {
      id: 'readback',
      textKey: 'peripheral.readback.text',
      hints: [
        { key: 'peripheral.readback.hint1', level: 1, when: 'programResult' },
        { key: 'peripheral.readback.hint2', level: 2 },
      ],
      highlight: [{ kind: 'starterPart', id: 'rv_exp_q0' }],
      checks: [{ kind: 'program', program: { asm: PERIPH_READBACK }, cycles: CYCLES, expect: [{ kind: 'register', label: 'LEDS', value: 0xa5 }, { kind: 'register', label: 'OUT', value: 0xa5 }] }],
    },
    {
      id: 'timer',
      textKey: 'peripheral.timer.text',
      hints: [
        { key: 'peripheral.timer.hint1', level: 1 },
        { key: 'peripheral.timer.hint2', level: 2, when: 'programResult' },
        { key: 'peripheral.timer.hint3', level: 3 },
      ],
      highlight: [{ kind: 'toolbox', part: 'counter' }, { kind: 'toolbox', part: 'multiplexer' }],
      checks: [{ kind: 'program', program: { asm: PERIPH_TIMER }, cycles: CYCLES, expect: [{ kind: 'register', label: 'OUT', value: PERIPH_TIMER_OUT }] }],
    },
    {
      id: 'fromC',
      textKey: 'peripheral.fromC.text',
      learnedKey: 'peripheral.fromC.learned',
      hints: [{ key: 'peripheral.fromC.hint1', level: 1, when: 'programResult' }],
      checks: [{ kind: 'noConflicts' }, { kind: 'program', program: { asm: PERIPH_ALL }, cycles: 1000, expect: [{ kind: 'tty', text: 'OK' }, { kind: 'register', label: 'LEDS', value: 0xa5 }] }],
    },
  ],
};
