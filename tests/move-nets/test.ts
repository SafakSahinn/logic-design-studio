// Moving a part never joins nets the user did not connect: a preset's parts are each moved by small steps, as a drag
// ends on the canvas (CircuitSimulator: translateWiresForMovedComponents, then repairWires), and the nets after the
// move are compared with those before. A net may grow only where a moved pin lands on a stationary pin or on the end
// of a stationary wire (a connection, as in Logisim-evolution); a pin landing on the middle of a wire, or a re-routed
// wire running over another net, joins nothing. A move no route keeps apart is refused (moveNetGuard.ts): the test
// checks that a refused move would have joined nets and that few are refused; small circuits check the cases by hand.
//
// Bundled and run by run.mjs (npm run test:move-nets). Not part of the app build.
// usage: npm run test:move-nets [-- <preset id>[,<preset id>...] <max step in grid cells, 1 by default; 2 or 3 sweep wider>]
import '../fast-diff/det';
import { createComponentInstance, updatePinPositions } from '../../src/utils/componentModel';
import { CIRCUIT_PRESETS } from '../../src/presets';
import { moveJoinsNets } from '../../src/utils/moveNetGuard';
import { getLogicalConnections, repairWires, snapTo10, translateWiresForMovedComponents } from '../../src/utils/wiringEngine';
import { installPresetSubcircuits } from '../../src/utils/subcircuitManager';
import type { CircuitComponentInstance as C, CircuitWire as W } from '../../src/types/circuit';

const [idsArg, stepArg] = process.argv.slice(2);
const presetIds = (idsArg ?? 'own_isa_cpu').split(',');
const maxStep = Number(stepArg ?? 1);

let checks = 0;
let failures = 0;
const fail = (what: string) => {
  failures++;
  if (failures <= 20) console.log(`FAIL ${what}`);
};

/** Each pin's net: the smallest pin id in it (a pin on no wire is its own net) */
function netsOf(comps: C[], wires: W[]): Map<string, string> {
  const parent = new Map<string, string>();
  const find = (k: string): string => {
    let r = k;
    while (parent.has(r) && parent.get(r) !== r) r = parent.get(r)!;
    return r;
  };
  for (const c of comps) for (const p of [...c.inputs, ...c.outputs]) parent.set(p.id, p.id);
  for (const w of getLogicalConnections(comps, wires)) {
    const a = find(w.fromPinId), b = find(w.toPinId);
    if (a !== b) parent.set(a < b ? b : a, a < b ? a : b);
  }
  const out = new Map<string, string>();
  for (const k of parent.keys()) out.set(k, find(k));
  return out;
}

const key = (x: number, y: number) => `${snapTo10(x)},${snapTo10(y)}`;

/** A drag's end as the canvas makes it: the moved parts' wires re-routed, and whether the move is refused */
function dragEnd(comps: C[], wires: W[], dx: number, dy: number, ids: string[]) {
  const deltas = new Map(ids.map((id) => [id, { dx, dy }]));
  const finalComps = comps.map((c) => (deltas.has(c.id) ? updatePinPositions({ ...c, x: c.x + dx, y: c.y + dy }) : c));
  const moved = repairWires(translateWiresForMovedComponents(wires, comps, deltas, new Set()), finalComps);
  return { comps: finalComps, wires: moved, refused: moveJoinsNets({ components: comps, wires }, { components: finalComps, wires: moved }, new Set(ids)) };
}
const same = (nets: Map<string, string>, a: string, b: string) => nets.get(a) === nets.get(b);
const expect = (what: string, ok: boolean, got?: unknown) => {
  checks++;
  if (!ok) fail(`${what}${got === undefined ? '' : ` (got ${JSON.stringify(got)})`}`);
};

// ---- small circuits: a NOT gate dragged onto another net's wire -------------------------------------------------------
{
  // s1 -> led1 on a straight wire at y 130; s2 -> NOT -> led2 at y 330; optionally a wire from led3 down across y 130
  const build = (crossing: boolean) => {
    const comps = [
      createComponentInstance('switch', 100, 100, 'S1', 's1'),
      createComponentInstance('led', 400, 100, 'L1', 'l1'),
      createComponentInstance('switch', 100, 300, 'S2', 's2'),
      createComponentInstance('not', 300, 300, 'G', 'g'),
      createComponentInstance('led', 500, 300, 'L2', 'l2'),
      ...(crossing ? [createComponentInstance('led', 300, 20, 'L3', 'l3')] : []),
    ].map((c) => updatePinPositions(c));
    const seg = (id: string, x0: number, y0: number, x1: number, y1: number): W => ({ id, fromCompId: '', fromPinId: `loc_${x0}_${y0}`, toCompId: '', toPinId: `loc_${x1}_${y1}`, startPoint: { x: x0, y: y0 }, endPoint: { x: x1, y: y1 }, value: 0 });
    const wires = [seg('a', 170, 130, 400, 130), seg('b', 170, 330, 300, 330), seg('c', 370, 330, 500, 330), ...(crossing ? [seg('d', 300, 50, 300, 200)] : [])];
    return { comps, wires: repairWires(wires, comps) };
  };
  const pin = (comps: C[], id: string, k = 0) => [...comps.find((c) => c.id === id)!.inputs, ...comps.find((c) => c.id === id)!.outputs][k].id;
  {
    const { comps, wires } = build(false);
    // Both NOT pins land inside the s1 -> led1 wire: they do not join it, and keep their own connections
    const r = dragEnd(comps, wires, 0, -200, ['g']);
    const nets = netsOf(r.comps, r.wires);
    expect('mid-wire: the move is kept', !r.refused);
    expect('mid-wire: the input stays on s2', same(nets, pin(r.comps, 'g', 0), pin(r.comps, 's2')));
    expect('mid-wire: the output stays on led2', same(nets, pin(r.comps, 'g', 1), pin(r.comps, 'l2')));
    expect('mid-wire: s1 -> led1 joins neither', same(nets, pin(r.comps, 's1'), pin(r.comps, 'l1')) && !same(nets, pin(r.comps, 's1'), pin(r.comps, 'g', 0)) && !same(nets, pin(r.comps, 's1'), pin(r.comps, 'g', 1)));
    // The input lands on s1's pin (a connection the user made), the output inside the wire (none)
    const t = dragEnd(comps, wires, -130, -200, ['g']);
    const tn = netsOf(t.comps, t.wires);
    expect('on a pin: the move is kept', !t.refused);
    expect('on a pin: the input joins s1', same(tn, pin(t.comps, 'g', 0), pin(t.comps, 's1')));
    expect('on a pin: the output stays apart', same(tn, pin(t.comps, 'g', 1), pin(t.comps, 'l2')) && !same(tn, pin(t.comps, 'g', 1), pin(t.comps, 's1')));
  }
  {
    // The input lands where two wires of other nets cross: no route leaves it without touching one, so the move is refused
    const { comps, wires } = build(true);
    const r = dragEnd(comps, wires, 0, -200, ['g']);
    expect('on a crossing: the move is refused', r.refused);
  }
}

for (const id of presetIds) {
  const preset = CIRCUIT_PRESETS.find((p) => p.id === id);
  if (!preset) throw new Error(`no preset ${id}`);
  installPresetSubcircuits(preset.subcircuits);
  // As the canvas loads a preset
  const comps = preset.components.map((c) => updatePinPositions({ ...c, x: snapTo10(c.x), y: snapTo10(c.y) }));
  const wires = repairWires(preset.wires, comps);
  const before = netsOf(comps, wires);
  // Where a moved pin may connect: a stationary part's pin or a wire's end
  const ends = new Set<string>();
  for (const w of wires) if (w.startPoint && w.endPoint) ends.add(key(w.startPoint.x, w.startPoint.y)).add(key(w.endPoint.x, w.endPoint.y));
  let moves = 0, landed = 0;
  const refused: string[] = [];
  let landedRefused = 0;
  const t0 = Date.now();
  for (const part of comps) {
    const pins = [...part.inputs, ...part.outputs];
    if (!pins.length) continue;
    const pinsAt = new Set<string>();
    for (const c of comps) if (c !== part) for (const p of [...c.inputs, ...c.outputs]) pinsAt.add(key(p.x, p.y));
    for (let sx = -maxStep; sx <= maxStep; sx++)
      for (let sy = -maxStep; sy <= maxStep; sy++) {
        if (!sx && !sy) continue;
        const dx = sx * 10, dy = sy * 10;
        if (part.x + dx < 10 || part.y + dy < 10) continue;
        moves++;
        const r = dragEnd(comps, wires, dx, dy, [part.id]);
        // A moved pin that lands on a pin or a wire's end connects there (as in Logisim-evolution): only counted
        if (pins.some((p) => pinsAt.has(key(p.x + dx, p.y + dy)) || ends.has(key(p.x + dx, p.y + dy)))) {
          landed++;
          if (r.refused) landedRefused++;
          continue;
        }
        checks++;
        const after = netsOf(r.comps, r.wires);
        // Nets joined by the move: an after-net holding pins of several before-nets
        const joined = new Map<string, Set<string>>();
        for (const [pin, net] of after) {
          if (!joined.has(net)) joined.set(net, new Set());
          joined.get(net)!.add(before.get(pin)!);
        }
        const short = [...joined.values()].find((nets) => nets.size > 1);
        // The canvas refuses a move that joins nets: then nothing is joined; a move it keeps must join none
        if (r.refused) refused.push(`${part.id} ${dx},${dy}${short ? '' : ' (joins none)'}`);
        else if (short) fail(`${id}: ${part.id} (${part.type}) moved by ${dx},${dy} joins nets ${[...short].slice(0, 4).join(' ')}`);
      }
  }
  // A refused move is one no route could keep apart (a pin on a crossing, between foreign pins): rare, and never one
  // that joins nothing
  checks++;
  if (refused.some((r) => r.endsWith('(joins none)'))) fail(`${id}: refused moves that join nothing: ${refused.filter((r) => r.endsWith('(joins none)')).join(', ')}`);
  if (refused.length > moves / 20) fail(`${id}: ${refused.length} of ${moves} moves refused`);
  console.log(`${id}: refused ${refused.length}: ${refused.join(', ')}`);
  console.log(`${id}: ${comps.length} parts, ${wires.length} wires, ${moves} moves (${landed} onto a pin or wire end, ${landedRefused} of them refused) in ${((Date.now() - t0) / 1000).toFixed(1)} s`);
}

console.log(`${checks} checks`);
console.log(failures ? `${failures} failures` : 'OK');
process.exitCode = failures ? 1 : 0;
