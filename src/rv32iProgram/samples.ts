// The sample programs of the C / C++ program window (v2.0 step D): small ones for the RV32I template, games for the
// RV32I Game Console (Bricks in C++), two programs of the 3D graphics chip and one of the expansion bus example. A sample replaces the program's files
// (ProgramDialog asks first); `preset` is the circuit it needs (the game console has all of the template's I/O too,
// so every sample runs there).
import type { Rv32iProgram } from './model';
import { RV32I_DEFAULT_OPTIMIZATION } from './model';
import { BLOCKS_C } from './samples/blocks';
import { CUBE3D_C, SHAPES3D_C } from './samples/graphics3d';
import { BRICKS_CPP } from './samples/bricks';
import { SNAKE_C } from './samples/snake';
import { EXPANSION_C } from './samples/expansion';
import { FIBONACCI_C, HELLO_C, SWITCHES_C } from './samples/small';

export type Rv32iSamplePreset = 'rv32i_template' | 'rv32i_game' | 'rv32i_expansion';

export interface Rv32iSample {
  id: string;
  /** i18n keys in the rv32iProgram namespace: the name and a line about it */
  nameKey: string;
  descriptionKey: string;
  files: { name: string; text: string }[];
  preset: Rv32iSamplePreset;
}

const sample = (id: string, preset: Rv32iSamplePreset, text: string, name = 'main.c'): Rv32iSample => ({
  id,
  nameKey: `samples.${id}.name`,
  descriptionKey: `samples.${id}.description`,
  files: [{ name, text }],
  preset,
});

export const RV32I_SAMPLES: readonly Rv32iSample[] = [
  sample('hello', 'rv32i_template', HELLO_C),
  sample('fibonacci', 'rv32i_template', FIBONACCI_C),
  sample('switches', 'rv32i_template', SWITCHES_C),
  sample('snake', 'rv32i_game', SNAKE_C),
  sample('blocks', 'rv32i_game', BLOCKS_C),
  sample('shapes3d', 'rv32i_game', SHAPES3D_C),
  sample('cube3d', 'rv32i_game', CUBE3D_C),
  sample('bricks', 'rv32i_game', BRICKS_CPP, 'main.cpp'),
  sample('expansion', 'rv32i_expansion', EXPANSION_C),
];

export const rv32iSample = (id: string): Rv32iSample | undefined => RV32I_SAMPLES.find((s) => s.id === id);

/** The program a sample makes: its files, the first one open, the default optimization */
export const sampleProgram = (s: Rv32iSample): Rv32iProgram => ({
  files: s.files.map((f) => ({ ...f })),
  active: s.files[0]?.name ?? null,
  optimization: RV32I_DEFAULT_OPTIMIZATION,
});

const sameFiles = (a: readonly { name: string; text: string }[], b: readonly { name: string; text: string }[]) =>
  a.length === b.length && a.every((f, i) => f.name === b[i].name && f.text === b[i].text);

/** The sample the program is, as it comes (its files unchanged), if any */
export const loadedSample = (program: Pick<Rv32iProgram, 'files'>): Rv32iSample | undefined => RV32I_SAMPLES.find((s) => sameFiles(program.files, s.files));

/** Whether replacing the program would lose the user's work: it has files, and they are neither the default program nor a sample as it comes */
export function programIsUserWork(program: Rv32iProgram, defaults: Rv32iProgram): boolean {
  return program.files.length > 0 && !sameFiles(program.files, defaults.files) && loadedSample(program) === undefined;
}
