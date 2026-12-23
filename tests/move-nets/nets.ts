// The nets of the circuits gui.mjs saved (OUT_DIR/start.json and the one after each drag), compared by pins: prints the
// nets each drag joined or split. Bundled and run by nets.mjs.
//   node tests/move-nets/nets.mjs [OUT_DIR]
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { getLogicalConnections } from '../../src/utils/wiringEngine';
import type { CircuitComponentInstance as C, CircuitWire as W } from '../../src/types/circuit';

const dir = process.argv[2] ?? process.env.OUT_DIR ?? join(tmpdir(), 'lds-move-nets-gui');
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
const start = nets(load('start.json'));
for (const name of ['splitter.json', 'constant.json']) {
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
