// The nets of the circuits gui.mjs saved after each drag (OUT_DIR), compared by pins with the example as the canvas
// loads it (a preset opened from the address is not autosaved before an edit): prints the nets each drag joined or split. Bundled and run by nets.mjs.
// Also reads the saves of tests/router-bench/gui.mjs: --preset=<id> --files=move0.json,move1.json,move2.json
//   node tests/move-nets/nets.mjs [OUT_DIR] [--preset=own_isa_cpu] [--files=splitter.json,constant.json]
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import '../fast-diff/det';
import { updatePinPositions } from '../../src/utils/componentModel';
import { CIRCUIT_PRESETS } from '../../src/presets';
import { getLogicalConnections, repairWires, snapTo10 } from '../../src/utils/wiringEngine';
import { installPresetSubcircuits } from '../../src/utils/subcircuitManager';
import type { CircuitComponentInstance as C, CircuitWire as W } from '../../src/types/circuit';

const args = process.argv.slice(2);
const opt = (name: string, dflt: string) => args.find((a) => a.startsWith(`--${name}=`))?.slice(name.length + 3) ?? dflt;
const dir = args.find((a) => !a.startsWith('--')) ?? process.env.OUT_DIR ?? join(tmpdir(), 'lds-move-nets-gui');
const load = (name: string) => JSON.parse(readFileSync(join(dir, name), 'utf8')) as { components: C[]; wires: W[] };
/** Each pin's net, named by its smallest pin id */
function nets({ components, wires }: { components: C[]; wires: W[] }): Map<string, string> {
  const parent = new Map<string, string>();
  const find = (k: string): string => (parent.get(k) === k || !parent.has(k) ? k : find(parent.get(k)!));
  for (const c of components) for (const p of [...c.inputs, ...c.outputs]) parent.set(p.id, p.id);
  for (const w of getLogicalConnections(components, wires)) {
    const a = find(w.fromPinId), b = find(w.toPinId);
    if (a !== b) parent.set(a < b ? b : a, a < b ? a : b);
  }
  return new Map([...parent.keys()].map((k) => [k, find(k)]));
}
let bad = 0;
const presetId = opt('preset', 'own_isa_cpu');
const preset = CIRCUIT_PRESETS.find((p) => p.id === presetId);
if (!preset) throw new Error(`no preset ${presetId}`);
installPresetSubcircuits(preset.subcircuits);
const comps = preset.components.map((c) => updatePinPositions({ ...c, x: snapTo10(c.x), y: snapTo10(c.y) }));
const start = nets({ components: comps, wires: repairWires(preset.wires, comps) });
for (const name of opt('files', 'splitter.json,constant.json').split(',')) {
  const after = nets(load(name));
  const joined = new Map<string, Set<string>>();
  for (const [pin, net] of after) {
    if (!joined.has(net)) joined.set(net, new Set());
    joined.get(net)!.add(start.get(pin)!);
  }
  const shorts = [...joined.values()].filter((s) => s.size > 1).map((s) => [...s].join('+'));
  // A net split apart: two pins together before, apart now
  const split = new Map<string, Set<string>>();
  for (const [pin, net] of start) {
    if (!split.has(net)) split.set(net, new Set());
    split.get(net)!.add(after.get(pin)!);
  }
  const opened = [...split.entries()].filter(([, s]) => s.size > 1).map(([n]) => n);
  console.log(`${name}: ${after.size} pins, joined ${shorts.length ? shorts.join(', ') : 'none'}, split ${opened.length ? opened.join(', ') : 'none'}`);
  if (shorts.length || opened.length) bad++;
}
console.log(bad ? 'nets: CHANGED' : 'nets: unchanged by the drags');
process.exitCode = bad ? 1 : 0;
