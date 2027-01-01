// The Color Bricks jobs of the step D tests (play.ts runs them): the brick-breaking game on the tile and sprite chip of
// the game console (src/presets/rv32i/colorBricks.ts, src/rv32iProgram/samples/colorBricks.ts).
//   colorBricks        the preset and the sample; the game played by a script on the compiled kernel: the title (the
//                      wall, the texts), a new game (the ball on the paddle, 3 lives), the paddle 4 pixels a frame at
//                      about 31 frames a second, the serve and the ball's pacing, a driver that keeps the paddle under the
//                      ball while the score follows the bricks that go (1, 3 and 5 points, a hard brick cracking
//                      first), pause, the balls lost with GAME OVER and HIGH, a new game; a build with a level of 3
//                      bricks (FEW_BRICKS) played through to level 2 and a faster ball; the engine keeping the
//                      kernel's chip state
//   colorBricksImage   src/presets/rv32i/colorBricksImage.ts is the sample compiled now (COLOR_BRICKS_IMAGE_UPDATE=1
//                      writes it); the preset plays from its own ROM, a frame every 135 cycles while the paddle moves
import { createHash } from 'node:crypto';
import { readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { CIRCUIT_PRESETS } from '../../src/utils/circuitEngine';
import { rv32iColorBricks, rv32iColorBricksConsole } from '../../src/presets/rv32i/colorBricks';
import { COLOR_BLOCKS, COLOR_BRICKS_FRAME_CYCLES, COLOR_BRICKS_PRESET_ID } from '../../src/presets/rv32i/memoryMap';
import { COLOR_BRICKS_IMAGE } from '../../src/presets/rv32i/colorBricksImage';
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
const files = () => rv32iSample('colorBricks')!.files;

// The sample's screen (its #defines)
const FRAME = COLOR_BRICKS_FRAME_CYCLES;
const SECOND = COLOR_BLOCKS.clockHz;
const PADDLE_Y = 208;
const PADDLE_STEP = 4;
const BRICK = { row0: 5, rows: 5, cols: 15 };
const T_BACK = 0;
const T_LIFE = 3;
const T_BRICK = 128;
// brick kinds: as the sample's enum, and the points a kind gives when it goes
const KINDS = ['none', 'red', 'orange', 'green', 'blue', 'hard', 'cracked', 'gold'];
const POINTS = [0, 1, 1, 1, 1, 0, 3, 5];
const HARD = 5;
const CRACKED = 6;

const tsOf = (m: Machine): TsRun => tsRunOf(m.part('rv_tilesprite')) ?? TS_POWER_ON;
const entryAt = (r: TsRun, cell: number) => tsWord(r.mem, 0x400 + cell);
const textAt = (m: Machine, col: number, row: number, n: number) => {
  const r = tsOf(m);
  return Array.from({ length: n }, (_, i) => String.fromCharCode(entryAt(r, 32 * row + col + i) & 0xff)).join('');
};
const sprite = (m: Machine, k: number) => [0, 1, 2, 3].map((i) => tsWord(tsOf(m).mem, 0x100 + 4 * k + i));
const ball = (m: Machine) => sprite(m, 0);
const paddleX = (m: Machine) => sprite(m, 1)[0];
/** The wall on the map: the kind of each brick (left tile), row by row */
const wallOf = (m: Machine): number[] => {
  const r = tsOf(m);
  const kinds: number[] = [];
  for (let row = 0; row < BRICK.rows; row++)
    for (let c = 0; c < BRICK.cols; c++) {
      const e = entryAt(r, 32 * (BRICK.row0 + row) + 1 + 2 * c);
      const t = e & 0xff;
      const right = entryAt(r, 32 * (BRICK.row0 + row) + 2 + 2 * c) & 0xff;
      kinds.push(t >= T_BRICK && t < T_BRICK + 14 && right === t + 1 ? ((t - T_BRICK) >> 1) + 1 : t === T_BACK && right === T_BACK ? 0 : -1);
    }
  return kinds;
};
const standing = (w: number[]) => w.filter((k) => k > 0).length;
const livesOf = (m: Machine) => [26, 28, 30].filter((c) => (entryAt(tsOf(m), 32 + c) & 0xff) === T_LIFE).length;
/** BCD as a number */
const bcd = (n: number) => parseInt((n >>> 0).toString(16), 10);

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
  const tap = (key: string, hold = 400) => {
    m.button(`rv_btn_${key}`, true);
    run(hold);
    m.button(`rv_btn_${key}`, false);
    run(hold);
  };
  return { sounds, run, until, tap };
}

/** Keeps the paddle under the ball (its middle within 4 pixels of the ball's), or off to the side (`miss`) */
function driver(m: Machine) {
  let held = '';
  const hold = (key: string) => {
    if (key === held) return;
    if (held) m.button(`rv_btn_${held}`, false);
    if (key) m.button(`rv_btn_${key}`, true);
    held = key;
  };
  return {
    steer(miss = false) {
      const [x] = ball(m);
      const mid = paddleX(m) + 16;
      const want = miss ? (x < 128 ? 230 : 20) : x + 3;
      hold(want < mid - 4 ? 'left' : want > mid + 4 ? 'right' : '');
    },
    stop: () => hold(''),
  };
}

/** Cycles between the changes of a value read from the machine, `n` of them */
function changeTimes(m: Machine, until: (done: () => boolean, max: number) => boolean, read: () => number, n: number): number[] {
  const times: number[] = [];
  let was = read();
  let last = -1;
  until(() => {
    const v = read();
    if (v !== was) {
      if (last >= 0) times.push(m.cycles - last);
      last = m.cycles;
      was = v;
    }
    return times.length >= n;
  }, (n + 2) * FRAME * 4);
  return times;
}

/** The sample, its texts and the preset */
function presetChecks(check: BrickContext['check']): void {
  const s = rv32iSample('colorBricks');
  check(s?.preset === COLOR_BRICKS_PRESET_ID && !!s && samplePresetKeys(s).loaded === 'samples.loadedColorBricks', 'color bricks: no sample for the preset');
  for (const [lang, dict, presets] of [['en', en, presetEn], ['tr', tr, presetTr]] as const) {
    const t = (dict.samples as Record<string, { name?: string; description?: string } | string>).colorBricks as { name?: string; description?: string };
    const d = dict.samples as Record<string, unknown>;
    check(!!t?.name && !!t.description && !!d.loadedColorBricks && !!d.colorBricksMark, `color bricks: no ${lang} sample texts`);
    const p = (presets.presets as Record<string, { name?: string; description?: string }>)[COLOR_BRICKS_PRESET_ID];
    check(!!p?.name && !!p.description, `color bricks: no ${lang} preset texts`);
  }
  const p = CIRCUIT_PRESETS.find((x) => x.id === COLOR_BRICKS_PRESET_ID);
  check(!!p && p.category === 'processor' && p.timing === 'fast' && !!p.name && p.name !== p.id, 'color bricks: no preset');
  const c = rv32iColorBricksConsole();
  check(c.components.find((x) => x.id === 'rv_clk')?.state.clockRateHz === COLOR_BLOCKS.clockHz, 'color bricks: the clock is not at its own 4.2 kHz');
  const ts = c.components.find((x) => x.id === 'rv_tilesprite');
  check(!!ts && getTsConfig(ts).timing === COLOR_BLOCKS.timing, 'color bricks: the chip timing');
}

/** The fingerprint of a short run: the chip's state and OUT every 1000 cycles */
function fingerprint(m: Machine): string[] {
  const p: string[] = [];
  for (let i = 0; i < 14; i++) {
    if (i === 4) m.button('rv_btn_a', true);
    if (i === 5) m.button('rv_btn_a', false);
    if (i === 7) m.button('rv_btn_right', true);
    if (i === 8) m.button('rv_btn_right', false);
    if (i === 9) m.button('rv_btn_a', true);
    if (i === 10) m.button('rv_btn_a', false);
    m.run(1000);
    const t = tsOf(m);
    p.push(createHash('sha256').update(JSON.stringify([t.ctrl, t.sx, t.sy, t.vaddr, t.line, t.frame, t.flags, t.mem, t.front?.sx, m.out()])).digest('hex').slice(0, 8));
  }
  return p;
}

// ---------------------------------------------------------------------------------------------------------------
export async function colorBricks({ root, check, notes, timed }: BrickContext): Promise<void> {
  presetChecks(check);
  const elf = await compile(root, files(), ['LDS_TEST']);
  const m = new Machine(rv32iColorBricksConsole(), elf);
  const { sounds, run, until, tap } = player(m);
  const drive = driver(m);
  timed(m, () => {
    // ---- the title: the name, the wall of a first level, the help ----
    // (the help line is written last)
    check(until(() => textAt(m, 2, 24, 29) === 'ARROWS MOVE  A SERVE  B PAUSE', 80_000), `color bricks: no title (${m.cycles} cycles)`);
    notes.push(`title after ${m.cycles} cycles`);
    check(textAt(m, 10, 14, 12) === 'COLOR BRICKS' && textAt(m, 12, 18, 7) === 'PRESS A' && textAt(m, 1, 1, 5) === 'SCORE' && textAt(m, 12, 1, 4) === 'HIGH', 'color bricks: the headings');
    const w0 = wallOf(m);
    const want0 = [HARD, 1, 2, 3, 4].flatMap((k, r) => Array.from({ length: 15 }, (_, c) => (r === 2 && (c === 3 || c === 11) ? 7 : k)));
    check(JSON.stringify(w0) === JSON.stringify(want0), `color bricks: the title's wall ${w0.join('')}`);
    tap('a');

    // ---- a new game: the ball on the paddle's middle, 3 lives, score 0 ----
    check(until(() => ball(m)[3] === 0x80 && sprite(m, 4)[3] === 0x80, 20_000), 'color bricks: A: no ball and paddle');
    run(FRAME);
    const px0 = paddleX(m);
    check([1, 2, 3, 4].every((k) => sprite(m, k)[0] === px0 + 8 * (k - 1) && sprite(m, k)[1] === PADDLE_Y), `color bricks: the paddle's sprites ${[1, 2, 3, 4].map((k) => sprite(m, k).slice(0, 2)).join(' / ')}`);
    check(ball(m)[0] === px0 + 13 && ball(m)[1] === PADDLE_Y - 6, `color bricks: the ball is not on the paddle: ${ball(m)} (paddle ${px0})`);
    check(m.out() === 0 && textAt(m, 7, 1, 4) === '0000' && livesOf(m) === 3, `color bricks: a new game: score ${textAt(m, 7, 1, 4)}, lives ${livesOf(m)}`);

    // ---- the paddle: 4 pixels a frame, a frame every 135 cycles; the ball rides on it ----
    m.button('rv_btn_right', true);
    const steps = changeTimes(m, until, () => paddleX(m), 6).slice(1);
    m.button('rv_btn_right', false);
    run(2 * FRAME);
    check(steps.length === 5 && steps.every((c) => Math.abs(c - FRAME) <= FRAME / 2), `color bricks: the paddle moved every ${steps.join(', ')} cycles, want ${FRAME}`);
    check((paddleX(m) - px0) % PADDLE_STEP === 0 && paddleX(m) > px0 && ball(m)[0] === paddleX(m) + 13, `color bricks: the paddle went ${px0} -> ${paddleX(m)}, the ball at ${ball(m)[0]}`);
    notes.push(`the paddle ${PADDLE_STEP} pixels every ${steps.join(' / ')} cycles`);
    check(sounds.includes(0x10) && sounds.includes(0x1c), `color bricks: the start sound ${sounds.map(hex)}`);

    // ---- the serve: A sends the ball up, a move every frame ----
    tap('a', 200);
    const flight = changeTimes(m, until, () => ball(m)[1], 5).slice(1);
    check(flight.length === 4 && flight.every((c) => Math.abs(c - FRAME) <= FRAME / 2) && ball(m)[1] < PADDLE_Y - 6, `color bricks: the served ball moved every ${flight.join(', ')} cycles, at ${ball(m)}`);

    // ---- pause: B stops the ball and shows PAUSE; B again goes on ----
    tap('b');
    check(textAt(m, 13, 20, 5) === 'PAUSE', `color bricks: pause: ${textAt(m, 13, 20, 5)}`);
    const still = JSON.stringify(ball(m));
    run(SECOND / 2);
    check(JSON.stringify(ball(m)) === still, 'color bricks: the ball moved while paused');
    tap('b');
    check(textAt(m, 13, 20, 5).split('').every((ch) => ch.charCodeAt(0) === T_BACK) && until(() => JSON.stringify(ball(m)) !== still, SECOND), 'color bricks: the ball does not go on after the pause');

    // ---- the driver keeps the ball in play: the score follows the bricks that go ----
    let wall = wallOf(m);
    let expected = 0;
    let cracked = 0;
    const kindsGone = new Set<number>();
    let bad = '';
    const follow = () => {
      const w = wallOf(m);
      w.forEach((k, i) => {
        // (-1: a brick's two tiles caught between their two stores; it is read again next time)
        if (k < 0) w[i] = wall[i];
        if (w[i] === wall[i]) return;
        if (wall[i] === HARD && k === CRACKED) cracked++;
        else if (k === 0 && wall[i] > 0) {
          expected += POINTS[wall[i]];
          kindsGone.add(wall[i]);
        } else bad ||= `brick ${i}: ${KINDS[wall[i]] ?? wall[i]} -> ${KINDS[k] ?? k}`;
      });
      wall = w;
    };
    const played = until(() => {
      drive.steer();
      follow();
      return expected >= 20 && bcd(m.out()) === expected;
    }, 1_500_000);
    drive.stop();
    check(played && !bad, `color bricks: the driver scored ${expected} (OUT ${hex(m.out())}) in ${m.cycles} cycles${bad ? `; ${bad}` : ''}, lives ${livesOf(m)}`);
    check(bcd(m.out()) === expected && textAt(m, 7, 1, 4) === String(expected).padStart(4, '0'), `color bricks: score ${textAt(m, 7, 1, 4)} / OUT ${hex(m.out())}, want ${expected}`);
    check(livesOf(m) === 3, `color bricks: the driver lost a ball (${livesOf(m)} lives)`);
    notes.push(`${expected} points, ${standing(wall)} bricks left, ${cracked} cracked, kinds gone: ${[...kindsGone].map((k) => KINDS[k]).join(' ')}`);
    check(sounds.includes(0x19) || sounds.includes(0x1c), `color bricks: no brick sound ${sounds.slice(-20).map(hex)}`);

    // ---- the balls lost: a life less each, then GAME OVER; HIGH takes the score ----
    for (let left = 2; left >= 0; left--) {
      const lost = until(() => {
        drive.steer(true);
        follow();
        return livesOf(m) === left;
      }, 200_000);
      check(lost, `color bricks: the ball was not lost (${livesOf(m)} lives, want ${left})`);
      drive.stop();
      if (left > 0) {
        check(until(() => ball(m)[1] === PADDLE_Y - 6 && ball(m)[3] === 0x80, 20_000), `color bricks: no new ball on the paddle: ${ball(m)}`);
        tap('a', 200);
      }
    }
    check(until(() => textAt(m, 10, 16, 11) === ' GAME OVER ', 30_000), 'color bricks: no GAME OVER');
    const final = textAt(m, 7, 1, 4);
    check(textAt(m, 17, 1, 4) === final && bcd(m.out()) === Number(final), `color bricks: GAME OVER: HIGH ${textAt(m, 17, 1, 4)}, score ${final}`);
    check([0, 1, 2, 3, 4].every((k) => sprite(m, k)[3] === 0), 'color bricks: GAME OVER: sprites still shown');
    // ---- A: a new game; HIGH stays, the wall is whole again ----
    tap('a');
    check(until(() => m.out() === 0 && livesOf(m) === 3 && ball(m)[3] === 0x80, 30_000), 'color bricks: A after GAME OVER: no new game');
    check(textAt(m, 17, 1, 4) === final && JSON.stringify(wallOf(m)) === JSON.stringify(want0), `color bricks: a new game: HIGH ${textAt(m, 17, 1, 4)} (want ${final}), the wall ${wallOf(m).join('')}`);
    notes.push(`GAME OVER at ${final}, ${m.cycles} cycles`);
  });
  check(m.engineRuns === 0, `color bricks: ${m.engineRuns} runs on the engine`);

  // the picture: the paddle's middle and the backdrop
  m.run(300);
  const pic = tsRender(tsOf(m).front!, 240, 8);
  const at = (x: number, y: number) => pic[y * 256 + x] >>> 0;
  const px = paddleX(m);
  check(at(px + 16, PADDLE_Y + 2) === tsRgb(0x2bb) && at(100, 150) === tsRgb(0x113), `color bricks: the picture: ${at(px + 16, PADDLE_Y + 2).toString(16)} on the paddle, ${at(100, 150).toString(16)} on the backdrop`);

  // a level of 3 bricks played through: LEVEL 02, the wall again, a faster ball
  const few = new Machine(rv32iColorBricksConsole(), await compile(root, files(), ['LDS_TEST', 'FEW_BRICKS']));
  const p2 = player(few);
  const drive2 = driver(few);
  timed(few, () => {
    check(p2.until(() => textAt(few, 2, 24, 29) === 'ARROWS MOVE  A SERVE  B PAUSE', 80_000), 'color bricks (3 bricks): no title');
    p2.tap('a');
    check(p2.until(() => ball(few)[3] === 0x80, 20_000), 'color bricks (3 bricks): A: no game');
    p2.run(2 * FRAME);
    const dy1 = (() => {
      p2.tap('a', 200);
      const y0 = ball(few)[1];
      p2.run(4 * FRAME);
      return (y0 - ball(few)[1]) / 4;
    })();
    const levelled = p2.until(() => {
      drive2.steer();
      return textAt(few, 12, 18, 8) === 'LEVEL 02';
    }, 400_000);
    drive2.stop();
    check(levelled, `color bricks (3 bricks): no LEVEL 02 (${standing(wallOf(few))} bricks left, lives ${livesOf(few)})`);
    check(standing(wallOf(few)) === 3, `color bricks (3 bricks): level 2 has ${standing(wallOf(few))} bricks`);
    check(p2.until(() => textAt(few, 12, 18, 8).split('').every((ch) => ch.charCodeAt(0) === T_BACK), 3 * SECOND), 'color bricks (3 bricks): LEVEL 02 stays');
    p2.run(2 * FRAME);
    p2.tap('a', 200);
    const y0 = ball(few)[1];
    p2.run(4 * FRAME);
    const dy2 = (y0 - ball(few)[1]) / 4;
    check(dy2 > dy1, `color bricks (3 bricks): the ball at level 2 goes ${dy2} pixels a frame, at level 1 ${dy1}`);
    notes.push(`3 bricks: level 2 reached, the ball ${dy1} -> ${dy2} pixels a frame up`);
  });

  // the engine keeps the kernel's chip state
  const k = fingerprint(new Machine(rv32iColorBricksConsole(), elf, true));
  const e = fingerprint(new Machine(rv32iColorBricksConsole(), elf, false));
  const bad = k.findIndex((p, i) => p !== e[i]);
  check(bad < 0, `color bricks: the engine differs from the kernel at check ${bad}: ${e[bad]} want ${k[bad]}`);
}

// ---------------------------------------------------------------------------------------------------------------
/**
 * The program the preset opens with (colorBricksImage.ts) is the sample compiled now; COLOR_BRICKS_IMAGE_UPDATE=1
 * writes the file anew. The preset then plays from its own ROM at the real pacing: the paddle moves every 135 cycles.
 */
export async function colorBricksImage({ root, check, notes, timed }: BrickContext): Promise<void> {
  const loaded = rv32iImageFromElf(await compile(root, files()));
  check(loaded.ok, 'colorBricksImage: the sample does not load');
  if (!loaded.ok) return;
  const image: PeriphImage = { rom: loaded.image.rom, ram: loaded.image.ram, symbols: loaded.image.symbols ?? [] };
  const file = join(root, 'src/presets/rv32i/colorBricksImage.ts');
  const source = readFileSync(file, 'utf8').replace(/\r\n/g, '\n');
  const head0 = source.slice(0, source.indexOf('export const COLOR_BRICKS_IMAGE'));
  const fresh = `${head0}export const COLOR_BRICKS_IMAGE: PeriphImage | undefined = ${JSON.stringify(image)};\n`;
  if (process.env.COLOR_BRICKS_IMAGE_UPDATE) {
    writeFileSync(file, fresh);
    notes.push('colorBricksImage: file written');
    return;
  }
  check(source === fresh, 'colorBricksImage: src/presets/rv32i/colorBricksImage.ts is not the sample compiled now (run with COLOR_BRICKS_IMAGE_UPDATE=1)');
  const slow = (image.symbols ?? []).filter((s) => /^__(mul|div|mod|udiv|umod)/.test(s.name)).map((s) => s.name);
  check(!slow.length, `colorBricksImage: the program calls ${slow.join(', ')} (no multiply or divide)`);
  const p = CIRCUIT_PRESETS.find((x) => x.id === COLOR_BRICKS_PRESET_ID)!;
  const rom = (cs: readonly { id: string; state: { memPages?: unknown } }[]) => cs.find((c) => c.id === 'rv_imem')?.state.memPages;
  check(JSON.stringify(rom(p.components)) === JSON.stringify(COLOR_BRICKS_IMAGE?.rom), 'colorBricksImage: the preset does not hold the game');

  const m = new Machine(rv32iColorBricks(COLOR_BRICKS_IMAGE), null);
  const { run, until, tap } = player(m);
  timed(m, () => {
    check(until(() => textAt(m, 2, 24, 29) === 'ARROWS MOVE  A SERVE  B PAUSE', 80_000), 'colorBricksImage: the preset shows no title on its own');
    tap('a', 400);
    check(until(() => ball(m)[3] === 0x80, 20_000), 'colorBricksImage: A: no game');
    run(2 * FRAME);
    tap('a', 200);
    // the ball in flight and the paddle moving: a frame every 135 cycles
    m.button('rv_btn_left', true);
    const times = changeTimes(m, until, () => paddleX(m), 8).slice(1);
    m.button('rv_btn_left', false);
    run(FRAME);
    check(times.length === 7 && times.every((c) => Math.abs(c - FRAME) <= FRAME / 2), `colorBricksImage: the paddle moved every ${times.join(', ')} cycles, want ${FRAME}`);
    notes.push(`the paddle every ${times.join(' / ')} cycles (${FRAME}): ${(SECOND / FRAME).toFixed(1)} frames/s at ${SECOND} Hz`);
  });
  check(m.engineRuns === 0, `colorBricksImage: ${m.engineRuns} runs on the engine`);
  notes.push(`${Object.values(image.rom).reduce((n, pg) => n + pg.length, 0)} ROM cells`);
}
