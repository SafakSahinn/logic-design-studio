// v6 milestone M6 (docs/design/v6-hdl-to-gates.md section 9): what the "Expand to gates" window does, without the
// window. A generation (src/hdlGates run.ts, the builder in place of its worker) stamps the origin of its ICs; a
// changed IC is found as edited and kept as a copy when asked; the top IC placed in place of the Verilog Entity part
// (and beside it, on the same inputs) simulates like the part's netlist on the canvas. Exits with code 1 on a failure.
import '../fast-diff/det';
import type { CircuitComponentInstance, CircuitWire, CustomSubcircuit } from '../../src/types/circuit';
import type { SignalValue } from '../../src/types/logic';
import { simulateCircuit } from '../../src/utils/circuitEngine';
import { createComponentInstance, setBitWidth, updatePinPositions } from '../../src/utils/componentModel';
import { peekSubcircuitDefinition, registerSubcircuit } from '../../src/utils/subcircuitManager';
import { buildInWorker } from '../../src/hdlGates/client';
import { synthesizeVerilog } from '../../src/hdl/verilog/synth';
import { storedToGates } from '../../src/gatesynth';
import { applyEditorCommand, synthKey } from '../../src/parts/verilogEntity/model';
import '../../src/parts';
import { contentHash, editedICs, generatedFrom, libraryUpdate, samePins, staleICs, unedited } from '../../src/hdlGates/origin';
import { placeGates } from '../../src/hdlGates/placement';
import { generateGates } from '../../src/hdlGates/run';
import { run } from '../v6-gates/bench';

type C = CircuitComponentInstance;
let failures = 0;
const fail = (what: string) => {
  failures++;
  console.log(`FAIL ${what}`);
};
const check = (ok: boolean, what: string) => (ok ? console.log(`ok   ${what}`) : fail(what));

// a counter with an asynchronous reset the logic also reads (a data port), a constant output (ONE) and a bus
const SOURCE = `
module ctr(input clk, input rst, input en, input ld, input [3:0] d, output reg [3:0] q, output z, output one, output [3:0] x);
  always @(posedge clk or posedge rst)
    if (rst) q <= 4'd0;
    else if (ld) q <= d;
    else if (en) q <= q + 4'd1;
  assign z = (q == 4'd0) & ~rst;
  assign one = 1'b1;
  assign x = d ^ 4'b1010;
endmodule
`;

const num = (pin: { value: SignalValue; bits?: SignalValue[]; width?: number }): number => {
  if ((pin.width ?? 1) === 1) return pin.value === 0 ? 0 : pin.value === 1 ? 1 : NaN;
  let v = 0;
  for (let i = 0; i < (pin.bits ?? []).length; i++) {
    if (pin.bits![i] === 1) v += 2 ** i;
    else if (pin.bits![i] !== 0) return NaN;
  }
  return v;
};

// ---- the generation and its origin ----
const sourceKey = 'part:hdl1';
const r = await generateGates({ language: 'verilog', source: SOURCE, settings: '', sourceKey }, run, storedToGates);
if (!r.ok) {
  console.log(JSON.stringify(r, null, 2));
  process.exit(1);
}
const own = r.defs.filter((d) => d.origin);
check(own.length === r.build.stats.ics && own.every((d) => d.origin!.contentHash === contentHash(d) && d.origin!.source === sourceKey && d.origin!.top === 'ctr'), `origin stamped on ${own.length} ICs`);
check(Object.keys(r.build.dataPorts).length > 0 && !!r.build.onePort, `needs a data port (${JSON.stringify(r.build.dataPorts)}) and ONE (${r.build.onePort})`);
r.defs.forEach(registerSubcircuit);
const lib = new Map(r.defs.map((d) => [d.id, d]));
const lookup = (id: string) => lib.get(id);

// the same run again: same ids, nothing edited
const again = await generateGates({ language: 'verilog', source: SOURCE, settings: '', sourceKey }, run, storedToGates);
check(again.ok && again.defs.map((d) => d.id).join() === r.defs.map((d) => d.id).join(), 'a second run has the same IC ids');
check(again.ok && editedICs(again.defs, again.base, sourceKey, lookup).length === 0, 'unchanged ICs are not edited');
// another source: other ids
const other = await generateGates({ language: 'verilog', source: SOURCE, settings: '', sourceKey: 'file:ctr.v' }, run, storedToGates);
check(other.ok && other.base !== r.base, 'another source gets other ids');

// an IC moved by hand is edited; keepCopies keeps it under a new id without origin
const top = r.defs.find((d) => d.id === r.base)!;
const moved: CustomSubcircuit = { ...top, components: top.components.map((c, i) => (i === 0 ? { ...c, x: c.x + 10 } : c)) };
lib.set(moved.id, moved);
check(!unedited(moved, sourceKey), 'a moved part makes the IC edited');
const edited = editedICs(r.defs, r.base, sourceKey, lookup);
check(edited.length === 1 && edited[0].id === top.id, 'editedICs lists it');
const copies = libraryUpdate(r.defs, r.base, edited, 'keepCopies', lookup, (n) => `${n} (edited)`);
const copy = copies.find((d) => d.id === `${top.id}_edited`);
check(!!copy && !copy.origin && copy.name === `${top.name} (edited)` && copies.length === r.defs.filter((d) => d.origin || !lookup(d.id)).length + 1, 'keepCopies adds a renamed copy');
check(libraryUpdate(r.defs, r.base, edited, 'overwrite', lookup, (n) => n).every((d) => !d.id.endsWith('_edited')), 'overwrite adds no copy');
lib.set(top.id, top);

// regeneration that only updates the library (placement "library"): offered when this source made ICs before, and
// allowed while the top IC keeps its pins
check(generatedFrom(sourceKey, [...lib.values()]) && !generatedFrom('part:other', [...lib.values()]), 'generatedFrom finds the source\'s earlier ICs');
const againTop = again.ok ? again.defs.find((d) => d.id === again.base) : undefined;
check(!!againTop && samePins(top, againTop), 'the same text keeps the top IC\'s pins');
const wider = await generateGates({ language: 'verilog', source: SOURCE.replace('output [3:0] x);', 'output [3:0] x, output y);\n  assign y = en;'), settings: '', sourceKey }, run, storedToGates);
const widerTop = wider.ok ? wider.defs.find((d) => d.id === wider.base) : undefined;
check(!!widerTop && widerTop.id === top.id && !samePins(top, widerTop), 'a new port changes the pins (the library cannot be updated alone)');

// the ICs an earlier run left behind (staleICs): made by this source, not saved again, unedited and used nowhere
const leftover = (id: string, holds?: string, source = sourceKey): CustomSubcircuit => {
  const d: CustomSubcircuit = { ...top, id, components: holds ? [...top.components, { ...top.components[0], id: `${id}_ic`, type: 'subcircuit', state: { subcircuitId: holds } }] : top.components };
  return { ...d, origin: { ...top.origin!, source, contentHash: contentHash(d) } };
};
const oldA = leftover('gs_old_a');
const oldB = leftover('gs_old_b');
const oldHeld = leftover('gs_old_held');
const oldHolder = leftover('gs_old_holder', 'gs_old_held');
const keeper: CustomSubcircuit = { ...leftover('gs_mine', 'gs_old_b'), origin: undefined };
const oldEdited = { ...leftover('gs_old_edited'), name: 'renamed by hand' };
const foreign = leftover('gs_foreign', undefined, 'part:other');
const library = [...r.defs, oldA, oldB, oldHeld, oldHolder, keeper, oldEdited, foreign];
const gone = staleICs(r.defs, sourceKey, library, new Set(['gs_old_a'])).sort();
check(gone.join() === 'gs_old_held,gs_old_holder', `staleICs drops the unused left-overs only (${gone.join()})`);
check(staleICs(r.defs, sourceKey, [...r.defs], new Set()).length === 0, 'staleICs keeps the ICs just saved');

// ---- the canvas: switches -> Verilog Entity part ----
const plain = await synthesizeVerilog(run, SOURCE, {});
if (!plain.ok) throw new Error('plain synthesis failed');
let part = createComponentInstance('verilogEntity', 300, 40, 'ctr', 'hdl1');
const step1 = applyEditorCommand(part, JSON.stringify({ op: 'text', text: SOURCE }));
if (step1) part = step1.comp;
const step2 = applyEditorCommand(part, JSON.stringify({ op: 'synth', key: synthKey(SOURCE, ''), netlist: plain.netlist, diagnostics: [] }));
if (!step2) throw new Error('the part took no netlist');
part = updatePinPositions(step2.comp);
const comps: C[] = [];
const wires: CircuitWire[] = [];
part.inputs.forEach((p, i) => {
  let sw = createComponentInstance('switch', 40, 40 + 60 * i, p.name ?? '', `sw_${p.name}`);
  if ((p.width ?? 1) > 1) sw = setBitWidth(sw, p.width!);
  sw = updatePinPositions(sw);
  comps.push(sw);
  wires.push({ id: `w_${p.name}`, fromCompId: sw.id, fromPinId: sw.outputs[0].id, toCompId: part.id, toPinId: p.id, value: 0 });
});
comps.push(part);

/** Runs `steps` on a circuit: each sets switches, settles, then (clk) raises and lowers the clock; outputs of `readId` */
function drive(start: { components: C[]; wires: CircuitWire[] }, readIds: string[]): string[] {
  let state = simulateCircuit(start.components, start.wires);
  const out: string[] = [];
  const set = (values: Record<string, number>) => {
    const next = state.components.map((c) => {
      const name = c.id.startsWith('sw_') ? c.id.slice(3) : undefined;
      if (name === undefined || values[name] === undefined) return c;
      const v = values[name] >>> 0;
      return { ...c, state: { ...c.state, inputValue: v, on: v !== 0 } };
    });
    state = simulateCircuit(next, state.wires);
  };
  const read = () =>
    out.push(
      readIds
        .map((id) => {
          const c = state.components.find((x) => x.id === id)!;
          return c.outputs.map((p) => `${p.name}=${num(p)}`).join(' ');
        })
        .join(' | '),
    );
  let seed = 7;
  const rnd = () => ((seed = (seed * 1103515245 + 12345) >>> 0) >>> 16);
  set({ rst: 1, clk: 0 });
  set({ rst: 0 });
  for (let i = 0; i < 80; i++) {
    set({ en: rnd() & 1, ld: rnd() % 5 === 0 ? 1 : 0, d: rnd() & 15, rst: rnd() % 23 === 0 ? 1 : 0 });
    read();
    set({ clk: 1 });
    set({ clk: 0 });
    read();
  }
  return out;
}

const reference = drive({ components: comps, wires }, [part.id]);
check(reference.every((l) => !l.includes('NaN')), 'the part simulates without x');

// replace: the IC takes the part's place and wires
const replaced = placeGates({ components: comps, wires, top, onePort: r.build.onePort, zeroPort: r.build.zeroPort, dataPorts: r.build.dataPorts, mode: 'replace', partId: part.id });
check(!replaced.components.some((c) => c.id === part.id), 'replace removes the part');
const ic = replaced.components.find((c) => c.id === replaced.icId)!;
const gates = drive(replaced, [ic.id]);
const sameOutputs = gates.map((l) => l.split(' ').sort().join(' ')).join('\n') === reference.map((l) => l.split(' ').sort().join(' ')).join('\n');
check(sameOutputs, 'replace: the IC runs like the part');
if (!sameOutputs) for (let i = 0; i < 6; i++) console.log(`  part ${reference[i]}\n  ic   ${gates[i]}`);

// beside: both run on the same switches
const beside = placeGates({ components: comps, wires, top, onePort: r.build.onePort, zeroPort: r.build.zeroPort, dataPorts: r.build.dataPorts, mode: 'beside', partId: part.id });
check(beside.components.some((c) => c.id === part.id), 'beside keeps the part');
const both = drive(beside, [part.id, beside.icId]);
const agree = both.every((l) => {
  const [a, b] = l.split(' | ');
  return a.split(' ').sort().join(' ') === b.split(' ').sort().join(' ');
});
check(agree, 'beside: the IC and the part agree on every step');
if (!agree) for (let i = 0; i < 6; i++) console.log(`  ${both[i]}`);

// ---- a tree of ICs: every IC of the generation (not the shared MUX2 cell) is stamped ----
const tree = await generateGates({ language: 'verilog', source: 'module mul(input [11:0] a, input [11:0] b, output [23:0] p); assign p = a * b; endmodule', settings: '', sourceKey: 'file:mul.v' }, run, storedToGates);
if (tree.ok) {
  const stamped = tree.defs.filter((d) => d.origin);
  check(tree.build.stats.ics > 1 && stamped.length === tree.build.stats.ics && stamped.every((d) => d.id.startsWith(tree.base)), `tree: ${stamped.length} of ${tree.build.stats.ics} ICs stamped, ${tree.build.stats.levels} levels`);
  check(tree.defs.filter((d) => !d.origin).every((d) => !d.id.startsWith(tree.base)), 'tree: shared cells are not stamped');
} else fail('tree: generation failed');

// ---- the client's build on the page (Node has no Worker: its fallback path) leaves no IC in the library ----
const onPage = await generateGates({ language: 'verilog', source: 'module mul2(input [11:0] a, input [11:0] b, output [23:0] p); assign p = a * b; endmodule', settings: '', sourceKey: 'file:mul2.v' }, run, (stored, options) => buildInWorker(stored, options));
check(onPage.ok && onPage.build.stats.ics > 1 && editedICs(onPage.defs, onPage.base, 'file:mul2.v', peekSubcircuitDefinition).length === 0 && onPage.defs.every((d) => !d.id.startsWith(onPage.base) || !peekSubcircuitDefinition(d.id)), 'a build on the page leaves its ICs out of the library');

console.log(failures ? `${failures} failures` : 'all passed');
process.exitCode = failures ? 1 : 0;
