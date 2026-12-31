// What a check run reports (design section 4.1 step 5): per check pass / fail / pending, a failure kind and findings
// that name locale keys of the 'lessons' namespace (reasonKey: of the series namespace) and point at parts.
import type { SignalValue } from '../../types/logic';
import type { Check, FailureKind } from '../types';
import type { Binding } from './binder';

/** One role's values in a counterexample row */
export interface RowCell {
  role: string;
  width: number;
  /** Inputs and expected outputs */
  value?: bigint;
  /** Outputs: bits as read, LSB first */
  actual?: SignalValue[];
  /** Outputs: the compared bits (a `mask`); all bits when unset */
  mask?: bigint;
  /** Outputs: matched */
  ok?: boolean;
}

export interface Counterexample {
  inputs: RowCell[];
  outputs: RowCell[];
  /** The circuit oscillated on this row */
  oscillating?: boolean;
  /** Component ids of the bound inputs and of the wrong outputs, for the overlay */
  inputParts: { role: string; compIds: string[] }[];
  wrongParts: { role: string; compIds: string[] }[];
  /** The binding the row was run with (open roles decided) */
  binding: Record<string, string[]>;
  /** A sequence check: the steps up to the wrong one (inputs in `inputs` are the wrong step's) */
  trace?: SeqTraceStep[];
}

/** One step of a sequence counterexample */
export interface SeqTraceStep {
  /** 1-based step number */
  step: number;
  /** The inputs as they were at this step (the clock role left out) */
  inputs: RowCell[];
  /** A clock cycle ran at this step */
  tick: boolean;
  /** The clock's level at this step before any cycle (a step can hold it high) */
  clock?: bigint;
  /** The checked outputs: expected and read */
  outputs: RowCell[];
}

export interface Finding {
  /** 'lessons' namespace key */
  key: string;
  params?: Record<string, string | number>;
  /** Series key of a forbid reason */
  reasonKey?: string;
  /** A part type the finding is about (toolbox highlight) */
  part?: string;
  /** An IC id the finding is about */
  ic?: string;
  /** Component ids to outline */
  targets?: string[];
  /** Pin ids to ring */
  pins?: string[];
  row?: Counterexample;
}

export interface CheckResult {
  check: Check;
  /** pending: a behavioural check not run on this pass (it runs on Check); skipped: a role it needs is missing */
  status: 'pass' | 'fail' | 'pending' | 'skipped';
  kind?: FailureKind;
  findings: Finding[];
  /** A short line for a passed check ("found IC Half adder") */
  note?: Finding;
  /** Rows a behavioural check ran */
  rows?: number;
}

export interface StepReport {
  stepId: string;
  passed: boolean;
  /** Only structural checks ran (behavioural ones pending) and they passed */
  structuralPassed: boolean;
  /** The canvas binding (open roles as the first behavioural check decided them) */
  binding: Binding;
  /** Roles decided by the behaviour: role -> component ids */
  decided: Record<string, string[]>;
  results: CheckResult[];
  firstFailure?: CheckResult;
  ms: number;
}
