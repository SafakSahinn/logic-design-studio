// The series "What is a port?" (Doom plan step 4, docs/design/doom-step0.md and os-display-keyboard.md): which parts of
// a program depend on the platform. Six lessons, one step each, on the OS machine (profile V, bare M-mode): the
// student writes the platform layer of a small C program (the lesson's sample in Tools > C / C++ program…), loads it
// into the machine, and the `program` check runs it there (check/osProgram.ts) with the check's own clock and keys.
import { Sheet } from '../../../presets/rv32i/sheet';
import type { Check, Lesson, OsKeyEvent, ProgramExpect, StarterCircuit } from '../../types';

export const SERIES_ID = 'portLesson';
export const SERIES_NAMESPACE = `lesson.${SERIES_ID}`;
/**
 * The machine's component id on lesson n's sheet: one of its own per lesson, because the OS machine's run-time side
 * (the loaded program, the console) is kept per component id across sheets (parts/osMachine/runtime.ts), so a shared
 * id would hand each new lesson the machine, program and console of the one before
 */
export const portMachineId = (n: number): string => `port${n}_os`;

const MB = 1024 * 1024;

/** Lesson n's sheet: one OS machine, profile V, bare M-mode, 16 MB of RAM, MTIME on the instruction timebase */
export function portStarter(n: number): StarterCircuit {
  const sh = new Sheet(`port${n}`);
  sh.add('osMachine', {
    col: 0,
    id: 'os',
    state: { part: { profile: 'V', romBytes: 64 * 1024, ramBytes: 16 * MB, timebaseHz: 0, mode: 'bare', bootargs: '' } },
  });
  sh.finish();
  return { components: sh.comps, wires: sh.wires };
}

const run = (cycles: number, expect: ProgramExpect[], keys?: OsKeyEvent[]): Check => ({
  kind: 'program',
  machine: 'os',
  program: { loaded: true },
  cycles,
  expect: [{ kind: 'exit', code: 0 }, ...expect],
  ...(keys ? { keys } : {}),
});

const key = (atMs: number, usage: number, down: boolean): OsKeyEvent => ({ atMs, usage, down });
const HID = { A: 0x04, D: 0x07, ESC: 0x29, SPACE: 0x2c, F12: 0x45, RIGHT: 0x4f, LEFT: 0x50, LCTRL: 0xe0 } as const;

/** The keys of lesson 3: two mapped keys per game key, one the game does not use */
export const PORT3_KEYS: readonly OsKeyEvent[] = [
  key(0, HID.A, true),
  key(1, HID.A, false),
  key(2, HID.RIGHT, true),
  key(3, HID.F12, true),
  key(4, HID.F12, false),
  key(5, HID.SPACE, true),
  key(6, HID.SPACE, false),
  key(7, HID.RIGHT, false),
  key(8, HID.LCTRL, true),
  key(9, HID.LCTRL, false),
  key(10, HID.D, true),
  key(11, HID.ESC, true),
];
export const PORT3_TEXT = ['down LEFT', 'up LEFT', 'down RIGHT', 'down FIRE', 'up FIRE', 'up RIGHT', 'down FIRE', 'up FIRE', 'down RIGHT', 'down QUIT'].join('\n');

/** The keys of lessons 5 and 6: Right held from the start to 110 ms (between frames 4 and 5), Escape at 210 ms */
export const DG_KEYS: readonly OsKeyEvent[] = [key(0, HID.RIGHT, true), key(110, HID.RIGHT, false), key(210, HID.ESC, true)];

/** What the fake game of lessons 5 and 6 leaves: 10 frames, the box 5 steps of 4 to the right, 250 ms */
const DG_RESULT: ProgramExpect[] = [
  { kind: 'display', presents: { min: 10, max: 10 } },
  { kind: 'ttyValue', name: 'frames', min: 10, max: 10 },
  { kind: 'ttyValue', name: 'x', min: 120, max: 120 },
  { kind: 'ttyValue', name: 'ms', min: 248, max: 256 },
  {
    kind: 'display',
    pixels: [
      { x: 125, y: 100, rgb: 0x00ff00 },
      { x: 139, y: 90, rgb: 0x00ff00 },
      { x: 119, y: 100, rgb: 0x202020 },
      { x: 104, y: 100, rgb: 0x202020 },
      { x: 0, y: 0, rgb: 0x202020 },
    ],
  },
];

const lesson = (n: number, id: string, minutes: number, check: Check, extra: Partial<Lesson> = {}): Lesson => ({
  id: `${SERIES_ID}.${id}`,
  version: 1,
  titleKey: `${id}.title`,
  summaryKey: `${id}.summary`,
  minutes,
  ...(n > 1 ? { requires: [`${SERIES_ID}.${PORT_LESSON_IDS[n - 2]}`] } : {}),
  starter: { kind: 'build', build: () => portStarter(n) },
  roles: [],
  steps: [
    {
      id: 'run',
      textKey: `${id}.run.text`,
      learnedKey: `${id}.run.learned`,
      hints: [
        { key: `${id}.run.hint1`, level: 1, when: 'programSetup' },
        { key: `${id}.run.hint2`, level: 2, when: 'programResult' },
        { key: `${id}.run.hint3`, level: 3 },
      ],
      highlight: [{ kind: 'starterPart', id: portMachineId(n) }],
      checks: [check],
    },
  ],
  ...extra,
});

export const PORT_LESSON_IDS = ['platform', 'draw', 'input', 'time', 'skeleton', 'profile'] as const;

export const portLessons: Lesson[] = [
  lesson(1, 'platform', 20, run(200_000, [{ kind: 'tty', text: 'hello from the game\nscore 42' }])),
  lesson(
    2,
    'draw',
    25,
    run(2_000_000, [
      { kind: 'display', presents: { min: 1 } },
      {
        kind: 'display',
        pixels: [
          { x: 5, y: 5, rgb: 0x000080 },
          { x: 0, y: 10, rgb: 0xff0000 },
          { x: 319, y: 10, rgb: 0xff0000 },
          { x: 160, y: 100, rgb: 0xffff00 },
          { x: 139, y: 100, rgb: 0x000080 },
          { x: 319, y: 199, rgb: 0x000080 },
        ],
      },
    ]),
  ),
  lesson(3, 'input', 25, run(5_000_000, [{ kind: 'tty', text: PORT3_TEXT }], [...PORT3_KEYS])),
  lesson(
    4,
    'time',
    25,
    run(8_000_000, [
      { kind: 'time', minMs: 199, maxMs: 215 },
      { kind: 'display', presents: { min: 10, max: 10 } },
      { kind: 'ttyValue', name: 'ms', min: 200, max: 205 },
    ]),
  ),
  lesson(5, 'skeleton', 40, run(12_000_000, DG_RESULT, [...DG_KEYS])),
  lesson(
    6,
    'profile',
    30,
    run(12_000_000, [...DG_RESULT, { kind: 'ttyValue', name: 'copy', min: 16_000, max: 400_000 }, { kind: 'ttyValue', name: 'share', min: 1, max: 99 }], [...DG_KEYS]),
  ),
];
