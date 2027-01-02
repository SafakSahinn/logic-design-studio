// The Brick Game jobs of the step D tests (play.ts runs them): the six build steps (src/presets/rv32i/brick.ts)
// each running its sample, the same on the compiled kernel and on the engine; the complete game played by a script
// (start, move / turn / drop, 1, 2, 3 and 4 rows cleared, the level going up after 10 rows with a faster fall,
// pause, GAME OVER with the hi-score kept, a new game); and the real pacing: 30 frames a second at 5 kHz.
import { createHash } from 'node:crypto';
import { readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { setKernelRuns } from '../../src/utils/circuitEngine';
import { CIRCUIT_PRESETS } from '../../src/presets';
import { rv32iBrick } from '../../src/presets/rv32i/brick';
import { BRICK_CLOCK_HZ, BRICK_STEPS, brickPresetId } from '../../src/presets/rv32i/brickMap';
import { findRv32iTemplate, rv32iImageFromElf } from '../../src/rv32iProgram/load';
import { BRICK_IMAGES, type BrickImage } from '../../src/presets/rv32i/brickImages';
import { rv32iSample, samplePresetKeys } from '../../src/rv32iProgram/samples';
import { Machine, compile } from './harness';

export interface BrickContext {
  root: string;
  check: (ok: boolean, what: string) => void;
  notes: string[];
  timed: <T>(m: Machine, f: () => T) => T;
}

const hex = (n: number) => '0x' + (n >>> 0).toString(16);
const FULL = 0x3ff;
const filesOf = (step: number) => rv32iSample(`brick${step}`)!.files;

const rowsOf = (m: Machine): number[] => Array.from({ length: 20 }, (_, y) => m.word(`rv_row${y}`));
const nextOf = (m: Machine): number[] => Array.from({ length: 4 }, (_, y) => m.word(`rv_next${y}`));
const fieldText = (rows: number[]) => rows.map((r) => (r >>> 0).toString(2).padStart(10, '0').replace(/0/g, '.').replace(/1/g, '#')).join('\n');

/** Everything the device shows, as text: the rows, NEXT, the digits, the sound (what the step has) */
function shows(m: Machine, step: number): string {
  if (step === 1) return hex(m.word('rv_ledrow_reg'));
  const parts = [rowsOf(m).map(hex).join(',')];
  if (step >= 4) parts.push(['score', 'hiscore', 'level', 'lines'].map((id) => hex(m.word(`rv_${id}`))).join(','));
  if (step >= 5) parts.push(hex(m.word('rv_sound')));
  if (step >= 6) parts.push(nextOf(m).map(hex).join(','));
  return parts.join(' | ');
}

/** The fingerprint of a short scripted run of a step: its display every 50 cycles, hashed */
function fingerprint(m: Machine, step: number, cycles: number): string {
  const h = createHash('sha256');
  const script: [number, string, boolean][] =
    step >= 3
      ? [
          [400, 'rv_key_start', true],
          [700, 'rv_key_start', false],
          [900, 'rv_key_left', true],
          [1100, 'rv_key_left', false],
          [1300, 'rv_key_rotate', true],
          [1500, 'rv_key_rotate', false],
          [1700, 'rv_key_drop', true],
          [1900, 'rv_key_drop', false],
        ]
      : [];
  for (let c = 0; c < cycles; c += 50) {
    for (const [at, id, on] of script) if (at === c) m.button(id, on);
    m.run(50);
    h.update(shows(m, step) + '\n');
  }
  return h.digest('hex').slice(0, 8);
}

// ---------------------------------------------------------------------------------------------------------------
/** The six steps: presets, samples, each program on its circuit, the same on the kernel and the engine */
export async function brickSteps({ root, check, notes, timed }: BrickContext): Promise<void> {
  for (let step = 1; step <= BRICK_STEPS; step++) {
    const p = CIRCUIT_PRESETS.find((x) => x.id === brickPresetId(step));
    check(!!p && p.category === 'games' && !!p.name && p.name !== p.id, `brick step ${step}: no preset`);
    const circuit = rv32iBrick(step);
    check(!('code' in findRv32iTemplate(circuit.components)), `brick step ${step}: the loader does not find IMEM / DMEM`);
    const sample = rv32iSample(`brick${step}`);
    check(!!sample && sample.preset === brickPresetId(step) && samplePresetKeys(sample).loaded === 'samples.loadedBrick', `brick step ${step}: no sample for the preset`);
    const clk = circuit.components.find((c) => c.id === 'rv_clk');
    check(clk?.state.clockRateHz === BRICK_CLOCK_HZ, `brick step ${step}: the clock is not at its own ${BRICK_CLOCK_HZ} Hz`);
    // only parts of the toolbox, and no bus IC: the CPU is the one IC on the sheet
    const ics = circuit.components.filter((c) => c.type === 'subcircuit').map((c) => c.label);
    check(ics.join() === 'CPU', `brick step ${step}: ICs on the sheet ${ics.join()}`);
  }
  const elf = await Promise.all(Array.from({ length: BRICK_STEPS }, (_, i) => compile(root, filesOf(i + 1), ['LDS_TEST'])));
  const machine = (step: number) => new Machine(rv32iBrick(step), elf[step - 1]);

  // 1: the dot runs along the row and back
  {
    const m = machine(1);
    const seen: number[] = [];
    timed(m, () =>
      m.until(
        () => {
          const v = m.word('rv_ledrow_reg');
          if (v && v !== seen[seen.length - 1]) seen.push(v);
          return seen.length >= 20;
        },
        40_000,
        5,
      ),
    );
    const want = [...Array.from({ length: 10 }, (_, i) => 0x200 >> i), ...Array.from({ length: 9 }, (_, i) => 1 << (i + 1)), 0x100];
    check(seen.join() === want.join(), `brick 1: the dot went ${seen.map(hex).join(' ')}`);
    check(m.engineRuns === 0, 'brick 1: runs on the engine');
  }
  // 2: T pieces fall and stack; the field starts again when full
  {
    const m = machine(2);
    check(timed(m, () => m.until(() => rowsOf(m)[18] === 0x100 && rowsOf(m)[19] === 0x380, 40_000, 10)), `brick 2: the first T did not land at the bottom left:\n${fieldText(rowsOf(m))}`);
    check(timed(m, () => m.until(() => rowsOf(m)[19] === 0x3f0 && rowsOf(m)[18] === 0x120, 40_000, 10)), `brick 2: the second T:\n${fieldText(rowsOf(m))}`);
    let high = false;
    check(
      timed(m, () =>
        m.until(
          () => {
            const r = rowsOf(m);
            if (r[2]) high = true;
            return high && r.every((v) => v === 0);
          },
          400_000,
          20,
        ),
      ),
      `brick 2: the field did not fill up and start again:\n${fieldText(rowsOf(m))}`,
    );
  }
  // 3: the block moves with the buttons and drops
  {
    const m = machine(3);
    // (a frame redraws the 20 rows here: about 300 cycles; a tap is held and let go for longer)
    const tap = (id: string) => {
      m.button(id, true);
      m.run(1000);
      m.button(id, false);
      m.run(1000);
    };
    check(timed(m, () => m.until(() => rowsOf(m)[0] === 0x030, 5000, 10)), `brick 3: no block at the top:\n${fieldText(rowsOf(m))}`);
    tap('rv_key_left');
    const moved = rowsOf(m);
    check(moved.some((v) => v === 0x060), `brick 3: LEFT did not move the block:\n${fieldText(moved)}`);
    tap('rv_key_drop');
    check(timed(m, () => m.until(() => rowsOf(m)[18] === 0x060 && rowsOf(m)[19] === 0x060, 20_000, 10)), `brick 3: DROP did not land the block; after LEFT:\n${fieldText(moved)}\nnow:\n${fieldText(rowsOf(m))}`);
    // DOWN: a tap is one row; held, the block falls a row every frame after DOWN_DELAY (6) frames
    const blockTop = () => rowsOf(m).findIndex((v) => (v & 0x030) === 0x030 && v !== 0x060);
    check(timed(m, () => m.until(() => blockTop() === 0, 20_000, 10)), `brick 3: no new block at the top:\n${fieldText(rowsOf(m))}`);
    // a frame's length here: the natural fall is a row every 15 frames
    check(m.until(() => blockTop() === 1, 20_000, 10), 'brick 3: the new block does not fall');
    const c0 = m.cycles;
    check(m.until(() => blockTop() === 2, 20_000, 10), 'brick 3: the new block does not fall a second row');
    const frame = (m.cycles - c0) / 15;
    const down0 = blockTop();
    m.button('rv_key_down', true);
    m.run(Math.round(frame * 1.5));
    m.button('rv_key_down', false);
    m.run(Math.round(frame * 2));
    check(blockTop() === down0 + 1, `brick 3: a DOWN tap moved the block ${blockTop() - down0} rows, want 1`);
    const down1 = blockTop();
    m.button('rv_key_down', true);
    m.run(Math.round(frame * 5));
    const early = blockTop() - down1;
    m.run(Math.round(frame * 7));
    const held = blockTop() - down1;
    m.button('rv_key_down', false);
    check(early === 1 && held >= 5 && held <= 9, `brick 3: DOWN held: ${early} rows after 5 frames (want 1), ${held} after 12 (want 5-9); a frame ${Math.round(frame)} cycles`);
    notes.push(`brick 3: DOWN tap 1 row, held ${held} rows in 12 frames (a frame ${Math.round(frame)} cycles)`);
  }
  // 4: BCD counters
  {
    const m = machine(4);
    timed(m, () => m.until(() => m.word('rv_score') >= 0x12, 40_000, 20));
    const s = m.word('rv_score');
    check(/^[0-9]+$/.test(s.toString(16)) && s >= 0x12, `brick 4: SCORE ${hex(s)} is not counting in BCD`);
    for (let i = 0; i < 12; i++) {
      m.button('rv_key_down', true);
      m.run(100);
      m.button('rv_key_down', false);
      m.run(100);
    }
    check(m.word('rv_lines') === 0x12, `brick 4: LINES ${hex(m.word('rv_lines'))} after 12 presses, want 0x12`);
    timed(m, () => m.until(() => m.word('rv_level') >= 0x10, 400_000, 50));
    check(m.word('rv_level') === 0x10, `brick 4: LEVEL (seconds) ${hex(m.word('rv_level'))}, want BCD 10`);
    const before = m.word('rv_score');
    m.button('rv_key_start', true);
    m.run(100);
    m.button('rv_key_start', false);
    m.run(100);
    check(m.word('rv_hiscore') >= before && m.word('rv_score') < 0x5, `brick 4: START: HISCORE ${hex(m.word('rv_hiscore'))} SCORE ${hex(m.word('rv_score'))}`);
  }
  // 5: notes
  {
    const m = machine(5);
    m.run(500);
    m.button('rv_key_right', true);
    m.run(300);
    check(m.word('rv_sound') === 0x12 && rowsOf(m).every((r) => r === 0x0c0), `brick 5: RIGHT: SOUND ${hex(m.word('rv_sound'))}, rows ${hex(rowsOf(m)[0])}`);
    m.button('rv_key_right', false);
    m.run(300);
    check(m.word('rv_sound') === 0 && rowsOf(m)[0] === 0, `brick 5: quiet after RIGHT: ${hex(m.word('rv_sound'))}`);
    m.button('rv_key_start', true);
    const heard = new Set<number>();
    m.until(
      () => {
        heard.add(m.word('rv_sound'));
        return false;
      },
      600,
      2,
    );
    m.button('rv_key_start', false);
    m.run(300);
    check([0x17, 0x19, 0x1b, 0x1c, 0x1e].every((n) => heard.has(n)) && m.word('rv_sound') === 0, `brick 5: START tune ${[...heard].map(hex).join(' ')}`);
  }
  // kernel and engine: the same display, every 50 cycles
  const prints: string[] = [];
  for (let step = 1; step <= BRICK_STEPS; step++) {
    const cycles = 2400;
    const k = machine(step);
    const onKernel = fingerprint(k, step, cycles);
    check(k.engineRuns === 0, `brick ${step}: ${k.engineRuns} runs on the engine`);
    const e = machine(step);
    setKernelRuns(false);
    e.button('rv_reset', false); // the runner starts again, on the engine now
    const t0 = process.hrtime.bigint();
    const onEngine = fingerprint(e, step, cycles);
    const ms = Number(process.hrtime.bigint() - t0) / 1e6;
    setKernelRuns(true);
    check(onKernel === onEngine, `brick ${step}: kernel ${onKernel}, engine ${onEngine}`);
    prints.push(`${step}:${onKernel}${step === 6 ? ` (engine ${(cycles / (ms / 1000)).toFixed(0)} cycles/s)` : ''}`);
  }
  notes.push(`kernel = engine ${prints.join(' ')}`);
}

// ---------------------------------------------------------------------------------------------------------------
type Piece = 'I' | 'O';
/** A piece's rows (top first) as field masks: O at px; I flat (turn 0, box row 1) or upright (turn 1, box column 2) */
const pieceRows = (p: Piece, turn: number, px: number): { dy: number; mask: number }[] =>
  p === 'O'
    ? [0, 1].map((dy) => ({ dy, mask: 0x300 >> px }))
    : turn === 0
      ? [{ dy: 1, mask: 0x3c0 >> px }]
      : [0, 1, 2, 3].map((dy) => ({ dy, mask: 0x200 >> (px + 2) }));
const SPAWN_X: Record<Piece, number> = { O: 4, I: 3 };
const TITLE = [0, 0, 0, 0x020, 0x070, 0, 0, 0, 0, 0, 0, 0, 0, 0x200, 0x301, 0x383, 0x3cf, 0x3ef, 0x3fb, 0x3fe];

/** The complete game played by a script on step 6's device */
export async function brick({ root, check, notes, timed }: BrickContext): Promise<void> {
  const m = new Machine(rv32iBrick(6), await compile(root, filesOf(6), ['LDS_TEST']));
  const sounds: number[] = [];
  const sample = () => {
    const v = m.word('rv_sound');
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
    m.button(`rv_key_${key}`, true);
    run(hold);
    m.button(`rv_key_${key}`, false);
    run(hold);
  };
  const isTitle = () => rowsOf(m).join() === TITLE.join();
  const score = () => m.word('rv_score');

  timed(m, () => {
    // ---- the title: LEFT / RIGHT choose the level, START begins ----
    check(until(isTitle, 20_000), `brick: no title picture:\n${fieldText(rowsOf(m))}`);
    tap('right');
    tap('right');
    check(m.word('rv_level') === 3, `brick: RIGHT twice on the title: LEVEL ${hex(m.word('rv_level'))}, want 3`);
    tap('left');
    tap('left');
    tap('left');
    check(m.word('rv_level') === 1, `brick: LEFT back: LEVEL ${hex(m.word('rv_level'))}, want 1`);
    tap('start');
    const stack: number[] = new Array(20).fill(0);
    const expectWith = (p: Piece) => {
      const r = [...stack];
      for (const { dy, mask } of pieceRows(p, 0, SPAWN_X[p])) r[dy] |= mask;
      return r;
    };
    check(until(() => rowsOf(m).join() === expectWith('O').join(), 20_000), `brick: START: no O piece at the top:\n${fieldText(rowsOf(m))}`);
    check(score() === 0 && m.word('rv_lines') === 0 && m.word('rv_level') === 1, 'brick: a new game does not start at 0, level 1');
    check(nextOf(m).join() === [0xc, 0xc, 0, 0].join(), `brick: NEXT shows ${nextOf(m).map(hex)}, want the second O`);

    // ---- the fall rate: cycles a row ----
    const topOf = () => rowsOf(m).findIndex((v, y) => v !== stack[y]);
    const fallRate = () => {
      const y0 = topOf();
      until(() => topOf() === y0 + 1, 20_000);
      const c0 = m.cycles;
      until(() => topOf() === y0 + 2, 20_000);
      return m.cycles - c0;
    };
    const level1 = fallRate();

    // ---- the scripted pieces ----
    let lines = 0;
    const play = (p: Piece, turn: number, px: number, next: Piece | null, what: string) => {
      const x0 = SPAWN_X[p];
      run(300); // a player's hand: the game sees the last button let go before the next press
      if (turn) tap('rotate');
      for (let i = 0; i < Math.abs(px - x0); i++) tap(px < x0 ? 'left' : 'right');
      // where it lands (a model of the field), the rows it fills, the rows that clear
      const rows = pieceRows(p, turn, px);
      let y = 0;
      while (rows.every(({ dy, mask }) => y + 1 + dy < 20 && !(stack[y + 1 + dy] & mask))) y++;
      for (const { dy, mask } of rows) stack[y + dy] |= mask;
      const full = stack.map((v, i) => (v === FULL ? i : -1)).filter((i) => i >= 0);
      let flashes = 0;
      let last = -1;
      const from = sounds.length;
      tap('drop');
      for (const i of full) {
        stack.splice(i, 1);
        stack.unshift(0);
      }
      lines += full.length;
      const want = next ? expectWith(next) : stack;
      const ok = until(() => {
        const r = rowsOf(m);
        if (full.length && r[full[0]] !== last) {
          last = r[full[0]];
          flashes++;
        }
        // (a random next piece: only the rows below where it appears)
        return next ? r.join() === want.join() : r.slice(2).join() === want.slice(2).join();
      }, 40_000);
      if (!next) run(1000); // the score follows the redrawn field
      check(ok, `brick: ${what}: the field is not\n${fieldText(want)}\nbut\n${fieldText(rowsOf(m))}`);
      if (full.length) check(flashes >= 6, `brick: ${what}: the cleared rows flashed ${flashes} times`);
      return { cleared: full.length, sounds: sounds.slice(from) };
    };
    // 5 O: two rows
    for (let i = 0; i < 5; i++) play('O', 0, 2 * i, i < 4 ? 'O' : 'I', `O ${i + 1}`);
    check(score() === 0x100 && m.word('rv_lines') === 2, `brick: 2 rows: SCORE ${hex(score())} LINES ${hex(m.word('rv_lines'))}, want 100, 2`);
    // 10 upright I: four rows
    let four = { cleared: 0, sounds: [] as number[] };
    for (let c = 0; c < 10; c++) four = play('I', 1, c - 2, 'I', `upright I ${c + 1}`);
    check(four.cleared === 4 && score() === 0x1300 && m.word('rv_lines') === 6, `brick: 4 rows: SCORE ${hex(score())}, want 1300`);
    check([0x17, 0x19, 0x1b, 0x1e].every((n) => four.sounds.includes(n)), `brick: 4 rows: sound ${four.sounds.map(hex).join(' ')}`);
    // two flat I and an O: one row
    play('I', 0, 0, 'I', 'flat I 1');
    play('I', 0, 4, 'O', 'flat I 2');
    const one = play('O', 0, 8, 'O', 'O on the right');
    check(one.cleared === 1 && score() === 0x1340 && m.word('rv_lines') === 7, `brick: 1 row: SCORE ${hex(score())}, want 1340`);
    // an O on the right (3 high there now) and 8 upright I: three rows, ten in all: level 2
    play('O', 0, 8, 'I', 'O on the right again');
    for (let c = 0; c < 7; c++) play('I', 1, c - 2, 'I', `upright I ${c + 11}`);
    const three = play('I', 1, 5, null, 'the last upright I');
    check(three.cleared === 3 && score() === 0x1640 && m.word('rv_lines') === 0x10 && lines === 10, `brick: 3 rows: SCORE ${hex(score())} LINES ${hex(m.word('rv_lines'))}, want 1640, 10`);
    check(m.word('rv_level') === 2, `brick: 10 rows: LEVEL ${hex(m.word('rv_level'))}, want 2`);
    check([0x17, 0x1b, 0x1e].every((n) => three.sounds.includes(n)), `brick: level up: sound ${three.sounds.map(hex).join(' ')}`);
    // a random piece follows the scripted ones
    check(until(() => topOf() >= 0 && topOf() <= 1, 20_000), 'brick: no piece after the scripted ones');
    const level2 = fallRate();
    check(Math.abs(level1 - 27 * 166) <= 20 && Math.abs(level2 - 24 * 166) <= 20, `brick: a row falls in ${level1} cycles at level 1, ${level2} at level 2; want 27 and 24 frames of 166`);
    notes.push(`a row falls in ${level1} cycles at level 1, ${level2} at level 2`);

    // ---- DOWN: a tap (a few frames) is one row; held, the piece falls a row every frame after a short wait ----
    run(300);
    const down0 = topOf();
    tap('down');
    check(topOf() === down0 + 1, `brick: a DOWN tap moved the piece ${topOf() - down0} rows, want 1`);
    const down1 = topOf();
    m.button('rv_key_down', true);
    run(5 * 166);
    const early = topOf() - down1;
    run(7 * 166);
    const held = topOf() - down1;
    m.button('rv_key_down', false);
    run(300);
    check(early === 1 && held >= 5 && held <= 9, `brick: DOWN held: ${early} rows after 5 frames (want 1), ${held} after 12 (want 5-9)`);
    notes.push(`DOWN: a tap 1 row, held ${held} rows in 12 frames`);

    // ---- pause: START stops the piece and shows P on NEXT; START again goes on ----
    const nextShown = nextOf(m).join();
    tap('start');
    check(nextOf(m).join() === [0xe, 0xa, 0xe, 0x8].join(), `brick: pause: NEXT shows ${nextOf(m).map(hex)}, want P`);
    const still = rowsOf(m).join();
    run(3 * level2);
    check(rowsOf(m).join() === still, 'brick: the piece moved while paused');
    tap('start');
    check(nextOf(m).join() === nextShown, 'brick: NEXT not back after the pause');
    check(until(() => rowsOf(m).join() !== still, 3 * level2), 'brick: the piece does not fall after the pause');

    // ---- GAME OVER: drop everything; the field fills up and empties, HISCORE keeps the score ----
    const final = score();
    let filled = false;
    const over = sounds.length;
    let lastDrop = m.cycles;
    const ended = until(() => {
      if (rowsOf(m).every((v) => v === FULL)) filled = true;
      if (!filled && m.cycles - lastDrop >= 400) {
        lastDrop = m.cycles;
        m.button('rv_key_drop', !m.part('rv_key_drop').state.on);
      }
      return filled && isTitle();
    }, 400_000);
    m.button('rv_key_drop', false);
    check(ended && filled, `brick: no GAME OVER fill and title (filled ${filled}):\n${fieldText(rowsOf(m))}`);
    check(score() >= final && m.word('rv_hiscore') === score(), `brick: GAME OVER: HISCORE ${hex(m.word('rv_hiscore'))}, SCORE ${hex(score())}`);
    check([0x17, 0x15, 0x14, 0x12, 0x10].every((n) => sounds.slice(over).includes(n)) && m.word('rv_sound') === 0, `brick: GAME OVER sound ${sounds.slice(over).map(hex).join(' ')}`);
    const hi = m.word('rv_hiscore');
    // ---- a new game: the score starts again, HISCORE stays ----
    tap('start');
    check(until(() => score() === 0 && rowsOf(m).slice(2).every((v) => v === 0) && rowsOf(m).slice(0, 2).some((v) => v !== 0), 20_000), `brick: START after GAME OVER: no new game:\n${fieldText(rowsOf(m))}`);
    check(m.word('rv_hiscore') === hi && m.word('rv_lines') === 0 && m.word('rv_level') === 1, `brick: new game: HISCORE ${hex(m.word('rv_hiscore'))} (was ${hex(hi)}), LINES ${hex(m.word('rv_lines'))}`);
    notes.push(`hi-score ${hi.toString(16)}, ${m.cycles} cycles`);
  });
  check(m.engineRuns === 0, `brick: ${m.engineRuns} runs on the engine`);
}

// ---------------------------------------------------------------------------------------------------------------
/**
 * The real pacing (the app's build, no LDS_TEST): frames of 166 cycles, a row every 27 frames at level 1 = 4482
 * cycles, also while the buttons move and turn the piece: no frame runs past its time at the device clock
 */
export async function brickPace({ root, check, notes, timed }: BrickContext): Promise<void> {
  const m = new Machine(rv32iBrick(6), await compile(root, filesOf(6)));
  const FRAME = 166;
  timed(m, () => {
    check(m.until(() => rowsOf(m).join() === TITLE.join(), 40_000, 50), 'brick pace: no title');
    m.button('rv_key_start', true);
    m.run(400);
    m.button('rv_key_start', false);
    m.run(2 * FRAME);
    // the piece's top row, read every 10 cycles, a button pressed every 3 frames for 1 frame
    const top = () => rowsOf(m).findIndex((v) => v !== 0);
    const falls: number[] = [];
    let y = top();
    let since = m.cycles;
    const keys = ['rv_key_left', 'rv_key_right']; // (a turn could move the piece's top row: not here)
    let k = 0;
    let at = m.cycles;
    while (falls.length < 6 && m.cycles < 80_000) {
      if (m.cycles - at >= 3 * FRAME) {
        at = m.cycles;
        m.button(keys[k++ % keys.length], true);
      } else if (m.cycles - at >= FRAME) for (const id of keys) if (m.part(id).state.on) m.button(id, false);
      m.run(10);
      const t = top();
      if (t > y) {
        falls.push(m.cycles - since);
        since = m.cycles;
      }
      y = t;
    }
    const steady = falls.slice(1);
    const want = 27 * FRAME;
    // a frame where a move and a fall come together may end late by part of a frame; on average the rows keep time
    const mean = steady.reduce((x, c) => x + c, 0) / Math.max(1, steady.length);
    check(steady.length >= 4 && steady.every((c) => c - want <= FRAME) && Math.abs(mean - want) <= want * 0.02, `brick pace: a row fell every ${falls.join(', ')} cycles, want ${want} (27 frames of ${FRAME})`);
    notes.push(`with buttons pressed a row falls every ${steady.join(' / ')} cycles (27 x ${FRAME} = ${want}): ${(BRICK_CLOCK_HZ / FRAME).toFixed(1)} frames/s at ${BRICK_CLOCK_HZ} Hz`);
  });
  check(m.engineRuns === 0, `brick pace: ${m.engineRuns} runs on the engine`);
}

// ---------------------------------------------------------------------------------------------------------------
/**
 * The programs the presets open with (src/presets/rv32i/brickImages.ts) are the samples compiled now: the job
 * compiles each step's sample as the program window does and compares; BRICK_IMAGES_UPDATE=1 writes the file anew.
 * The full game (step 6) then plays from the preset without opening the program window.
 */
export async function brickImages({ root, check, notes }: BrickContext): Promise<void> {
  const images: BrickImage[] = [];
  for (let step = 1; step <= BRICK_STEPS; step++) {
    const loaded = rv32iImageFromElf(await compile(root, filesOf(step)));
    check(loaded.ok, `brick step ${step}: the sample does not load`);
    if (!loaded.ok) return;
    images.push({ rom: loaded.image.rom, ram: loaded.image.ram, symbols: loaded.image.symbols ?? [] });
  }
  const text = images.map((im) => JSON.stringify(im)).join(',\n  ');
  const file = join(root, 'src/presets/rv32i/brickImages.ts');
  const source = readFileSync(file, 'utf8').replace(/\r\n/g, '\n');
  const head = source.slice(0, source.indexOf('export const BRICK_IMAGES'));
  const fresh = `${head}export const BRICK_IMAGES: readonly BrickImage[] = [\n  ${text},\n];\n`;
  if (process.env.BRICK_IMAGES_UPDATE) {
    writeFileSync(file, fresh);
    notes.push('brickImages: file written');
    return;
  }
  check(source === fresh, 'brickImages: src/presets/rv32i/brickImages.ts is not the samples compiled now (run with BRICK_IMAGES_UPDATE=1)');
  // the preset of step 6 starts the game from its own ROM: the title screen shows up without loading anything
  const m = new Machine(rv32iBrick(6, undefined, undefined, BRICK_IMAGES[5]), null);
  m.run(20000);
  check(rowsOf(m).some((r) => r !== 0), 'brickImages: step 6 preset draws nothing on its own');
  notes.push(`brickImages: ${images.map((im) => Object.values(im.rom).reduce((n, p) => n + p.length, 0)).join('/')} ROM cells, step 6 draws its title from the preset`);
}
