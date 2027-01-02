// The input roles every stateful part type declares (PartDefinition.edge, read by IC flattening in
// src/kernel/flatten.ts): none missing, none incomplete. Used by run.mjs (npm run test:part-edge) and kernel-diff.
import type { CircuitComponentInstance } from '../../src/types/circuit';
import { allParts } from '../../src/parts';
import type { EdgePinRole, PartDefinition } from '../../src/parts/registry';
import { edgePinKey } from '../../src/parts/shared/edgeRoles';
import { TTL_CHIPS, ttlPorts } from '../../src/parts/ttl/chips';
import { TTL_EDGE } from '../../src/parts/ttl/edge';
import { createComponentInstance } from '../../src/utils/componentModel';

type C = CircuitComponentInstance;

/** A part type keeps a state and has inputs: not pure, evaluated (simulate or a kernel evaluator), not a clock */
function stateful(p: PartDefinition, c: C): boolean {
  if (p.pure || p.pureOf || p.tick) return false;
  if (!p.simulate && !(p.kernel && 'compile' in p.kernel)) return false;
  return c.inputs.length > 0;
}

/** The part and the variants one or two attribute changes make of it (other pins: wider, more stages, more ports) */
function variants(p: PartDefinition, base: C): C[] {
  const out = [base];
  for (let round = 0; round < 2; round++) {
    for (const v of [...out]) {
      for (const a of p.attributes ?? []) {
        if (!a.set) continue;
        let values: unknown[] = [];
        try {
          const opts = typeof a.options === 'function' ? a.options(v, {} as never) : (a.options ?? []);
          values = opts.map((o) => o.value);
        } catch {
          // (options that need the app's context)
        }
        if (a.kind === 'int') values = [1, 4, 8, 32];
        for (const value of values) {
          if (out.length >= 300) break;
          try {
            const r = a.set(v, value as never, []);
            if (r) out.push(r.comp);
          } catch {
            // (a value the row refuses here)
          }
        }
      }
    }
  }
  return out;
}

const ROLES: ReadonlySet<EdgePinRole> = new Set(['clock', 'async', 'sampled', 'level']);

export function edgeDeclarationFailures(): { failures: string[]; types: number; instances: number; flattening: string[] } {
  const failures: string[] = [];
  const flattening = new Set<string>();
  let types = 0;
  let instances = 0;
  for (const p of allParts()) {
    const base = createComponentInstance(p.id as never, 0, 0, undefined, `x_${p.id}`);
    if (!stateful(p, base)) continue;
    types++;
    if (!p.edge) {
      failures.push(`${p.id}: keeps a state and has inputs but declares no input roles (PartDefinition.edge)`);
      continue;
    }
    for (const c of variants(p, base)) {
      instances++;
      const roles = p.edge.roles(c);
      if (roles.length !== c.inputs.length) {
        failures.push(`${p.id}: ${roles.length} roles for ${c.inputs.length} inputs`);
        break;
      }
      const unknown = c.inputs.filter((_, i) => !roles[i] || !ROLES.has(roles[i]!)).map((q) => edgePinKey(c, q));
      if (unknown.length) {
        failures.push(`${p.id}: no role for input ${unknown.join(', ')}`);
        break;
      }
      if (p.edge.flattens?.(c)) {
        flattening.add(p.id);
        // An edge part: a clock, and nothing read at any time but its async pins; or one whose level pins act as a
        // gate's inputs (levelAsGate: a memory; a ROM has no clock), which then has no pin it reads only at an edge
        const level = c.inputs.filter((_, i) => roles[i] === 'level').map((q) => edgePinKey(c, q));
        if (p.edge.levelAsGate) {
          if (!level.length) failures.push(`${p.id}: levelAsGate on an edge part with no level inputs`);
          if (!roles.includes('clock') && roles.some((r) => r !== 'level')) failures.push(`${p.id}: flattens with no clock but inputs that wait for one`);
        } else {
          if (!roles.includes('clock')) failures.push(`${p.id}: flattens as an edge part with no clock`);
          if (level.length) failures.push(`${p.id}: flattens as an edge part with level inputs ${level.join(', ')}`);
        }
      }
    }
  }
  // Each sequential TTL chip names its pins' roles, every one an input of the chip, none twice
  for (const chip of Object.values(TTL_CHIPS)) {
    const e = TTL_EDGE[chip.id];
    if (!chip.seq) {
      if (e) failures.push(`ttl${chip.id}: TTL_EDGE entry for a chip with no stored values`);
      continue;
    }
    if (!e) {
      failures.push(`ttl${chip.id}: sequential chip with no TTL_EDGE entry`);
      continue;
    }
    const inputs = new Set(ttlPorts(chip, false).filter((q) => q.dir !== 'output').map((q) => q.pin));
    const named = [...e.clock, ...(e.async ?? []), ...(e.sampled ?? [])];
    const bad = named.filter((n) => !inputs.has(n));
    if (bad.length) failures.push(`ttl${chip.id}: roles for pins that are no inputs: ${bad.join(', ')}`);
    if (new Set(named).size !== named.length) failures.push(`ttl${chip.id}: a pin with two roles`);
    if (chip.seq.clk > 0 && e.clock.length === 0) failures.push(`ttl${chip.id}: remembers clock levels but names no clock`);
  }
  return { failures, types, instances, flattening: [...flattening].sort() };
}
