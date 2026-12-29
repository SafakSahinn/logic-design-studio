// v6 milestone M7: the samples "SERV from Verilog" and "PicoRV32 from Verilog". The RV32I console of the lockstep test
// (../hdlCore.ts rv32iHdlConsole: the template's ROM, RAM and MMIO) around a CPU core written in Verilog and turned
// into gate-library ICs, with a Verilog Entity part beside it holding that Verilog (the core's files, its licence
// notice, the bus adapter). The ICs are generated as "Expand to gates" on that part generates them and shipped
// (tests/v6-cpu/samples.ts, npm run gen:v6-samples; test:v6-samples checks they are current): the preset opens at once,
// without yosys, and "Expand to gates" on the part regenerates the same ids (replacing them when nobody edited them).
// The ICs are large (PicoRV32 14 MB), so they load when the preset opens (CircuitPreset.loadSubcircuits), not with
// the app; the top IC, which the console's instance is made from, comes with the app.
import type { CustomSubcircuit } from '../../../types/circuit';
import type { GateBuild } from '../../../gatesynth';
import { rv32iHdlConsole, type Rv32iHdlConsole, type Rv32iHdlCoreName } from '../hdlCore';
import { RV32I_GATE_DEMO_WORDS } from '../gateTemplate';
import servCore from './serv.core.json';
import picoCore from './pico.core.json';
import { SERV_SAMPLE_VERILOG } from './serv.verilog';
import { PICO_SAMPLE_VERILOG } from './pico.verilog';

export const RV32I_HDL_SAMPLE_PRESET_IDS: Record<Rv32iHdlCoreName, string> = { serv: 'rv32i_hdl_serv', pico: 'rv32i_hdl_pico' };

/** The shipped build without its definitions (core.json: the top IC, its constant and data ports, the stats) */
type ShippedCore = Omit<GateBuild, 'defs'>;
const CORES: Record<Rv32iHdlCoreName, { core: ShippedCore; verilog: string; label: string }> = {
  serv: { core: servCore as unknown as ShippedCore, verilog: SERV_SAMPLE_VERILOG, label: 'SERV (Verilog)' },
  pico: { core: picoCore as unknown as ShippedCore, verilog: PICO_SAMPLE_VERILOG, label: 'PicoRV32 (Verilog)' },
};

/**
 * The clock's own rate. Both run the console's clock loop near its gate-level limit; SERV takes about 56 cycles an
 * instruction, PicoRV32 about 5, on a tree five times larger
 */
export const RV32I_HDL_SAMPLE_CLOCK_HZ: Record<Rv32iHdlCoreName, number> = { serv: 5000, pico: 2000 };

/**
 * Every IC definition of the core's tree, the top one last. (Vite makes each file a chunk of its own, loaded on
 * demand; the glob is read only here, so the Node tests, which read the files themselves, can bundle this module)
 */
export async function loadHdlSampleIcs(core: Rv32iHdlCoreName): Promise<CustomSubcircuit[]> {
  const icFiles = import.meta.glob<CustomSubcircuit[]>('./*.ics.json', { import: 'default' });
  const load = icFiles[`./${core}.ics.json`];
  if (!load) throw new Error(`no shipped ICs for ${core}`);
  return load();
}

export interface Rv32iHdlSample extends Rv32iHdlConsole {
  loadSubcircuits: () => Promise<CustomSubcircuit[]>;
}

/** The sample's circuit: the looped demo program in the ROM, the clock at its own rate */
export function rv32iHdlSample(core: Rv32iHdlCoreName): Rv32iHdlSample {
  const { core: shipped, verilog, label } = CORES[core];
  const circuit = rv32iHdlConsole({ ...shipped, defs: [] }, RV32I_GATE_DEMO_WORDS, [], { clockHz: RV32I_HDL_SAMPLE_CLOCK_HZ[core], verilog: { text: verilog, label } });
  return { ...circuit, loadSubcircuits: () => loadHdlSampleIcs(core) };
}
