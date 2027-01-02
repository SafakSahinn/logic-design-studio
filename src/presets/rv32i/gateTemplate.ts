// The v3 gate-level presets (preview, docs/design/v3-gate-level-rv32i.md phases 2 and 3): the RV32I template with all
// eight unit ICs at gate level (gates/: the same ports as the RTL units, so the top level is the template's own), the
// game console with them (opening with Snake), the gate-level ALU on a bench of switches and hex digits, and a sheet
// with every IC of the gate library to open.
import type { CircuitComponentInstance, CircuitWire, CustomSubcircuit } from '../../types/circuit';
import { configureIo } from '../../utils/componentModel';
import { Sheet } from './sheet';
import { buildRv32iTemplate, type Rv32iTemplate, type Rv32iTemplateOptions } from './template';
import { RV32I_DEMO_WORDS } from './demo';
import { rv32iGame } from './game';
import { GATE_GAME_IMAGE } from './gateGameImage';
import { withProgramImage } from './programImage';
import { allGateIcs, gateRomp, mux2x32, mux4x32, RV32I_GATE_IC_IDS, rv32iGateUnits } from './gates';

export const RV32I_GATE_TEMPLATE_PRESET_ID = 'rv32i_gate_template';
export const RV32I_GATE_GAME_PRESET_ID = 'rv32i_gate_game';

/** The demo's EXIT store (sw zero, 16(s0)): the core halts */
const DEMO_EXIT = 0x00042823;
/** JAL x0 (a jump) by `offset` bytes */
const jump = (offset: number): number => {
  const i = offset & 0x1fffff;
  return ((((i >> 20) & 1) << 31) | (((i >> 1) & 0x3ff) << 21) | (((i >> 11) & 1) << 20) | (((i >> 12) & 0xff) << 12) | 0x6f) >>> 0;
};
/** The template's demo in a loop (its EXIT store becomes j _start), so the slow gate-level preview keeps running */
export const RV32I_GATE_DEMO_WORDS: readonly number[] = RV32I_DEMO_WORDS.map((w, i) => (w === DEMO_EXIT ? jump(-4 * i) : w));

/**
 * The gate-level presets' clock runs at this rate of its own (the toolbar's 1 Hz would show nothing for minutes):
 * Snake's 250-cycle steps make 8 a second. The page's clock loop keeps about 2 kHz at gate level within its frame
 * budget (gui-perf gateSnake at 2.5 kHz: 1.9 kHz, 2026-12-25); a higher rate only runs behind
 */
export const RV32I_GATE_CLOCK_HZ = 2000;

/** The unit ICs at gate level and the library they hold, and the top level's word multiplexers as gate ICs, as the template's options take them */
export const gateUnits = () => ({ units: { defs: rv32iGateUnits(), library: allGateIcs() }, glue: { mux2: mux2x32(), mux4: mux4x32() }, clockHz: RV32I_GATE_CLOCK_HZ });

/** The template's size and ROM data port options, which the gate-level templates take too */
export type Rv32iGateTemplateOptions = Pick<Rv32iTemplateOptions, 'romDataPort' | 'romKb'>;

/**
 * The RV32I template with every unit IC at gate level; with the ROM data port option its ROMP is the gate-level twin
 * (gates/romPort.ts)
 */
export function rv32iGateTemplate(program: readonly number[] = RV32I_GATE_DEMO_WORDS, data: readonly number[] = [], options: Rv32iGateTemplateOptions = {}): Rv32iTemplate {
  return buildRv32iTemplate(program, data, undefined, { ...gateUnits(), ...options, ...(options.romDataPort ? { romPortUnits: { romp: gateRomp() } } : {}) });
}

/**
 * The RV32I Game Console with every unit IC at gate level: its games load from the C / C++ program window as on the
 * console (the same top level and I/O), and run slower
 */
export function rv32iGateGame(program: readonly number[] = RV32I_DEMO_WORDS, data: readonly number[] = []): Rv32iTemplate {
  return rv32iGame(program, data, gateUnits());
}

/** The gate-level game console as its preset opens: Snake in the ROM (gateGameImage.ts) */
export const rv32iGateGamePreset = (): Rv32iTemplate => withProgramImage(rv32iGateGame(), GATE_GAME_IMAGE);

interface Preset {
  components: CircuitComponentInstance[];
  wires: CircuitWire[];
  subcircuits: CustomSubcircuit[];
}

/** The gate-level ALU with switches on A, B and ALUOP, its result Y on eight hex digits */
export function gateAluBench(): Preset {
  const { alu } = rv32iGateUnits();
  const s = new Sheet('galu');
  s.col(0);
  const a = s.add('switch', { label: 'A', id: 'a', width: 32, state: { inputValue: 0x12345678 } });
  const b = s.add('switch', { label: 'B', id: 'b', width: 32, state: { inputValue: 5 } });
  const op = s.add('switch', { label: 'ALUOP', id: 'op', width: 4 });
  s.col(1);
  const ic = s.ic(alu, 'ALU', 'alu');
  s.link([a, 'out'], ic.in('A'));
  s.link([b, 'out'], ic.in('B'));
  s.link([op, 'out'], ic.in('ALUOP'));
  s.col(2);
  const nibbles = s.slice(ic.out('Y'), 32, Array.from({ length: 8 }, (_, i) => [4 * i, 4 * i + 3] as const), 'Y digits');
  s.col(3);
  for (let i = 7; i >= 0; i--) {
    const d = s.add('hexDigit', { label: `Y[${4 * i + 3}:${4 * i}]`, id: `hex${i}`, configure: (c) => configureIo(c, { dp: false }) });
    s.link(nibbles[i], [d, 'in']);
  }
  s.finish();
  return { components: s.comps, wires: s.wires, subcircuits: allGateIcs() };
}

/** Every block of the gate library (the units aside) on one sheet, a column per kind, to open and look into */
export function gateLibraryCatalog(): Preset {
  const defs = allGateIcs();
  const units = new Set<string>(Object.values(RV32I_GATE_IC_IDS));
  const s = new Sheet('glib');
  const kinds = [...new Set(defs.map((d) => d.color))];
  defs.filter((d) => !units.has(d.id)).forEach((def) => {
    s.col(kinds.indexOf(def.color));
    s.ic(def, def.chipCode ?? def.name, def.id.replace(/^sub_/, ''));
  });
  s.finish();
  return { components: s.comps, wires: s.wires, subcircuits: defs };
}
