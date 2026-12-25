// The Color Blocks jobs of the step D tests (play.ts runs them): the colour falling-blocks game on the tile and
// sprite chip of the game console (src/presets/rv32i/colorBlocks.ts, src/rv32iProgram/samples/colorBlocks.ts).
//   colorBlocks        the preset and the sample; the game played by a script on the compiled kernel: the title and
//                      the starting level, the first piece and NEXT, the fall rate, 2 and 4 rows cleared (the score,
//                      LINES, the flash, the sounds), pause, GAME OVER with the grey fill and HIGH, a new game; the
//                      engine keeping the kernel's chip state
//   colorBlocksImage   src/presets/rv32i/colorBlocksImage.ts is the sample compiled now (COLOR_BLOCKS_IMAGE_UPDATE=1
//                      writes it); the preset plays from its own ROM, 40 frames a second at 4.2 kHz while buttons move
//                      the piece
import { createHash } from 'node:crypto';
import { readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { CIRCUIT_PRESETS } from '../../src/utils/circuitEngine';
import { rv32iColorBlocks, rv32iColorBlocksConsole } from '../../src/presets/rv32i/colorBlocks';
import { COLOR_BLOCKS, COLOR_BLOCKS_PRESET_ID } from '../../src/presets/rv32i/memoryMap';
import { COLOR_BLOCKS_IMAGE } from '../../src/presets/rv32i/colorBlocksImage';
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
const files = () => rv32iSample('colorBlocks')!.files;

// The sample's screen (its #defines): the well's top left cell on the map, the NEXT box, the panel
const WELL = { col: 11, row: 5, w: 10, h: 20 };
const NEXT = { col: 23, row: 8 };
const PANEL = 2;
// Tiles: an empty well cell, the blocks of pieces 0-6 and grey, the flash
const T_WELL = 1;
const T_BLOCK = 3;
const T_GREY = T_BLOCK + 7;
const T_FLASH = 11;
const FULL = 0x3ff;
const FRAME = COLOR_BLOCKS.frameCycles;
// A second of the preset's clock: at level 1 a row falls every second (40 frames)
const SECOND = COLOR_BLOCKS.clockHz;

const tsOf = (m: Machine): TsRun => tsRunOf(m.part('rv_tilesprite')) ?? TS_POWER_ON;
const entry = (r: TsRun, col: number, row: number) => tsWord(r.mem, 0x400 + 32 * row + col);
/** `n` characters of the map from (col, row): the tiles of text are their ASCII codes */
const textAt = (m: Machine, col: number, row: number, n: number) => {
  const r = tsOf(m);
  return Array.from({ length: n }, (_, i) => String.fromCharCode(entry(r, col + i, row) & 0xff)).join('');
};
/** The well as rows of tiles: '.' empty, 0-6 a piece's block, 'g' grey, 'F' the flash, '?' anything else */
const wellOf = (m: Machine): string[] => {
  const r = tsOf(m);
  return Array.from({ length: WELL.h }, (_, y) =>
    Array.from({ length: WELL.w }, (_, x) => {
      const t = entry(r, WELL.col + x, WELL.row + y) & 0xff;
      return t === T_WELL ? '.' : t === T_GREY ? 'g' : t === T_FLASH ? 'F' : t >= T_BLOCK && t < T_GREY ? String(t - T_BLOCK) : '?';
    }).join(''),
  );
};
/** The well's blocks as row masks (bit 9 the left column) */
const masksOf = (well: string[]) => well.map((row) => [...row].reduce((v, c, x) => (c !== '.' ? v | (0x200 >> x) : v), 0));
const sprite = (m: Machine, k: number) => [0, 1, 2, 3].map((i) => tsWord(tsOf(m).mem, 0x100 + 4 * k + i));
/** The falling piece's box row, from its sprite 0 (the box's top row for the square and the upright long piece) */
const pieceRow = (m: Machine) => sprite(m, 0)[1] / 8 - WELL.row;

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

/** The sample, its texts and the preset */
function presetChecks(check: BrickContext['check']): void {
  const s = rv32iSample('colorBlocks');
  check(s?.preset === COLOR_BLOCKS_PRESET_ID && !!s && samplePresetKeys(s).loaded === 'samples.loadedColorBlocks', 'color blocks: no sample for the preset');
  for (const [lang, dict, presets] of [['en', en, presetEn], ['tr', tr, presetTr]] as const) {
    const t = (dict.samples as Record<string, { name?: string; description?: string } | string>).colorBlocks as { name?: string; description?: string };
    check(!!t?.name && !!t.description && !!(dict.samples as Record<string, unknown>).loadedColorBlocks, `color blocks: no ${lang} sample texts`);
    const p = (presets.presets as Record<string, { name?: string; description?: string }>)[COLOR_BLOCKS_PRESET_ID];
    check(!!p?.name && !!p.description, `color blocks: no ${lang} preset texts`);
    // an original game: no trademarked name in what the user reads
    check(!/tetr/i.test(JSON.stringify([t, p])), `color blocks: a trademarked name in the ${lang} texts`);
  }
  check(!/tetr/i.test(s?.files.map((f) => f.text).join('') ?? ''), 'color blocks: a trademarked name in the sample');
  const p = CIRCUIT_PRESETS.find((x) => x.id === COLOR_BLOCKS_PRESET_ID);
  check(!!p && p.category === 'processor' && p.timing === 'fast' && !!p.name && p.name !== p.id, 'color blocks: no preset');
  const c = rv32iColorBlocksConsole();
  check(c.components.find((x) => x.id === 'rv_clk')?.state.clockRateHz === COLOR_BLOCKS.clockHz, 'color blocks: the clock is not at its own 4.2 kHz');
  const ts = c.components.find((x) => x.id === 'rv_tilesprite');
  check(!!ts && getTsConfig(ts).timing === COLOR_BLOCKS.timing, 'color blocks: the chip timing');
}

type Piece = 'long' | 'square';
/** A piece's rows (top first) as well masks: the square at px; the long one upright (turn 1, its box's column 2) */
const pieceRows = (p: Piece, px: number): { dy: number; mask: number }[] =>
  p === 'square' ? [0, 1].map((dy) => ({ dy, mask: 0x300 >> px })) : [0, 1, 2, 3].map((dy) => ({ dy, mask: 0x200 >> (px + 2) }));
const SPAWN_X: Record<Piece, number> = { square: 4, long: 3 };
const PIECE_NO: Record<Piece, number> = { long: 0, square: 1 };

/** The fingerprint of a short run: the chip's state and OUT every 1000 cycles */
function fingerprint(m: Machine): string[] {
  const p: string[] = [];
  for (let i = 0; i < 12; i++) {
    if (i === 6) m.button('rv_btn_a', true);
    if (i === 7) m.button('rv_btn_a', false);
    m.run(1000);
    const t = tsOf(m);
    p.push(createHash('sha256').update(JSON.stringify([t.ctrl, t.sx, t.sy, t.vaddr, t.line, t.frame, t.flags, t.mem, t.front?.sx, m.out()])).digest('hex').slice(0, 8));
  }
  return p;
}

// ---------------------------------------------------------------------------------------------------------------
export async function colorBlocks({ root, check, notes, timed }: BrickContext): Promise<void> {
  presetChecks(check);
  const elf = await compile(root, files(), ['LDS_TEST']);
  const m = new Machine(rv32iColorBlocksConsole(), elf);
  const { sounds, run, until, tap } = player(m);
  const score = () => m.out();
  timed(m, () => {
    // ---- the title: PRESS A, LEFT / RIGHT choose the level ----
    check(until(() => textAt(m, WELL.col + 1, WELL.row + 6, 7) === 'PRESS A', 60_000), `color blocks: no title (${m.cycles} cycles)`);
    notes.push(`title after ${m.cycles} cycles`);
    check(textAt(m, 10, 1, 12) === 'COLOR BLOCKS' && textAt(m, PANEL, 6, 5) === 'SCORE' && textAt(m, NEXT.col, 6, 4) === 'NEXT', 'color blocks: the headings');
    check(wellOf(m)[WELL.h - 1] === '2664400003' && wellOf(m)[0] === '.'.repeat(10), `color blocks: the title stack:\n${wellOf(m).join('\n')}`);
    tap('right');
    tap('right');
    check(textAt(m, PANEL, 15, 2) === '03', `color blocks: RIGHT twice: LEVEL ${textAt(m, PANEL, 15, 2)}`);
    tap('left');
    tap('left');
    tap('left');
    check(textAt(m, PANEL, 15, 2) === '01', `color blocks: LEFT back: LEVEL ${textAt(m, PANEL, 15, 2)}`);
    tap('a');

    // ---- the first piece: a square, its 4 sprites at the top; NEXT shows the second square ----
    // the piece p shown by its 4 sprites at its first column; with `top`, also at its first row
    const isPiece = (p: Piece, top = true) => {
      const s = sprite(m, 0);
      const dressed = [1, 2, 3].every((k) => sprite(m, k)[2] === s[2] && sprite(m, k)[3] === s[3]);
      // (the long one's first block is in its box's row 1)
      return dressed && s[3] === 0x80 && s[2] === T_BLOCK + PIECE_NO[p] && s[0] === 8 * (WELL.col + SPAWN_X[p]) && (!top || s[1] === 8 * (WELL.row + (p === 'long' ? 1 : 0)));
    };
    check(until(() => isPiece('square') && wellOf(m).every((r) => r === '.'.repeat(10)), 20_000), `color blocks: A: no square at the top of an empty well:\n${wellOf(m).join('\n')}\nsprite 0 ${sprite(m, 0)}`);
    check(score() === 0 && textAt(m, PANEL, 7, 6) === '000000' && textAt(m, PANEL, 19, 4) === '0000', 'color blocks: a new game does not start at 0');
    const r0 = tsOf(m);
    check([0, 1].every((dx) => [0, 1].every((dy) => entry(r0, NEXT.col + dx, NEXT.row + dy) === (T_BLOCK + 1) | 0x100)), 'color blocks: NEXT does not show the square');
    check([0, 1, 2, 3].every((k) => sprite(m, k)[3] === 0x80) && sprite(m, 4)[3] === 0, 'color blocks: the piece is not 4 sprites');

    // ---- the fall rate: cycles a row at level 1 (40 frames, a second) ----
    const fallRate = () => {
      const y0 = pieceRow(m);
      until(() => pieceRow(m) === y0 + 1, 20_000);
      const c0 = m.cycles;
      until(() => pieceRow(m) === y0 + 2, 20_000);
      return m.cycles - c0;
    };
    const level1 = fallRate();
    check(Math.abs(level1 - SECOND) <= 20, `color blocks: a row falls in ${level1} cycles at level 1, want ${SECOND} (40 frames of ${FRAME})`);

    // ---- the scripted pieces: a model of the well, the score with the drop points ----
    const stack: number[] = new Array(WELL.h).fill(0);
    let want = 0; // the score, binary
    let lines = 0;
    const play = (p: Piece, turn: number, px: number, next: Piece | null, what: string) => {
      check(until(() => isPiece(p, false), 40_000), `color blocks: ${what}: no ${p}`);
      run(300);
      if (turn) tap('a');
      for (let i = 0; i < Math.abs(px - SPAWN_X[p]); i++) tap(px < SPAWN_X[p] ? 'left' : 'right');
      const from = pieceRow(m);
      const rows = pieceRows(p, px);
      let y = 0;
      while (rows.every(({ dy, mask }) => y + 1 + dy < WELL.h && !(stack[y + 1 + dy] & mask))) y++;
      for (const { dy, mask } of rows) stack[y + dy] |= mask;
      const full = stack.map((v, i) => (v === FULL ? i : -1)).filter((i) => i >= 0);
      const s0 = sounds.length;
      let flashed = 0;
      let was = '';
      tap('b');
      for (const i of full) {
        stack.splice(i, 1);
        stack.unshift(0);
      }
      lines += full.length;
      want += 2 * (y - from) + [0, 100, 300, 500, 800][full.length];
      const ok = until(() => {
        const w = wellOf(m);
        if (full.length && w[full[0]] !== was) {
          was = w[full[0]];
          if (was === 'F'.repeat(10)) flashed++;
        }
        return masksOf(w).join() === stack.join() && (next ? isPiece(next) : true) && score() === bcdOf(want);
      }, 40_000);
      run(5 * FRAME); // the landing sound starts with the next piece; LINES follows the score
      check(ok, `color blocks: ${what}: the well is not\n${stack.map((v) => v.toString(2).padStart(10, '0')).join('\n')}\nbut\n${wellOf(m).join('\n')}\nscore ${hex(score())} want ${want}`);
      if (full.length) check(flashed >= 3, `color blocks: ${what}: the full rows flashed ${flashed} times`);
      return { cleared: full.length, sounds: sounds.slice(s0) };
    };
    const bcdOf = (n: number) => parseInt(String(n), 16);
    for (let i = 0; i < 5; i++) {
      const r = play('square', 0, 2 * i, i < 4 ? 'square' : 'long', `square ${i + 1}`);
      if (i < 4) check(r.cleared === 0 && r.sounds.includes(0x12), `color blocks: square ${i + 1}: the landing sound ${r.sounds.map(hex)}`);
      else check(r.cleared === 2 && [0x17, 0x19, 0x1c, 0x1e].every((n) => r.sounds.includes(n)), `color blocks: 2 rows: cleared ${r.cleared}, sound ${r.sounds.map(hex)}`);
    }
    check(textAt(m, PANEL, 19, 4) === '0002', `color blocks: 2 rows: LINES ${textAt(m, PANEL, 19, 4)}`);
    let four = { cleared: 0, sounds: [] as number[] };
    for (let c = 0; c < 10; c++) four = play('long', 1, c - 2, c < 9 ? 'long' : null, `upright long piece ${c + 1}`);
    check(four.cleared === 4 && [0x17, 0x1b, 0x1e, 0x19, 0x1c].every((n) => four.sounds.includes(n)), `color blocks: 4 rows: cleared ${four.cleared}, sound ${four.sounds.map(hex)}`);
    check(lines === 6 && textAt(m, PANEL, 19, 4) === '0006' && wellOf(m).every((r) => r === '.'.repeat(10)), `color blocks: 4 rows: LINES ${textAt(m, PANEL, 19, 4)}, the well\n${wellOf(m).join('\n')}`);
    check(textAt(m, PANEL, 7, 6) === String(want).padStart(6, '0'), `color blocks: SCORE shows ${textAt(m, PANEL, 7, 6)}, want ${want}`);
    notes.push(`score ${want} after 6 rows`);

    // ---- DOWN: a tap (a few frames) is one row; held, the piece falls a row every frame after a short wait ----
    check(until(() => isPiece('square', false), 40_000), 'color blocks: DOWN: no square after the long pieces');
    run(300);
    const down0 = pieceRow(m);
    tap('down');
    check(pieceRow(m) === down0 + 1, `color blocks: a DOWN tap moved the piece ${pieceRow(m) - down0} rows, want 1`);
    const down1 = pieceRow(m);
    m.button('rv_btn_down', true);
    run(5 * FRAME);
    const early = pieceRow(m) - down1;
    run(15 * FRAME);
    const held = pieceRow(m) - down1;
    m.button('rv_btn_down', false);
    check(early === 1 && held >= 8 && held <= 16, `color blocks: DOWN held: ${early} rows after 5 frames (want 1), ${held} after 20 (want 8-16)`);
    tap('b');

    // ---- the turns: A turns each piece clockwise in its box (3 x 3, the long one 4 x 4), as the usual rotation
    // system does, and four turns bring it back; the box stays at its column (no kick in an open well) ----
    // the four states (spawn, then each clockwise turn) as cells (x, y) in the box
    const TURNS: Record<string, [number, number][][]> = {
      T: [[[1, 0], [0, 1], [1, 1], [2, 1]], [[1, 0], [1, 1], [2, 1], [1, 2]], [[0, 1], [1, 1], [2, 1], [1, 2]], [[1, 0], [0, 1], [1, 1], [1, 2]]],
      S: [[[1, 0], [2, 0], [0, 1], [1, 1]], [[1, 0], [1, 1], [2, 1], [2, 2]], [[1, 1], [2, 1], [0, 2], [1, 2]], [[0, 0], [0, 1], [1, 1], [1, 2]]],
      Z: [[[0, 0], [1, 0], [1, 1], [2, 1]], [[2, 0], [1, 1], [2, 1], [1, 2]], [[0, 1], [1, 1], [1, 2], [2, 2]], [[1, 0], [0, 1], [1, 1], [0, 2]]],
      J: [[[0, 0], [0, 1], [1, 1], [2, 1]], [[1, 0], [2, 0], [1, 1], [1, 2]], [[0, 1], [1, 1], [2, 1], [2, 2]], [[1, 0], [1, 1], [0, 2], [1, 2]]],
      L: [[[2, 0], [0, 1], [1, 1], [2, 1]], [[1, 0], [1, 1], [1, 2], [2, 2]], [[0, 1], [1, 1], [2, 1], [0, 2]], [[0, 0], [1, 0], [1, 1], [1, 2]]],
      long: [[[0, 1], [1, 1], [2, 1], [3, 1]], [[2, 0], [2, 1], [2, 2], [2, 3]], [[0, 2], [1, 2], [2, 2], [3, 2]], [[1, 0], [1, 1], [1, 2], [1, 3]]],
    };
    const key = (cells: [number, number][]) => cells.map(([x, y]) => `${x},${y}`).sort().join(' ');
    // the piece's cells in its box at column 3, and the box's row: the one row that puts every cell in the state
    const cellsAt = (dy: number): [number, number][] => [0, 1, 2, 3].map((k) => [sprite(m, k)[0] / 8 - WELL.col - 3, sprite(m, k)[1] / 8 - WELL.row - dy]);
    for (const name of ['T', 'S', 'Z', 'J', 'L', 'long']) {
      check(until(() => (sprite(m, 0)[3] & 0x80) !== 0 && sprite(m, 0)[2] === T_BLOCK + ['long', 'square', 'T', 'S', 'Z', 'J', 'L'].indexOf(name), 40_000), `color blocks: turns: no ${name} piece`);
      run(300);
      let lastRow = -1;
      for (let t = 0; t <= 4; t++) {
        if (t) tap('a');
        const want = TURNS[name][t & 3];
        const row = [0, 1, 2, 3, 4, 5].find((dy) => dy >= lastRow && key(cellsAt(dy)) === key(want));
        check(row !== undefined, `color blocks: ${name} after ${t} turns: cells ${key(cellsAt(Math.max(lastRow, 0)))}, want ${key(want)} (box column 3)`);
        if (row === undefined) break;
        lastRow = row;
      }
      tap('b');
    }
    notes.push('turns: T, S, Z, J, L and the long piece turn clockwise in their boxes as the usual rotation system');

    // ---- pause: UP stops the piece and shows PAUSE; UP again goes on ----
    check(until(() => (sprite(m, 0)[3] & 0x80) !== 0 && pieceRow(m) >= 0, 20_000), 'color blocks: no random piece after the scripted ones');
    tap('up');
    check(textAt(m, NEXT.col, 13, 5) === 'PAUSE', `color blocks: pause: ${textAt(m, NEXT.col, 13, 5)}`);
    const still = JSON.stringify([0, 1, 2, 3].map((k) => sprite(m, k)));
    run(2 * SECOND);
    check(JSON.stringify([0, 1, 2, 3].map((k) => sprite(m, k))) === still, 'color blocks: the piece moved while paused');
    tap('up');
    check(textAt(m, NEXT.col, 13, 5) === '     ', 'color blocks: PAUSE stays after UP');
    check(until(() => JSON.stringify([0, 1, 2, 3].map((k) => sprite(m, k))) !== still, 2 * SECOND), 'color blocks: the piece does not fall after the pause');

    // ---- GAME OVER: drop every piece; the well fills with grey, HIGH keeps the score ----
    const over = sounds.length;
    let grey = false;
    let lastDrop = m.cycles;
    const ended = until(() => {
      if (wellOf(m).every((r) => r === 'g'.repeat(10))) grey = true;
      if (!grey && m.cycles - lastDrop >= 400) {
        lastDrop = m.cycles;
        m.button('rv_btn_b', !m.part('rv_btn_b').state.on);
      }
      return textAt(m, WELL.col, WELL.row + 9, 10) === ' GAME OVER';
    }, 600_000);
    m.button('rv_btn_b', false);
    check(ended && grey, `color blocks: no GAME OVER (grey ${grey}):\n${wellOf(m).join('\n')}`);
    const final = textAt(m, PANEL, 7, 6);
    check(Number(final) >= want && textAt(m, PANEL, 11, 6) === final && score() === bcdOf(Number(final)), `color blocks: GAME OVER: HIGH ${textAt(m, PANEL, 11, 6)}, SCORE ${final}`);
    check(sprite(m, 0)[3] === 0, 'color blocks: the piece shows after GAME OVER');
    run(SECOND);
    check([0x1b, 0x19, 0x17, 0x15, 0x14, 0x12, 0x10].every((n) => sounds.slice(over).includes(n)) && m.word('rv_tone') === 0, `color blocks: GAME OVER sound ${sounds.slice(over).map(hex)}`);
    // ---- A: the title, A: a new game; HIGH stays ----
    tap('a');
    check(until(() => textAt(m, WELL.col + 1, WELL.row + 6, 7) === 'PRESS A', 20_000), 'color blocks: A after GAME OVER: no title');
    run(SECOND / 3); // the title is still being drawn
    tap('a');
    check(until(() => (sprite(m, 0)[3] & 0x80) !== 0 && score() === 0 && textAt(m, PANEL, 7, 6) === '000000', 20_000), `color blocks: no new game: sprite 0 ${sprite(m, 0)}, OUT ${hex(score())}, SCORE ${textAt(m, PANEL, 7, 6)}, well\n${wellOf(m).join('\n')}`);
    check(textAt(m, PANEL, 11, 6) === final, 'color blocks: HIGH lost in a new game');
    notes.push(`high ${final}, ${m.cycles} cycles`);
  });
  check(m.engineRuns === 0, `color blocks: ${m.engineRuns} runs on the engine`);

  // the picture: a falling piece's block in its colour over the well
  m.run(300);
  const r = tsOf(m);
  const f = r.front!;
  const pic = tsRender(f, 240, 8);
  const s0 = sprite(m, 0);
  check(pic[(s0[1] + 4) * 256 + s0[0] + 4] >>> 0 !== tsRgb(0x223) && pic[8 * 256 + 4] >>> 0 === tsRgb(0x112), `color blocks: the picture: ${(pic[(s0[1] + 4) * 256 + s0[0] + 4] >>> 0).toString(16)} ${(pic[8 * 256 + 4] >>> 0).toString(16)} want not ${tsRgb(0x223).toString(16)}, ${tsRgb(0x112).toString(16)}; sprite ${s0}`);

  // the engine keeps the kernel's chip state
  const k = fingerprint(new Machine(rv32iColorBlocksConsole(), elf, true));
  const e = fingerprint(new Machine(rv32iColorBlocksConsole(), elf, false));
  const bad = k.findIndex((p, i) => p !== e[i]);
  check(bad < 0, `color blocks: the engine differs from the kernel at check ${bad}: ${e[bad]} want ${k[bad]}`);
}

// ---------------------------------------------------------------------------------------------------------------
/**
 * The program the preset opens with (colorBlocksImage.ts) is the sample compiled now; COLOR_BLOCKS_IMAGE_UPDATE=1
 * writes the file anew. The preset then plays from its own ROM at the real pacing: frames of 105 cycles, a row every
 * 40 frames at level 1 = 4200 cycles (a second), also while the buttons move the piece.
 */
export async function colorBlocksImage({ root, check, notes, timed }: BrickContext): Promise<void> {
  const loaded = rv32iImageFromElf(await compile(root, files()));
  check(loaded.ok, 'colorBlocksImage: the sample does not load');
  if (!loaded.ok) return;
  const image: PeriphImage = { rom: loaded.image.rom, ram: loaded.image.ram, symbols: loaded.image.symbols ?? [] };
  const file = join(root, 'src/presets/rv32i/colorBlocksImage.ts');
  const source = readFileSync(file, 'utf8').replace(/\r\n/g, '\n');
  const head = source.slice(0, source.indexOf('export const COLOR_BLOCKS_IMAGE'));
  const fresh = `${head}export const COLOR_BLOCKS_IMAGE: PeriphImage | undefined = ${JSON.stringify(image)};\n`;
  if (process.env.COLOR_BLOCKS_IMAGE_UPDATE) {
    writeFileSync(file, fresh);
    notes.push('colorBlocksImage: file written');
    return;
  }
  check(source === fresh, 'colorBlocksImage: src/presets/rv32i/colorBlocksImage.ts is not the sample compiled now (run with COLOR_BLOCKS_IMAGE_UPDATE=1)');
  const p = CIRCUIT_PRESETS.find((x) => x.id === COLOR_BLOCKS_PRESET_ID)!;
  const rom = (cs: readonly { id: string; state: { memPages?: unknown } }[]) => cs.find((c) => c.id === 'rv_imem')?.state.memPages;
  check(JSON.stringify(rom(p.components)) === JSON.stringify(COLOR_BLOCKS_IMAGE?.rom), 'colorBlocksImage: the preset does not hold the game');

  const m = new Machine(rv32iColorBlocks(COLOR_BLOCKS_IMAGE), null);
  const { run, until, tap } = player(m);
  timed(m, () => {
    check(until(() => textAt(m, WELL.col + 1, WELL.row + 6, 7) === 'PRESS A', 60_000), 'colorBlocksImage: the preset shows no title on its own');
    tap('a', 400);
    run(2 * FRAME);
    // the piece's row, read every 10 cycles, LEFT / RIGHT pressed every 3 frames for 1 frame
    const falls: number[] = [];
    let y = pieceRow(m);
    let since = m.cycles;
    const keys = ['rv_btn_left', 'rv_btn_right'];
    let k = 0;
    let at = m.cycles;
    while (falls.length < 6 && m.cycles < 120_000) {
      if (m.cycles - at >= 3 * FRAME) {
        at = m.cycles;
        m.button(keys[k++ % keys.length], true);
      } else if (m.cycles - at >= FRAME) for (const id of keys) if (m.part(id).state.on) m.button(id, false);
      run(10);
      const t = pieceRow(m);
      if (t > y) {
        falls.push(m.cycles - since);
        since = m.cycles;
      }
      y = t;
    }
    const steady = falls.slice(1);
    const wantRow = SECOND;
    const mean = steady.reduce((x, c) => x + c, 0) / Math.max(1, steady.length);
    check(steady.length >= 4 && steady.every((c) => c - wantRow <= FRAME) && Math.abs(mean - wantRow) <= wantRow * 0.02, `colorBlocksImage: a row fell every ${falls.join(', ')} cycles, want ${wantRow} (40 frames of ${FRAME})`);
    notes.push(`with buttons pressed a row falls every ${steady.join(' / ')} cycles (40 x ${FRAME} = ${wantRow}): ${(COLOR_BLOCKS.clockHz / FRAME).toFixed(1)} frames/s at ${COLOR_BLOCKS.clockHz} Hz`);
  });
  check(m.engineRuns === 0, `colorBlocksImage: ${m.engineRuns} runs on the engine`);
  notes.push(`${Object.values(image.rom).reduce((n, pg) => n + pg.length, 0)} ROM cells`);
}
