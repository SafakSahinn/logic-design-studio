// Structural checks (design section 4.3): what the circuit is made of. Cheap; they run on every edit.
import type { CircuitComponentInstance, CircuitWire, CustomSubcircuit } from '../../types/circuit';
import { simulateCircuit } from '../../utils/circuitEngine';
import { pinKey } from '../../utils/componentModel';
import { resetCircuitState } from '../../utils/testVectorRunner';
import { getLogicalConnections } from '../../utils/wiringEngine';
import { subcircuitIsPure } from '../../utils/subcircuitManager';
import type { Check, Lesson, PartForbid, RolePin } from '../types';
import { roleProblem, type Binding } from './binder';
import { findIc, icSpecOf } from './ics';
import type { CheckResult, Finding } from './report';
import { definitionOf, icIdOf, walkParts, type LessonWorkspace } from './workspace';

const HDL_PARTS = new Set(['verilogEntity', 'vhdlEntity', 'blifCircuit']);

const pass = (check: Check): CheckResult => ({ check, status: 'pass', findings: [] });
const fail = (check: Check, kind: CheckResult['kind'], findings: Finding[]): CheckResult => ({ check, status: 'fail', kind, findings });

/** Union-find over the logical connections (wires, tunnels): pin id -> net root */
function netFinder(components: CircuitComponentInstance[], wires: CircuitWire[]): (pinId: string) => string {
  const parent = new Map<string, string>();
  const find = (k: string): string => {
    let r = k;
    while (parent.has(r) && parent.get(r) !== r) r = parent.get(r)!;
    return r;
  };
  for (const w of getLogicalConnections(components, wires)) {
    const a = find(w.fromPinId);
    const b = find(w.toPinId);
    if (a !== b) parent.set(a, b);
  }
  return find;
}

export function checkRoles(check: Extract<Check, { kind: 'roles' }>, binding: Binding): CheckResult {
  const findings: Finding[] = [];
  let kind: CheckResult['kind'];
  for (const role of check.roles) {
    const p = roleProblem(binding, role);
    if (!p) continue;
    kind ??= p.kind;
    findings.push(binderFinding(p, role));
  }
  return findings.length ? fail(check, kind, dedupe(findings)) : pass(check);
}

const dedupe = (fs: Finding[]) => fs.filter((f, i) => fs.findIndex((g) => g.key === f.key && JSON.stringify(g.params) === JSON.stringify(f.params)) === i);

export function binderFinding(p: NonNullable<ReturnType<typeof roleProblem>>, role: string): Finding {
  if (p.kind === 'roleAmbiguous') return { key: p.duplicate ? 'binder.duplicate' : 'binder.ambiguous', params: { roles: p.roles.join(', '), role } };
  if (p.widthOf) return { key: 'binder.width', params: { role, label: p.widthOf.label, width: p.widthOf.width, expected: p.widthOf.expected } };
  return { key: p.roles.length > 1 ? 'binder.missingSome' : 'binder.missing', params: { roles: p.roles.join(', '), role, found: p.found ?? 0 } };
}

const typesOf = (part: string | string[]) => new Set(Array.isArray(part) ? part : [part]);

export function checkPartCount(check: Extract<Check, { kind: 'partCount' }>, ws: LessonWorkspace): CheckResult {
  const types = typesOf(check.part);
  const ids: string[] = [];
  walkParts(ws, !!check.deep, (c) => {
    if (types.has(c.type)) ids.push(c.id);
  });
  const n = ids.length;
  const params = { count: n, min: check.min ?? 0, max: check.max ?? 0, part: [...types][0] };
  if (check.min !== undefined && n < check.min) return fail(check, 'tooFewParts', [{ key: 'partCount.tooFew', params, part: [...types][0] }]);
  if (check.max !== undefined && n > check.max) return fail(check, 'tooManyParts', [{ key: 'partCount.tooMany', params, part: [...types][0], targets: topLevel(ws, ids) }]);
  return pass(check);
}

const topLevel = (ws: LessonWorkspace, ids: string[]) => ids.filter((id) => ws.components.some((c) => c.id === id));

function forbids(f: PartForbid, c: CircuitComponentInstance): boolean {
  if (f.ic) return icIdOf(c) === f.ic;
  if (f.part === 'anyIc') return c.type === 'subcircuit';
  if (f.part === 'hdl') return HDL_PARTS.has(c.type);
  return c.type === f.part;
}

export function checkForbid(check: Check, lesson: Lesson, ws: LessonWorkspace): CheckResult {
  const findings: Finding[] = [];
  for (const f of lesson.palette?.forbid ?? []) {
    const deep = f.deep !== false && f.part !== 'anyIc';
    const hits: { id: string; inside?: string }[] = [];
    walkParts(ws, deep, (c, inside) => {
      if (forbids(f, c)) hits.push({ id: c.id, inside: inside[0]?.name });
    });
    if (!hits.length) continue;
    // the top-level part that holds a forbidden part deep inside is the one to point at
    const targets = hits.filter((h) => !h.inside).map((h) => h.id);
    if (hits.some((h) => h.inside)) {
      for (const c of ws.components) {
        const def = definitionOf(ws, icIdOf(c));
        if (def && containsDeep(ws, def, f)) targets.push(c.id);
      }
    }
    const inside = hits.find((h) => h.inside)?.inside;
    findings.push({
      key: hits.some((h) => !h.inside) || !inside ? 'forbid.found' : 'forbid.foundInside',
      params: { inside: inside ?? '' },
      reasonKey: f.reasonKey,
      part: f.part && f.part !== 'anyIc' && f.part !== 'hdl' ? f.part : undefined,
      targets: [...new Set(targets)],
    });
  }
  return findings.length ? fail(check, 'forbiddenPart', findings) : pass(check);
}

function containsDeep(ws: LessonWorkspace, def: CustomSubcircuit, f: PartForbid, seen = new Set<string>()): boolean {
  if (seen.has(def.id)) return false;
  seen.add(def.id);
  return def.components.some((c) => {
    if (forbids(f, c)) return true;
    const inner = definitionOf(ws, icIdOf(c));
    return !!inner && containsDeep(ws, inner, f, seen);
  });
}

/** The pin ids a RolePin stands for */
function pinsOf(rp: RolePin, lesson: Lesson, ws: LessonWorkspace, binding: Binding): string[] | { role: string } {
  if ('role' in rp) {
    const b = binding.bound.get(rp.role);
    if (!b) return { role: rp.role };
    return b.candidate.bits.flatMap((s) => s.pins);
  }
  if ('ic' in rp) {
    const spec = icSpecOf(lesson, rp.ic);
    const match = spec ? findIc(ws, spec).match : undefined;
    if (!match) return [];
    const names = Array.isArray(rp.port) ? rp.port : [rp.port];
    const portIds = names.map((n) => match.binding.bound.get(n)?.candidate.key).filter((k): k is string => !!k);
    return ws.components
      .filter((c) => icIdOf(c) === match.def.id)
      .flatMap((c) => [...c.inputs, ...c.outputs].filter((p) => portIds.some((id) => p.id === `${c.id}_${id}`)).map((p) => p.id));
  }
  if ('part' in rp) {
    const types = typesOf(rp.part);
    return ws.components.filter((c) => types.has(c.type)).flatMap((c) => [...c.inputs, ...c.outputs].filter((p) => pinKey(c, p) === rp.pin).map((p) => p.id));
  }
  const c = ws.components.find((x) => x.id === rp.starterPart);
  return c ? [...c.inputs, ...c.outputs].filter((p) => pinKey(c, p) === rp.pin).map((p) => p.id) : [];
}

const pinName = (rp: RolePin): string =>
  'role' in rp ? rp.role : 'ic' in rp ? `${rp.ic}.${Array.isArray(rp.port) ? rp.port.join('/') : rp.port}` : 'part' in rp ? `${Array.isArray(rp.part) ? rp.part[0] : rp.part}.${rp.pin}` : `${rp.starterPart}.${rp.pin}`;

export function checkConnected(check: Extract<Check, { kind: 'connected' }>, lesson: Lesson, ws: LessonWorkspace, binding: Binding): CheckResult {
  const from = pinsOf(check.from, lesson, ws, binding);
  const to = pinsOf(check.to, lesson, ws, binding);
  for (const side of [from, to]) {
    if (!Array.isArray(side)) {
      const p = roleProblem(binding, side.role);
      return fail(check, p?.kind ?? 'roleMissing', [p ? binderFinding(p, side.role) : { key: 'binder.missing', params: { role: side.role, roles: side.role, found: 0 } }]);
    }
  }
  const net = netFinder(ws.components, ws.wires);
  const a = new Set((from as string[]).map(net));
  if ((to as string[]).some((p) => a.has(net(p)))) return pass(check);
  const owners = (pins: string[]) => ws.components.filter((c) => [...c.inputs, ...c.outputs].some((p) => pins.includes(p.id))).map((c) => c.id);
  return fail(check, 'notConnected', [{ key: 'connected.not', params: { from: pinName(check.from), to: pinName(check.to) }, targets: [...owners(from as string[]), ...owners(to as string[])] }]);
}

/**
 * Inputs with no driver. scope 'roles' (default): of the parts that feed the outputs `outRoles` (the outputs the
 * step's behavioural checks read; every bound output when the step reads none), walking back from them through the
 * nets; 'all': of every part
 */
export function checkFloating(check: Extract<Check, { kind: 'noFloatingInputs' }>, ws: LessonWorkspace, binding: Binding, outRoles: string[] = []): CheckResult {
  const { components, wires } = ws;
  const find = netFinder(components, wires);
  const outputOwner = new Map<string, CircuitComponentInstance[]>();
  for (const c of components)
    for (const p of c.outputs) {
      const n = find(p.id);
      outputOwner.set(n, [...(outputOwner.get(n) ?? []), c]);
    }
  let scope: CircuitComponentInstance[] = components;
  if (check.scope !== 'all') {
    const seen = new Set<string>();
    const queue: CircuitComponentInstance[] = [];
    const wanted = (role: string) => outRoles.length === 0 || outRoles.includes(role);
    for (const b of binding.bound.values()) if (b.candidate.dir === 'out' && wanted(b.role)) for (const id of b.candidate.compIds) queue.push(...components.filter((c) => c.id === id));
    for (const s of binding.open) if (s.dir === 'out' && s.roles.some(wanted)) for (const k of s.candidates) for (const id of k.compIds) queue.push(...components.filter((c) => c.id === id));
    while (queue.length) {
      const c = queue.pop()!;
      if (seen.has(c.id)) continue;
      seen.add(c.id);
      for (const p of c.inputs) for (const d of outputOwner.get(find(p.id)) ?? []) queue.push(d);
    }
    scope = components.filter((c) => seen.has(c.id));
  }
  const floating: { comp: string; pin: string }[] = [];
  for (const c of scope) for (const p of c.inputs) if (!outputOwner.has(find(p.id))) floating.push({ comp: c.id, pin: p.id });
  if (!floating.length) return pass(check);
  const label = (id: string) => components.find((c) => c.id === id)?.label || components.find((c) => c.id === id)?.type || id;
  return fail(check, 'floatingInput', [
    { key: 'floating.inputs', params: { count: floating.length, parts: [...new Set(floating.map((f) => label(f.comp)))].join(', ') }, targets: [...new Set(floating.map((f) => f.comp))], pins: floating.map((f) => f.pin) },
  ]);
}

export function checkConflicts(check: Check, ws: LessonWorkspace): CheckResult {
  const sim = simulateCircuit(resetCircuitState(ws.components), ws.wires);
  if (sim.oscillating) return fail(check, 'oscillation', [{ key: 'conflict.oscillation', targets: sim.oscillatingCompIds ?? [] }]);
  const bad = sim.components.filter((c) => [...c.inputs, ...c.outputs].some((p) => p.value === 'E' || p.bits?.includes('E')));
  if (bad.length) return fail(check, 'conflict', [{ key: 'conflict.error', params: { parts: bad.map((c) => c.label || c.type).join(', ') }, targets: bad.map((c) => c.id) }]);
  return pass(check);
}

export function checkIcDefined(check: Extract<Check, { kind: 'icDefined' }>, ws: LessonWorkspace): CheckResult {
  const found = findIc(ws, check);
  const ports = check.ports.map((r) => (r.width > 1 ? `${r.role}[${r.width}]` : r.role)).join(', ');
  if (!found.match) {
    if (found.closest) return fail(check, 'icPorts', [{ key: 'ic.ports', params: { name: found.closest.def.name, ports, missing: found.closest.missing.join(', ') } }]);
    return fail(check, 'icMissing', [{ key: 'ic.missing', params: { ports } }]);
  }
  if (check.pure && !subcircuitIsPure(found.match.def)) return fail(check, 'icNotPure', [{ key: 'ic.notPure', params: { name: found.match.def.name } }]);
  return { check, status: 'pass', findings: [], note: { key: 'ic.found', params: { name: found.match.def.name } } };
}

export function checkIcUsed(check: Extract<Check, { kind: 'icUsed' }>, lesson: Lesson, ws: LessonWorkspace): CheckResult {
  const spec = icSpecOf(lesson, check.ic);
  const match = spec ? findIc(ws, spec).match : undefined;
  const min = check.min ?? 1;
  if (!match) return fail(check, 'icMissing', [{ key: 'ic.missing', params: { ports: spec?.ports.map((r) => r.role).join(', ') ?? check.ic } }]);
  let n = 0;
  walkParts(ws, !!check.deep, (c) => {
    if (icIdOf(c) === match.def.id) n++;
  });
  if (n < min) return fail(check, 'icNotUsed', [{ key: 'ic.notUsed', params: { name: match.def.name, count: n, min }, ic: match.def.id }]);
  return pass(check);
}
