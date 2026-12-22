// One job of the step D tests (run.mjs runs them side by side): the games played on the RV32I Game Console with
// scripted input, the small samples, the "build it yourself" circuit with a working CPU in its IC, lds.h's game I/O
// on the plain template, and the presets' layout.
// usage (by run.mjs): node play.js <repo root> <job>
import '../fast-diff/det';
import { RV32I_GAME_LABELS, RV32I_LABELS } from '../../src/presets/rv32i/memoryMap';
import { CIRCUIT_PRESETS, getComponentSize } from '../../src/utils/circuitEngine';
import { registerSubcircuit } from '../../src/utils/subcircuitManager';
import type { CircuitComponentInstance } from '../../src/types/circuit';
import { rv32iTemplate, type Rv32iTemplate } from '../../src/presets/rv32i/template';
import { rv32iGame } from '../../src/presets/rv32i/game';
import { rv32iReferenceCpu, rv32iSkeleton } from '../../src/presets/rv32i/skeleton';
import { findRv32iTemplate } from '../../src/rv32iProgram/load';
import { RV32I_SAMPLES, programIsUserWork, rv32iSample, sampleProgram } from '../../src/rv32iProgram/samples';
import { defaultProgram } from '../../src/rv32iProgram/model';
import en from '../../src/rv32iProgram/locales/en.json';
import tr from '../../src/rv32iProgram/locales/tr.json';
import { Machine, cellsOf, compile, outputOf, repoRoot, screenText } from './harness';
import { G3D_CMD, g3dCommand, type G3dEntry, type G3dPartState, type G3dRun } from '../../src/parts/graphics3d/model';
import { g3dRender } from '../../src/parts/graphics3d/render';
import { RV32I_GAME_G3D } from '../../src/presets/rv32i/memoryMap';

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

  // the 3D shapes sample: each frame clears, draws the four shapes turned 4 steps further and presents
  const shapesElf = await compile(root, sampleFiles('shapes3d'), ['LDS_TEST']);
  const frameOf = (a: number): G3dEntry[] => [
    [0, 0x0008],
    [1, 0, 0, 0xffe0, 0, a & 255, (a >> 2) & 255, 168, -256, 256, 0],
    [1, 1, 0, 0x07ff, a & 255, 0, 32, 168, 256, 256, 0],
    [1, 2, 0, 0xfd20, 232, a & 255, 0, 168, -256, -256, 0],
    [1, 3, 0, 0xf81f, a & 255, (2 * a) & 255, 0, 168, 256, -256, 0],
  ];
  const s = new Machine(rv32iGame(), shapesElf);
  const presents: number[] = [];
  timed(s, () => {
    for (let f = 1; f <= 70; f++) {
      if (!s.until(() => g3dFrames(s) >= f, 5_000, 1)) break;
      presents.push(s.cycles);
      check(g3dFrames(s) === f, `shapes3d: ${g3dFrames(s)} frames, want ${f}`);
      if (f === 1 || f === 2 || f === 64 || f === 65) check(same(g3dOf(s)?.front, frameOf((4 * (f - 1)) & 255)), `shapes3d: frame ${f}\n${JSON.stringify(g3dOf(s)?.front)}\nwant\n${JSON.stringify(frameOf((4 * (f - 1)) & 255))}`);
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
  const circuits: [string, Rv32iTemplate][] = [['template', rv32iTemplate()], ['game', rv32iGame()], ['skeleton', rv32iSkeleton()], ['skeleton + CPU', rv32iSkeleton(undefined, undefined, ref[0], ref.slice(1))]];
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
    const g = game.wires.find((x) => x.id === w.id);
    check(!!g && JSON.stringify(g) === JSON.stringify(w), `game: the template's wire ${w.id} is not the same there`);
  }
  for (const label of Object.values(RV32I_LABELS)) check(game.components.some((c) => c.label === label), `game: no part labelled ${label}`);
  for (const label of Object.values(RV32I_GAME_LABELS)) check(game.components.some((c) => c.label === label), `game: no part labelled ${label}`);
  for (const id of ['rv32i_template', 'rv32i_game', 'rv32i_skeleton']) {
    const p = CIRCUIT_PRESETS.find((x) => x.id === id);
    check(!!p && p.category === 'processor' && !!p.name && p.name !== id, `preset ${id}: missing or without a name`);
  }
  notes.push(`${circuits.map(([n, t]) => `${n} ${t.components.length} parts`).join(', ')}`);
}

// ---------------------------------------------------------------------------------------------------------------
const perFrame: [string, number][] = [];
const jobs: Record<string, () => Promise<void>> = { snake, blocks, samples, skeleton, harmless, layout, g3d };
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
