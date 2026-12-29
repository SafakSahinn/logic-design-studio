// The gate-level 2D GPU on the gate-level game console (src/presets/rv32i/gpu2dConsole.ts, v5 GPU stage 1):
//   gpu2dDraw    a program made here from a list of drawing steps (gpu_rect / gpu_line through gpu2d.h, CPU pixel
//                stores while the GPU draws, gpu_wait) runs on the circuit; its screen against the picture the GPU's
//                reference (gpu2d/model.ts gpu2dPixels) paints from the same list. More commands than the queue holds
//                in a row, so gpu_send waits on FULL; the CPU's pixels go to a column the GPU's commands leave alone
//                while they may still be drawing (else the order on the screen would depend on the timing)
//   gpu2dSample  the sample "2D GPU" (LDS_TEST: 24 frames, then exit 0): the border, the box and the radar line on screen
//   gpu2dImage   src/presets/rv32i/gpu2dImage.ts is the sample compiled now (GPU2D_IMAGE_UPDATE=1 writes it) and the
//                preset opens with it in its ROM, the GPU on its sheet
import { readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { CIRCUIT_PRESETS } from '../../src/utils/circuitEngine';
import { rv32iImageFromElf } from '../../src/rv32iProgram/load';
import { rv32iSample } from '../../src/rv32iProgram/samples';
import { RV32I_GATE_GPU2D_PRESET_ID, rv32iGateGpu2dConsole } from '../../src/presets/rv32i/gpu2dConsole';
import { GPU2D_IC_ID } from '../../src/presets/rv32i/gates/gpu2d';
import { gpu2dPixels, type Gpu2dCommand } from '../../src/presets/rv32i/gpu2d/model';
import type { PeriphImage } from '../../src/presets/rv32i/periphImages';
import type { BrickContext } from './brick';
import { Machine, cellsOf, compile, screenText } from './harness';

const WHITE = 15;
const RED = 9;
const YELLOW = 11;

type Step = { gpu: Gpu2dCommand } | { pixel: [number, number, number] } | { wait: true };

let seed = 7;
const rnd = (n: number) => {
  seed ^= seed << 13;
  seed ^= seed >>> 17;
  seed ^= seed << 5;
  return (seed >>> 0) % n;
};

/** The drawing steps: GPU commands on columns 0..30, CPU pixels on column 31 between them, waits now and then */
function steps(): Step[] {
  const out: Step[] = [{ gpu: { x0: 0, y0: 0, x1: 30, y1: 31, colour: 4, line: false } }];
  for (let k = 0; k < 40; k++) {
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
        : 'pixel' in s
          ? `  draw_pixel(${s.pixel.join(', ')});`
          : '  gpu_wait();',
    ),
    '  gpu_wait();',
    '  return 0;',
    '}',
    '',
  ].join('\n');

/** The picture the list paints: the GPU's commands and the CPU's pixels in list order */
function pictureOf(list: Step[]): number[][] {
  const s = Array.from({ length: 32 }, () => new Array<number>(32).fill(0));
  for (const st of list) {
    if ('gpu' in st) for (const [x, y] of gpu2dPixels(st.gpu)) s[y][x] = st.gpu.colour;
    else if ('pixel' in st) s[st.pixel[1]][st.pixel[0]] = st.pixel[2];
  }
  return s;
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
  const pixels = list.reduce((n, s) => n + ('gpu' in s ? gpu2dPixels(s.gpu).length : 0), 0);
  notes.push(`gpu2dDraw: ${list.filter((s) => 'gpu' in s).length} GPU commands (${pixels} pixels) and ${list.filter((s) => 'pixel' in s).length} CPU pixels in ${m.cycles} cycles, the screen equal to the reference; ${Math.round((m.cycles / ms) * 1000)} cycles/s`);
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
