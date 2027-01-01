// The sample programs of the C / C++ program window (v2.0 step D): small ones for the RV32I template, games for the
// RV32I Game Console (Bricks in C++), two programs of the 3D graphics chip, one of the expansion bus example and one
// for each built-in chip attached through the expansion bus (UART, VGA text, tile and sprite) and one for all three,
// one for the gate-level 2D GPU,
// a cooperative mini RTOS on the UART, for the privileged template a timer interrupt and the traps, and for it with
// the UART a preemptive scheduler and FreeRTOS, and for the template with the ROM data port constant tables in the
// ROM. A sample replaces the program's files
// (ProgramDialog asks first); `preset` is the circuit it needs (the game console has all of the template's I/O too,
// so every plain-RV32I sample runs there), `target` the build target when it is not the default.
import type { Rv32iProgram } from './model';
import type { Rv32iTarget } from '../tools/rv32iCompile';
import { RV32I_DEFAULT_OPTIMIZATION } from './model';
import { BLOCKS_C } from './samples/blocks';
import { CUBE3D_C, SHAPES3D_C } from './samples/graphics3d';
import { BRICKS_CPP } from './samples/bricks';
import { SNAKE_C } from './samples/snake';
import { EXPANSION_C } from './samples/expansion';
import { SERIAL_C } from './samples/serial';
import { MINI_RTOS_C } from './samples/miniRtos';
import { PREEMPTIVE_RTOS_C } from './samples/preemptiveRtos';
import { FREERTOS_DEMO_C } from './samples/freertosDemo';
import { TIMER_IRQ_C, TRAPS_C } from './samples/priv';
import { ROM_TABLES_C } from './samples/romTables';
import { VGA_TEXT_C } from './samples/vgaText';
import { TILE_SPRITE_C } from './samples/tileSprite';
import { ALL_CHIPS_C } from './samples/allChips';
import { COLOR_BLOCKS_C } from './samples/colorBlocks';
import { COLOR_SNAKE_C } from './samples/colorSnake';
import { COLOR_BRICKS_C } from './samples/colorBricks';
import { GPU2D_C } from './samples/gpu2d';
import { GATE_CUBE_C } from './samples/gateCube';
import { BRICK6_C } from './samples/brick';
import { BRICK_H } from './samples/brickHeader';
import { BRICK1_C, BRICK2_C, BRICK3_C, BRICK4_C, BRICK5_C } from './samples/brickSteps';
import { FIBONACCI_C, HELLO_C, SWITCHES_C } from './samples/small';
import { OS_GPIO_C } from './samples/osGpio';
import { OS_GPIO_FREERTOS_C, OS_GPIO_MINI_RTOS_C } from './samples/osGpioRtos';
import { PORT_PROGRAMS } from '../lessons/series/portLesson/programs';

export type Rv32iSamplePreset =
  | 'rv32i_template'
  | 'rv32i_game'
  | 'rv32i_expansion'
  | 'rv32i_uart'
  | 'rv32i_vga_text'
  | 'rv32i_tilesprite'
  | 'rv32i_all_chips'
  | 'rv32i_color_blocks'
  | 'rv32i_color_snake'
  | 'rv32i_color_bricks'
  | 'rv32i_gate_gpu2d'
  | 'rv32i_priv'
  | 'rv32i_priv_uart'
  | 'rv32i_rom'
  | 'os_machine_gpio'
  /** The OS machine of the lesson series "What is a port?" (profile V, bare): not a preset, the lesson's sheet */
  | 'os_machine_port'
  | `rv32i_brick_${number}`;

export interface Rv32iSample {
  id: string;
  /** i18n keys in the rv32iProgram namespace: the name and a line about it */
  nameKey: string;
  descriptionKey: string;
  files: { name: string; text: string }[];
  preset: Rv32iSamplePreset;
  /** The build target it needs (absent: the default, plain RV32I) */
  target?: Rv32iTarget;
}

const sample = (id: string, preset: Rv32iSamplePreset, text: string, name = 'main.c', target?: Rv32iTarget): Rv32iSample => ({
  id,
  nameKey: `samples.${id}.name`,
  descriptionKey: `samples.${id}.description`,
  files: [{ name, text }],
  preset,
  ...(target ? { target } : {}),
});

/** A Brick Game step's sample: main.c and brick.h, for the step's preset (src/presets/rv32i/brick.ts) */
function brickSample(step: number, text: string): Rv32iSample {
  return {
    ...sample(`brick${step}`, `rv32i_brick_${step}`, text),
    files: [
      { name: 'main.c', text },
      { name: 'brick.h', text: BRICK_H },
    ],
  };
}

/** The i18n keys of the notice after loading a sample and of the mark beside its name in the list ('': no mark) */
export function samplePresetKeys(s: Rv32iSample): { loaded: string; mark: string } {
  if (s.preset === 'rv32i_game') return { loaded: 'samples.loadedGame', mark: 'samples.gameMark' };
  if (s.preset === 'rv32i_expansion') return { loaded: 'samples.loadedExpansion', mark: 'samples.expansionMark' };
  if (s.preset === 'rv32i_uart') return { loaded: 'samples.loadedUart', mark: 'samples.uartMark' };
  if (s.preset === 'rv32i_vga_text') return { loaded: 'samples.loadedVgaText', mark: 'samples.vgaTextMark' };
  if (s.preset === 'rv32i_tilesprite') return { loaded: 'samples.loadedTileSprite', mark: 'samples.tileSpriteMark' };
  if (s.preset === 'rv32i_all_chips') return { loaded: 'samples.loadedAllChips', mark: 'samples.allChipsMark' };
  if (s.preset === 'rv32i_color_blocks') return { loaded: 'samples.loadedColorBlocks', mark: 'samples.colorBlocksMark' };
  if (s.preset === 'rv32i_color_snake') return { loaded: 'samples.loadedColorSnake', mark: 'samples.colorSnakeMark' };
  if (s.preset === 'rv32i_color_bricks') return { loaded: 'samples.loadedColorBricks', mark: 'samples.colorBricksMark' };
  if (s.preset === 'rv32i_gate_gpu2d') return { loaded: 'samples.loadedGpu2d', mark: 'samples.gpu2dMark' };
  if (s.preset === 'rv32i_priv') return { loaded: 'samples.loadedPriv', mark: 'samples.privMark' };
  if (s.preset === 'rv32i_priv_uart') return { loaded: 'samples.loadedPrivUart', mark: 'samples.privUartMark' };
  if (s.preset === 'rv32i_rom') return { loaded: 'samples.loadedRom', mark: 'samples.romMark' };
  if (s.preset === 'os_machine_gpio') return { loaded: 'samples.loadedOsGpio', mark: 'samples.osGpioMark' };
  if (s.preset === 'os_machine_port') return { loaded: 'samples.loadedOsPort', mark: 'samples.osPortMark' };
  if (s.preset.startsWith('rv32i_brick_')) return { loaded: 'samples.loadedBrick', mark: 'samples.brickMark' };
  return { loaded: 'samples.loaded', mark: '' };
}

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
  sample('serial', 'rv32i_uart', SERIAL_C),
  // a cooperative scheduler (toolchain/rv32i/lds_task.h): a shell on the UART beside other tasks
  sample('miniRtos', 'rv32i_uart', MINI_RTOS_C),
  // the privileged template (profile T): a timer interrupt and the traps on its TTY
  sample('timerIrq', 'rv32i_priv', TIMER_IRQ_C, 'main.c', 't'),
  sample('traps', 'rv32i_priv', TRAPS_C, 'main.c', 't'),
  // with the UART: a preemptive scheduler (toolchain/rv32i/lds_preempt.h) and FreeRTOS
  sample('preemptiveRtos', 'rv32i_priv_uart', PREEMPTIVE_RTOS_C, 'main.c', 't'),
  sample('freertos', 'rv32i_priv_uart', FREERTOS_DEMO_C, 'main.c', 't-freertos'),
  // the template with the ROM data port: constant tables kept in the ROM
  sample('romTables', 'rv32i_rom', ROM_TABLES_C, 'main.c', 't-rom'),
  // the OS machine's pins (profile T, its fast core): GPIO, the PLIC and an IRQ input, for its own preset
  sample('osGpio', 'os_machine_gpio', OS_GPIO_C, 'main.c', 't-m'),
  // the same with FreeRTOS (tasks, a queue from the interrupt handler) and with the Mini RTOS (cooperative, no interrupts)
  sample('osGpioFreertos', 'os_machine_gpio', OS_GPIO_FREERTOS_C, 'main.c', 't-m-freertos'),
  sample('osGpioMiniRtos', 'os_machine_gpio', OS_GPIO_MINI_RTOS_C, 'main.c', 't-m'),
  sample('vgaText', 'rv32i_vga_text', VGA_TEXT_C),
  sample('tileSprite', 'rv32i_tilesprite', TILE_SPRITE_C),
  sample('allChips', 'rv32i_all_chips', ALL_CHIPS_C),
  // A colour falling-blocks game on the tile and sprite chip, for its own preset
  sample('colorBlocks', 'rv32i_color_blocks', COLOR_BLOCKS_C),
  // A snake game in colour on the same chip, for its own preset: the chip composes the picture
  sample('colorSnake', 'rv32i_color_snake', COLOR_SNAKE_C),
  // A brick-breaking game in colour on the same chip, for its own preset: the ball and the paddle are sprites
  sample('colorBricks', 'rv32i_color_bricks', COLOR_BRICKS_C),
  // v5: the gate-level 2D GPU on the gate-level game console, for its own preset
  sample('gpu2d', 'rv32i_gate_gpu2d', GPU2D_C),
  // v5: the gate-level 3D transform and 2D GPU together: a spinning cube of filled triangles
  sample('gateCube', 'rv32i_gate_gpu2d', GATE_CUBE_C),
  // The Brick Game build: a program for each step's preset, with the device's header
  ...[BRICK1_C, BRICK2_C, BRICK3_C, BRICK4_C, BRICK5_C, BRICK6_C].map((text, i) => brickSample(i + 1, text)),
  // The starters of the lesson series "What is a port?" (src/lessons/series/portLesson), for its OS machine (profile V)
  ...PORT_PROGRAMS.map((p, i) => sample(`port${i + 1}`, 'os_machine_port', p.starter, 'main.c', 'v')),
];

export const rv32iSample = (id: string): Rv32iSample | undefined => RV32I_SAMPLES.find((s) => s.id === id);

/** The program a sample makes: its files, the first one open, the default optimization, its target */
export const sampleProgram = (s: Rv32iSample): Rv32iProgram => ({
  files: s.files.map((f) => ({ ...f })),
  active: s.files[0]?.name ?? null,
  optimization: RV32I_DEFAULT_OPTIMIZATION,
  ...(s.target ? { target: s.target } : {}),
});

const sameFiles = (a: readonly { name: string; text: string }[], b: readonly { name: string; text: string }[]) =>
  a.length === b.length && a.every((f, i) => f.name === b[i].name && f.text === b[i].text);

/** The sample the program is, as it comes (its files unchanged), if any */
export const loadedSample = (program: Pick<Rv32iProgram, 'files'>): Rv32iSample | undefined => RV32I_SAMPLES.find((s) => sameFiles(program.files, s.files));

/** Whether replacing the program would lose the user's work: it has files, and they are neither the default program nor a sample as it comes */
export function programIsUserWork(program: Rv32iProgram, defaults: Rv32iProgram): boolean {
  return program.files.length > 0 && !sameFiles(program.files, defaults.files) && loadedSample(program) === undefined;
}
