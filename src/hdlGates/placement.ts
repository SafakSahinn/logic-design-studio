// v6 M6: puts a generated top IC on a sheet (docs/design/v6-hdl-to-gates.md section 9). Pure: the canvas commits
// the result (tests/v6-ui run it in Node).
//
// The top IC gets what hdlToGates says the outer circuit must drive: a constant 1 on its ONE port, a 0 on ZERO, and
// each data port wired to the same net as its design port (a pin-to-pin wire between the two IC pins: nets are made
// of pin ids, so it joins them whatever drives the design port).
//   replace: the IC takes the HDL part's place; every wire on a part pin moves to the IC pin of the same name and
//            direction (a pin the IC does not have loses its wires)
//   beside:  the IC goes beside the HDL part and each of its inputs is wired to the part's input of the same name, so
//            both run on the same signals and can be compared live
//   free:    the IC alone at `at` (File -> Import HDL as gates)
//   library: nothing is placed: the regenerated ICs only replace the library's, which the circuit's instances show
//            (offered when the library holds ICs from this source; the canvas handles it, placeGates never sees it)
import type { CircuitComponentInstance, CircuitPin, CircuitWire, CustomSubcircuit } from '../types/circuit';
import { createComponentInstance, getComponentSize, updatePinPositions } from '../utils/componentModel';
import { createSubcircuitInstance } from '../utils/subcircuitManager';

export type GatesPlacementMode = 'replace' | 'beside' | 'free' | 'library';

export interface GatesPlacementInput {
  components: readonly CircuitComponentInstance[];
  wires: readonly CircuitWire[];
  top: CustomSubcircuit;
  onePort?: string;
  zeroPort?: string;
  dataPorts: Record<string, string>;
  mode: GatesPlacementMode;
  /** The HDL part (replace, beside) */
  partId?: string;
  /** Top-left of the IC (free, beside); replace uses the part's place */
  at?: { x: number; y: number };
}

export interface GatesPlacement {
  components: CircuitComponentInstance[];
  wires: CircuitWire[];
  /** The top IC instance */
  icId: string;
}

let wireCounter = 0;
const wireId = () => `w_gates_${Date.now()}_${++wireCounter}`;

const pinWire = (a: CircuitComponentInstance, ap: CircuitPin, b: CircuitComponentInstance, bp: CircuitPin): CircuitWire => ({
  id: wireId(),
  fromCompId: a.id,
  fromPinId: ap.id,
  toCompId: b.id,
  toPinId: bp.id,
  value: 0,
});

/** The space the IC and its constants need left of it (constants sit this far left of their pins) */
export const CONSTANT_GAP = 60;

/** Where `beside` puts the IC: right of the part, with room for the constants */
export function besidePoint(part: CircuitComponentInstance): { x: number; y: number } {
  return { x: Math.ceil((part.x + getComponentSize(part).width + 80 + CONSTANT_GAP) / 10) * 10, y: part.y };
}

/** The top IC instance as it would be placed at (x, y), for a free-spot search */
export const probeInstance = (top: CustomSubcircuit, x = 0, y = 0): CircuitComponentInstance => updatePinPositions(createSubcircuitInstance(top, x, y));

export function placeGates(input: GatesPlacementInput): GatesPlacement {
  const part = input.partId ? input.components.find((c) => c.id === input.partId) : undefined;
  if (input.mode !== 'free' && !part) throw new Error(`placeGates: no part ${input.partId}`);
  const at = input.mode === 'replace' ? { x: part!.x, y: part!.y } : input.mode === 'beside' ? (input.at ?? besidePoint(part!)) : (input.at ?? { x: 100, y: 100 });
  const ic = { ...probeInstance(input.top, at.x, at.y), label: input.top.name };
  const icPin = (name: string, type: 'input' | 'output') => (type === 'input' ? ic.inputs : ic.outputs).find((p) => p.name === name);

  let components = input.components.filter((c) => !(input.mode === 'replace' && c.id === part!.id));
  let wires: CircuitWire[] = [];
  if (input.mode === 'replace') {
    // the part's pins by id -> the IC's pin of the same name and direction
    const map = new Map<string, CircuitPin | undefined>();
    for (const p of part!.inputs) map.set(p.id, icPin(p.name ?? '', 'input'));
    for (const p of part!.outputs) map.set(p.id, icPin(p.name ?? '', 'output'));
    for (const w of input.wires) {
      const from = w.fromCompId === part!.id ? map.get(w.fromPinId) : null;
      const to = w.toCompId === part!.id ? map.get(w.toPinId) : null;
      if (from === undefined || to === undefined) continue; // a pin the IC does not have
      if (from === null && to === null) {
        wires.push(w);
        continue;
      }
      const { waypoints: _w, elbowX: _x, elbowY: _y, jointOffset: _j, ...rest } = w;
      wires.push({
        ...rest,
        ...(from ? { fromCompId: ic.id, fromPinId: from.id } : {}),
        ...(to ? { toCompId: ic.id, toPinId: to.id } : {}),
      });
    }
  } else {
    wires = [...input.wires];
    if (part) {
      for (const p of part.inputs) {
        const q = icPin(p.name ?? '', 'input');
        if (q) wires.push(pinWire(part, p, ic, q));
      }
    }
  }

  // the constants, each left of its pin
  const extra: CircuitComponentInstance[] = [];
  const constant = (port: string | undefined, value: 0 | 1) => {
    const pin = port ? icPin(port, 'input') : undefined;
    if (!pin) return;
    let c = updatePinPositions(createComponentInstance('constant', 0, 0, String(value), `const_gates_${Date.now()}_${++wireCounter}`));
    c = { ...c, state: { ...c.state, constValue: value } };
    const out = c.outputs[0];
    c = updatePinPositions({ ...c, x: c.x + pin.x - CONSTANT_GAP - out.x, y: c.y + pin.y - out.y });
    extra.push(c);
    wires.push(pinWire(c, c.outputs[0], ic, pin));
  };
  constant(input.onePort, 1);
  constant(input.zeroPort, 0);
  for (const [port, design] of Object.entries(input.dataPorts)) {
    const a = icPin(design, 'input');
    const b = icPin(port, 'input');
    if (a && b) wires.push(pinWire(ic, a, ic, b));
  }
  components = [...components, ic, ...extra];
  return { components, wires, icId: ic.id };
}
