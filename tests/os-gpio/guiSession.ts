// The saved sessions of gui.mjs, printed as JSON on stdout (not part of the app build):
//   legacy  an OS machine as main b267a9e saved it (no pins)
//   worker  the preset "OS machine: LEDs, switches and a button" with a clock beside it (not wired), fast mode
//   osPart  an OS machine, pins open, for gui.mjs to put beside the Brick Game device (rv32i_brick_6) as the app opened it
import '../fast-diff/det';
import { createComponentInstance, updatePinPositions } from '../../src/utils/componentModel';
import { CIRCUIT_PRESETS } from '../../src/presets';
import { createPart } from '../../src/parts';
import type { CircuitComponentInstance } from '../../src/types/circuit';

const preset = (id: string) => {
  const p = CIRCUIT_PRESETS.find((x) => x.id === id);
  if (!p) throw new Error(`no preset ${id}`);
  return p;
};
const session = (components: CircuitComponentInstance[], wires: unknown[], clockHz: number) => ({
  components,
  wires,
  annotations: [],
  sheets: [{ id: 'sheet_q', name: 'Q', components, wires, annotations: [] }],
  activeSheetId: 'sheet_q',
  simulation: { timing: 'fast' },
  clockHz,
});

const old = createPart(createComponentInstance('osMachine' as never, 200, 120, undefined, 'q_old'));
const legacy = { ...old, inputs: [], outputs: [], state: { ...old.state, part: { profile: 'T', romBytes: 65536, ramBytes: 65536, timebaseHz: 0, mode: 'bare', bootargs: 'console=ttyS0' } } };

const gpio = preset('os_machine_gpio');
const clock = updatePinPositions(createComponentInstance('clock', 40, -160, undefined, 'q_clk'));

const os = createPart(updatePinPositions(createComponentInstance('osMachine' as never, 0, 0, undefined, 'q_os')));

process.stdout.write(
  JSON.stringify({
    legacy: session([legacy], [], 1),
    worker: session([...gpio.components, clock], gpio.wires, 1000),
    osPart: os,
  })
);
