// The binder (design section 4.2): which of the student's parts (or an IC's ports) stand for the lesson's roles.
// Rules in order: a manual override, the label (normalised), a word of the label ("Input A", "Sum (S)"), the HDL
// port name, elimination by direction and width; what is still open after that is decided by the behavioural checks
// (OpenSet), which try the orders. Nothing here reads x, y or rotation.
import type { CircuitComponentInstance, CircuitWire } from '../../types/circuit';
import { getTestSignals, type TvSignal } from '../../utils/testVectorRunner';
import type { RoleSpec } from '../types';

/** A signal a role can bind to: one test signal of the role's width, or one 1-bit signal per bit (LSB first) */
export interface Candidate {
  /** Stable within one snapshot: the signal's component id and name */
  key: string;
  dir: 'in' | 'out' | 'clock';
  width: number;
  /** The part's label (or the IC port's name) */
  label: string;
  /** The HDL port name (getTestSignals) */
  name: string;
  /** LSB first */
  bits: TvSignal[];
  /** The parts behind it (one, or one per bit) */
  compIds: string[];
}

export type BindHow = 'override' | 'label' | 'word' | 'port' | 'elimination' | 'group' | 'behaviour';

export interface RoleBinding {
  role: string;
  candidate: Candidate;
  how: BindHow;
}

/** Roles of one direction bound only up to an order: the behavioural checks try the orders */
export interface OpenSet {
  dir: 'in' | 'out' | 'clock';
  roles: string[];
  candidates: Candidate[];
}

export interface BindProblem {
  kind: 'roleMissing' | 'roleAmbiguous';
  roles: string[];
  /** For a missing role: how many parts of that direction were left for these roles */
  found?: number;
  /** A part with the role's label but another width */
  widthOf?: { label: string; width: number; expected: number };
  /** Two or more parts carry the role's label */
  duplicate?: boolean;
}

export interface Binding {
  bound: Map<string, RoleBinding>;
  open: OpenSet[];
  problems: BindProblem[];
  /** Every candidate of the snapshot */
  candidates: Candidate[];
}

/** Trimmed, case folded (Turkish dotted / dotless i as i), with _ - and spaces removed */
export function normaliseLabel(s: string): string {
  return s
    .trim()
    .replace(/[İIı]/g, 'i')
    .toLowerCase()
    .replace(/[\s_-]/g, '');
}

/** The words of a label ("Sum (S)" -> sum, s), folded as normaliseLabel folds */
function labelWords(s: string): string[] {
  return s
    .replace(/[İIı]/g, 'i')
    .toLowerCase()
    .split(/[^0-9a-zçğöşü]+/)
    .filter(Boolean);
}

/** A clock role takes a clock part, or an input (a switch or button) the student clocks by hand */
const dirFits = (r: RoleSpec, c: Candidate): boolean => c.dir === r.dir || (r.dir === 'clock' && c.dir === 'in');

const namesOf = (r: RoleSpec): string[] => [r.role, ...(r.aliases ?? [])].map(normaliseLabel);

/** The candidates of a circuit: every signal a test can drive or read (getTestSignals), by its part's label */
export function circuitCandidates(components: CircuitComponentInstance[], wires: CircuitWire[]): Candidate[] {
  const byId = new Map(components.map((c) => [c.id, c]));
  return getTestSignals(components, wires)
    .filter((s) => !s.unsupported)
    .map((s) => ({
      key: `${s.compId}|${s.name}`,
      dir: s.role,
      width: s.width,
      label: byId.get(s.compId)?.label ?? '',
      name: s.name,
      bits: [s],
      compIds: [s.compId],
    }));
}

/** Port name without the generator's in_ / out_ prefix */
const portStem = (name: string) => normaliseLabel(name.replace(/^(in|out)_/i, ''));

/**
 * Bit groups: 1-bit candidates labelled <name><bit> or <name>[<bit>] for every bit of a wide role (A0..A3, in any
 * order on the canvas) make one candidate of the role's width
 */
function bitGroup(role: RoleSpec, pool: Candidate[]): Candidate | undefined {
  if (role.width <= 1) return undefined;
  const names = namesOf(role);
  const byBit = new Map<number, Candidate>();
  for (const c of pool) {
    if (c.width !== 1 || c.dir !== role.dir) continue;
    const m = /^(.*?)\[?(\d+)\]?$/.exec(normaliseLabel(c.label));
    if (!m || !names.includes(m[1])) continue;
    const bit = Number(m[2]);
    if (bit >= role.width || byBit.has(bit)) return undefined;
    byBit.set(bit, c);
  }
  if (byBit.size !== role.width) return undefined;
  const bits = Array.from({ length: role.width }, (_, i) => byBit.get(i)!);
  return {
    key: bits.map((b) => b.key).join('+'),
    dir: role.dir,
    width: role.width,
    label: `${role.role}[${role.width - 1}:0]`,
    name: role.role,
    bits: bits.flatMap((b) => b.bits),
    compIds: bits.flatMap((b) => b.compIds),
  };
}

/**
 * Binds `roles` to `candidates`. `overrides` maps a role to a component id the student picked. Every role ends
 * bound, in an open set, or in a problem.
 */
export function bindRoles(roles: readonly RoleSpec[], candidates: Candidate[], overrides: Record<string, string> = {}): Binding {
  const bound = new Map<string, RoleBinding>();
  const used = new Set<string>();
  const problems: BindProblem[] = [];
  const unbound = () => roles.filter((r) => !bound.has(r.role) && !problems.some((p) => p.roles.includes(r.role)));
  const free = () => candidates.filter((c) => !c.compIds.some((id) => used.has(id)));
  const take = (r: RoleSpec, c: Candidate, how: BindHow) => {
    bound.set(r.role, { role: r.role, candidate: c, how });
    for (const id of c.compIds) used.add(id);
  };

  // 0. the student's own choice
  for (const r of roles) {
    const id = overrides[r.role];
    if (!id) continue;
    const c = free().find((k) => k.compIds.length === 1 && k.compIds[0] === id && dirFits(r, k) && k.width === r.width);
    if (c) take(r, c, 'override');
  }

  // 1. label (and bit groups), 2. a word of the label, 3. the HDL port name; each only when exactly one fits
  const rules: [BindHow, (r: RoleSpec, c: Candidate) => boolean][] = [
    ['label', (r, c) => namesOf(r).includes(normaliseLabel(c.label))],
    ['word', (r, c) => labelWords(c.label).some((w) => namesOf(r).includes(w))],
    ['port', (r, c) => namesOf(r).includes(portStem(c.name))],
  ];
  for (const [how, fits] of rules) {
    for (const r of unbound()) {
      const pool = free().filter((c) => dirFits(r, c));
      const hits = pool.filter((c) => fits(r, c));
      const right = hits.filter((c) => c.width === r.width);
      if (right.length === 1) {
        take(r, right[0], how);
        continue;
      }
      if (how === 'label') {
        const group = bitGroup(r, pool);
        if (group && right.length === 0) {
          take(r, group, 'label');
          continue;
        }
        if (right.length > 1) {
          problems.push({ kind: 'roleAmbiguous', roles: [r.role], duplicate: true });
          continue;
        }
        if (hits.length === 1 && !roles.some((o) => o !== r && o.dir === r.dir && fits(o, hits[0]))) {
          problems.push({ kind: 'roleMissing', roles: [r.role], widthOf: { label: hits[0].label, width: hits[0].width, expected: r.width } });
        }
      }
    }
  }

  // 4. elimination by direction and width; what one width class cannot settle stays open for the behaviour
  const open: OpenSet[] = [];
  for (const dir of ['in', 'clock', 'out'] as const) {
    const rs = unbound().filter((r) => r.dir === dir);
    if (rs.length === 0) continue;
    let ks = free().filter((c) => c.dir === dir);
    // no clock part: the inputs left over stand for the clock
    if (dir === 'clock' && ks.length < rs.length) ks = [...ks, ...free().filter((c) => c.dir === 'in')];
    const widths = [...new Set(rs.map((r) => r.width))];
    for (const w of widths) {
      const rw = rs.filter((r) => r.width === w);
      const kw = ks.filter((c) => c.width === w);
      if (kw.length < rw.length) {
        problems.push({ kind: 'roleMissing', roles: rw.map((r) => r.role), found: kw.length });
        continue;
      }
      if (rw.length === 1 && kw.length === 1) {
        take(rw[0], kw[0], 'elimination');
        continue;
      }
      const oneGroup = !!rw[0].group && rw.every((r) => r.group === rw[0].group);
      if (kw.length === rw.length && oneGroup) {
        // interchangeable roles: any order (canvas order)
        rw.forEach((r, i) => take(r, kw[i], 'group'));
        continue;
      }
      // Outputs: the behavioural check matches columns. Inputs: every order is tried, up to 4 of them (24 orders)
      if (dir === 'out' || (kw.length === rw.length && rw.length <= 4)) {
        open.push({ dir, roles: rw.map((r) => r.role), candidates: kw });
        for (const c of kw) for (const id of c.compIds) used.add(id);
        continue;
      }
      problems.push({ kind: 'roleAmbiguous', roles: rw.map((r) => r.role) });
    }
  }
  return { bound, open, problems, candidates };
}

/** The problem a role has, if any (missing or ambiguous) */
export function roleProblem(b: Binding, role: string): BindProblem | undefined {
  return b.problems.find((p) => p.roles.includes(role));
}

/** A role is usable: bound, or open (decided by the behaviour) */
export const roleUsable = (b: Binding, role: string): boolean => b.bound.has(role) || b.open.some((s) => s.roles.includes(role));
