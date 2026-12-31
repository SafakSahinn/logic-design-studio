// The Color Snake jobs of the step D tests (play.ts runs them): the snake game on the tile and sprite chip of the game
// console (src/presets/rv32i/colorSnake.ts, src/rv32iProgram/samples/colorSnake.ts).
//   colorSnake        the preset and the sample; the game played by a script on the compiled kernel: the title, a new
//                     game (the snake, its sprites, an apple), the pacing (a cell every 8 frames at speed 1) and the
//                     glide (the head sprite on every pixel between two cells), a driver that eats apples (score,
//                     length, speed 2 after 5 apples, 7 frames a cell), pause, the crash, GAME OVER with HIGH, a new
//                     game; the engine keeping the kernel's chip state
//   colorSnakeImage   src/presets/rv32i/colorSnakeImage.ts is the sample compiled now (COLOR_SNAKE_IMAGE_UPDATE=1
//                     writes it); the preset plays from its own ROM, a cell every 8 frames at 4.2 kHz while it is
//                     steered
import { createHash } from 'node:crypto';
import { readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { CIRCUIT_PRESETS } from '../../src/utils/circuitEngine';
import { rv32iColorSnake, rv32iColorSnakeConsole } from '../../src/presets/rv32i/colorSnake';
import { COLOR_BLOCKS, COLOR_SNAKE_PRESET_ID } from '../../src/presets/rv32i/memoryMap';
import { COLOR_SNAKE_IMAGE } from '../../src/presets/rv32i/colorSnakeImage';
import type { PeriphImage } from '../../src/presets/rv32i/periphImages';
import { getTsConfig, tsRunOf, tsWord, TS_POWER_ON, type TsRun } from '../../src/parts/tileSprite/model';
import { tsRender, tsRgb } from '../../src/parts/tileSprite/render';
import { rv32iImageFromElf } from '../../src/rv32iProgram/load';
import { rv32iSample, samplePresetKeys } from '../../src/rv32iProgram/samples';
import en from '../../src/rv32iProgram/locales/en.json';
import tr from '../../src/rv32iProgram/locales/tr.json';
import presetEn from '../../src/utils/presetLocales/en.json';
import presetTr from '../../src/utils/presetLocales/tr.json';
import { Machine, compile } from './harness';
import type { BrickContext } from './brick';

const hex = (n: number) => '0x' + (n >>> 0).toString(16);
const files = () => rv32iSample('colorSnake')!.files;

// The sample's screen (its #defines): the field inside the walls, the start, the panel
const FIELD = { col: 1, row: 4, w: 30, h: 23 };
const START = { col: 6, row: 15 };
// Tiles
const T_GRASS = 0;
const T_WALL = 2;
const T_APPLE = 3;
const BODY_TILES = [4, 5, 6];
const T_HEAD_H = 7;
const FRAME = COLOR_BLOCKS.frameCycles;
const SECOND = COLOR_BLOCKS.clockHz;
// Frames a cell takes at speed 1 and 2 (STEP_FRAMES)
const CELL1 = 8 * FRAME;
const CELL2 = 7 * FRAME;
const DIRS = ['right', 'down', 'left', 'up'] as const;
const DELTA = [1, 32, -1, -32];

const tsOf = (m: Machine): TsRun => tsRunOf(m.part('rv_tilesprite')) ?? TS_POWER_ON;
const entryAt = (r: TsRun, cell: number) => tsWord(r.mem, 0x400 + cell);
const textAt = (m: Machine, col: number, row: number, n: number) => {
  const r = tsOf(m);
  return Array.from({ length: n }, (_, i) => String.fromCharCode(entryAt(r, 32 * row + col + i) & 0xff)).join('');
};
const sprite = (m: Machine, k: number) => [0, 1, 2, 3].map((i) => tsWord(tsOf(m).mem, 0x100 + 4 * k + i));
const head = (m: Machine) => sprite(m, 0);
/** The head's direction from its sprite: the across picture (flipped H: left), the down one (flipped V: up) */
const headDir = (m: Machine) => {
  const [, , tile, attr] = head(m);
  return tile === T_HEAD_H ? (attr & 0x04 ? 2 : 0) : attr & 0x08 ? 3 : 1;
};
/** The cells of the field with an apple, and the snake's body tiles (the head and the tail are sprites) */
const cells = (m: Machine, tiles: number[]) => {
  const r = tsOf(m);
  const found: number[] = [];
  for (let y = 0; y < FIELD.h; y++)
    for (let x = 0; x < FIELD.w; x++) {
      const c = 32 * (FIELD.row + y) + FIELD.col + x;
      if (tiles.includes(entryAt(r, c) & 0xff)) found.push(c);
    }
  return found;
};
const appleOf = (m: Machine) => cells(m, [T_APPLE])[0] ?? -1;

/** A machine whose buzzer is sampled every 10 cycles */
function player(m: Machine) {
  const sounds: number[] = [];
  const sample = () => {
    const v = m.word('rv_tone');
    if (v !== sounds[sounds.length - 1]) sounds.push(v);
  };
  const run = (n: number) => {
    for (let i = 0; i < n; i += 10) {
      m.run(10);
      sample();
    }
  };
  const until = (done: () => boolean, max: number) =>
    m.until(
      () => {
        sample();
        return done();
      },
      max,
      10,
    );
  const tap = (key: string, hold = 300) => {
    m.button(`rv_btn_${key}`, true);
    run(hold);
    m.button(`rv_btn_${key}`, false);
    run(hold);
  };
  return { sounds, run, until, tap };
}

/**
 * Steers the snake a step ahead: while the head glides into a cell, the turn for the step out of it is pressed (the
 * game queues it). The way out is the free one closest to the target; `target` -1 drives straight on.
 */
function driver(m: Machine, run: (n: number) => void) {
  let planned = -1; // the cell a turn was pressed for
  return (target: () => number) => {
    const [x, y] = head(m);
    if (x % 8 === 0 && y % 8 === 0) return; // between two steps: wait for the glide
    const d = headDir(m);
    // the cell under the sprite's top left: the one it left when it glides right or down, the one it enters else
    const under = 32 * Math.floor(y / 8) + Math.floor(x / 8);
    const into = d < 2 ? under + DELTA[d] : under;
    if (into === planned) return;
    planned = into;
    const t = target();
    if (t < 0) return;
    const r = tsOf(m);
    const free = (c: number) => {
      const e = entryAt(r, c) & 0xff;
      return e !== T_WALL && !BODY_TILES.includes(e);
    };
    const dist = (c: number) => Math.abs((c & 31) - (t & 31)) + Math.abs((c >> 5) - (t >> 5));
    // the free cells reachable from c (a flood fill, the cell `into` itself taken): a way into a pocket smaller
    // than the snake is left out
    const room = (c: number) => {
      const seen = new Set([into, c]);
      const todo = [c];
      while (todo.length) {
        const x = todo.pop()!;
        for (const dd of DELTA)
          if (!seen.has(x + dd) && free(x + dd)) {
            seen.add(x + dd);
            todo.push(x + dd);
          }
      }
      return seen.size - 1;
    };
    const length = cells(m, BODY_TILES).length + 1;
    let ways = [0, 1, 2, 3].filter((w) => w !== (d ^ 2) && free(into + DELTA[w]));
    const roomy = ways.filter((w) => room(into + DELTA[w]) > 2 * length);
    if (roomy.length) ways = roomy;
    if (!ways.length) return;
    ways.sort((a, b) => dist(into + DELTA[a]) - dist(into + DELTA[b]) || (a === d ? -1 : b === d ? 1 : 0));
    const w = ways[0];
    if (w === d) return;
    m.button(`rv_btn_${DIRS[w]}`, true);
    run(2 * FRAME);
    m.button(`rv_btn_${DIRS[w]}`, false);
  };
}

/** The sample, its texts and the preset */
function presetChecks(check: BrickContext['check']): void {
  const s = rv32iSample('colorSnake');
  check(s?.preset === COLOR_SNAKE_PRESET_ID && !!s && samplePresetKeys(s).loaded === 'samples.loadedColorSnake', 'color snake: no sample for the preset');
  for (const [lang, dict, presets] of [['en', en, presetEn], ['tr', tr, presetTr]] as const) {
    const t = (dict.samples as Record<string, { name?: string; description?: string } | string>).colorSnake as { name?: string; description?: string };
    const d = dict.samples as Record<string, unknown>;
    check(!!t?.name && !!t.description && !!d.loadedColorSnake && !!d.colorSnakeMark, `color snake: no ${lang} sample texts`);
    const p = (presets.presets as Record<string, { name?: string; description?: string }>)[COLOR_SNAKE_PRESET_ID];
    check(!!p?.name && !!p.description, `color snake: no ${lang} preset texts`);
  }
  const p = CIRCUIT_PRESETS.find((x) => x.id === COLOR_SNAKE_PRESET_ID);
  check(!!p && p.category === 'processor' && p.timing === 'fast' && !!p.name && p.name !== p.id, 'color snake: no preset');
  const c = rv32iColorSnakeConsole();
  check(c.components.find((x) => x.id === 'rv_clk')?.state.clockRateHz === COLOR_BLOCKS.clockHz, 'color snake: the clock is not at its own 4.2 kHz');
  const ts = c.components.find((x) => x.id === 'rv_tilesprite');
  check(!!ts && getTsConfig(ts).timing === COLOR_BLOCKS.timing, 'color snake: the chip timing');
}

/** Cycles between the head's arrivals on cells (the sprite on a cell's top left), `n` of them */
function cellTimes(m: Machine, until: (done: () => boolean, max: number) => boolean, n: number): number[] {
  const times: number[] = [];
  let last = -1;
  let was = '';
  until(() => {
    const [x, y] = head(m);
    const at = `${x},${y}`;
    if (at !== was && x % 8 === 0 && y % 8 === 0) {
      if (last >= 0) times.push(m.cycles - last);
      last = m.cycles;
    }
    was = at;
    return times.length >= n;
  }, (n + 2) * CELL1 * 2);
  return times;
}

/** The fingerprint of a short run: the chip's state and OUT every 1000 cycles */
function fingerprint(m: Machine): string[] {
  const p: string[] = [];
  for (let i = 0; i < 12; i++) {
    if (i === 4) m.button('rv_btn_a', true);
    if (i === 5) m.button('rv_btn_a', false);
    if (i === 7) m.button('rv_btn_down', true);
    if (i === 8) m.button('rv_btn_down', false);
    m.run(1000);
    const t = tsOf(m);
    p.push(createHash('sha256').update(JSON.stringify([t.ctrl, t.sx, t.sy, t.vaddr, t.line, t.frame, t.flags, t.mem, t.front?.sx, m.out()])).digest('hex').slice(0, 8));
  }
  return p;
}

// ---------------------------------------------------------------------------------------------------------------
export async function colorSnake({ root, check, notes, timed }: BrickContext): Promise<void> {
  presetChecks(check);
  const elf = await compile(root, files(), ['LDS_TEST']);
  const m = new Machine(rv32iColorSnakeConsole(), elf);
  const { sounds, run, until, tap } = player(m);
  const steer = driver(m, run);
  timed(m, () => {
    // ---- the title ----
    check(until(() => textAt(m, 12, 17, 7) === 'PRESS A', 60_000), `color snake: no title (${m.cycles} cycles)`);
    notes.push(`title after ${m.cycles} cycles`);
    check(textAt(m, 10, 9, 11) === 'COLOR SNAKE' && textAt(m, 1, 1, 5) === 'SCORE' && textAt(m, 12, 1, 4) === 'HIGH' && textAt(m, 23, 1, 5) === 'SPEED', 'color snake: the headings');
    check(textAt(m, 1, 28, 21) === 'ARROWS STEER  B PAUSE', `color snake: the help line: ${textAt(m, 1, 28, 21)}`);
    tap('a');

    // ---- a new game: 3 cells from the start going right, an apple, score 0, speed 1 ----
    check(until(() => cells(m, BODY_TILES).length === 2 && appleOf(m) >= 0, 20_000), 'color snake: A: no new game');
    const [hx, hy, , ha] = head(m);
    const tail = sprite(m, 1);
    check(ha === 0x80 && tail[3] === 0x80 && hy === 8 * START.row && tail[1] === 8 * START.row && hx >= 8 * (START.col + 2) && tail[0] >= 8 * START.col, `color snake: the new snake: head ${head(m)}, tail ${tail}`);
    check(m.out() === 0 && textAt(m, 7, 1, 4) === '0000' && textAt(m, 29, 1, 1) === '1', 'color snake: a new game does not start at 0, speed 1');

    // ---- the pacing and the glide: a cell every 8 frames, the head on each of its 8 pixels ----
    const xs = new Set<number>();
    // (the first cell also holds the new game's start)
    const times = cellTimes(m, (done, max) => until(() => (xs.add(head(m)[0]), done()), max), 5).slice(1);
    check(times.length === 4 && times.every((c) => Math.abs(c - CELL1) <= FRAME / 2), `color snake: a cell takes ${times.join(', ')} cycles, want ${CELL1} (8 frames of ${FRAME})`);
    const x0 = Math.min(...xs);
    check([...Array(24).keys()].every((i) => xs.has(x0 + i)), `color snake: the head did not glide pixel by pixel: x ${[...xs].sort((a, b) => a - b).join(' ')}`);
    notes.push(`a cell every ${times.join(' / ')} cycles at speed 1, the head on every pixel`);
    check(sounds.includes(0x10) && sounds.includes(0x1c), `color snake: the start sound ${sounds.map(hex)}`);

    // ---- pause: B stops the snake and shows PAUSE; B again goes on ----
    tap('b');
    check(textAt(m, 25, 28, 5) === 'PAUSE', `color snake: pause: ${textAt(m, 25, 28, 5)}`);
    const still = JSON.stringify([head(m), sprite(m, 1)]);
    run(SECOND);
    check(JSON.stringify([head(m), sprite(m, 1)]) === still, 'color snake: the snake moved while paused');
    tap('b');
    check(textAt(m, 25, 28, 5) === '     ' && until(() => JSON.stringify([head(m), sprite(m, 1)]) !== still, SECOND), 'color snake: the snake does not go on after the pause');

    // ---- eating: steered to 5 apples; each adds 2 cells and 1 point (speed 1), the 5th makes it speed 2 ----
    for (let n = 1; n <= 5; n++) {
      const a = appleOf(m);
      const ate = until(() => {
        steer(() => appleOf(m));
        return appleOf(m) !== a;
      }, 200_000);
      check(ate, `color snake: apple ${n} at ${a} not eaten, head ${head(m)}`);
      if (!ate) return;
      check(m.out() === n && textAt(m, 7, 1, 4) === String(n).padStart(4, '0'), `color snake: apple ${n}: score ${hex(m.out())} ${textAt(m, 7, 1, 4)}`);
      // the snake is 3 + 2 n cells once it has grown: a body tile each but the head's cell (read between two steps:
      // a step writes the head's and the tail's cells one after the other)
      const want = 2 + 2 * n;
      const seen: string[] = [];
      // (steered on meanwhile: the apple goes the moment the head starts into its cell, which may be by a wall)
      const grown = until(() => {
        steer(() => appleOf(m));
        const aligned = head(m)[0] % 8 === 0 && head(m)[1] % 8 === 0;
        const k = `${cells(m, BODY_TILES).length}${aligned ? '' : '~'}`;
        if (seen[seen.length - 1] !== k) seen.push(k);
        return aligned && cells(m, BODY_TILES).length === want;
      }, 4 * CELL1);
      check(grown, `color snake: apple ${n}: ${cells(m, BODY_TILES).length} body tiles, want ${want} (seen ${seen.join(' ')}, head ${head(m)})`);
    }
    check(textAt(m, 29, 1, 1) === '2', `color snake: 5 apples: speed ${textAt(m, 29, 1, 1)}`);
    // (the first cell also holds the change of speed)
    const fast = cellTimes(m, (done, max) => until(() => (steer(() => appleOf(m)), done()), max), 4).slice(1);
    check(fast.length === 3 && fast.every((c) => Math.abs(c - CELL2) <= FRAME / 2), `color snake: at speed 2 a cell takes ${fast.join(', ')} cycles, want ${CELL2}`);
    notes.push(`5 apples, speed 2: a cell every ${fast.join(' / ')} cycles`);

    // ---- the crash: straight on into a wall; GAME OVER, HIGH takes the score ----
    const over = sounds.length;
    check(until(() => textAt(m, 10, 14, 11) === ' GAME OVER ', 100_000), `color snake: no GAME OVER, head ${head(m)}`);
    check(textAt(m, 17, 1, 4) === '0005' && m.out() === 5, `color snake: GAME OVER: HIGH ${textAt(m, 17, 1, 4)}`);
    check([0x19, 0x17, 0x14, 0x12, 0x10].every((n) => sounds.slice(over).includes(n)), `color snake: GAME OVER sound ${sounds.slice(over).map(hex)}`);
    const grey = tsWord(tsOf(m).mem, 0x80 + 16 + 1);
    check(grey === 0x9d3, `color snake: the snake's colour after the flashes ${hex(grey)}`);
    // ---- A: a new game; HIGH stays ----
    tap('a');
    check(until(() => m.out() === 0 && textAt(m, 7, 1, 4) === '0000' && cells(m, BODY_TILES).length === 2, 20_000), 'color snake: A after GAME OVER: no new game');
    run(FRAME); // (the new game writes SCORE first, SPEED a few stores later)
    check(textAt(m, 17, 1, 4) === '0005' && textAt(m, 29, 1, 1) === '1', `color snake: a new game: HIGH ${textAt(m, 17, 1, 4)} (want 0005), speed ${textAt(m, 29, 1, 1)} (want 1)`);
    notes.push(`${m.cycles} cycles`);
  });
  check(m.engineRuns === 0, `color snake: ${m.engineRuns} runs on the engine`);

  // the picture: the head sprite over the grass
  m.run(300);
  const r = tsOf(m);
  const pic = tsRender(r.front!, 240, 8);
  const [x, y] = head(m);
  check(pic[(y + 4) * 256 + x + 3] >>> 0 !== tsRgb(0x284) && pic[(FIELD.row * 8 + 2) * 256 + 200] >>> 0 === tsRgb(0x284), `color snake: the picture: ${(pic[(y + 4) * 256 + x + 3] >>> 0).toString(16)} at the head, ${(pic[(FIELD.row * 8 + 2) * 256 + 200] >>> 0).toString(16)} on the grass`);
  check(entryAt(r, 32 * 10 + 10) === T_GRASS, 'color snake: the field is not grass');

  // the engine keeps the kernel's chip state
  const k = fingerprint(new Machine(rv32iColorSnakeConsole(), elf, true));
  const e = fingerprint(new Machine(rv32iColorSnakeConsole(), elf, false));
  const bad = k.findIndex((p, i) => p !== e[i]);
  check(bad < 0, `color snake: the engine differs from the kernel at check ${bad}: ${e[bad]} want ${k[bad]}`);
}

// ---------------------------------------------------------------------------------------------------------------
/**
 * The program the preset opens with (colorSnakeImage.ts) is the sample compiled now; COLOR_SNAKE_IMAGE_UPDATE=1 writes
 * the file anew. The preset then plays from its own ROM at the real pacing: a cell every 8 frames of 105 cycles at
 * speed 1, also while it is steered.
 */
export async function colorSnakeImage({ root, check, notes, timed }: BrickContext): Promise<void> {
  const loaded = rv32iImageFromElf(await compile(root, files()));
  check(loaded.ok, 'colorSnakeImage: the sample does not load');
  if (!loaded.ok) return;
  const image: PeriphImage = { rom: loaded.image.rom, ram: loaded.image.ram, symbols: loaded.image.symbols ?? [] };
  const file = join(root, 'src/presets/rv32i/colorSnakeImage.ts');
  const source = readFileSync(file, 'utf8').replace(/\r\n/g, '\n');
  const head0 = source.slice(0, source.indexOf('export const COLOR_SNAKE_IMAGE'));
  const fresh = `${head0}export const COLOR_SNAKE_IMAGE: PeriphImage | undefined = ${JSON.stringify(image)};\n`;
  if (process.env.COLOR_SNAKE_IMAGE_UPDATE) {
    writeFileSync(file, fresh);
    notes.push('colorSnakeImage: file written');
    return;
  }
  check(source === fresh, 'colorSnakeImage: src/presets/rv32i/colorSnakeImage.ts is not the sample compiled now (run with COLOR_SNAKE_IMAGE_UPDATE=1)');
  const p = CIRCUIT_PRESETS.find((x) => x.id === COLOR_SNAKE_PRESET_ID)!;
  const rom = (cs: readonly { id: string; state: { memPages?: unknown } }[]) => cs.find((c) => c.id === 'rv_imem')?.state.memPages;
  check(JSON.stringify(rom(p.components)) === JSON.stringify(COLOR_SNAKE_IMAGE?.rom), 'colorSnakeImage: the preset does not hold the game');

  const m = new Machine(rv32iColorSnake(COLOR_SNAKE_IMAGE), null);
  const { run, until, tap } = player(m);
  const steer = driver(m, run);
  timed(m, () => {
    check(until(() => textAt(m, 12, 17, 7) === 'PRESS A', 60_000), 'colorSnakeImage: the preset shows no title on its own');
    tap('a', 400);
    check(until(() => appleOf(m) >= 0, 20_000), 'colorSnakeImage: A: no game');
    // steered to the apple meanwhile: the turns cost no time
    const times = cellTimes(m, (done, max) => until(() => (steer(() => appleOf(m)), done()), max), 8);
    const steady = times.slice(1);
    check(steady.length >= 6 && steady.every((c) => Math.abs(c - CELL1) <= FRAME / 2), `colorSnakeImage: a cell took ${times.join(', ')} cycles, want ${CELL1} (8 frames of ${FRAME})`);
    notes.push(`steered, a cell every ${steady.join(' / ')} cycles (8 x ${FRAME} = ${CELL1}): ${(SECOND / FRAME).toFixed(1)} frames/s at ${SECOND} Hz`);
  });
  check(m.engineRuns === 0, `colorSnakeImage: ${m.engineRuns} runs on the engine`);
  notes.push(`${Object.values(image.rom).reduce((n, pg) => n + pg.length, 0)} ROM cells`);
}
