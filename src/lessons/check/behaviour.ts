// Behavioural checks (design section 4.4): what the circuit does. The rows run through the app's own test machinery
// (evaluateTestRows: drive the input parts, reset state between combinational rows, read the outputs), in unit delay
// without noise, so a check gives the same answer on every machine. Columns come from the binding, not from names.
import type { CircuitComponentInstance, CircuitWire } from '../../types/circuit';
import type { SignalValue } from '../../types/logic';
import { getPart } from '../../parts';
import { evaluateTestRows, parseVectorValue, type TvCell, type TvRow, type TvSignal } from '../../utils/testVectorRunner';
import type { Check, FailureKind, RoleSpec } from '../types';
import type { Binding, Candidate } from './binder';
import type { CheckResult, Counterexample, RowCell, SeqTraceStep } from './report';

/** Up to this many input bits a truth check is exhaustive (4096 rows) */
export const EXHAUSTIVE_BITS = 12;
const DEFAULT_SAMPLE_ROWS = 200;
/** Input orders tried at most (open input roles of several sets multiply) */
const MAX_ORDERS = 120;

const mask = (w: number) => (1n << BigInt(w)) - 1n;

/** mulberry32: a seeded generator, so a sampled check is the same on every run */
function rng(seed: number) {
  let s = seed >>> 0 || 1;
  return () => {
    s = (s + 0x6d2b79f5) >>> 0;
    let t = s;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/** The input rows of a truth check: every combination up to EXHAUSTIVE_BITS, else corners and seeded random rows */
export function truthRows(inputs: readonly RoleSpec[], sample?: Extract<Check, { kind: 'truth' }>['sample']): Record<string, bigint>[] {
  const total = inputs.reduce((s, r) => s + r.width, 0);
  if (total <= EXHAUSTIVE_BITS && !sample?.force) {
    const rows: Record<string, bigint>[] = [];
    for (let n = 0n; n < 1n << BigInt(total); n++) {
      const row: Record<string, bigint> = {};
      let shift = 0n;
      // the first input is the most significant: rows read like a truth table (A B: 00 01 10 11)
      for (let i = inputs.length - 1; i >= 0; i--) {
        const r = inputs[i];
        row[r.role] = (n >> shift) & mask(r.width);
        shift += BigInt(r.width);
      }
      rows.push(row);
    }
    return rows;
  }
  const rand = rng(sample?.seed ?? 1);
  const randomOf = (w: number) => {
    let v = 0n;
    for (let b = 0; b < w; b += 16) v |= BigInt(Math.floor(rand() * 65536)) << BigInt(b);
    return v & mask(w);
  };
  const corner = (r: RoleSpec): bigint[] => sample?.corners?.[r.role] ?? [0n, 1n, mask(r.width), 1n << BigInt(r.width - 1), mask(r.width - 1)];
  const rows: Record<string, bigint>[] = [];
  // corners: each input through its corner values, the others at 0 and at all ones
  // (a role with a `pick` list takes its values in turn instead of 0 and all ones)
  for (const r of inputs)
    for (const v of corner(r))
      for (const rest of [0n, -1n]) {
        const row: Record<string, bigint> = {};
        for (const o of inputs) {
          const list = o === r ? undefined : sample?.pick?.[o.role];
          row[o.role] = o === r ? v & mask(o.width) : list?.length ? list[rows.length % list.length] & mask(o.width) : rest & mask(o.width);
        }
        rows.push(row);
      }
  const n = sample?.rows ?? DEFAULT_SAMPLE_ROWS;
  for (let i = 0; i < n; i++) {
    const row: Record<string, bigint> = {};
    for (const r of inputs) {
      const list = sample?.pick?.[r.role];
      row[r.role] = list?.length ? list[Math.floor(rand() * list.length)] & mask(r.width) : randomOf(r.width);
    }
    rows.push(row);
  }
  return rows;
}

/** The expected values of one row: per output role a value and the bits compared */
type Expected = Record<string, { value: bigint; mask: bigint } | undefined>;

const bitsOf = (v: bigint, w: number): (0 | 1)[] => Array.from({ length: w }, (_, k) => Number((v >> BigInt(k)) & 1n) as 0 | 1);

/** Cells of a candidate for a value: one cell of the role's width, or one 1-bit cell per signal */
function cellsFor(c: Candidate, v: bigint): TvCell[] {
  if (c.bits.length === 1) return [{ kind: 'val', bits: bitsOf(v, c.width) }];
  return c.bits.map((_, k) => ({ kind: 'val', bits: [Number((v >> BigInt(k)) & 1n) as 0 | 1] }));
}

/** A candidate's read bits (LSB first) from a result row's columns starting at `at` */
function readFrom(actual: SignalValue[][], at: number, c: Candidate): SignalValue[] {
  return c.bits.length === 1 ? actual[at] : c.bits.map((_, k) => actual[at + k][0]);
}

const matches = (bits: SignalValue[], exp: { value: bigint; mask: bigint }): boolean =>
  bits.every((b, k) => ((exp.mask >> BigInt(k)) & 1n) === 0n || b === Number((exp.value >> BigInt(k)) & 1n));

/** Every order of a list */
function permutations<T>(xs: T[]): T[][] {
  if (xs.length <= 1) return [xs];
  return xs.flatMap((x, i) => permutations([...xs.slice(0, i), ...xs.slice(i + 1)]).map((p) => [x, ...p]));
}

export interface RowRun {
  check: Check;
  components: CircuitComponentInstance[];
  wires: CircuitWire[];
  roles: readonly RoleSpec[];
  binding: Binding;
  inputs: string[];
  outputs: string[];
  rows: Record<string, bigint>[];
  expected: (row: Record<string, bigint>, index: number) => Expected;
  /** Runs the rows instead of evaluateTestRows (a sequence check drives its clock itself) */
  evaluate?: (columns: TvSignal[], rows: TvRow[], ctx: { inputs: Candidate[]; cols: Map<Candidate, number> }) => ReturnType<typeof evaluateTestRows>;
  /** A sequence check: its failure kind and finding key, and the steps up to the wrong one for the counterexample */
  seq?: { kind: FailureKind; key: string; oscKey: string; trace: (at: number, read: (role: string, row: number) => SignalValue[] | undefined) => SeqTraceStep[] };
  /** Fast mode (the compiled kernel) instead of unit delay: large combinational circuits */
  fast?: boolean;
}

export interface RowRunResult {
  result: CheckResult;
  /** Roles the run decided (open sets): role -> component ids */
  decided: Record<string, string[]>;
}

/**
 * Runs the rows with every order of the open input roles; per order the open output roles take the candidates
 * whose columns match. The best order wins: all outputs right, else the most outputs right, then the most rows.
 */
export function runRows(run: RowRun): RowRunResult {
  const { binding, check } = run;
  const roleOf = new Map(run.roles.map((r) => [r.role, r]));
  // input orders: product of the open input sets' permutations (only the roles this check drives)
  const openIns = binding.open.filter((s) => s.dir !== 'out' && s.roles.some((r) => run.inputs.includes(r)));
  let orders: Map<string, Candidate>[] = [new Map()];
  for (const s of openIns) {
    const next: Map<string, Candidate>[] = [];
    for (const perm of permutations(s.candidates))
      for (const o of orders) {
        const m = new Map(o);
        s.roles.forEach((r, i) => m.set(r, perm[i]));
        next.push(m);
      }
    orders = next;
    if (orders.length > MAX_ORDERS) {
      return { result: { check, status: 'fail', kind: 'roleAmbiguous', findings: [{ key: 'binder.ambiguous', params: { roles: s.roles.join(', '), role: s.roles[0] } }] }, decided: {} };
    }
  }
  const inputCand = (role: string, order: Map<string, Candidate>) => binding.bound.get(role)?.candidate ?? order.get(role);
  // outputs: bound ones, and every candidate of the open output sets the check reads
  const outBound = run.outputs.filter((r) => binding.bound.has(r));
  const openOuts = binding.open.filter((s) => s.dir === 'out' && s.roles.some((r) => run.outputs.includes(r)));
  const outCands: Candidate[] = [...outBound.map((r) => binding.bound.get(r)!.candidate), ...openOuts.flatMap((s) => s.candidates)];

  type Score = { order: Map<string, Candidate>; assign: Map<string, Candidate>; rightRoles: number; rightRows: number; firstBad: number; results: ReturnType<typeof evaluateTestRows>; cols: Map<Candidate, number> };
  let best: Score | undefined;
  for (const order of orders) {
    const columns: TvSignal[] = [];
    const cols = new Map<Candidate, number>();
    const ins = run.inputs.map((r) => inputCand(r, order)!);
    for (const c of [...ins, ...outCands]) {
      if (cols.has(c)) continue;
      cols.set(c, columns.length);
      columns.push(...c.bits);
    }
    const tvRows: TvRow[] = run.rows.map((row, i) => {
      const cells: TvCell[] = columns.map(() => ({ kind: 'dc' }));
      run.inputs.forEach((r, k) => {
        const c = ins[k];
        cellsFor(c, (row[r] ?? 0n) & mask(roleOf.get(r)?.width ?? c.width)).forEach((cell, j) => (cells[cols.get(c)! + j] = cell));
      });
      return { line: i + 1, set: 0, seq: 0, cells, errors: [] };
    });
    const results = run.evaluate ? run.evaluate(columns, tvRows, { inputs: ins, cols }) : evaluateTestRows(run.components, run.wires, columns, tvRows, run.fast ? { timing: 'fast' } : undefined, true);
    const exp = run.rows.map((row, i) => run.expected(row, i));
    // per candidate and output role: how many rows match, and the first that does not
    const score = (role: string, c: Candidate) => {
      let right = 0;
      let first = -1;
      results.forEach((res, i) => {
        const e = exp[i][role];
        if (!e) {
          right++;
          return;
        }
        if (!res.oscillating && matches(readFrom(res.actual, cols.get(c)!, c), e)) right++;
        else if (first < 0) first = i;
      });
      return { right, first };
    };
    const assign = new Map<string, Candidate>();
    for (const r of outBound) assign.set(r, binding.bound.get(r)!.candidate);
    for (const s of openOuts) {
      // a role takes a candidate that matches every row, else its best one (backtracking over the few candidates)
      const roles = s.roles.filter((r) => run.outputs.includes(r));
      const table = roles.map((r) => s.candidates.map((c) => ({ c, ...score(r, c) })));
      let bestPick: Candidate[] | undefined;
      let bestValue = -1;
      const pick = (i: number, taken: Candidate[], value: number) => {
        if (i === roles.length) {
          if (value > bestValue) {
            bestValue = value;
            bestPick = [...taken];
          }
          return;
        }
        for (const e of table[i]) {
          if (taken.includes(e.c)) continue;
          const v = (e.first < 0 ? 1_000_000 : 0) + e.right;
          pick(i + 1, [...taken, e.c], value + v);
        }
      };
      pick(0, [], 0);
      bestPick?.forEach((c, i) => assign.set(roles[i], c));
    }
    let rightRoles = 0;
    let rightRows = 0;
    let firstBad = -1;
    for (const r of run.outputs) {
      const c = assign.get(r);
      if (!c) continue;
      const s = score(r, c);
      rightRows += s.right;
      if (s.first < 0) rightRoles++;
      else if (firstBad < 0 || s.first < firstBad) firstBad = s.first;
    }
    if (results.some((r) => r.oscillating) && firstBad < 0) firstBad = results.findIndex((r) => r.oscillating);
    const cand: Score = { order, assign, rightRoles, rightRows, firstBad, results, cols };
    if (!best || rightRoles > best.rightRoles || (rightRoles === best.rightRoles && rightRows > best.rightRows)) best = cand;
    if (firstBad < 0 && rightRoles === run.outputs.length) break;
  }
  const b = best!;
  const decided: Record<string, string[]> = {};
  for (const s of [...openIns, ...openOuts])
    for (const r of s.roles) {
      const c = s.dir === 'out' ? b.assign.get(r) : b.order.get(r);
      if (c) decided[r] = c.compIds;
    }
  const allRight = b.firstBad < 0 && b.rightRoles === run.outputs.length;
  if (allRight) return { result: { check, status: 'pass', findings: [], rows: run.rows.length }, decided };

  // the counterexample: the first wrong row
  const i = b.firstBad < 0 ? 0 : b.firstBad;
  const row = run.rows[i];
  const res = b.results[i];
  const exp = run.expected(row, i);
  const inputs: RowCell[] = run.inputs.map((r) => ({ role: r, width: roleOf.get(r)?.width ?? 1, value: row[r] }));
  const outputs: RowCell[] = run.outputs.map((r) => {
    const c = b.assign.get(r);
    const e = exp[r];
    const actual = c ? readFrom(res.actual, b.cols.get(c)!, c) : undefined;
    const width = roleOf.get(r)?.width ?? 1;
    return { role: r, width, value: e?.value, mask: e && e.mask !== mask(width) ? e.mask : undefined, actual, ok: !e || (!!actual && !res.oscillating && matches(actual, e)) };
  });
  const cx: Counterexample = {
    inputs,
    outputs,
    oscillating: res.oscillating,
    inputParts: run.inputs.map((r) => ({ role: r, compIds: inputCand(r, b.order)?.compIds ?? [] })),
    wrongParts: outputs.filter((o) => !o.ok).map((o) => ({ role: o.role, compIds: b.assign.get(o.role)?.compIds ?? [] })),
    binding: Object.fromEntries([...run.inputs.map((r) => [r, inputCand(r, b.order)?.compIds ?? []] as const), ...run.outputs.map((r) => [r, b.assign.get(r)?.compIds ?? []] as const)]),
  };
  if (run.seq) {
    cx.trace = run.seq.trace(i, (role, k) => {
      const c = b.assign.get(role);
      return c ? readFrom(b.results[k].actual, b.cols.get(c)!, c) : undefined;
    });
  }
  const missingOut = run.outputs.filter((r) => !b.assign.get(r));
  if (missingOut.length) {
    return { result: { check, status: 'fail', kind: 'roleMissing', findings: [{ key: 'binder.missing', params: { role: missingOut[0], roles: missingOut.join(', '), found: 0 } }] }, decided };
  }
  return {
    result: {
      check,
      status: 'fail',
      kind: res.oscillating ? 'oscillation' : (run.seq?.kind ?? 'wrongOutput'),
      findings: [{ key: res.oscillating ? (run.seq?.oscKey ?? 'truth.oscillating') : (run.seq?.key ?? 'truth.wrongRow'), params: { row: i + 1, rows: run.rows.length }, row: cx, targets: cx.wrongParts.flatMap((w) => w.compIds) }],
      rows: run.rows.length,
    },
    decided,
  };
}

/** A `truth` check on a circuit with its binding */
export function runTruth(
  check: Extract<Check, { kind: 'truth' }>,
  components: CircuitComponentInstance[],
  wires: CircuitWire[],
  roles: readonly RoleSpec[],
  binding: Binding,
): RowRunResult {
  const roleOf = new Map(roles.map((r) => [r.role, r]));
  const ins = check.inputs.map((r) => roleOf.get(r) ?? { role: r, dir: 'in' as const, width: 1 });
  const rows = truthRows(ins, check.sample);
  return runRows({
    check,
    components,
    wires,
    roles,
    binding,
    inputs: check.inputs,
    outputs: check.outputs,
    rows,
    fast: check.fast,
    expected: (row) => {
      const out = check.expect(row);
      const e: Expected = {};
      for (const r of check.outputs) {
        const w = roleOf.get(r)?.width ?? 1;
        const m = (check.mask?.[r] ?? mask(w)) & mask(w);
        e[r] = out[r] === undefined ? undefined : { value: out[r] & mask(w), mask: m };
      }
      return e;
    },
  });
}

/**
 * A `vectors` check: the standard test-vector format with role names as columns (name or name[width]); x digits
 * in an output are don't-care bits. Combinational rows only (no <set>/<seq>: that is the later `sequence` check).
 */
export function runVectors(
  check: Extract<Check, { kind: 'vectors' }>,
  components: CircuitComponentInstance[],
  wires: CircuitWire[],
  roles: readonly RoleSpec[],
  binding: Binding,
): RowRunResult {
  const lines = check.text.split(/\r?\n/).map((l) => l.replace(/#.*/, '').trim()).filter(Boolean);
  const header = (lines[0] ?? '').split(/\s+/).map((t) => t.replace(/\[\d+\]$/, ''));
  const roleOf = new Map(roles.map((r) => [r.role, r]));
  const inputs = header.filter((h) => roleOf.get(h)?.dir === 'in');
  const outputs = header.filter((h) => roleOf.get(h)?.dir === 'out');
  const rows: Record<string, bigint>[] = [];
  const exps: Expected[] = [];
  for (const line of lines.slice(1)) {
    const tok = line.split(/\s+/);
    const row: Record<string, bigint> = {};
    const e: Expected = {};
    header.forEach((h, i) => {
      const r = roleOf.get(h);
      if (!r || tok[i] === undefined) return;
      const bits = parseVectorValue(tok[i], r.width, r.dir === 'out');
      if (typeof bits === 'string') return;
      const value = bits.reduce<bigint>((v, b, k) => (b === 1 ? v | (1n << BigInt(k)) : v), 0n);
      const m = bits.reduce<bigint>((v, b, k) => (b === 'X' ? v : v | (1n << BigInt(k))), 0n);
      if (r.dir === 'out') e[h] = { value, mask: m };
      else row[h] = value;
    });
    rows.push(row);
    exps.push(e);
  }
  return runRows({ check, components, wires, roles, binding, inputs, outputs, rows, expected: (_row, i) => exps[i] });
}

/**
 * The circuit with the bound input parts set to a row's values (the panel's "Apply this row"): each part takes the
 * bits as a test drives it (PartDefinition.test.drive). Returns new parts for the ones that changed.
 */
export function applyRowToParts(components: CircuitComponentInstance[], row: Counterexample): CircuitComponentInstance[] {
  const byId = new Map(components.map((c) => [c.id, c]));
  const changed = new Map<string, CircuitComponentInstance>();
  for (const cell of row.inputs) {
    const ids = row.binding[cell.role] ?? [];
    const v = cell.value ?? 0n;
    const per = ids.length > 1;
    ids.forEach((id, k) => {
      const c = changed.get(id) ?? byId.get(id);
      const drive = c && getPart(c.type)?.test?.drive;
      if (!c || !drive) return;
      const copy = { ...c, state: { ...c.state } };
      drive(copy, per ? [Number((v >> BigInt(k)) & 1n) as 0 | 1] : bitsOf(v, cell.width), cell.role);
      changed.set(id, copy);
    });
  }
  return components.map((c) => changed.get(c.id) ?? c);
}
