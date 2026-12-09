import type { CircuitComponentInstance, CircuitWire } from '../types/circuit';
import { getLogicalConnections } from './wiringEngine';
import { getPart, TTL_SEQ_TYPES, ttlChipOf, ttlTransistors } from '../parts';

// State-holding parts: timing paths start at their outputs and end at their inputs
const SEQUENTIAL_TYPES: string[] = [...TTL_SEQ_TYPES];
// Timing paths end at these parts' inputs and restart at their outputs (registry parts say so themselves: a RAM only
// with a clocked read)
const breaksPath = (c: CircuitComponentInstance) => SEQUENTIAL_TYPES.includes(c.type) || !!getPart(c.type)?.analysis?.breaksPath?.(c);
// Parts that are only wiring / display and add no logic level
const NO_DELAY_TYPES = ['busSplitter'];

export interface CMOSGateStats {
  gateType: string;
  count: number;
  transistorsPerUnit: number;
  totalTransistors: number;
}

export interface CircuitAnalysisReport {
  totalComponents: number;
  totalWires: number;
  inputCount: number;
  outputCount: number;
  gateCount: number;
  sequentialCount: number;
  combinationalCount: number;
  totalCMOSTransistors: number;
  criticalPathDepth: number;
  breakdown: CMOSGateStats[];
}

const CMOS_TRANSISTOR_TABLE: Record<string, number> = {
  mux2to1: 14,
  mux4to1: 34,
  mux8to1: 72,
  demux1to2: 12,
  demux1to4: 28,
  comparator4bit: 64,
  alu4bit: 280,
  busSplitter: 0,
  register4bit: 92,
  counter4bit: 124,
  shiftRegister4bit: 118,
};

/**
 * Critical path in logic levels: the largest number of logic parts a signal passes through between
 * primary inputs / register outputs and primary outputs / register inputs. Inputs, outputs, tunnels and
 * splitters add no level; a feedback loop (e.g. cross-coupled gates) is cut where it closes.
 */
function calculateCriticalPath(components: CircuitComponentInstance[], wires: CircuitWire[]): number {
  const byId = new Map(components.map((c) => [c.id, c]));
  const preds = new Map<string, Set<string>>();
  components.forEach((c) => preds.set(c.id, new Set()));
  for (const w of wires) {
    if (w.fromCompId && w.toCompId && w.fromCompId !== w.toCompId) preds.get(w.toCompId)?.add(w.fromCompId);
  }

  const weight = (c: CircuitComponentInstance) =>
    NO_DELAY_TYPES.includes(c.type) || !!getPart(c.type)?.analysis?.noDelay || breaksPath(c) ? 0 : 1;
  // Arrival = logic levels up to and including this part's output
  const arrival = new Map<string, number>();
  const onStack = new Set<string>();
  const visit = (id: string): number => {
    if (arrival.has(id)) return arrival.get(id)!;
    const c = byId.get(id);
    if (!c) return 0;
    // A register's output is the start of a new path
    if (breaksPath(c)) {
      arrival.set(id, 0);
      return 0;
    }
    if (onStack.has(id)) return 0; // feedback loop: cut here
    onStack.add(id);
    let best = 0;
    for (const p of preds.get(id) || []) best = Math.max(best, visit(p));
    onStack.delete(id);
    const a = best + weight(c);
    arrival.set(id, a);
    return a;
  };

  let maxDepth = 0;
  for (const c of components) {
    // Path ends: every part's inputs (registers included) see the arrival of their drivers
    for (const p of preds.get(c.id) || []) maxDepth = Math.max(maxDepth, visit(p));
    maxDepth = Math.max(maxDepth, visit(c.id));
  }
  return maxDepth;
}

// Transistor count of one part: custom ICs count their contents
function transistorsOf(c: CircuitComponentInstance, wired: Set<string>, seen: Set<string> = new Set()): number {
  // A TTL chip not in the registry yet (the sequential ones until 7e-11c-2)
  const chip = getPart(c.type) ? undefined : ttlChipOf(c.type);
  if (chip) return ttlTransistors(chip.id);
  const own = getPart(c.type)?.analysis?.transistors;
  if (own) return own(c, { wired, circuit: (key, comps, wires) => circuitTransistors(key, comps, wires, seen) });
  return CMOS_TRANSISTOR_TABLE[c.type] || 0;
}

// Transistor count of an inner circuit (a custom IC's contents); one already being counted further out counts 0
function circuitTransistors(key: string, comps: CircuitComponentInstance[], wires: CircuitWire[], seen: Set<string>): number {
  if (seen.has(key)) return 0;
  const inner = new Set(seen).add(key);
  const innerWired = wiredPins(getLogicalConnections(comps, wires));
  return comps.reduce((sum, ic) => sum + transistorsOf(ic, innerWired, inner), 0);
}

// Pins that sit on a net with a driver (an open input reads x: a flip-flop's open enable costs nothing)
function wiredPins(conns: CircuitWire[]): Set<string> {
  const s = new Set<string>();
  for (const w of conns) {
    s.add(w.fromPinId);
    s.add(w.toPinId);
  }
  return s;
}

/**
 * Generates comprehensive hardware statistics, CMOS transistor count, and critical path report.
 */
export function analyzeCircuit(
  components: CircuitComponentInstance[],
  wires: CircuitWire[]
): CircuitAnalysisReport {
  let inputCount = 0;
  let outputCount = 0;
  let gateCount = 0;
  let sequentialCount = 0;
  let combinationalCount = 0;

  components.forEach((c) => {

    if (SEQUENTIAL_TYPES.includes(c.type)) {
      sequentialCount++;
    } else {
      // Parts of the component registry say which count they add to (other logic by default)
      const role = getPart(c.type)?.analysis?.role ?? 'combinational';
      if (role === 'input') inputCount++;
      else if (role === 'output') outputCount++;
      else if (role === 'gate') gateCount++;
      else if (role === 'sequential') sequentialCount++;
      else if (role === 'combinational') combinationalCount++;
    }
  });

  const breakdown: CMOSGateStats[] = [];
  let totalCMOSTransistors = 0;

  // Group by what the transistor count depends on: gate type + input count, IC definition, or type
  const groups = new Map<string, CMOSGateStats>();
  const conns = getLogicalConnections(components, wires);
  const wired = wiredPins(conns);
  for (const c of components) {
    const t = transistorsOf(c, wired);
    if (t <= 0) continue;
    totalCMOSTransistors += t;
    const oldTtl = getPart(c.type) ? undefined : ttlChipOf(c.type);
    const name = oldTtl
      ? `TTL ${oldTtl.id} (${oldTtl.title})`
      : getPart(c.type)?.analysis?.groupName?.(c, { wired }) ?? c.type.toUpperCase();
    const g = groups.get(name) || { gateType: name, count: 0, transistorsPerUnit: t, totalTransistors: 0 };
    g.count++;
    g.totalTransistors += t;
    groups.set(name, g);
  }
  breakdown.push(...groups.values());

  breakdown.sort((a, b) => b.totalTransistors - a.totalTransistors);

  // Dependency graph from the electrical nets (canvas wires are positional segments, not pin-to-pin)
  const criticalPathDepth = calculateCriticalPath(components, conns);

  return {
    totalComponents: components.length,
    totalWires: wires.length,
    inputCount,
    outputCount,
    gateCount,
    sequentialCount,
    combinationalCount,
    totalCMOSTransistors,
    criticalPathDepth,
    breakdown,
  };
}
