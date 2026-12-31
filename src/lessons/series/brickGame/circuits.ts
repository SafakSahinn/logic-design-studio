// Circuits of the "Brick game" series: the starter of lesson 1 (the parts of step 1 the student wires: the clock at its
// own 5 kHz, RESET, the CPU IC, the ROM and the RAM, configured and labelled, with no wires), and the programs of the
// game itself as words for a `program` check. The later lessons start from the step presets (rv32i_brick_n).
import { rv32iBrick } from '../../../presets/rv32i/brick';
import { BRICK_IMAGES } from '../../../presets/rv32i/brickImages';
import { MEM_PAGE_SIZE } from '../../../parts/shared/ram';
import type { CustomSubcircuit } from '../../../types/circuit';
import type { StarterCircuit } from '../../types';

export const SERIES_ID = 'brickGame';
export const SERIES_NAMESPACE = `lesson.${SERIES_ID}`;

/** Ids of the parts lesson 1's starter keeps from the step 1 preset */
export const BRICK1_STARTER_IDS = ['rv_clk', 'rv_reset', 'rv_cpu', 'rv_imem', 'rv_dmem'];

/** Lesson 1's sheet: the step 1 preset's clock, RESET, CPU, ROM and RAM, unwired, the ROM and RAM empty */
export function brick1Starter(): StarterCircuit {
  const t = rv32iBrick(1, []);
  const components = t.components
    .filter((c) => BRICK1_STARTER_IDS.includes(c.id))
    .map((c) => (c.type === 'rom' || c.type === 'ram' ? { ...c, state: { ...c.state, memPages: {}, loadedPages: undefined, programSymbols: undefined } } : c));
  return { components, wires: [] };
}

/** The ICs the device needs: the CPU IC and the unit ICs inside it */
export const brickIcs = (): CustomSubcircuit[] => rv32iBrick(1, []).subcircuits;

/** A step's C sample as compiled for its preset (brickImages.ts), as ROM and RAM words */
export function brickImageWords(step: number): { rom: number[]; ram: number[] } {
  const image = BRICK_IMAGES[step - 1];
  const words = (pages: Record<string, number[]>) => {
    const out: number[] = [];
    for (const [k, page] of Object.entries(pages)) page.forEach((w, i) => (out[Number(k) * MEM_PAGE_SIZE + i] = w));
    return Array.from(out, (w) => w ?? 0);
  };
  return { rom: words(image.rom), ram: words(image.ram) };
}
