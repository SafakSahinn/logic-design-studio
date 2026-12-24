// The v3 gate-level game console (src/presets/rv32i/gateTemplate.ts rv32iGateGame: every unit IC at gate level):
//   gateGameImage   src/presets/rv32i/gateGameImage.ts is the Snake sample compiled now (GATE_GAME_IMAGE_UPDATE=1
//                   writes it) and the preset opens with it in its ROM
//   gateSnake       Snake on the gate-level console and on the RTL console side by side, with the same scripted input:
//                   the screen, the PC, OUT and the buzzer equal after every step, the game on screen and moving
import { readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { CIRCUIT_PRESETS } from '../../src/utils/circuitEngine';
import { rv32iImageFromElf } from '../../src/rv32iProgram/load';
import { rv32iSample } from '../../src/rv32iProgram/samples';
import { rv32iGame } from '../../src/presets/rv32i/game';
import { RV32I_GATE_GAME_PRESET_ID, rv32iGateGame } from '../../src/presets/rv32i/gateTemplate';
import { withProgramImage } from '../../src/presets/rv32i/programImage';
import { GATE_GAME_IMAGE } from '../../src/presets/rv32i/gateGameImage';
import type { PeriphImage } from '../../src/presets/rv32i/periphImages';
import { RV32I_GATE_IC_IDS } from '../../src/presets/rv32i/gates';
import type { BrickContext } from './brick';
import { Machine, cellsOf, compile, outputOf, screenText } from './harness';

const LIME = 10;
const RED = 9;
const GRAY = 8;

/** The Snake sample compiled now, as the program window loads it */
async function snakeImage(root: string): Promise<PeriphImage | null> {
  const loaded = rv32iImageFromElf(await compile(root, rv32iSample('snake')!.files));
  return loaded.ok ? { rom: loaded.image.rom, ram: loaded.image.ram, symbols: loaded.image.symbols ?? [] } : null;
}

export async function gateGameImage({ root, check, notes }: BrickContext): Promise<void> {
  const image = await snakeImage(root);
  check(!!image, 'gateGameImage: the Snake sample does not load');
  if (!image) return;
  const file = join(root, 'src/presets/rv32i/gateGameImage.ts');
  const source = readFileSync(file, 'utf8').replace(/\r\n/g, '\n');
  const head = source.slice(0, source.indexOf('export const GATE_GAME_IMAGE'));
  const fresh = `${head}export const GATE_GAME_IMAGE: PeriphImage | undefined = ${JSON.stringify(image)};\n`;
  if (process.env.GATE_GAME_IMAGE_UPDATE) {
    writeFileSync(file, fresh);
    notes.push('gateGameImage: file written');
    return;
  }
  check(source === fresh, 'gateGameImage: src/presets/rv32i/gateGameImage.ts is not the Snake sample compiled now (run with GATE_GAME_IMAGE_UPDATE=1)');
  const p = CIRCUIT_PRESETS.find((x) => x.id === RV32I_GATE_GAME_PRESET_ID);
  check(!!p && p.category === 'gate_level' && !!p.name && p.name !== RV32I_GATE_GAME_PRESET_ID, 'gateGameImage: the preset is missing or has no name');
  if (!p) return;
  const rom = (cs: readonly { id: string; state: { memPages?: unknown } }[]) => cs.find((c) => c.id === 'rv_imem')?.state.memPages;
  check(JSON.stringify(rom(p.components)) === JSON.stringify(image.rom), 'gateGameImage: the preset does not hold Snake');
  const ids = new Set(p.components.filter((c) => c.type === 'subcircuit').map((c) => c.state.subcircuitId));
  const missing = Object.entries(RV32I_GATE_IC_IDS).filter(([, id]) => !ids.has(id)).map(([u]) => u);
  check(!missing.length, `gateGameImage: the preset has no gate-level ${missing.join(', ')}`);
}

export async function gateSnake({ root, check, notes, timed }: BrickContext): Promise<void> {
  const image = await snakeImage(root);
  check(!!image, 'gateSnake: the Snake sample does not load');
  if (!image) return;
  const gate = new Machine(withProgramImage(rv32iGateGame(), image), null);
  const rtl = new Machine(withProgramImage(rv32iGame(), image), null);
  const state = (m: Machine) => JSON.stringify({ pc: outputOf(m.part('rv_pcu')), out: m.out(), tone: outputOf(m.part('rv_tone')), screen: m.screen() });
  // [cycle, input]: start, then turn the snake down and back right with the buttons, then left with the joystick
  const script: [number, (m: Machine) => void][] = [
    [3000, (m) => m.button('rv_btn_down', true)],
    [3300, (m) => m.button('rv_btn_down', false)],
    [4500, (m) => m.button('rv_btn_right', true)],
    [4800, (m) => m.button('rv_btn_right', false)],
    [6000, (m) => m.joystick(-1, 0)],
    [6300, (m) => m.joystick(0, 0)],
  ];
  const END = 8000;
  const STEP = 50;
  let differ = -1;
  let gateMs = 0;
  let heads = new Set<string>();
  for (let c = 0; c < END && differ < 0; c += STEP) {
    for (const [at, act] of script) if (at === c) [gate, rtl].forEach(act);
    const t0 = process.hrtime.bigint();
    timed(gate, () => gate.run(STEP));
    gateMs += Number(process.hrtime.bigint() - t0) / 1e6;
    rtl.run(STEP);
    if (state(gate) !== state(rtl)) differ = c + STEP;
    const h = cellsOf(gate.screen(), LIME)[0];
    if (h) heads = heads.add(h.join(','));
  }
  check(differ < 0, `gateSnake: the gate-level console differs from the RTL console after cycle ${differ}:\n${screenText(gate.screen())}\n--- rtl\n${screenText(rtl.screen())}`);
  const s = gate.screen();
  check(cellsOf(s, GRAY).length === 124 && cellsOf(s, RED).length === 1, `gateSnake: no walls and food on the screen:\n${screenText(s)}`);
  check(heads.size >= 10, `gateSnake: the head was in ${heads.size} places only`);
  check(gate.engineRuns === 0, `gateSnake: ${gate.engineRuns} runs on the engine`);
  notes.push(`gate-level Snake equal to the RTL console over ${END} cycles, head in ${heads.size} places, ${Math.round((END / gateMs) * 1000)} cycles/s with the reads`);
}
