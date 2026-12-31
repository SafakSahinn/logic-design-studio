// The `sequence` check (design sections 3.3 and 4.4): clocked behaviour. The steps run in order from the circuit's
// reset state, each one setting some inputs, maybe pulsing the clock, and reading the outputs. Deterministic: unit
// delay, no noise, no free-running clock (the check moves the clock itself), the first step's inputs already set at
// power-up so a latch can start from a known state. The rows go through runRows like a truth table's, so the binder's
// open roles are decided the same way; only the running differs (no reset between rows, the clock pulsed here).
import type { CircuitComponentInstance, CircuitWire } from '../../types/circuit';
import { getPart, isClockPart } from '../../parts';
import { simulateCircuit } from '../../utils/circuitEngine';
import { readSignal, resetCircuitState, type TvCell, type TvSignal } from '../../utils/testVectorRunner';
import type { Check, RoleSpec } from '../types';
import { runRows, type RowRun, type RowRunResult } from './behaviour';
import type { Binding } from './binder';
import type { RowCell, SeqTraceStep } from './report';

/** Steps of history a counterexample shows, the wrong one included */
const TRACE_STEPS = 8;

const mask = (w: number) => (1n << BigInt(w)) - 1n;

const clone = (c: CircuitComponentInstance): CircuitComponentInstance => ({
  ...c,
  inputs: c.inputs.map((p) => ({ ...p })),
  outputs: c.outputs.map((p) => ({ ...p })),
  state: { ...c.state },
});

/** Drives a signal's part: as a test drives it, or a clock part to a level (it has no test drive: ticks move it) */
function drive(comps: CircuitComponentInstance[], sig: TvSignal, cell: TvCell): void {
  if (cell.kind !== 'val') return;
  const c = comps.find((x) => x.id === sig.compId);
  if (!c) return;
  const own = getPart(c.type)?.test?.drive;
  if (own) own(c, cell.bits, sig.name);
  else if (isClockPart(c.type)) {
    delete c.state.portValue;
    c.state.on = cell.bits[0] === 1;
  }
}

type Results = NonNullable<ReturnType<NonNullable<RowRun['evaluate']>>>;

/** A `sequence` check on a circuit with its binding */
export function runSequence(
  check: Extract<Check, { kind: 'sequence' }>,
  components: CircuitComponentInstance[],
  wires: CircuitWire[],
  roles: readonly RoleSpec[],
  binding: Binding,
): RowRunResult {
  const roleOf = new Map(roles.map((r) => [r.role, r]));
  const width = (r: string) => roleOf.get(r)?.width ?? 1;
  const driven = [...check.inputs, ...(check.clock ? [check.clock] : [])];
  // each step's input levels: the earlier ones, changed by the step's `set`
  const rows: Record<string, bigint>[] = [];
  let cur: Record<string, bigint> = Object.fromEntries(driven.map((r) => [r, 0n]));
  for (const st of check.steps) {
    cur = { ...cur };
    for (const [r, v] of Object.entries(st.set ?? {})) cur[r] = v & mask(width(r));
    rows.push(cur);
  }
  const expectedOf = (i: number) => {
    const e: Record<string, { value: bigint; mask: bigint } | undefined> = {};
    for (const r of check.outputs) {
      const v = check.steps[i].expect?.[r];
      e[r] = v === undefined ? undefined : { value: v & mask(width(r)), mask: mask(width(r)) };
    }
    return e;
  };

  const evaluate: RowRun['evaluate'] = (columns, tvRows, ctx) => {
    const clockCand = check.clock ? ctx.inputs[driven.indexOf(check.clock)] : undefined;
    const clockAt = clockCand ? ctx.cols.get(clockCand) : undefined;
    const isClockCol = (k: number) => clockAt !== undefined && clockCand !== undefined && k >= clockAt && k < clockAt + clockCand.bits.length;
    const out: Results = [];
    let comps = resetCircuitState(components);
    let curWires = wires;
    let oscillating = false;
    const settle = (cells: (k: number) => TvCell) => {
      if (oscillating) return;
      const next = comps.map(clone);
      columns.forEach((sig, k) => drive(next, sig, cells(k)));
      const sim = simulateCircuit(next, curWires);
      comps = sim.components;
      curWires = sim.wires;
      oscillating = !!sim.oscillating;
    };
    const level = (b: 0 | 1): TvCell => ({ kind: 'val', bits: [b] });
    tvRows.forEach((row, i) => {
      // the step's inputs (the first step's at power-up), the clock at its level
      settle((k) => row.cells[k]);
      if (check.steps[i].tick && clockAt !== undefined) {
        settle((k) => (isClockCol(k) ? level(1) : { kind: 'dc' }));
        out.push({ actual: columns.map((sig) => readSignal(comps, sig)), oscillating, driveErrors: [] });
        settle((k) => (isClockCol(k) ? level(0) : { kind: 'dc' }));
        return;
      }
      out.push({ actual: columns.map((sig) => readSignal(comps, sig)), oscillating, driveErrors: [] });
    });
    return out;
  };

  const matches = (bits: readonly unknown[] | undefined, e: { value: bigint; mask: bigint }) =>
    !!bits && bits.every((b, k) => ((e.mask >> BigInt(k)) & 1n) === 0n || b === Number((e.value >> BigInt(k)) & 1n));

  return runRows({
    check,
    components,
    wires,
    roles,
    binding,
    inputs: driven,
    outputs: check.outputs,
    rows,
    expected: (_row, i) => expectedOf(i),
    evaluate,
    seq: {
      kind: 'wrongSequence',
      key: 'sequence.wrongStep',
      oscKey: 'sequence.oscillating',
      trace: (at, read): SeqTraceStep[] => {
        const steps: SeqTraceStep[] = [];
        for (let k = Math.max(0, at - TRACE_STEPS + 1); k <= at; k++) {
          const e = expectedOf(k);
          steps.push({
            step: k + 1,
            inputs: check.inputs.map((r): RowCell => ({ role: r, width: width(r), value: rows[k][r] })),
            tick: !!check.steps[k].tick,
            clock: check.clock ? rows[k][check.clock] : undefined,
            outputs: check.outputs.map((r): RowCell => {
              const actual = read(r, k);
              const exp = e[r];
              return { role: r, width: width(r), value: exp?.value, actual, ok: !exp || matches(actual, exp) };
            }),
          });
        }
        return steps;
      },
    },
  });
}
