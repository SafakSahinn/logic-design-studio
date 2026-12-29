// The gate-level 2D GPU on the gate-level game console (src/presets/rv32i/gpu2dConsole.ts, v5 GPU stages 1, 2, 3a):
//   gpu2dDraw    a program made here from a list of drawing steps (gpu_sprite_row, gpu_rect / gpu_line / gpu_sprite /
//                gpu_triangle through gpu2d.h, rows changed between sprites, CPU pixel stores while the GPU draws, gpu_wait) runs
//                on the circuit; its screen against the picture the GPU's reference (gpu2d/model.ts) paints from the
//                same list. More commands than the queue holds in a row, so gpu_send waits on FULL; the CPU's pixels
//                go to a column the GPU's commands leave alone while they may still be drawing (else the order on the
//                screen would depend on the timing)
//   gpu2dSample  the sample "2D GPU" (LDS_TEST: 24 frames, then exit 0): the border, the box, the radar line, the
//                invader (one of its two sprites, whole where the box leaves it) and the spinning square (its two
//                triangles as the reference fills them, where the others leave them) on screen
//   gpu2dImage   src/presets/rv32i/gpu2dImage.ts is the sample compiled now (GPU2D_IMAGE_UPDATE=1 writes it) and the
//                preset opens with it in its ROM, the GPU on its sheet
import { readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { CIRCUIT_PRESETS } from '../../src/utils/circuitEngine';
import { rv32iImageFromElf } from '../../src/rv32iProgram/load';
import { rv32iSample } from '../../src/rv32iProgram/samples';
import { RV32I_GATE_GPU2D_PRESET_ID, rv32iGateGpu2dConsole } from '../../src/presets/rv32i/gpu2dConsole';
import { GPU2D_IC_ID } from '../../src/presets/rv32i/gates/gpu2d';
import { gpu2dPixels, gpu2dSpriteWord, gpu2dTriPixels, gpu2dWordPixels, type Gpu2dCommand } from '../../src/presets/rv32i/gpu2d/model';
import type { PeriphImage } from '../../src/presets/rv32i/periphImages';
import type { BrickContext } from './brick';
import { Machine, cellsOf, compile, screenText } from './harness';

const WHITE = 15;
const RED = 9;
const YELLOW = 11;

const LIME = 10;
const FUCHSIA = 13;
const PURPLE = 5;

type Step =
  | { gpu: Gpu2dCommand }
  | { sprite: [n: number, x: number, y: number, colour: number] }
  | { row: [n: number, row: number, bits: number] }
  | { tri: [x0: number, y0: number, x1: number, y1: number, x2: number, y2: number, colour: number] }
  | { pixel: [number, number, number] }
  | { wait: true };

let seed = 7;
const rnd = (n: number) => {
  seed ^= seed << 13;
  seed ^= seed >>> 17;
  seed ^= seed << 5;
  return (seed >>> 0) % n;
};

/**
 * The drawing steps: every sprite row written, then GPU commands on columns 0..30 (sprites and triangles now and
 * then, the sprites cut at the bottom edge, and rows changed between them), CPU pixels on column 31 between them, waits now and then
 */
function steps(): Step[] {
  const out: Step[] = [];
  for (let n = 0; n < 4; n++) for (let r = 0; r < 8; r++) out.push({ row: [n, r, rnd(256)] });
  out.push({ gpu: { x0: 0, y0: 0, x1: 30, y1: 31, colour: 4, line: false } });
  for (let k = 0; k < 40; k++) {
    if (rnd(3) === 0) out.push({ sprite: [rnd(4), rnd(24), rnd(32), 1 + rnd(15)] });
    if (rnd(4) === 0) out.push({ row: [rnd(4), rnd(8), rnd(256)] });
    if (rnd(3) === 0) {
      // a triangle, small or across the screen, and now and then a second one on the other side of its edge 0 - 1
      const big = rnd(3) === 0;
      const x0 = rnd(31);
      const y0 = rnd(32);
      const c = (v: number, hi: number) => (big ? rnd(hi + 1) : Math.max(0, Math.min(hi, v + rnd(13) - 6)));
      const t: [number, number, number, number, number, number, number] = [x0, y0, c(x0, 30), c(y0, 31), c(x0, 30), c(y0, 31), 1 + rnd(15)];
      out.push({ tri: t });
      if (rnd(2) === 0) out.push({ tri: [t[2], t[3], t[0], t[1], c(x0, 30), c(y0, 31), 1 + rnd(15)] });
    }
    const line = rnd(2) === 0;
    const c: Gpu2dCommand = { x0: rnd(31), y0: rnd(32), x1: rnd(31), y1: rnd(32), colour: 1 + rnd(15), line };
    if (!line && rnd(3)) {
      c.x1 = Math.min(30, c.x0 + rnd(6));
      c.y1 = Math.min(31, c.y0 + rnd(6));
    }
    out.push({ gpu: c });
    if (rnd(3) === 0) out.push({ pixel: [31, rnd(32), rnd(16)] });
    if (rnd(10) === 0) {
      out.push({ wait: true });
      // after a wait the CPU may paint anywhere: the GPU has nothing left to draw
      out.push({ pixel: [rnd(31), rnd(32), rnd(16)] });
    }
  }
  return out;
}

const programOf = (list: Step[]): string =>
  [
    '#include "gpu2d.h"',
    'int main(void) {',
    ...list.map((s) =>
      'gpu' in s
        ? `  gpu_${s.gpu.line ? 'line' : 'rect'}(${s.gpu.x0}, ${s.gpu.y0}, ${s.gpu.x1}, ${s.gpu.y1}, ${s.gpu.colour});`
        : 'sprite' in s
          ? `  gpu_sprite(${s.sprite.join(', ')});`
          : 'row' in s
            ? `  gpu_sprite_row(${s.row.join(', ')});`
            : 'tri' in s
              ? `  gpu_triangle(${s.tri.join(', ')});`
              : 'pixel' in s
              ? `  draw_pixel(${s.pixel.join(', ')});`
              : '  gpu_wait();',
    ),
    '  gpu_wait();',
    '  return 0;',
    '}',
    '',
  ].join('\n');

/** The picture the list paints: the GPU's commands and the CPU's pixels in list order (the sprite rows as they stand) */
function pictureOf(list: Step[]): number[][] {
  const s = Array.from({ length: 32 }, () => new Array<number>(32).fill(0));
  const rows = [0, 1, 2, 3].map(() => new Array<number>(8).fill(0));
  for (const st of list) {
    if ('gpu' in st) for (const [x, y] of gpu2dPixels(st.gpu)) s[y][x] = st.gpu.colour;
    else if ('sprite' in st) {
      const [n, x0, y0, colour] = st.sprite;
      for (const [x, y] of gpu2dWordPixels(gpu2dSpriteWord(n, x0, y0, colour), rows)) s[y][x] = colour;
    } else if ('row' in st) rows[st.row[0]][st.row[1]] = st.row[2];
    else if ('tri' in st) for (const [x, y] of triPixels(st.tri)) s[y][x] = st.tri[6];
    else if ('pixel' in st) s[st.pixel[1]][st.pixel[0]] = st.pixel[2];
  }
  return s;
}

/** The pixels a triangle step fills */
const triPixels = (t: readonly number[]): [number, number][] => gpu2dTriPixels(t[0], t[1], t[2], t[3], t[4], t[5]);

/** The pixels sprite steps draw, the sprite rows as they stand */
function spritePixels(list: Step[]): number {
  const rows = [0, 1, 2, 3].map(() => new Array<number>(8).fill(0));
  let n = 0;
  for (const st of list) {
    if ('row' in st) rows[st.row[0]][st.row[1]] = st.row[2];
    else if ('sprite' in st) n += gpu2dWordPixels(gpu2dSpriteWord(...st.sprite), rows).length;
  }
  return n;
}

export async function gpu2dDraw({ root, check, notes, timed }: BrickContext): Promise<void> {
  const list = steps();
  const elf = await compile(root, [{ name: 'main.c', text: programOf(list) }]);
  const m = new Machine(rv32iGateGpu2dConsole(), elf);
  const t0 = process.hrtime.bigint();
  const ended = timed(m, () => m.until(() => m.halt() !== null, 200000, 200));
  const ms = Number(process.hrtime.bigint() - t0) / 1e6;
  check(ended && JSON.stringify(m.halt()) === '{"cause":"exit","code":0}', `gpu2dDraw: ended ${JSON.stringify(m.halt())} after ${m.cycles} cycles`);
  const want = pictureOf(list);
  check(JSON.stringify(m.screen()) === JSON.stringify(want), `gpu2dDraw: the screen is not the reference's picture:\n${screenText(m.screen())}\n--- want\n${screenText(want)}`);
  check(m.engineRuns === 0, `gpu2dDraw: ${m.engineRuns} runs on the engine`);
  const pixels = list.reduce((n, s) => n + ('gpu' in s ? gpu2dPixels(s.gpu).length : 'tri' in s ? triPixels(s.tri).length : 0), 0) + spritePixels(list);
  const count = (k: string) => list.filter((s) => k in s).length;
  notes.push(
    `gpu2dDraw: ${count('gpu')} shapes, ${count('sprite')} sprites, ${count('tri')} triangles and ${count('row')} sprite rows (${pixels} pixels) and ${count('pixel')} CPU pixels in ${m.cycles} cycles, the screen equal to the reference; ${Math.round((m.cycles / ms) * 1000)} cycles/s`,
  );
}

export async function gpu2dSample({ root, check, notes, timed }: BrickContext): Promise<void> {
  const elf = await compile(root, rv32iSample('gpu2d')!.files, ['LDS_TEST']);
  const m = new Machine(rv32iGateGpu2dConsole(), elf);
  const ended = timed(m, () => m.until(() => m.halt() !== null, 400000, 500));
  check(ended && JSON.stringify(m.halt()) === '{"cause":"exit","code":0}', `gpu2dSample: ended ${JSON.stringify(m.halt())} after ${m.cycles} cycles`);
  const s = m.screen();
  const border = cellsOf(s, WHITE).filter(([x, y]) => x === 0 || y === 0 || x === 31 || y === 31);
  check(border.length === 124, `gpu2dSample: ${border.length} border cells, not 124:\n${screenText(s)}`);
  check(cellsOf(s, RED).length === 25, `gpu2dSample: the box is ${cellsOf(s, RED).length} cells, not 25:\n${screenText(s)}`);
  check(cellsOf(s, YELLOW).length >= 8, `gpu2dSample: no radar line:\n${screenText(s)}`);
  // the invader: one of its two pictures (the sample's INVADER_A / INVADER_B) at row 3, where the box leaves it
  const lime = cellsOf(s, LIME).map(([x, y]) => `${x},${y}`).sort().join(' ');
  const pictures = [
    [0x18, 0x3c, 0x7e, 0xdb, 0xff, 0x24, 0x5a, 0xa5],
    [0x18, 0x3c, 0x7e, 0xdb, 0xff, 0x5a, 0x81, 0x42],
  ];
  const invader = pictures.some((rows) =>
    Array.from({ length: 23 }, (_, i) => i + 1).some((ix) => {
      const want: string[] = [];
      rows.forEach((bits, r) => {
        for (let c = 0; c < 8; c++) if ((bits >> (7 - c)) & 1 && s[3 + r][ix + c] !== RED) want.push(`${ix + c},${3 + r}`);
      });
      return want.length > 0 && want.sort().join(' ') === lime;
    }),
  );
  check(invader, `gpu2dSample: no invader on the screen:\n${screenText(s)}`);
  // the spinning square after 24 frames: corners at points 24, 37, 50, 11 of its ring (the sample's spin_point), its
  // two triangles fuchsia and purple wherever the line, the invader and the box leave them
  const spinPoint = (k: number): [number, number] =>
    k < 13 ? [9 + k, 9] : k < 26 ? [22, 9 + (k - 13)] : k < 39 ? [22 - (k - 26), 22] : [9, 22 - (k - 39)];
  const p = [24, 37, 50, 11].map(spinPoint);
  const halves: [number, [number, number][]][] = [
    [FUCHSIA, gpu2dTriPixels(p[0][0], p[0][1], p[1][0], p[1][1], p[2][0], p[2][1])],
    [PURPLE, gpu2dTriPixels(p[0][0], p[0][1], p[2][0], p[2][1], p[3][0], p[3][1])],
  ];
  for (const [colour, pixels] of halves) {
    const at = new Set(pixels.map(([x, y]) => `${x},${y}`));
    const stray = cellsOf(s, colour).filter(([x, y]) => !at.has(`${x},${y}`));
    const missing = pixels.filter(([x, y]) => s[y][x] !== colour && ![YELLOW, LIME, RED].includes(s[y][x]));
    check(pixels.length > 40 && !stray.length && !missing.length, `gpu2dSample: the spinning square's ${colour === FUCHSIA ? 'first' : 'second'} triangle: ${stray.length} cells too many, ${missing.length} missing:\n${screenText(s)}`);
  }
  check(m.out() === 24, `gpu2dSample: OUT ${m.out()}, not 24 frames`);
  notes.push(`gpu2dSample: 24 frames in ${m.cycles} cycles`);
}

/** The sample compiled now, as the program window loads it */
async function sampleImage(root: string): Promise<PeriphImage | null> {
  const loaded = rv32iImageFromElf(await compile(root, rv32iSample('gpu2d')!.files));
  return loaded.ok ? { rom: loaded.image.rom, ram: loaded.image.ram, symbols: loaded.image.symbols ?? [] } : null;
}

export async function gpu2dImage({ root, check, notes }: BrickContext): Promise<void> {
  const image = await sampleImage(root);
  check(!!image, 'gpu2dImage: the sample does not load');
  if (!image) return;
  const file = join(root, 'src/presets/rv32i/gpu2dImage.ts');
  const source = readFileSync(file, 'utf8').replace(/\r\n/g, '\n');
  const head = source.slice(0, source.indexOf('export const GPU2D_IMAGE'));
  const fresh = `${head}export const GPU2D_IMAGE: PeriphImage | undefined = ${JSON.stringify(image)};\n`;
  if (process.env.GPU2D_IMAGE_UPDATE) {
    writeFileSync(file, fresh);
    notes.push('gpu2dImage: file written');
    return;
  }
  check(source === fresh, 'gpu2dImage: src/presets/rv32i/gpu2dImage.ts is not the sample compiled now (run with GPU2D_IMAGE_UPDATE=1)');
  const p = CIRCUIT_PRESETS.find((x) => x.id === RV32I_GATE_GPU2D_PRESET_ID);
  check(!!p && p.category === 'gate_level' && !!p.name && p.name !== RV32I_GATE_GPU2D_PRESET_ID, 'gpu2dImage: the preset is missing or has no name');
  if (!p) return;
  const rom = p.components.find((c) => c.id === 'rv_imem')?.state.memPages;
  check(JSON.stringify(rom) === JSON.stringify(image.rom), 'gpu2dImage: the preset does not hold the sample');
  check(p.components.some((c) => c.type === 'subcircuit' && c.state.subcircuitId === GPU2D_IC_ID), 'gpu2dImage: no GPU on the preset');
}
