// The check pipeline of one step (design section 4.1): bind the roles, run the structural checks, then (on request)
// the behavioural ones. A role that cannot be bound fails the checks that need it with the binder's finding, and no
// behavioural check runs while a structural one fails.
import type { Check, Lesson, RoleSpec, Step } from '../types';
import { isBehavioural, stepRoles } from '../types';
import { runTruth, runVectors, type RowRunResult } from './behaviour';
import { runSequence } from './sequence';
import { bindRoles, circuitCandidates, roleProblem, roleUsable, type Binding } from './binder';
import { buildHarness, findIc, harnessRoles, icSpecOf } from './ics';
import { runOsProgram } from './osProgram';
import { runProgram } from './program';
import { runSerial, serialRoles } from './serial';
import type { CheckResult, StepReport } from './report';
import {
  binderFinding,
  checkConflicts,
  checkConnected,
  checkFloating,
  checkForbid,
  checkIcDefined,
  checkIcUsed,
  checkPartCount,
  checkRoles,
} from './structural';
import type { LessonWorkspace } from './workspace';

export interface RunOptions {
  /** Run the behavioural checks too (the Check button, or an auto step) */
  behaviour: boolean;
  /** Roles the student bound by hand: role -> component id */
  overrides?: Record<string, string>;
}

/** The canvas binding of a lesson in a workspace (of a step's own signals, when it names them) */
export function bindCanvas(lesson: Lesson, ws: LessonWorkspace, overrides?: Record<string, string>, step?: Step): Binding {
  return bindRoles(step ? stepRoles(lesson, step) : lesson.roles, circuitCandidates(ws.components, ws.wires), overrides);
}

/** Roles of the canvas a check needs */
function rolesNeeded(check: Check): string[] {
  switch (check.kind) {
    case 'roles':
      return check.roles;
    case 'connected':
      return [check.from, check.to].flatMap((p) => ('role' in p ? [p.role] : []));
    case 'truth':
      return check.on?.kind === 'ic' ? [] : [...check.inputs, ...check.outputs];
    case 'sequence':
      return check.on?.kind === 'ic' ? [] : [...check.inputs, ...(check.clock ? [check.clock] : []), ...check.outputs];
    case 'vectors':
      return check.on?.kind === 'ic' ? [] : (check.text.split(/\r?\n/).find((l) => l.replace(/#.*/, '').trim()) ?? '').trim().split(/\s+/).map((t) => t.replace(/\[\d+\]$/, ''));
    case 'serial':
      return serialRoles(check);
    default:
      return [];
  }
}

function runStructural(check: Check, lesson: Lesson, step: Step, ws: LessonWorkspace, binding: Binding): CheckResult {
  switch (check.kind) {
    case 'roles':
      return checkRoles(check, binding);
    case 'partCount':
      return checkPartCount(check, ws);
    case 'forbid':
      return checkForbid(check, lesson, ws);
    case 'connected':
      return checkConnected(check, lesson, ws, binding);
    case 'noFloatingInputs':
      return checkFloating(check, ws, binding, step.checks.flatMap((c) => ((c.kind === 'truth' || c.kind === 'sequence') && c.on?.kind !== 'ic' ? c.outputs : [])));
    case 'noConflicts':
      return checkConflicts(check, ws);
    case 'icDefined':
      return checkIcDefined(check, ws);
    case 'icUsed':
      return checkIcUsed(check, lesson, ws);
    default:
      return { check, status: 'pending', findings: [] };
  }
}

function runBehaviour(check: Extract<Check, { kind: 'truth' | 'vectors' | 'sequence' | 'program' | 'serial' }>, lesson: Lesson, step: Step, ws: LessonWorkspace, binding: Binding): RowRunResult {
  if (check.kind === 'program') return { result: check.machine === 'os' ? runOsProgram(check, ws) : runProgram(check, ws), decided: {} };
  if (check.kind === 'serial') return { result: runSerial(check, ws, binding), decided: {} };
  let components = ws.components;
  let wires = ws.wires;
  let roles: readonly RoleSpec[] = stepRoles(lesson, step);
  let b = binding;
  if (check.on?.kind === 'ic') {
    const spec = icSpecOf(lesson, check.on.ic);
    const match = spec ? findIc(ws, spec).match : undefined;
    if (!spec || !match) return { result: { check, status: 'fail', kind: 'icMissing', findings: [{ key: 'ic.missing', params: { ports: spec?.ports.map((r) => r.role).join(', ') ?? check.on.ic } }] }, decided: {} };
    const h = buildHarness(match.def, match);
    components = h.components;
    wires = h.wires;
    roles = harnessRoles(spec);
    b = bindRoles(roles, circuitCandidates(components, wires));
    for (const role of rolesNeeded({ ...check, on: undefined })) {
      if (roleUsable(b, role)) continue;
      const p = roleProblem(b, role);
      return { result: { check, status: 'fail', kind: 'icPorts', findings: [p ? binderFinding(p, role) : { key: 'binder.missing', params: { role, roles: role, found: 0 } }] }, decided: {} };
    }
  }
  if (check.kind === 'sequence') return runSequence(check, components, wires, roles, b);
  return check.kind === 'truth' ? runTruth(check, components, wires, roles, b) : runVectors(check, components, wires, roles, b);
}

/** Runs the checks of a step on the workspace */
export function runStep(lesson: Lesson, step: Step, ws: LessonWorkspace, opts: RunOptions): StepReport {
  const t0 = typeof performance !== 'undefined' ? performance.now() : 0;
  const binding = bindCanvas(lesson, ws, opts.overrides, step);
  const results: CheckResult[] = [];
  const decided: Record<string, string[]> = {};
  // a needed role that is missing fails the check with the binder's finding
  const roleFailure = (check: Check): CheckResult | undefined => {
    for (const role of rolesNeeded(check)) {
      if (roleUsable(binding, role)) continue;
      const p = roleProblem(binding, role);
      return { check, status: 'fail', kind: p?.kind ?? 'roleMissing', findings: [p ? binderFinding(p, role) : { key: 'binder.missing', params: { role, roles: role, found: 0 } }] };
    }
    return undefined;
  };
  for (const check of step.checks) {
    if (isBehavioural(check)) continue;
    results.push(check.kind === 'roles' ? checkRoles(check, binding) : (roleFailure(check) ?? runStructural(check, lesson, step, ws, binding)));
  }
  const structuralPassed = results.every((r) => r.status === 'pass');
  const behaviour = opts.behaviour || step.auto === true;
  for (const check of step.checks) {
    if (!isBehavioural(check)) continue;
    const missing = roleFailure(check);
    if (missing) {
      results.push(missing);
      continue;
    }
    if (!behaviour || !structuralPassed) {
      results.push({ check, status: 'pending', findings: [] });
      continue;
    }
    const r = runBehaviour(check, lesson, step, ws, binding);
    if (!('on' in check) || check.on?.kind !== 'ic') Object.assign(decided, r.decided);
    results.push(r.result);
  }
  // results in the step's check order
  results.sort((a, b) => step.checks.indexOf(a.check) - step.checks.indexOf(b.check));
  const firstFailure = results.find((r) => r.status === 'fail');
  const passed = results.every((r) => r.status === 'pass');
  const t1 = typeof performance !== 'undefined' ? performance.now() : 0;
  return { stepId: step.id, passed, structuralPassed, binding, decided, results, firstFailure, ms: Math.round(t1 - t0) };
}
