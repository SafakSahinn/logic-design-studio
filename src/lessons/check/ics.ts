// Lesson ICs (design sections 4.3 and 4.5): the student's own IC that an `icDefined` check names, found by its ports
// (binder rules with port names instead of labels, no IC name needed), and the harness an IC is tested in: a hidden
// circuit with one instance of it, an input switch per input port and an output LED per output port.
import type { CircuitComponentInstance, CircuitWire, CustomSubcircuit } from '../../types/circuit';
import { createComponentInstance, setBitWidth, updatePinPositions } from '../../utils/componentModel';
import { CIRCUIT_PRESETS } from '../../presets';
import { createSubcircuitInstance, subcircuitPortWidth } from '../../utils/subcircuitManager';
import type { IcSpec, Lesson, RoleSpec } from '../types';
import { bindRoles, type Binding, type Candidate } from './binder';
import { icIdOf, isReferenceIc, libraryOf, type LessonWorkspace } from './workspace';

/** A lesson IC by id: the lesson's `ics`, else the `icDefined` check of any step (icUsed and `on: ic` name it) */
export function icSpecOf(lesson: Lesson, id: string): IcSpec | undefined {
  const own = lesson.ics?.find((s) => s.id === id);
  if (own) return own;
  for (const s of lesson.steps) for (const c of s.checks) if (c.kind === 'icDefined' && c.id === id) return c;
  return undefined;
}

let shipped: Set<string> | undefined;
/** ICs that are not the student's: the starter ICs and the ones the presets bring */
function notOwn(def: CustomSubcircuit): boolean {
  if (def.id.startsWith('sub_builtin_')) return true;
  shipped ??= new Set(CIRCUIT_PRESETS.flatMap((p) => (p.subcircuits ?? []).map((d) => d.id)));
  return shipped.has(def.id);
}

/** An IC's ports as binder candidates */
export function portCandidates(def: CustomSubcircuit): Candidate[] {
  return def.ports.map((p) => ({
    key: p.id,
    dir: p.type === 'input' ? 'in' : 'out',
    width: subcircuitPortWidth(def, p),
    label: p.name,
    name: p.name,
    bits: [],
    compIds: [p.id],
  }));
}

export interface IcMatch {
  def: CustomSubcircuit;
  /** Roles to ports (port ids as compIds); open sets are decided in the harness */
  binding: Binding;
}

export interface IcSearch {
  match?: IcMatch;
  /** No match: the own IC that came closest (most roles bound), for the message */
  closest?: { def: CustomSubcircuit; missing: string[] };
  /** Own ICs in the library at all */
  ownCount: number;
}

/** Does the IC have exactly these ports, by the binder? */
function fit(def: CustomSubcircuit, ports: readonly RoleSpec[]): { binding: Binding; missing: string[] } {
  const binding = bindRoles(ports, portCandidates(def));
  const missing = ports.filter((r) => !binding.bound.has(r.role) && !binding.open.some((o) => o.roles.includes(r.role))).map((r) => r.role);
  const ins = def.ports.filter((p) => p.type === 'input').length;
  const outs = def.ports.length - ins;
  const wantIns = ports.filter((r) => r.dir !== 'out').length;
  if (ins !== wantIns || outs !== ports.length - wantIns) {
    // extra ports: still "close", but no match
    return { binding, missing: missing.length ? missing : ['*'] };
  }
  return { binding, missing };
}

/**
 * The IC an `icDefined` spec names: the own ICs whose ports fit; of several, the one with most instances on the
 * canvas, then the newest
 */
export function findIc(ws: LessonWorkspace, spec: IcSpec): IcSearch {
  const own = libraryOf(ws).filter((d) => !notOwn(d) && (spec.reference || !isReferenceIc(d.id)));
  const uses = new Map<string, number>();
  for (const c of ws.components) {
    const id = icIdOf(c);
    if (id) uses.set(id, (uses.get(id) ?? 0) + 1);
  }
  const fits: IcMatch[] = [];
  let closest: IcSearch['closest'];
  let closestBound = -1;
  for (const def of own) {
    if (!Array.isArray(def.ports)) continue;
    const f = fit(def, spec.ports);
    if (f.missing.length === 0) fits.push({ def, binding: f.binding });
    else if (f.binding.bound.size > closestBound) {
      closestBound = f.binding.bound.size;
      closest = { def, missing: f.missing.filter((m) => m !== '*') };
    }
  }
  fits.sort((a, b) => (uses.get(b.def.id) ?? 0) - (uses.get(a.def.id) ?? 0) || (b.def.createdAt ?? 0) - (a.def.createdAt ?? 0));
  return { match: fits[0], closest: closestBound > 0 ? closest : undefined, ownCount: own.length };
}

/**
 * The harness: an instance of the IC at the middle, a switch on each input port and an LED on each output port,
 * joined by pin-to-pin wires. Each part is labelled with the role its port was bound to (an open port's part gets no
 * label: the harness binder settles it as the canvas binder would). Never shown.
 */
export function buildHarness(def: CustomSubcircuit, match: IcMatch): { components: CircuitComponentInstance[]; wires: CircuitWire[] } {
  const roleOfPort = new Map([...match.binding.bound.values()].map((b) => [b.candidate.key, b.role]));
  const inst = updatePinPositions(createSubcircuitInstance(def, 300, 40, def.name));
  const components: CircuitComponentInstance[] = [inst];
  const wires: CircuitWire[] = [];
  def.ports.forEach((port, i) => {
    const pinId = `${inst.id}_${port.id}`;
    const pin = [...inst.inputs, ...inst.outputs].find((p) => p.id === pinId);
    if (!pin) return;
    const w = subcircuitPortWidth(def, port);
    const input = port.type === 'input';
    const id = `harness_${i}`;
    let c = createComponentInstance(input ? 'switch' : 'led', input ? 40 : 600, 40 + 100 * i, roleOfPort.get(port.id) ?? '', id);
    if (w > 1) c = setBitWidth(c, w);
    c = updatePinPositions({ ...c, label: roleOfPort.get(port.id) ?? '' });
    components.push(c);
    const own = input ? c.outputs[0] : c.inputs[0];
    wires.push(
      input
        ? { id: `harness_w${i}`, fromCompId: id, fromPinId: own.id, toCompId: inst.id, toPinId: pin.id, value: 0 }
        : { id: `harness_w${i}`, fromCompId: inst.id, fromPinId: pin.id, toCompId: id, toPinId: own.id, value: 0 },
    );
  });
  return { components, wires };
}

/** The IC spec's roles for the harness: bound ones by their role name only (the harness labels its parts with it) */
export function harnessRoles(spec: IcSpec): RoleSpec[] {
  return spec.ports.map(({ aliases: _aliases, ...r }) => r);
}
