// One job of the step D tests (run.mjs runs them side by side): the games played on the RV32I Game Console with
// scripted input, the small samples, the "build it yourself" circuit with a working CPU in its IC, lds.h's game I/O
// on the plain template, and the presets' layout.
// usage (by run.mjs): node play.js <repo root> <job>
import '../fast-diff/det';
import { RV32I_GAME_LABELS, RV32I_LABELS } from '../../src/presets/rv32i/memoryMap';
import { getComponentSize } from '../../src/utils/componentModel';
import { CIRCUIT_PRESETS } from '../../src/presets';
import { registerSubcircuit } from '../../src/utils/subcircuitManager';
import type { CircuitComponentInstance } from '../../src/types/circuit';
import { rv32iTemplate, type Rv32iTemplate } from '../../src/presets/rv32i/template';
import { rv32iGame } from '../../src/presets/rv32i/game';
import { rv32iReferenceCpu, rv32iSkeleton } from '../../src/presets/rv32i/skeleton';
import { expDemoDevice, rv32iExpansionDemo, type ExpDemoPeripheral } from '../../src/presets/rv32i/expansionDemo';
import { Sheet } from '../../src/presets/rv32i/sheet';
import { buildSubcircuitFromSelection, createSubcircuitInstance } from '../../src/utils/subcircuitManager';
import { repairWires } from '../../src/utils/wiringEngine';
import { EXP_TUNNEL } from '../../src/presets/rv32i/expansion';
import { RV32I_EXPANSION, RV32I_MMIO_REGS } from '../../src/presets/rv32i/memoryMap';
import { findRv32iTemplate } from '../../src/rv32iProgram/load';
import { RV32I_SAMPLES, programIsUserWork, rv32iSample, sampleProgram } from '../../src/rv32iProgram/samples';
import { defaultProgram } from '../../src/rv32iProgram/model';
import en from '../../src/rv32iProgram/locales/en.json';
import tr from '../../src/rv32iProgram/locales/tr.json';
import { Machine, cellsOf, compile, outputOf, repoRoot, screenText } from './harness';
import { G3D_CMD, g3dCommand, type G3dEntry, type G3dPartState, type G3dRun } from '../../src/parts/graphics3d/model';
import { g3dRender } from '../../src/parts/graphics3d/render';
import { RV32I_GAME_G3D } from '../../src/presets/rv32i/memoryMap';
import { brick, brickImages, brickPace, brickSteps } from './brick';
import { periphAllChips, periphImages, periphTiles, periphUart, periphVga } from './periph';
import { colorBlocks, colorBlocksImage } from './colorBlocks';
import { colorSnake, colorSnakeImage } from './colorSnake';
import { colorBricks, colorBricksImage } from './colorBricks';
import { gateGameImage, gateSnake } from './gateGame';
import { gpu2dDraw, gpu2dImage, gpu2dSample } from './gpu2d';
import { gateCubeSample, xform3dPoints } from './xform3d';
import { rv32iGateGpu2dConsole } from '../../src/presets/rv32i/gpu2dConsole';
import { miniRtos } from './miniRtos';
import { freertos, preemptiveRtos } from './preemptiveRtos';
import { rv32iUartConsole } from '../../src/presets/rv32i/uartConsole';
import { rv32iVgaTextConsole } from '../../src/presets/rv32i/vgaTextConsole';
import { rv32iTileSpriteConsole } from '../../src/presets/rv32i/tileSpriteConsole';
import { rv32iAllChipsConsole } from '../../src/presets/rv32i/allChipsConsole';
import { rv32iColorBlocksConsole } from '../../src/presets/rv32i/colorBlocks';

type C = CircuitComponentInstance;
const [rootArg, job] = process.argv.slice(2);
const root = repoRoot(rootArg);
const errors: string[] = [];
const notes: string[] = [];
const check = (ok: boolean, what: string) => {
  if (!ok) errors.push(what);
};
const hex = (n: number) => '0x' + (n >>> 0).toString(16);
const bcd = (n: number) => parseInt(String(n), 16);
/** A rate for the report: the circuit's speed on this computer */
let simCycles = 0;
let simSeconds = 0;
const timed = <T,>(m: Machine, f: () => T): T => {
  const c0 = m.cycles;
  const t0 = process.hrtime.bigint();
  const r = f();
  simSeconds += Number(process.hrtime.bigint() - t0) / 1e9;
  simCycles += m.cycles - c0;
  return r;
};
const sampleFiles = (id: string) => rv32iSample(id)!.files;

/** The buzzer's changes as the machine runs, read every cycle: [cycle, TONE value (0x10 | note), 0 = quiet] */
function toneLog(m: Machine): [number, number][] {
  const log: [number, number][] = [];
  let last = 0;
  const run = m.run.bind(m);
  m.run = (n: number) => {
    for (let i = 0; i < n; i++) {
      run(1);
      const v = m.word('rv_tone');
      if (v !== last) log.push([m.cycles, (last = v)]);
    }
  };
  return log;
}
/** The first sound in `log` from entry `from` on: its notes up to the buzzer going quiet, and the cycles it sounded */
function soundIn(log: [number, number][], from: number): { notes: number[]; cycles: number } | null {
  const start = log.findIndex(([, v], i) => i >= from && v !== 0);
  const end = log.findIndex(([, v], i) => i > start && v === 0);
  if (start < 0 || end < 0) return null;
  return { notes: log.slice(start, end).map(([, v]) => v), cycles: log[end][0] - log[start][0] };
}
/** Runs until a sound from log entry `from` on has gone quiet; checks that it played `want` and took at most `max` cycles */
const heard = (m: Machine, log: [number, number][], from: number, want: number[], max: number, what: string) => {
  m.until(() => soundIn(log, from) !== null, 20_000, 5);
  const s = soundIn(log, from);
  check(!!s && JSON.stringify(s.notes) === JSON.stringify(want), `${what}: the buzzer played ${JSON.stringify(s?.notes.map(hex))}, want ${JSON.stringify(want.map(hex))}`);
  check(!!s && s.cycles <= max, `${what}: the sound took ${s?.cycles} cycles, want at most ${Math.round(max)}`);
  if (s) notes.push(`${what} ${s.cycles} cycles`);
};
// TONE values: 0x10 | note (0 C4, 4 G4, 7 C5, 9 E5, 11 G5, 14 C6)
const T = (note: number) => 0x10 | note;

// The xterm colours the games use
const GRAY = 8, GREEN = 2, LIME = 10, RED = 9, YELLOW = 11, BLACK = 0;

// ---------------------------------------------------------------------------------------------------------------
async function snake() {
  const m = new Machine(rv32iGame(), await compile(root, sampleFiles('snake'), ['LDS_TEST']));
  const log = toneLog(m);
  timed(m, () => {
    const head = () => cellsOf(m.screen(), LIME)[0];
    check(m.until(() => !!head() && cellsOf(m.screen(), RED).length === 1, 20_000), 'snake: no head and food after 20000 cycles');
    let s = m.screen();
    check(cellsOf(s, GRAY).length === 124, `snake: ${cellsOf(s, GRAY).length} wall cells, want 124`);
    check(cellsOf(s, GREEN).length === 2, `snake: ${cellsOf(s, GREEN).length} body cells at the start, want 2`);
    notes.push(`start screen after ${m.cycles} cycles`);
    // ---- speed: cycles a step (the test build does not wait between steps) ----
    const moved = (from: [number, number] | undefined) => () => {
      const h = head();
      return !!h && (!from || h[0] !== from[0] || h[1] !== from[1]);
    };
    let h0 = head();
    const c0 = m.cycles;
    for (let k = 0; k < 8; k++) {
      check(m.until(moved(h0), 2000, 5), 'snake: the head did not move');
      h0 = head();
    }
    const perStep = (m.cycles - c0) / 8;
    // the start jingle (C4 G4 C5, a step a note, the last two) went quiet within its four steps
    heard(m, log, 0, [T(0), T(4), T(7)], 5 * perStep, 'snake: start sound');
    check(h0?.[1] === 16 && h0?.[0] > 8, `snake: the head should go right along row 16, is at ${h0}`);
    notes.push(`${perStep.toFixed(0)} instructions a step`);
    // ---- reaction to the buttons and the joystick ----
    m.button('rv_btn_down', true);
    check(m.until(() => head()?.[1] === h0![1] + 1, 1000, 5), 'snake: DOWN did not turn the snake down');
    m.button('rv_btn_down', false);
    h0 = head();
    m.joystick(-14, 0);
    check(m.until(() => head()?.[0] === h0![0] - 1 && head()?.[1] === h0![1], 1000, 5), 'snake: the joystick pushed left did not turn the snake left');
    m.joystick(0, 0);
    // ---- eat three: steer with the buttons ----
    const keys = { left: 'rv_btn_left', right: 'rv_btn_right', up: 'rv_btn_up', down: 'rv_btn_down' } as const;
    let held: keyof typeof keys | null = null;
    const hold = (k: keyof typeof keys | null) => {
      if (k === held) return;
      if (held) m.button(keys[held], false);
      if (k) m.button(keys[k], true);
      held = k;
    };
    for (let eaten = 1; eaten <= 3 && !errors.length; eaten++) {
      const from = log.length;
      const ok = m.until(
        () => {
          if (m.out() === bcd(eaten)) return true;
          const screen = m.screen();
          const h = cellsOf(screen, LIME)[0];
          const f = cellsOf(screen, RED)[0];
          if (!h || !f) return false;
          const free = (x: number, y: number) => screen[y][x] === BLACK || screen[y][x] === RED;
          const want: (keyof typeof keys)[] = [];
          if (f[0] < h[0]) want.push('left');
          if (f[0] > h[0]) want.push('right');
          if (f[1] < h[1]) want.push('up');
          if (f[1] > h[1]) want.push('down');
          const step = { left: [-1, 0], right: [1, 0], up: [0, -1], down: [0, 1] } as const;
          const all: (keyof typeof keys)[] = [...want, 'up', 'down', 'left', 'right'];
          hold(all.find((k) => free(h[0] + step[k][0], h[1] + step[k][1])) ?? null);
          return false;
        },
        40_000,
        Math.max(5, Math.floor(perStep / 2)),
      );
      check(ok, `snake: food ${eaten} not eaten (OUT ${hex(m.out())}, TTY ${JSON.stringify(m.tty())}, halt ${JSON.stringify(m.halt())}, PC ${hex(outputOf(m.part("rv_pcu")))})\n${screenText(m.screen())}`);
      // a rising blip (C5 G5, a step each) on eating
      check(log.slice(from).every(([, v]) => v === 0 || v === T(7) || v === T(11)), `snake: food ${eaten}: a sound before eating`);
      heard(m, log, from, [T(7), T(11)], 3 * perStep, `snake: food ${eaten} sound`);
    }
    hold(null);
    check(cellsOf(m.screen(), GREEN).length === 2 + 3 * 2 - 0 || cellsOf(m.screen(), GREEN).length >= 6, `snake: the snake did not grow (${cellsOf(m.screen(), GREEN).length} body cells)`);
    if (errors.length) return;
    // ---- crash into the top wall, game over, A for a new game ----
    hold('up');
    const crash = log.length;
    check(m.until(() => m.tty().includes('GAME OVER  score 3'), 20_000), `snake: no GAME OVER on the TTY:\n${m.tty()}`);
    hold(null);
    check(m.halt() === null, 'snake: the program ended at GAME OVER');
    m.run(500);
    // a falling tune (C5 G4 C4) at GAME OVER, gone quiet while the game waits for A (the test build's steps take no time)
    heard(m, log, crash, [T(7), T(4), T(0)], 1000, 'snake: GAME OVER sound');
    check(outputOf(m.part('rv_tone')) === 0, 'snake: the buzzer still sounds while waiting for A');
    m.button('rv_btn_a', true);
    m.run(300);
    m.button('rv_btn_a', false);
    check(m.until(() => m.out() === 0 && head()?.[0] === 8 && head()?.[1] === 16 && cellsOf(m.screen(), RED).length === 1, 20_000), 'snake: A did not start a new game');
    s = m.screen();
    check(cellsOf(s, GREEN).length === 2 && cellsOf(s, GRAY).length === 124, 'snake: the new game does not start clean');
    notes.push(`${m.cycles} cycles`);
    perFrame.push(['snake', perStep]);
  });
  check(m.engineRuns === 0, `snake: ${m.engineRuns} runs on the engine (not the compiled kernel)`);
}

// ---------------------------------------------------------------------------------------------------------------
const WELL = { x: 11, y: 6, cols: 10, rows: 20 };
const LANDING = 1000;
async function blocks() {
  const m = new Machine(rv32iGame(), await compile(root, sampleFiles('blocks'), ['LDS_TEST']));
  const log = toneLog(m);
  timed(m, () => {
    /** The well's cells: colour by [col][row] */
    const well = () => {
      const s = m.screen();
      return Array.from({ length: WELL.rows }, (_, r) => Array.from({ length: WELL.cols }, (_, c) => s[WELL.y + r][WELL.x + c]));
    };
    const cells = (color?: number) =>
      well().flatMap((row, r) => row.flatMap((c, col) => (c > 0 && (color === undefined || c === color) ? [[col, r] as [number, number]] : [])));
    const minCol = (cs: [number, number][]) => Math.min(...cs.map((c) => c[0]));
    check(m.until(() => cells(YELLOW).length === 4, 20_000), 'blocks: no O piece at the start');
    const s = m.screen();
    check(s[WELL.y + WELL.rows][WELL.x] === GRAY && s[WELL.y][WELL.x - 1] === GRAY && s[WELL.y][WELL.x + WELL.cols] === GRAY, 'blocks: no walls');
    check(JSON.stringify(cells(YELLOW)) === JSON.stringify([[4, 0], [5, 0], [4, 1], [5, 1]]), `blocks: the O piece is not at the top middle: ${JSON.stringify(cells(YELLOW))}`);
    notes.push(`start screen after ${m.cycles} cycles`);
    // ---- speed: a row falls every 4 frames ----
    const top = () => Math.min(...cells(YELLOW).map((c) => c[1]));
    const t0 = top();
    check(m.until(() => top() === t0 + 1, 5000, 2), 'blocks: the piece does not fall');
    const c0 = m.cycles;
    check(m.until(() => top() === t0 + 4, 5000, 2), 'blocks: the piece does not fall');
    // a row every 4 frames
    const perFrame0 = (m.cycles - c0) / 12;
    notes.push(`${perFrame0.toFixed(0)} instructions a frame`);
    perFrame.push(['blocks', perFrame0]);
    // ---- five O pieces side by side clear two rows ----
    const press = (id: string, done: () => boolean, what: string) => {
      m.button(id, true);
      check(m.until(done, 3000, 5), what);
      m.button(id, false);
      // a frame that moves the piece takes longer than an idle one: let the program see the button go up
      m.run(Math.ceil(perFrame0 * 5));
    };
    for (const [i, target] of [0, 2, 4, 6, 8].entries()) {
      if (i > 0) check(m.until(() => cells(YELLOW).some(([, r]) => r === 0), 20_000), `blocks: O piece ${i + 1} did not come`);
      const moves = log.length;
      // the falling piece's column, read while all four of its cells show (not halfway through a redraw)
      const moving = () => cells(YELLOW).filter(([, r]) => r < 16);
      const column = () => {
        m.until(() => moving().length === 4, 2000, 2);
        return minCol(moving());
      };
      for (let k = 0; k < 8 && !errors.length; k++) {
        const col = column();
        if (col === target) break;
        const right = target > col;
        press(right ? 'rv_btn_right' : 'rv_btn_left', () => moving().length === 4 && minCol(moving()) === col + (right ? 1 : -1), `blocks: the piece did not move ${right ? 'right' : 'left'}`);
      }
      check(column() === target, `blocks: O piece ${i + 1} is not at column ${target}`);
      check(log.slice(moves).every(([, v]) => v === 0), `blocks: O piece ${i + 1}: a sound on moving sideways`);
      const before = m.out();
      const drop = log.length;
      press('rv_btn_b', () => m.out() !== before, `blocks: B did not drop O piece ${i + 1}:\n${screenText(m.screen())}`);
      // a low blip (C4, a frame) as a piece lands; the fifth fills two rows: E5 G5 C6, a frame a note. The frame a
      // piece lands in settles it, brings the next one and draws the preview: up to LANDING cycles
      if (i < 4) heard(m, log, drop, [T(0)], LANDING, `blocks: O piece ${i + 1} landing sound`);
      else heard(m, log, drop, [T(9), T(11), T(14)], LANDING + 3 * perFrame0, 'blocks: two-row sound');
    }
    check(m.out() === bcd(35), `blocks: score ${hex(m.out())} after five O pieces and two rows, want 0x35`);
    check(cells(YELLOW).length === 0, `blocks: the two full rows were not cleared:\n${screenText(m.screen())}`);
    if (errors.length) return;
    // ---- turning: the next piece (L) with A ----
    const WHITE = 15;
    check(m.until(() => cells(WHITE).length === 4, 5000), 'blocks: no L piece after the O pieces');
    const shape = () => JSON.stringify(cells(WHITE).map(([c, r]) => [c - minCol(cells(WHITE)), r - Math.min(...cells(WHITE).map((x) => x[1]))]).sort());
    const before = shape();
    const turned = log.length;
    press('rv_btn_a', () => cells(WHITE).length === 4 && shape() !== before, 'blocks: A did not turn the piece');
    // a tick (C6, a frame) on a turn
    heard(m, log, turned, [T(14)], 2 * perFrame0, 'blocks: turn sound');
    // ---- drop the rest without moving them until the well fills up ----
    let last = 0;
    for (let n = 0; n < 40 && !m.tty().includes('GAME OVER'); n++) {
      last = log.length;
      const score = m.out();
      m.button('rv_btn_b', true);
      m.until(() => m.out() !== score || m.tty().includes('GAME OVER'), 20_000, 10);
      m.button('rv_btn_b', false);
      m.run(Math.ceil(perFrame0 * 5));
    }
    m.until(() => m.tty().includes('A: play again'), 5000);
    const over = m.tty().match(/GAME OVER {2}score (\d+) {2}rows (\d+)/);
    check(!!over, `blocks: no GAME OVER on the TTY:\n${m.tty()}`);
    if (over) check(bcd(Number(over[1])) === m.out() && over[2] === '2', `blocks: GAME OVER says ${over[0]}, OUT ${hex(m.out())}`);
    m.run(300);
    // a falling tune (C5 G4 C4) at GAME OVER, right after the last piece's blip, gone quiet while the game waits for A
    const end = log.findIndex(([, v], i) => i >= last && v === T(7));
    check(end > last && log[end - 1][1] === T(0), `blocks: the last piece did not blip before GAME OVER: ${JSON.stringify(log.slice(last))}`);
    heard(m, log, end, [T(7), T(4), T(0)], 2000, 'blocks: GAME OVER sound');
    check(m.word('rv_tone') === 0, 'blocks: the buzzer still sounds while waiting for A');
    m.button('rv_btn_a', true);
    m.run(300);
    m.button('rv_btn_a', false);
    check(m.until(() => m.out() === 0 && cells().length === 4, 20_000), `blocks: A did not start a new game:\n${screenText(m.screen())}`);
    notes.push(`${m.cycles} cycles`);
  });
  check(m.engineRuns === 0, `blocks: ${m.engineRuns} runs on the engine (not the compiled kernel)`);
}

// ---------------------------------------------------------------------------------------------------------------
// Bricks, the C++ sample: the screen's layout
const BR = { top: 3, rows: 4, cols: 10, w: 3, paddleY: 30, paddleW: 5, lives: [30, 29, 28] };
const AQUA = 14, WHITE = 15, FUCHSIA = 13, PURPLE = 5, MAROON = 1, BLUE = 12;
/** The points each brick colour gives when it breaks (a purple brick is a pink one hit once) */
const BRICK_POINTS: Record<number, number> = { [RED]: 1, [LIME]: 1, [BLUE]: 1, [FUCHSIA]: 3, [PURPLE]: 3, [YELLOW]: 5 };
/** The bricks as the screen shows them: colour by [row][col] (0: gone), read from each brick's middle cell */
const brickGrid = (s: number[][]) => Array.from({ length: BR.rows }, (_, r) => Array.from({ length: BR.cols }, (_, c) => s[BR.top + r][1 + c * BR.w + 1]));
/** The game's state on the screen: the paddle's left cell, the ball, the lives left */
function bricksView(s: number[][]) {
  const paddle = cellsOf(s, AQUA).filter(([, y]) => y === BR.paddleY);
  const ball = cellsOf(s, WHITE)[0];
  const lives = BR.lives.filter((x) => s[0][x] === MAROON).length;
  return { paddle: paddle.length ? Math.min(...paddle.map(([x]) => x)) : -1, paddleCells: paddle.length, ball, lives };
}

async function bricks() {
  const m = new Machine(rv32iGame(), await compile(root, sampleFiles('bricks'), ['LDS_TEST']));
  const log = toneLog(m);
  timed(m, () => {
    const view = () => bricksView(m.screen());
    // ---- the start screen ----
    // level 1: a pink row, a red one with two yellow bricks, a green one, a blue one; level 2: two pink rows
    const startLayout = (s: number[][], level = 1) => {
      const g = brickGrid(s);
      const bonus = (i: number) => i === 2 || i === 7;
      if (level > 1) return [g[0], g[1]].every((row) => row.every((c) => c === FUCHSIA)) && g[2].every((c, i) => c === (bonus(i) ? YELLOW : LIME)) && g[3].every((c) => c === BLUE);
      return g[0].every((c) => c === FUCHSIA) && g[1].every((c, i) => c === (bonus(i) ? YELLOW : RED)) && g[2].every((c) => c === LIME) && g[3].every((c) => c === BLUE);
    };
    check(m.until(() => startLayout(m.screen()) && !!view().ball, 30_000), `bricks: no start screen:\n${screenText(m.screen())}`);
    let s = m.screen();
    // a brick is three cells of one colour
    const whole = brickGrid(s).every((row, r) => row.every((c, k) => [0, 1, 2].every((i) => s[BR.top + r][1 + k * BR.w + i] === c)));
    check(whole, 'bricks: a brick is not three cells of one colour');
    check(cellsOf(s, GRAY).length === 32 + 2 * 31 - 3, `bricks: ${cellsOf(s, GRAY).length} wall cells, want 91`);
    let v = view();
    check(v.lives === 3 && v.paddleCells === BR.paddleW && v.paddle === 13, `bricks: lives ${v.lives}, paddle ${v.paddleCells} cells from x ${v.paddle}`);
    check(v.ball?.[0] === 15 && v.ball?.[1] === BR.paddleY - 1, `bricks: the ball is not on the paddle: ${v.ball}`);
    check(m.out() === 0, `bricks: OUT ${hex(m.out())} at the start`);
    check(m.tty().startsWith('BRICKS'), `bricks: TTY ${JSON.stringify(m.tty())}`);
    notes.push(`start screen after ${m.cycles} cycles`);
    heard(m, log, 0, [T(0), T(4), T(7)], 20_000, 'bricks: start sound');
    // ---- before the serve the ball rides on the paddle ----
    m.button('rv_btn_left', true);
    check(m.until(() => view().paddle === 10, 5000, 5), 'bricks: LEFT did not move the paddle');
    m.button('rv_btn_left', false);
    m.run(200);
    v = view();
    check(v.paddleCells === BR.paddleW && v.ball?.[0] === v.paddle + 2 && v.ball?.[1] === BR.paddleY - 1, `bricks: the ball did not ride on the paddle (paddle ${v.paddle}, ball ${v.ball})`);
    m.joystick(14, 0);
    check(m.until(() => view().paddle === 12, 5000, 5), 'bricks: the joystick did not move the paddle');
    m.joystick(0, 0);
    m.run(200);
    // ---- A serves: up and to the right, a cell a frame ----
    m.button('rv_btn_a', true);
    check(m.until(() => (view().ball?.[1] ?? 99) < BR.paddleY - 1, 3000, 2), 'bricks: A did not serve the ball');
    m.button('rv_btn_a', false);
    const b0 = view().ball!;
    const c0 = m.cycles;
    check(m.until(() => view().ball?.[1] === b0[1] - 8, 20_000, 2), 'bricks: the ball does not fly');
    const perStep = (m.cycles - c0) / 8;
    check(view().ball?.[0] === b0[0] + 8, `bricks: the ball should go up to the right, is at ${view().ball} from ${b0}`);
    notes.push(`${perStep.toFixed(0)} instructions a frame`);
    perFrame.push(['bricks', perStep]);
    // ---- an autopilot keeps the paddle under the ball: bricks break, the score follows ----
    const keys = { left: 'rv_btn_left', right: 'rv_btn_right' } as const;
    let held: keyof typeof keys | null = null;
    const hold = (k: keyof typeof keys | null) => {
      if (k === held) return;
      if (held) m.button(keys[held], false);
      if (k) m.button(keys[k], true);
      held = k;
    };
    const steer = (follow: boolean) => {
      const w = view();
      if (!w.ball || w.paddleCells !== BR.paddleW) return; // halfway through a redraw: keep what is held
      const centre = w.paddle + 2;
      const want = follow ? w.ball[0] : w.ball[0] > 15 ? 3 : 28;
      hold(want < centre ? 'left' : want > centre ? 'right' : null);
    };
    let sawPurple = false;
    const fromLog = log.length;
    check(
      m.until(
        () => {
          steer(true);
          const g = brickGrid(m.screen());
          if (g.some((row) => row.includes(PURPLE))) sawPurple = true;
          return sawPurple && g.flat().filter((c) => c === 0).length >= 12 && g[1][2] === 0;
        },
        400_000,
        Math.max(5, Math.floor(perStep / 2)),
      ),
      `bricks: the autopilot did not break 12 bricks, a bonus brick and hit a pink one (lives ${view().lives}):\n${screenText(m.screen())}`,
    );
    check(view().lives === 3, `bricks: the autopilot lost a ball (lives ${view().lives})`);
    const played = new Set(log.slice(fromLog).map(([, v]) => v));
    for (const [note, what] of [[T(9), 'a brick breaking'], [T(2), 'the paddle'], [T(4), 'a pink brick hit once'], [T(14), 'the bonus brick']] as const)
      check(played.has(note), `bricks: no sound for ${what} (${hex(note)})`);
    // ---- the autopilot clears level 1: LEVEL 2 on the TTY, its tune, two pink rows, every brick's points ----
    const level = log.length;
    check(m.until(() => (steer(true), m.tty().includes('LEVEL 2')), 1_500_000, Math.max(5, Math.floor(perStep / 2))), `bricks: the autopilot did not clear level 1 (lives ${view().lives}):\n${screenText(m.screen())}`);
    hold(null);
    if (errors.length) return;
    // the ball may break a yellow brick (C5 G5 C6) on its way: the level tune is the C5 followed by E5
    const tuneAt = () => log.findIndex(([, v], i) => i >= level && v === T(7) && log[i + 1]?.[1] === T(9));
    m.until(() => tuneAt() >= 0, 20_000, 5);
    check(tuneAt() >= 0, `bricks: no level tune: ${JSON.stringify(log.slice(level).map(([, v]) => hex(v)))}`);
    if (tuneAt() >= 0) heard(m, log, tuneAt(), [T(7), T(9), T(11), T(14)], 6 * perStep, 'bricks: level tune');
    // 10 pink (3), 8 red, 10 green, 10 blue (1), 2 yellow (5)
    check(m.out() === bcd(68), `bricks: score ${hex(m.out())} after level 1, want 68`);
    check(m.until(() => startLayout(m.screen(), 2), 5000), `bricks: no level 2 wall:\n${screenText(m.screen())}`);
    v = view();
    check(v.lives === 3 && v.ball?.[1] === BR.paddleY - 1 && v.ball?.[0] === v.paddle + 2, `bricks: level 2 does not start with the ball on the paddle: ${v.ball}`);
    const level2 = brickGrid(m.screen());
    m.button('rv_btn_a', true);
    m.run(200);
    m.button('rv_btn_a', false);
    m.until(() => (steer(true), brickGrid(m.screen()).flat().filter((c) => c === 0).length >= 3), 200_000, Math.max(5, Math.floor(perStep / 2)));
    // ---- the autopilot steers away: the ball is lost, a life goes, the score matches the bricks gone ----
    const lost = log.length;
    check(m.until(() => (steer(false), view().lives === 2), 100_000, Math.max(5, Math.floor(perStep / 2))), 'bricks: the ball was not lost');
    hold(null);
    // the ball may hit bricks on its way down: the lost-ball tune is the E4 followed by D4
    const tune = () => log.findIndex(([, v], i) => i >= lost && v === T(4) && log[i + 1]?.[1] === T(2));
    m.until(() => tune() >= 0, 10 * perStep, 5);
    const lostAt = tune();
    check(lostAt >= 0, `bricks: no lost-ball tune: ${JSON.stringify(log.slice(lost).map(([, v]) => hex(v)))}`);
    if (lostAt >= 0) heard(m, log, lostAt, [T(4), T(2), T(0)], 5 * perStep, 'bricks: lost ball sound');
    s = m.screen();
    const after = brickGrid(s);
    const points = level2.flat().reduce((sum, c, i) => sum + (c !== 0 && after.flat()[i] === 0 ? BRICK_POINTS[c] : 0), 68);
    check(m.out() === bcd(points), `bricks: score ${hex(m.out())} for the bricks gone, want ${points}`);
    v = view();
    check(v.ball?.[1] === BR.paddleY - 1 && v.ball?.[0] === v.paddle + 2, `bricks: the ball is not served again on the paddle: ${v.ball}`);
    if (errors.length) return;
    // ---- two more lost balls: GAME OVER, A for a new game ----
    const score = m.out();
    for (let lives = 2; lives > 0 && !errors.length; lives--) {
      m.button('rv_btn_a', true);
      m.run(200);
      m.button('rv_btn_a', false);
      check(m.until(() => (steer(false), view().lives === lives - 1 || m.tty().includes('GAME OVER')), 100_000, Math.max(5, Math.floor(perStep / 2))), `bricks: ball ${4 - lives} was not lost`);
      hold(null);
    }
    check(m.until(() => m.tty().includes('A: play again'), 20_000), `bricks: no GAME OVER on the TTY:\n${m.tty()}`);
    const said = m.tty().match(/GAME OVER {2}score (\d+) {2}level (\d+)/);
    check(!!said && bcd(Number(said[1])) === m.out() && m.out() >= score && said[2] === '2', `bricks: GAME OVER says ${said?.[0]}, OUT ${hex(m.out())}`);
    check(m.halt() === null, 'bricks: the program ended at GAME OVER');
    m.run(500);
    // the GAME OVER tune starts at the last C5 in the log
    const over = log.map(([, v]) => v).lastIndexOf(T(7));
    check(over >= 0 && log.slice(over).every(([, v]) => [T(7), T(4), T(0), 0].includes(v)), `bricks: no GAME OVER tune: ${JSON.stringify(log.slice(-6))}`);
    heard(m, log, over, [T(7), T(4), T(0)], 2000, 'bricks: GAME OVER sound');
    check(m.word('rv_tone') === 0, 'bricks: the buzzer still sounds while waiting for A');
    m.button('rv_btn_a', true);
    m.run(300);
    m.button('rv_btn_a', false);
    check(m.until(() => m.out() === 0 && startLayout(m.screen()) && view().lives === 3 && !!view().ball, 40_000), `bricks: A did not start a new game:\n${screenText(m.screen())}`);
    notes.push(`${m.cycles} cycles`);
  });
  check(m.engineRuns === 0, `bricks: ${m.engineRuns} runs on the engine (not the compiled kernel)`);
}

/** Bricks under the same scripted input on the compiled kernel and on the engine: the same screen, OUT, TTY, buzzer and PC, cycle for cycle at each check */
async function bricksEngine() {
  const elf = await compile(root, sampleFiles('bricks'), ['LDS_TEST']);
  // the start screen is drawn by about cycle 2750: then the paddle moves right, A serves, the paddle moves left
  const script: [number, string, boolean][] = [
    [2800, 'rv_btn_right', true],
    [3100, 'rv_btn_right', false],
    [3150, 'rv_btn_a', true],
    [3350, 'rv_btn_a', false],
    [3400, 'rv_btn_left', true],
    [3800, 'rv_btn_left', false],
  ];
  const END = 4000, EVERY = 400;
  const fingerprints = (kernel: boolean) => {
    const m = new Machine(rv32iGame(), elf, kernel);
    const prints: string[] = [];
    const marks = [...new Set([...script.map(([c]) => c), ...Array.from({ length: END / EVERY }, (_, i) => (i + 1) * EVERY)])].sort((a, b) => a - b);
    for (const mark of marks) {
      m.run(mark - m.cycles);
      prints.push(fingerprint(m));
      for (const [c, id, on] of script) if (c === mark) m.button(id, on);
    }
    return { prints, m };
  };
  const k = fingerprints(true);
  const t0 = process.hrtime.bigint();
  const e = fingerprints(false);
  const engineSeconds = Number(process.hrtime.bigint() - t0) / 1e9;
  check(k.m.engineRuns === 0, `bricks engine: ${k.m.engineRuns} kernel runs fell back to the engine`);
  const bad = k.prints.findIndex((p, i) => p !== e.prints[i]);
  check(bad < 0, `bricks engine: the engine differs from the kernel at check ${bad}: ${e.prints[bad]} want ${k.prints[bad]}`);
  const s = k.m.screen();
  const ball = cellsOf(s, WHITE)[0];
  check(brickGrid(s).flat().every((c) => c > 0) && cellsOf(s, AQUA).length === BR.paddleW && !!ball && ball[1] < BR.paddleY - 1, `bricks engine: the screen after ${END} cycles (all bricks, the paddle, the ball served):\n${screenText(s)}`);
  notes.push(`${k.prints.length} checks over ${END} cycles alike, last ${k.prints[k.prints.length - 1].slice(0, 8)}; engine ${engineSeconds.toFixed(1)} s`);
}

/** FNV-1a over the screen, OUT, TTY, buzzer and PC */
function fingerprint(m: Machine): string {
  const text = JSON.stringify([m.screen(), m.out(), m.tty(), m.word('rv_tone'), outputOf(m.part('rv_pcu'))]);
  let h = 0x811c9dc5;
  for (let i = 0; i < text.length; i++) h = Math.imul(h ^ text.charCodeAt(i), 0x01000193);
  return (h >>> 0).toString(16).padStart(8, '0');
}

// ---------------------------------------------------------------------------------------------------------------
/** Runs a program to its end; the machine */
function toEnd(m: Machine, max: number): Machine {
  timed(m, () => m.until(() => m.halt() !== null, max, 20));
  return m;
}

async function samples() {
  const hello = await compile(root, sampleFiles('hello'));
  for (const [name, circuit] of [['template', rv32iTemplate()], ['game', rv32iGame()]] as const) {
    const m = toEnd(new Machine(circuit, hello), 20_000);
    check(JSON.stringify(m.halt()) === '{"cause":"exit","code":0}', `hello on the ${name}: ended ${JSON.stringify(m.halt())}`);
    check(m.tty() === 'Hello, RV32I!\n2 + 3 = 5\n', `hello on the ${name}: TTY ${JSON.stringify(m.tty())}`);
    check(m.out() === 0xc0ffee, `hello on the ${name}: OUT ${hex(m.out())}`);
    check(m.engineRuns === 0, `hello on the ${name}: runs on the engine`);
    notes.push(`hello ${m.cycles} cycles`);
  }
  {
    const m = toEnd(new Machine(rv32iTemplate(), await compile(root, sampleFiles('fibonacci'))), 400_000);
    check(JSON.stringify(m.halt()) === '{"cause":"exit","code":0}', `fibonacci: ended ${JSON.stringify(m.halt())}`);
    check(m.tty().includes('fib(14) = 377'), `fibonacci: TTY ${JSON.stringify(m.tty())}`);
    check(m.out() === bcd(377), `fibonacci: OUT ${hex(m.out())}`);
    notes.push(`fibonacci ${m.cycles} cycles`);
  }
  {
    const m = new Machine(rv32iTemplate(), await compile(root, sampleFiles('switches')));
    const sw = (v: number) => m.set((c) => c.id === 'rv_switches', { inputValue: v });
    timed(m, () => {
      check(m.until(() => m.tty().includes('switches = 0'), 20_000), `switches: TTY ${JSON.stringify(m.tty())}`);
      sw(0b101);
      check(m.until(() => m.tty().includes('switches = 5'), 20_000) && m.out() === 0x101, `switches: 5 gives TTY ${JSON.stringify(m.tty())} OUT ${hex(m.out())}`);
      sw(0xff);
      check(m.until(() => m.halt() !== null, 20_000) && m.out() === 0x11111111, `switches: 0xff did not end it (OUT ${hex(m.out())})`);
    });
    notes.push(`switches ${m.cycles} cycles`);
  }
  check(RV32I_SAMPLES.length >= 5 && RV32I_SAMPLES.every((s) => s.files.length > 0), 'samples: the list');
  // the picker asks before replacing work of the user's own only
  const def = defaultProgram();
  const snakeProgram = sampleProgram(rv32iSample('snake')!);
  check(!programIsUserWork(def, def) && !programIsUserWork(snakeProgram, def) && !programIsUserWork({ ...def, files: [] }, def), 'samples: the default program or a sample counts as work');
  check(programIsUserWork({ ...snakeProgram, files: [{ name: 'main.c', text: snakeProgram.files[0].text + '// mine\n' }] }, def), 'samples: an edited file does not count as work');
  // every text in both languages
  const has = (dict: unknown, key: string) => typeof key.split('.').reduce<unknown>((o, k) => (o as Record<string, unknown> | undefined)?.[k], dict) === 'string';
  for (const sm of RV32I_SAMPLES)
    for (const key of [sm.nameKey, sm.descriptionKey]) check(has(en, key) && has(tr, key), `samples: no text ${key} in en / tr`);
  for (const key of ['pick', 'title', 'gameMark', 'confirm', 'replace', 'loaded', 'loadedGame']) check(has(en, `samples.${key}`) && has(tr, `samples.${key}`), `samples: no text samples.${key} in en / tr`);
}

// ---------------------------------------------------------------------------------------------------------------
async function skeleton() {
  // the empty CPU: the loader takes the circuit, and it runs on the kernel
  const empty = rv32iSkeleton();
  check(!('code' in findRv32iTemplate(empty.components)), 'skeleton: the loader does not find IMEM / DMEM');
  const hello = await compile(root, sampleFiles('hello'));
  const e = new Machine(empty, hello);
  e.run(50);
  check(e.engineRuns === 0, `skeleton: the empty CPU runs on the engine (${e.engineRuns})`);
  const cpu = e.part('rv_cpu');
  check(cpu.type === 'subcircuit' && cpu.label === 'CPU', 'skeleton: no CPU IC');
  const pins = (c: C) => [...c.inputs, ...c.outputs].map((p) => p.name).join(',');
  check(pins(cpu) === 'clk,rst,iData,dRead,iAddr,dAddr,dWrite,we,byteMask,halt', `skeleton: CPU pins ${pins(cpu)}`);
  // a working CPU in the IC runs the samples as the template does
  const ref = rv32iReferenceCpu();
  for (const id of ['hello', 'fibonacci']) {
    const elf = id === 'hello' ? hello : await compile(root, sampleFiles(id));
    const want = toEnd(new Machine(rv32iTemplate(), elf), 400_000);
    const got = toEnd(new Machine(rv32iSkeleton(undefined, undefined, ref[0], ref.slice(1)), elf), 400_000);
    check(JSON.stringify(got.halt()) === JSON.stringify(want.halt()), `skeleton ${id}: ended ${JSON.stringify(got.halt())}, the template ${JSON.stringify(want.halt())}`);
    check(got.tty() === want.tty() && got.out() === want.out(), `skeleton ${id}: TTY / OUT differ from the template's`);
    check(got.cycles === want.cycles, `skeleton ${id}: ${got.cycles} cycles, the template ${want.cycles}`);
    check(got.engineRuns === 0, `skeleton ${id}: runs on the engine`);
    notes.push(`${id} ${got.cycles} cycles`);
  }
  // ECALL: the halt pin
  const ecall = await compile(root, [{ name: 'main.c', text: '#include "lds.h"\nint main(void) { out(5); __asm__ volatile("ecall"); return 1; }\n' }]);
  const m = toEnd(new Machine(rv32iSkeleton(undefined, undefined, ref[0], ref.slice(1)), ecall), 5000);
  check(JSON.stringify(m.halt()) === '{"cause":"ecall"}' && m.out() === 5, `skeleton: ECALL ended ${JSON.stringify(m.halt())}`);
}

// ---------------------------------------------------------------------------------------------------------------
async function harmless() {
  // lds.h's game I/O on the plain template: the writes do nothing there
  const text = `#include "lds.h"
int main(void) {
  clear_screen();
  draw_pixel(3, 4, LDS_RED);
  fill_rect(0, 0, 2, 2, LDS_WHITE);
  play_tone(5);
  stop_tone();
  out(0x1234);
  puts("ok");
  return 7;
}
`;
  const elf = await compile(root, [{ name: 'main.c', text }]);
  const m = toEnd(new Machine(rv32iTemplate(), elf), 20_000);
  check(JSON.stringify(m.halt()) === '{"cause":"exit","code":7}' && m.tty() === 'ok\n' && m.out() === 0x1234, `harmless: ${JSON.stringify(m.halt())} ${JSON.stringify(m.tty())} ${hex(m.out())}`);
  const g = toEnd(new Machine(rv32iGame(), elf), 20_000);
  const s = g.screen();
  check(s[4][3] === RED && s[0][0] === 15 && s[1][1] === 15 && cellsOf(s, 15).length === 4, `harmless: the game console's screen:\n${screenText(s)}`);
}

// ---------------------------------------------------------------------------------------------------------------
/** The 3D graphics chip's run state on a machine (undefined: power-on) */
const g3dOf = (m: Machine): G3dRun | undefined => (m.part('rv_g3d').state.part as G3dPartState | undefined)?.run;
const g3dFrames = (m: Machine): number => g3dOf(m)?.frames ?? 0;
const same = (a: unknown, b: unknown) => JSON.stringify(a) === JSON.stringify(b);

async function g3d() {
  // g3d.h: every helper sends the commands it should, one store each; the chip's state is the model's for them
  const text = `#include "g3d.h"
int main(void) {
  g3d_clear(G3D_NAVY);
  g3d_colour(G3D_RGB(255, 128, 0));
  g3d_rot(10, 300, -1);
  g3d_scale(G3D_ONE + 64);
  g3d_pos(-G3D_ONE, G3D_ONE / 2, -3);
  g3d_draw(G3D_PYRAMID, G3D_WIRE_VISIBLE);
  g3d_vertex(0, G3D_ONE, 0);
  g3d_vertex(-G3D_ONE, -G3D_ONE, 5);
  g3d_vertex(G3D_ONE, -G3D_ONE, -5);
  g3d_triangle(G3D_SOLID, 1);
  g3d_present();
  g3d_rot_x(1);
  g3d_rot_y(2);
  g3d_rot_z(3);
  g3d_pos_x(4);
  g3d_pos_y(5);
  g3d_pos_z(6);
  g3d_draw(G3D_CUBE, G3D_SHADED);
  g3d_cmd(G3D_NOP, 0x1234);
  out(cycles() != 0);
  return 9;
}
`;
  const want: [number, number][] = [
    [G3D_CMD.CLEAR, 0x0008], [G3D_CMD.COLOUR, 0xfc00], [G3D_CMD.ROT_X, 10], [G3D_CMD.ROT_Y, 300 & 255], [G3D_CMD.ROT_Z, 255],
    [G3D_CMD.SCALE, 320], [G3D_CMD.POS_X, -256], [G3D_CMD.POS_Y, 128], [G3D_CMD.POS_Z, -3], [G3D_CMD.DRAW, 0x32],
    [G3D_CMD.VERTEX_X, 0], [G3D_CMD.VERTEX_Y, 256], [G3D_CMD.VERTEX_Z, 0], [G3D_CMD.VERTEX_X, -256], [G3D_CMD.VERTEX_Y, -256], [G3D_CMD.VERTEX_Z, 5],
    [G3D_CMD.VERTEX_X, 256], [G3D_CMD.VERTEX_Y, -256], [G3D_CMD.VERTEX_Z, -5], [G3D_CMD.TRIANGLE, 0x50], [G3D_CMD.PRESENT, 0],
    [G3D_CMD.ROT_X, 1], [G3D_CMD.ROT_Y, 2], [G3D_CMD.ROT_Z, 3], [G3D_CMD.POS_X, 4], [G3D_CMD.POS_Y, 5], [G3D_CMD.POS_Z, 6], [G3D_CMD.DRAW, 3],
    [G3D_CMD.NOP, 0x1234],
  ];
  const expected = want.reduce<G3dRun | undefined>((r, [c, d]) => g3dCommand(r, c, d), undefined);
  const api = await compile(root, [{ name: 'main.c', text }]);
  const m = toEnd(new Machine(rv32iGame(), api), 20_000);
  check(JSON.stringify(m.halt()) === '{"cause":"exit","code":9}' && m.out() === 1, `g3d.h: ended ${JSON.stringify(m.halt())} OUT ${hex(m.out())}`);
  check(same(g3dOf(m), expected), `g3d.h: the chip's state\n${JSON.stringify(g3dOf(m))}\nwant\n${JSON.stringify(expected)}`);
  check(m.engineRuns === 0, 'g3d.h: runs on the engine');
  // the other I/O is untouched: the screen blank, the buzzer quiet, the TTY empty
  check(cellsOf(m.screen(), BLACK).length === 32 * 32 && m.word('rv_tone') === 0 && m.tty() === '', 'g3d.h: a store to the chip reached the screen, the buzzer or the TTY');
  // on the plain template the stores do nothing
  const t = toEnd(new Machine(rv32iTemplate(), api), 20_000);
  check(JSON.stringify(t.halt()) === '{"cause":"exit","code":9}' && t.out() === 1 && t.tty() === '', `g3d.h on the template: ended ${JSON.stringify(t.halt())}`);
  // RESET puts the chip back to power-on
  m.press((c) => c.id === 'rv_reset', true);
  m.run(1);
  check(g3dOf(m) === undefined, 'g3d: RESET leaves the chip state');
  m.press((c) => c.id === 'rv_reset', false);

  // the 3D shapes sample: each frame clears, draws the four shapes turned 4 steps further and presents; frame f
  // (from 1) turns them by a = 4(f - 1), the triangle about Z by f - 1: a quarter as fast, and with no jump back
  // when a wraps round
  const shapesElf = await compile(root, sampleFiles('shapes3d'), ['LDS_TEST']);
  const frameOf = (f: number): G3dEntry[] => {
    const a = (4 * (f - 1)) & 255;
    return [
      [0, 0x0008],
      [1, 0, 0, 0xffe0, 0, a, (f - 1) & 255, 168, -256, 256, 0],
      [1, 1, 0, 0x07ff, a, 0, 32, 168, 256, 256, 0],
      [1, 2, 0, 0xfd20, 232, a, 0, 168, -256, -256, 0],
      [1, 3, 0, 0xf81f, a, (2 * a) & 255, 0, 168, 256, -256, 0],
    ];
  };
  const s = new Machine(rv32iGame(), shapesElf);
  const presents: number[] = [];
  timed(s, () => {
    for (let f = 1; f <= 70; f++) {
      if (!s.until(() => g3dFrames(s) >= f, 5_000, 1)) break;
      presents.push(s.cycles);
      check(g3dFrames(s) === f, `shapes3d: ${g3dFrames(s)} frames, want ${f}`);
      if (f === 1 || f === 2 || f === 64 || f === 65) check(same(g3dOf(s)?.front, frameOf(f)), `shapes3d: frame ${f}\n${JSON.stringify(g3dOf(s)?.front)}\nwant\n${JSON.stringify(frameOf(f))}`);
      // every frame the triangle's Z angle one step on: it keeps turning past the wrap of a
      const tri = g3dOf(s)?.front[1];
      check(tri?.[6] === ((f - 1) & 255), `shapes3d: frame ${f} triangle about Z ${tri?.[6]}, want ${(f - 1) & 255}`);
    }
  });
  check(presents.length === 70, `shapes3d: ${presents.length} of 70 frames`);
  s.run(20);
  check(s.out() === g3dFrames(s), `shapes3d: OUT ${s.out()}, ${g3dFrames(s)} frames`);
  check(s.engineRuns === 0, 'shapes3d: runs on the engine');
  const gaps = presents.slice(1).map((c, i) => c - presents[i]);
  const perFrameCycles = Math.max(...gaps);
  check(perFrameCycles <= 100, `shapes3d: a frame takes ${perFrameCycles} cycles, more than the 100 the program gives it`);
  perFrame.push(['shapes3d', perFrameCycles]);
  // the picture: each shape in its own quarter on the navy background
  {
    const { width: w, height: h, color } = RV32I_GAME_G3D;
    const px = g3dRender(g3dOf(s)!.front, w, h, color);
    const navy = px[0];
    const quarter = (qx: number, qy: number) => {
      let n = 0;
      for (let y = (qy * h) / 2; y < ((qy + 1) * h) / 2; y++) for (let x = (qx * w) / 2; x < ((qx + 1) * w) / 2; x++) if (px[y * w + x] !== navy) n++;
      return n;
    };
    const q = [quarter(0, 0), quarter(1, 0), quarter(0, 1), quarter(1, 1)];
    check(q.every((n) => n > 200), `shapes3d: pixels drawn in the quarters ${q.join(' ')}`);
    notes.push(`shapes3d quarters ${q.join('/')} px`);
  }
  // the engine keeps exactly the kernel's state: the chip, OUT and the cycles, frame by frame
  {
    const k = new Machine(rv32iGame(), shapesElf);
    const e = new Machine(rv32iGame(), shapesElf, false);
    for (let i = 0; i < 6; i++) {
      k.run(50);
      e.run(50);
      const ks = k.part('rv_g3d').state;
      const es = e.part('rv_g3d').state;
      check(same(ks, es), `shapes3d: engine and kernel differ at cycle ${k.cycles}\n${JSON.stringify(es)}\n${JSON.stringify(ks)}`);
      check(k.out() === e.out() && same(k.halt(), e.halt()), `shapes3d: engine and kernel OUT / halt differ at cycle ${k.cycles}`);
    }
    check(g3dFrames(k) >= 2, `shapes3d: ${g3dFrames(k)} frames in ${k.cycles} cycles on the engine and the kernel`);
    notes.push(`engine = kernel over ${k.cycles} cycles (${g3dFrames(k)} frames)`);
  }

  // the turn sample: a frame only when something changes; the arrows turn, A the mode, B the shape
  const c = new Machine(rv32iGame(), await compile(root, sampleFiles('cube3d'), ['LDS_TEST']));
  const shown = () => g3dOf(c)?.front ?? [];
  const cube = (rx: number, ry: number, shape = 3, mode = 0, colour = 0xf81f): G3dEntry[] => [[0, 0], [1, shape, mode, colour, rx & 255, ry & 255, 0, 256, 0, 0, 0]];
  timed(c, () => {
    check(c.until(() => g3dFrames(c) === 1, 2_000, 1) && same(shown(), cube(24, 32)), `cube3d: the first frame ${JSON.stringify(shown())}`);
    c.run(600);
    check(g3dFrames(c) === 1, `cube3d: ${g3dFrames(c)} frames with nothing pressed`);
    check(c.out() === ((24 << 16) | 32), `cube3d: OUT ${hex(c.out())}`);
    c.button('rv_btn_right', true);
    check(c.until(() => g3dFrames(c) === 3, 2_000, 1), 'cube3d: RIGHT held makes no frames');
    c.button('rv_btn_right', false);
    check(same(shown(), cube(24, 24)), `cube3d: RIGHT ${JSON.stringify(shown())}`);
    c.run(300);
    const f = g3dFrames(c);
    check(f === 3, `cube3d: ${f} frames after RIGHT was let go, want 3`);
    c.joystick(0, -14); // pushed up
    check(c.until(() => g3dFrames(c) === f + 1, 2_000, 1) && shown()[1]?.[4] === 28, `cube3d: the joystick up ${JSON.stringify(shown())}`);
    c.joystick(0, 0);
    c.run(300);
    const ry = shown()[1][5], rx = shown()[1][4];
    const press = (id: string) => {
      const n = g3dFrames(c);
      c.button(id, true);
      c.until(() => g3dFrames(c) > n, 2_000, 1);
      c.run(300);
      c.button(id, false);
      c.run(300);
      check(g3dFrames(c) === n + 1, `cube3d: ${id} held made ${g3dFrames(c) - n} frames, want 1`);
    };
    press('rv_btn_a');
    check(same(shown(), cube(rx, ry, 3, 1)), `cube3d: A ${JSON.stringify(shown())}`);
    press('rv_btn_b');
    check(same(shown(), cube(rx, ry, 2, 1, 0xfd20)), `cube3d: B ${JSON.stringify(shown())}`);
  });
  check(c.engineRuns === 0, 'cube3d: runs on the engine');
}

// ---------------------------------------------------------------------------------------------------------------
/** The LED bar's 8 bits (NaN while one is not 0 or 1) */
const ledsOf = (m: Machine): number => {
  const pin = m.part('rv_expdemo_bar').inputs[0];
  return (pin.bits ?? [pin.value]).reduce<number>((v, b, k) => (b === 1 ? v + 2 ** k : b === 0 ? v : NaN), 0);
};
/** FNV-1a over OUT, TTY, the PC and the LED bar */
function expPrint(m: Machine): string {
  const text = JSON.stringify([m.out(), m.tty(), outputOf(m.part('rv_pcu')), ledsOf(m)]);
  let h = 0x811c9dc5;
  for (let i = 0; i < text.length; i++) h = Math.imul(h ^ text.charCodeAt(i), 0x01000193);
  return (h >>> 0).toString(16).padStart(8, '0');
}

async function expansion() {
  const elf = await compile(root, sampleFiles('expansion'), ['LDS_TEST']);
  check(rv32iSample('expansion')?.preset === 'rv32i_expansion', 'expansion: the sample is not for the expansion preset');
  // A user's own peripheral, packaged the app's way: the logic between input switches and output LEDs on a canvas of
  // its own, routed as the canvas routes a loaded circuit, made an IC by the packager's function (as Package IC does)
  // and placed as the canvas places a library IC
  const canvas = new Sheet('user');
  const io = { clk: canvas.input('CLK'), rst: canvas.input('RST'), cs: canvas.input('CS'), wr: canvas.input('WR'), a: canvas.input('A', RV32I_EXPANSION.regBits), wd: canvas.input('WD', 32) };
  const dev = expDemoDevice(canvas, io, 1);
  canvas.output('Q', dev.q, 32);
  canvas.output('LEDS', dev.leds, 8);
  canvas.finish();
  const packaged = buildSubcircuitFromSelection('MY_PERIPHERAL', 'MY-PERIPH', 'a user peripheral', canvas.comps, repairWires(canvas.wires, canvas.comps));
  const ports = packaged.ports.map((p) => `${p.type === 'input' ? 'in' : 'out'} ${p.name}/${p.width ?? 1}`).join(', ');
  check(ports === 'in CLK/1, in RST/1, in CS/1, in WR/1, in A/7, in WD/32, out Q/32, out LEDS/8', `expansion: the packaged IC's ports ${ports}`);
  registerSubcircuit(packaged);
  const user: ExpDemoPeripheral = (x, y) => createSubcircuitInstance(packaged, x, y, 'MY PERIPHERAL');

  // the sample on the example: the peripheral in its IC, the same logic on the top sheet, and the user's packaged IC
  const runs = ([['IC', 'ic'], ['flat', 'flat'], ['packaged', user]] as const).map(([name, peripheral]) => {
    const m = new Machine(rv32iExpansionDemo(undefined, undefined, peripheral), elf);
    const outs: number[] = [];
    timed(m, () =>
      m.until(() => {
        const o = m.out();
        if (!Object.is(outs[outs.length - 1], o)) outs.push(o);
        return m.halt() !== null;
      }, 20_000, 5),
    );
    const t = /timer after 100 cycles: (\d+)\n/.exec(m.tty());
    const light = [0, 1, 2, 3, 4, 5, 6, 7].map((i) => 1 << i);
    check(JSON.stringify(m.halt()) === '{"cause":"exit","code":0}', `expansion ${name}: ended ${JSON.stringify(m.halt())}`);
    check(JSON.stringify(outs) === JSON.stringify([0, ...light, ...light, 0xa5]), `expansion ${name}: OUT ran ${outs.map(hex).join(' ')}`);
    check(!!t && +t[1] >= 100 && +t[1] < 120, `expansion ${name}: TTY ${JSON.stringify(m.tty())}`);
    check(m.tty().startsWith('Expansion bus: slot 0\n') && m.tty().endsWith('slot 1 reads 00000000\n'), `expansion ${name}: TTY ${JSON.stringify(m.tty())}`);
    check(ledsOf(m) === 0xa5 && m.out() === 0xa5, `expansion ${name}: LEDs ${hex(ledsOf(m))} OUT ${hex(m.out())}`);
    check(m.engineRuns === 0, `expansion ${name}: runs on the engine`);
    return { m, timer: t?.[1] };
  });
  for (const r of runs.slice(1)) check(r.m.cycles === runs[0].m.cycles && r.m.tty() === runs[0].m.tty(), `expansion: the peripherals differ (${runs.map((x) => x.m.cycles).join(' / ')} cycles)`);
  notes.push(`sample ${runs[0].m.cycles} cycles, timer ${runs[0].timer}`);

  // the engine keeps the kernel's state through the whole sample
  const prints = (kernel: boolean) => {
    const m = new Machine(rv32iExpansionDemo(), elf, kernel);
    const p: string[] = [];
    for (let c = 100; c <= runs[0].m.cycles + 100; c += 100) {
      m.run(100);
      p.push(expPrint(m));
    }
    return p;
  };
  const k = prints(true);
  const e = prints(false);
  const bad = k.findIndex((p, i) => p !== e[i]);
  check(bad < 0, `expansion: the engine differs from the kernel at check ${bad}: ${e[bad]} want ${k[bad]}`);
  notes.push(`engine = kernel at ${k.length} checks, last ${k[k.length - 1]}`);

  // an empty connector: stores reach no built-in register (not OUT, EXIT, VIDEO, TTY), loads read 0
  const text = `#include "lds.h"
int main(void) {
  out(0x1234);
  EXP_REG(0, 0) = 0xdead;
  EXP_REG(3, 5) = 1;
  LDS_REG(0x1000 + 0x04) = 'X';
  LDS_REG(0x1000 + 0x10) = 9;
  LDS_REG(0x1000 + 0x14) = (LDS_RED << 16) | (2 << 8) | 1;
  expansion_write(7, 127, 5);
  print_hex(expansion_read(0, 0) | expansion_read(7, 127) | EXP_REG(2, 0) | LDS_REG(0x1000));
  putchar(10);
  return 3;
}
`;
  const empty = await compile(root, [{ name: 'main.c', text }]);
  for (const [name, circuit] of [['template', rv32iTemplate()], ['game', rv32iGame()]] as const) {
    const m = toEnd(new Machine(circuit, empty), 20_000);
    check(JSON.stringify(m.halt()) === '{"cause":"exit","code":3}' && m.out() === 0x1234 && m.tty() === '00000000\n', `expansion: empty connector on the ${name}: ${JSON.stringify(m.halt())} OUT ${hex(m.out())} TTY ${JSON.stringify(m.tty())}`);
    if (name === 'game') check(cellsOf(m.screen(), RED).length === 0, 'expansion: a store to the window painted a pixel');
  }
  // the built-in registers are address bits 6:2: +20 ... +7C are registers 8-31 with nothing on them (with bits 4:2
  // they were OUT, TTY, ... again), and +80 is OUT again
  const wide = `#include "lds.h"
int main(void) {
  out(0x1234);
  for (unsigned int a = 0x20; a < 0x80; a += 4) LDS_REG(a) = (LDS_RED << 16) | a;
  print_hex(LDS_OUT);
  LDS_REG(0x80) = 0x5678;
  putchar(10);
  return 4;
}
`;
  const wideElf = await compile(root, [{ name: 'main.c', text: wide }]);
  for (const [name, circuit] of [['template', rv32iTemplate()], ['game', rv32iGame()]] as const) {
    const m = toEnd(new Machine(circuit, wideElf), 20_000);
    check(JSON.stringify(m.halt()) === '{"cause":"exit","code":4}' && m.out() === 0x5678 && m.tty() === '00001234\n', `expansion: registers 8-31 on the ${name}: ${JSON.stringify(m.halt())} OUT ${hex(m.out())} TTY ${JSON.stringify(m.tty())}`);
    if (name === 'game') check(cellsOf(m.screen(), RED).length === 0, 'expansion: a store to registers 8-31 painted a pixel');
  }
  check(RV32I_MMIO_REGS === 32, 'expansion: the MMIO register count');
  // the address map the header and the circuit share
  check(RV32I_EXPANSION.base === 0xf0001000 && RV32I_EXPANSION.slots === 8 && RV32I_EXPANSION.slotBytes === 0x200, 'expansion: the address map');
}

// ---------------------------------------------------------------------------------------------------------------
async function layout() {
  const box = (c: C) => {
    const s = getComponentSize(c);
    const pins = [...c.inputs, ...c.outputs];
    return { x0: Math.min(c.x, ...pins.map((p) => p.x)), x1: Math.max(c.x + s.width, ...pins.map((p) => p.x)), y0: Math.min(c.y, ...pins.map((p) => p.y)), y1: Math.max(c.y + s.height, ...pins.map((p) => p.y)) };
  };
  const overlaps = (name: string, comps: C[]) => {
    const b = comps.map(box);
    for (let i = 0; i < comps.length; i++)
      for (let j = i + 1; j < comps.length; j++)
        if (b[i].x0 < b[j].x1 && b[j].x0 < b[i].x1 && b[i].y0 < b[j].y1 && b[j].y0 < b[i].y1) errors.push(`layout ${name}: ${comps[i].id} overlaps ${comps[j].id}`);
  };
  const ref = rv32iReferenceCpu();
  const circuits: [string, Rv32iTemplate][] = [
    ['template', rv32iTemplate()],
    ['game', rv32iGame()],
    ['skeleton', rv32iSkeleton()],
    ['skeleton + CPU', rv32iSkeleton(undefined, undefined, ref[0], ref.slice(1))],
    ['expansion', rv32iExpansionDemo()],
    ['expansion flat', rv32iExpansionDemo(undefined, undefined, 'flat')],
    ['uart', rv32iUartConsole()],
    ['vga text', rv32iVgaTextConsole()],
    ['tile & sprite', rv32iTileSpriteConsole()],
    ['all chips', rv32iAllChipsConsole()],
    ['color blocks', rv32iColorBlocksConsole()],
    ['gate 2D GPU + 3D transform', rv32iGateGpu2dConsole()],
  ];
  for (const [name, t] of circuits) {
    t.subcircuits.forEach(registerSubcircuit);
    overlaps(name, t.components);
    for (const d of t.subcircuits) overlaps(`${name} / ${d.name}`, d.components);
  }
  // the game console has the template's parts, ids, labels and wires
  const [tpl, game] = [circuits[0][1], circuits[1][1]];
  for (const c of tpl.components) {
    const g = game.components.find((x) => x.id === c.id);
    check(!!g && g.type === c.type && g.label === c.label, `game: the template's ${c.id} (${c.label}) is not the same there`);
  }
  for (const w of tpl.wires) {
    // (the constant 0 on the free inputs of MMIO read: the game's own registers take some of them)
    if (/_mmio_free_in\d+$/.test(w.id) && game.wires.some((x) => x.toCompId === w.toCompId && x.toPinId === w.toPinId && !/_mmio_free_in\d+$/.test(x.id))) continue;
    const g = game.wires.find((x) => x.id === w.id);
    check(!!g && JSON.stringify(g) === JSON.stringify(w), `game: the template's wire ${w.id} is not the same there`);
  }
  for (const label of Object.values(RV32I_LABELS)) check(game.components.some((c) => c.label === label), `game: no part labelled ${label}`);
  for (const label of Object.values(RV32I_GAME_LABELS)) check(game.components.some((c) => c.label === label), `game: no part labelled ${label}`);
  // the expansion connector: every signal on the template and the game console
  const names = [EXP_TUNNEL.clk, EXP_TUNNEL.rst, EXP_TUNNEL.a, EXP_TUNNEL.wd, EXP_TUNNEL.be, EXP_TUNNEL.wr, EXP_TUNNEL.rd, ...[0, 1, 2, 3, 4, 5, 6, 7].flatMap((n) => [EXP_TUNNEL.cs(n), EXP_TUNNEL.q(n)])];
  for (const [name, t] of [circuits[0], circuits[1]])
    for (const n of names) check(t.components.some((c) => c.type === 'tunnel' && c.label === n), `${name}: no connector tunnel ${n}`);
  for (const id of ['rv32i_template', 'rv32i_game', 'rv32i_skeleton', 'rv32i_expansion', 'rv32i_uart', 'rv32i_vga_text', 'rv32i_tilesprite', 'rv32i_all_chips', 'rv32i_color_blocks', 'rv32i_color_snake', 'rv32i_color_bricks']) {
    const p = CIRCUIT_PRESETS.find((x) => x.id === id);
    const group = id === 'rv32i_game' || id.startsWith('rv32i_color_') ? 'games' : 'processor';
    check(!!p && p.category === group && !!p.name && p.name !== id, `preset ${id}: missing, without a name or not in the ${group} group`);
  }
  notes.push(`${circuits.map(([n, t]) => `${n} ${t.components.length} parts`).join(', ')}`);
}

// ---------------------------------------------------------------------------------------------------------------
const perFrame: [string, number][] = [];
const jobs: Record<string, () => Promise<void>> = { snake, blocks, samples, skeleton, harmless, layout, g3d, expansion };
jobs.bricks = bricks;
jobs['bricks-engine'] = bricksEngine;
// the Brick Game device (brick.ts)
const brickContext = { root, check, notes, timed };
jobs.brick = () => brick(brickContext);
jobs.brickPace = () => brickPace(brickContext);
jobs.brickSteps = () => brickSteps(brickContext);
jobs.brickImages = () => brickImages(brickContext);
// the built-in chips on the expansion bus (periph.ts)
jobs.periphUart = () => periphUart(brickContext);
jobs.periphVga = () => periphVga(brickContext);
jobs.periphTiles = () => periphTiles(brickContext);
jobs.periphImages = () => periphImages(brickContext);
jobs.periphAllChips = () => periphAllChips(brickContext);
// Color Blocks on the tile and sprite chip (colorBlocks.ts)
jobs.colorBlocks = () => colorBlocks(brickContext);
jobs.colorBlocksImage = () => colorBlocksImage(brickContext);
// Color Snake on the same console (colorSnake.ts)
jobs.colorSnake = () => colorSnake(brickContext);
jobs.colorSnakeImage = () => colorSnakeImage(brickContext);
// Color Bricks on the same console (colorBricks.ts)
jobs.colorBricks = () => colorBricks(brickContext);
jobs.colorBricksImage = () => colorBricksImage(brickContext);
// the v3 gate-level game console (gateGame.ts)
jobs.gateGameImage = () => gateGameImage(brickContext);
jobs.gateSnake = () => gateSnake(brickContext);
// the v5 gate-level 2D GPU on the gate-level game console (gpu2d.ts)
jobs.gpu2dDraw = () => gpu2dDraw(brickContext);
jobs.gpu2dSample = () => gpu2dSample(brickContext);
jobs.gpu2dImage = () => gpu2dImage(brickContext);
// the v5 gate-level 3D vertex transform on the same console (xform3d.ts)
jobs.xform3dPoints = () => xform3dPoints(brickContext);
jobs.gateCubeSample = () => gateCubeSample(brickContext);
// the Mini RTOS sample on the UART preset (miniRtos.ts)
jobs.miniRtos = () => miniRtos(brickContext);
// the Preemptive RTOS and FreeRTOS samples on the privileged UART preset (preemptiveRtos.ts)
jobs.preemptiveRtos = () => preemptiveRtos(brickContext);
jobs.freertos = () => freertos(brickContext);
try {
  if (!jobs[job]) throw new Error(`no job ${job}`);
  await jobs[job]();
} catch (e) {
  errors.push(String(e instanceof Error ? e.stack ?? e.message : e));
}
const rate = simSeconds > 0 ? simCycles / simSeconds : 0;
if (rate) notes.push(`${Math.round(rate)} instructions/s here`);
for (const [game, n] of perFrame) notes.push(`${game}: at ${Math.round(rate)} instructions/s a ${n.toFixed(0)}-instruction frame is ${(rate / n).toFixed(1)} frames/s`);
console.log(`${errors.length ? 'FAIL' : 'ok  '} ${job.padEnd(9)} ${notes.join('; ')}`);
for (const e of errors.slice(0, 8)) console.log('     ' + e.replace(/\n/g, '\n     '));
process.exitCode = errors.length ? 1 : 0;
