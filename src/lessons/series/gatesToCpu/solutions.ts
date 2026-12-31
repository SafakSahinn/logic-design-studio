// Reference solutions of the series (imported by tests/lessons only, never shown in the app): each must pass every
// step of its lesson. `roles` gives the parts that stand for each role (LSB first), for the suite's own oracle.
import type { CircuitComponentInstance, CircuitWire, CustomSubcircuit } from '../../../types/circuit';
import { CIRCUIT_PRESETS, rawCircuitPresets } from '../../../utils/circuitEngine';
import { createSubcircuitInstance } from '../../../utils/subcircuitManager';
import { Sheet, type Pin } from '../../../presets/rv32i/sheet';
import { bindRoles } from '../../check/binder';
import { portCandidates } from '../../check/ics';
import type { RoleSpec } from '../../types';
import { ADDER4_PREFIX } from './adder4';
import { adderSheet, starterIds } from './circuits';
import { FULL_ADDER_PORTS, FULL_ADDER_PREFIX } from './fullAdder';
import { HALF_ADDER_PORTS } from './halfAdder';

export interface SolutionCircuit {
  components: CircuitComponentInstance[];
  wires: CircuitWire[];
  /** Role -> component ids (LSB first) */
  roles: Record<string, string[]>;
}

/** Lesson 1: the half_adder preset (its labels are "Input A", "Sum (S)": the binder takes a word of the label) */
export function halfAdderSolution(): SolutionCircuit {
  const p = CIRCUIT_PRESETS.find((x) => x.id === 'half_adder')!;
  const raw = rawCircuitPresets().find((x) => x.id === 'half_adder')!;
  return { components: p.components, wires: raw.wires, roles: { A: ['sw_A'], B: ['sw_B'], S: ['led_S'], C: ['led_C'] } };
}

/** An IC instance in the sheet's current column, its pins by the IC's port roles (the binder maps roles to ports) */
export function placeIc(s: Sheet, def: CustomSubcircuit, ports: RoleSpec[], label: string): (role: string) => Pin {
  const b = bindRoles(ports, portCandidates(def));
  const { comp } = s.placeIc((x, y) => createSubcircuitInstance(def, x, y, label));
  return (role) => {
    const port = b.bound.get(role)?.candidate.key;
    if (!port) throw new Error(`IC ${def.name}: no port for ${role}`);
    return [comp, port];
  };
}

const l2Roles = () => {
  const id = starterIds(FULL_ADDER_PREFIX);
  return { A: [id.a], B: [id.b], CIN: [id.cin], S: [id.s], COUT: [id.cout] };
};

/** Lesson 2: two half adder ICs and an OR */
export function fullAdderSolution(ha: CustomSubcircuit): SolutionCircuit {
  const c = adderSheet(FULL_ADDER_PREFIX, 1, (s, p) => {
    s.col(1);
    const h1 = placeIc(s, ha, HALF_ADDER_PORTS, 'HA1');
    s.link(p.a, h1('A'));
    s.link(p.b, h1('B'));
    s.col(2);
    const h2 = placeIc(s, ha, HALF_ADDER_PORTS, 'HA2');
    s.link(h1('S'), h2('A'));
    s.link(p.cin, h2('B'));
    s.link(h2('S'), p.s);
    s.col(3);
    s.link(s.gate('or', [h1('C'), h2('C')]), p.cout);
  });
  return { ...c, roles: l2Roles() };
}

/** Lesson 2 built flat from gates: right behaviour, wrong construction (fails useHalfAdders) */
export function fullAdderFlat(): SolutionCircuit {
  const c = adderSheet(FULL_ADDER_PREFIX, 1, (s, p) => {
    s.col(1);
    const x1 = s.gate('xor', [p.a, p.b]);
    const a1 = s.gate('and', [p.a, p.b]);
    s.col(2);
    const x2 = s.gate('xor', [x1, p.cin]);
    const a2 = s.gate('and', [x1, p.cin]);
    s.col(3);
    s.link(x2, p.s);
    s.link(s.gate('or', [a1, a2]), p.cout);
  });
  return { ...c, roles: l2Roles() };
}

/** Lesson 3: two splitters open A and B, four full adders ripple the carry, one splitter joins S */
export function adder4Solution(fa: CustomSubcircuit): SolutionCircuit {
  const c = adderSheet(ADDER4_PREFIX, 4, (s, p) => {
    s.col(1);
    const bits = [[0, 0], [1, 1], [2, 2], [3, 3]] as const;
    const as = s.slice(p.a, 4, bits);
    const bs = s.slice(p.b, 4, bits);
    let carry: Pin = p.cin;
    const sums: Pin[] = [];
    for (let i = 0; i < 4; i++) {
      s.col(2 + (i % 2));
      const f = placeIc(s, fa, FULL_ADDER_PORTS, `FA${i}`);
      s.link(as[i], f('A'));
      s.link(bs[i], f('B'));
      s.link(carry, f('CIN'));
      sums.push(f('S'));
      carry = f('COUT');
    }
    s.col(4);
    s.link(s.concat(sums.map((x) => [x, 1] as const)), p.s);
    s.link(carry, p.cout);
  });
  const id = starterIds(ADDER4_PREFIX);
  return { ...c, roles: { A: [id.a], B: [id.b], CIN: [id.cin], S: [id.s], COUT: [id.cout] } };
}
