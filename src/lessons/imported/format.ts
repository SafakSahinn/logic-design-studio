// Teacher-written lessons (docs/design/lesson-mode.md section 9): the `.ldslesson` file. It is JSON: the lesson object
// as the TypeScript lessons have it, with two JSON alternatives for the parts that are functions there (behaviour as a
// `vectors` check, a test-vector table, instead of `truth` with an `expect` function; the starter as a circuit stored
// in the file, `{ kind: 'project' }`, instead of a builder), plus `texts: { en, tr }`, every text the lesson names, the
// one place texts travel inside a lesson. An optional `solution` (the author's own circuit) lets the importer check
// that the lesson can be passed.
//
// parseLessonFile validates a file and turns it into a Lesson whose text keys live under one prefix of the
// 'lesson.imported' namespace. Every problem is a locale key of the 'lessons' namespace ('imported.err.*') with the
// place in the file, so a teacher reads what to fix. Node-safe: no DOM.
import type { CircuitComponentInstance, CircuitWire, CustomSubcircuit } from '../../types/circuit';
import { COMPONENT_CATALOG } from '../../utils/componentModel';
import { CIRCUIT_PRESETS } from '../../presets';
import { parseVectorValue } from '../../utils/testVectorRunner';
import type { PartId } from '../../parts';
import type { BookRef, Check, DocLink, FailureKind, HintSpec, IcSpec, Lesson, Palette, PartForbid, ProgramExpect, RolePin, RoleSpec, SeqStep, Starter, Step, Target } from '../types';

export const LESSON_FILE_FORMAT = 'ldslesson';
export const LESSON_FILE_VERSION = 1;
/** The file name extension */
export const LESSON_FILE_EXT = '.ldslesson';

/** A circuit stored in a lesson file: parts, wires and the ICs they use */
export interface FileCircuit {
  components: CircuitComponentInstance[];
  wires: CircuitWire[];
  subcircuits?: CustomSubcircuit[];
}

/** The texts of a lesson file: nested objects of strings, by language */
export type LessonTexts = Partial<Record<'en' | 'tr', Record<string, unknown>>>;

export interface LessonFile {
  format: typeof LESSON_FILE_FORMAT;
  v: typeof LESSON_FILE_VERSION;
  /** The lesson: the Lesson type with JSON-only checks and starters, keys relative to `texts` */
  lesson: Record<string, unknown>;
  texts: LessonTexts;
  /** The author's reference circuit: checked on import, never shown */
  solution?: FileCircuit;
}

/** A problem found in a file: a 'lessons' locale key and its values */
export interface FileProblem {
  key: string;
  params?: Record<string, string | number>;
}

export type ParsedLessonFile =
  | { ok: true; lesson: Lesson; texts: { en: Record<string, unknown>; tr: Record<string, unknown> }; file: LessonFile; solution?: FileCircuit; warnings: FileProblem[] }
  | { ok: false; errors: FileProblem[] };

/** Check kinds a lesson file may use: the plain-data ones (truth needs a function) */
export const FILE_CHECK_KINDS: readonly string[] = ['roles', 'partCount', 'forbid', 'connected', 'noFloatingInputs', 'noConflicts', 'icDefined', 'icUsed', 'vectors', 'sequence', 'program', 'serial'];

/** Failure kinds a hint's `when` may name */
export const FILE_FAILURE_KINDS: readonly FailureKind[] = [
  'roleMissing', 'roleAmbiguous', 'forbiddenPart', 'tooFewParts', 'tooManyParts', 'notConnected', 'floatingInput', 'conflict',
  'oscillation', 'wrongOutput', 'icMissing', 'icPorts', 'icNotPure', 'icNotUsed', 'wrongSequence',
  'programSetup', 'programTimeout', 'programResult', 'programDiverged', 'serialFrame',
];

const MAX_ERRORS = 20;
const MAX_STEPS = 40;
const MAX_ROWS = 4096;
const MAX_PARTS = 20000;
const ID_RE = /^[A-Za-z][A-Za-z0-9_-]*(\.[A-Za-z0-9_-]+)*$/;
const TOKEN_RE = /^[A-Za-z_][A-Za-z0-9_]*$/;
const KEY_RE = /^[A-Za-z0-9_-]+(\.[A-Za-z0-9_-]+)*$/;

/** The text-key prefix of an imported lesson in the 'lesson.imported' namespace (i18n keys split at dots) */
export const importedKeyPrefix = (lessonId: string): string => `l_${lessonId.replace(/[^A-Za-z0-9_-]/g, '_')}`;

const isObj = (v: unknown): v is Record<string, unknown> => !!v && typeof v === 'object' && !Array.isArray(v);
const isStr = (v: unknown): v is string => typeof v === 'string';
const isInt = (v: unknown, min: number, max: number): v is number => typeof v === 'number' && Number.isInteger(v) && v >= min && v <= max;
const isKnownPart = (t: unknown): boolean => isStr(t) && !!(COMPONENT_CATALOG as Record<string, unknown>)[t];

/** A text by its dotted key in a nested texts object */
const textAt = (texts: Record<string, unknown> | undefined, key: string): string | undefined => {
  let o: unknown = texts;
  for (const k of key.split('.')) o = isObj(o) ? o[k] : undefined;
  return isStr(o) ? o : undefined;
};
const setTextAt = (texts: Record<string, unknown>, key: string, value: string): void => {
  const parts = key.split('.');
  let o = texts;
  for (const k of parts.slice(0, -1)) {
    if (!isObj(o[k])) o[k] = {};
    o = o[k] as Record<string, unknown>;
  }
  o[parts[parts.length - 1]] = value;
};

class Problems {
  list: FileProblem[] = [];
  add(key: string, path: string, params: Record<string, string | number> = {}): void {
    if (this.list.length < MAX_ERRORS) this.list.push({ key: `imported.err.${key}`, params: { path, ...params } });
  }
  get any(): boolean {
    return this.list.length > 0;
  }
}

/** A circuit of the file (starter, solution): parts of known types with pin lists, wires between them */
function readCircuit(v: unknown, path: string, p: Problems): FileCircuit | undefined {
  if (!isObj(v) || !Array.isArray(v.components) || !Array.isArray(v.wires)) {
    p.add('circuit', path);
    return undefined;
  }
  if (v.components.length > MAX_PARTS) {
    p.add('circuitSize', path, { max: MAX_PARTS });
    return undefined;
  }
  const ids = new Set<string>();
  const comps = (list: unknown[], at: string, ics: Set<string>): boolean => {
    for (let i = 0; i < list.length; i++) {
      const c = list[i];
      if (!isObj(c) || !isStr(c.id) || !Array.isArray(c.inputs) || !Array.isArray(c.outputs) || typeof c.x !== 'number' || typeof c.y !== 'number') {
        p.add('part', `${at}[${i}]`);
        return false;
      }
      if (!isKnownPart(c.type)) {
        p.add('partType', `${at}[${i}]`, { type: String(c.type) });
        return false;
      }
      if (c.type === 'subcircuit' && isObj(c.state) && isStr(c.state.subcircuitId)) ics.add(c.state.subcircuitId);
    }
    return true;
  };
  const wiresOk = (list: unknown[], at: string): boolean => {
    for (let i = 0; i < list.length; i++) {
      const w = list[i];
      if (!isObj(w) || !isStr(w.id) || !isStr(w.fromCompId) || !isStr(w.toCompId) || !isStr(w.fromPinId) || !isStr(w.toPinId)) {
        p.add('wire', `${at}[${i}]`);
        return false;
      }
    }
    return true;
  };
  const used = new Set<string>();
  if (!comps(v.components, `${path}.components`, used) || !wiresOk(v.wires, `${path}.wires`)) return undefined;
  for (const c of v.components as { id: string }[]) ids.add(c.id);
  for (let i = 0; i < v.wires.length; i++) {
    const w = v.wires[i] as CircuitWire;
    // (a wire segment between two wire points has no part at its ends)
    if ((w.fromCompId && !ids.has(w.fromCompId)) || (w.toCompId && !ids.has(w.toCompId))) {
      p.add('wireEnd', `${path}.wires[${i}]`);
      return undefined;
    }
  }
  let subcircuits: CustomSubcircuit[] | undefined;
  if (v.subcircuits !== undefined) {
    if (!Array.isArray(v.subcircuits)) {
      p.add('subcircuits', `${path}.subcircuits`);
      return undefined;
    }
    for (let i = 0; i < v.subcircuits.length; i++) {
      const d = v.subcircuits[i];
      const at = `${path}.subcircuits[${i}]`;
      if (!isObj(d) || !isStr(d.id) || !isStr(d.name) || !Array.isArray(d.components) || !Array.isArray(d.wires)) {
        p.add('subcircuit', at);
        return undefined;
      }
      if (!comps(d.components, `${at}.components`, used) || !wiresOk(d.wires, `${at}.wires`)) return undefined;
    }
    subcircuits = v.subcircuits as CustomSubcircuit[];
  }
  return { components: v.components as CircuitComponentInstance[], wires: v.wires as CircuitWire[], ...(subcircuits ? { subcircuits } : {}) };
}

function readRoles(v: unknown, path: string, p: Problems): RoleSpec[] {
  if (!Array.isArray(v) || v.length === 0) {
    p.add('roles', path);
    return [];
  }
  const out: RoleSpec[] = [];
  const seen = new Set<string>();
  v.forEach((r, i) => {
    const at = `${path}[${i}]`;
    if (!isObj(r) || !isStr(r.role) || !TOKEN_RE.test(r.role)) return p.add('role', at);
    if (seen.has(r.role)) return p.add('roleTwice', at, { role: r.role });
    seen.add(r.role);
    if (r.dir !== 'in' && r.dir !== 'out' && r.dir !== 'clock') return p.add('roleDir', at, { role: r.role });
    if (!isInt(r.width, 1, 64)) return p.add('roleWidth', at, { role: r.role });
    if (r.aliases !== undefined && (!Array.isArray(r.aliases) || !r.aliases.every(isStr))) return p.add('roleAliases', at, { role: r.role });
    if (r.group !== undefined && !isStr(r.group)) return p.add('roleGroup', at, { role: r.role });
    out.push({ role: r.role, dir: r.dir, width: r.width, ...(r.aliases ? { aliases: r.aliases as string[] } : {}), ...(r.group ? { group: r.group } : {}) });
  });
  return out;
}

/** A text key of the file, collected for the texts check */
function readKey(v: unknown, path: string, p: Problems, keys: Map<string, string>): string {
  if (!isStr(v) || !KEY_RE.test(v)) {
    p.add('key', path);
    return '';
  }
  if (!keys.has(v)) keys.set(v, path);
  return v;
}

function readVectors(text: unknown, roles: readonly RoleSpec[], path: string, p: Problems): void {
  if (!isStr(text)) return p.add('vectorsText', path);
  const lines = text.split(/\r?\n/).map((l, i) => ({ n: i + 1, t: l.replace(/#.*/, '').trim() })).filter((l) => l.t);
  if (lines.length < 2) return p.add('vectorsEmpty', path);
  if (lines.length - 1 > MAX_ROWS) return p.add('vectorsRows', path, { max: MAX_ROWS });
  const roleOf = new Map(roles.map((r) => [r.role, r]));
  const head = lines[0].t.split(/\s+/);
  const cols: RoleSpec[] = [];
  for (const h of head) {
    const m = /^(.*?)(?:\[(\d+)\])?$/.exec(h)!;
    const r = roleOf.get(m[1]);
    if (!r) return p.add('vectorsColumn', path, { column: m[1], roles: roles.map((x) => x.role).join(', ') });
    if (m[2] && Number(m[2]) !== r.width) return p.add('vectorsWidth', path, { column: m[1], width: r.width });
    cols.push(r);
  }
  if (!cols.some((c) => c.dir === 'in') || !cols.some((c) => c.dir === 'out')) return p.add('vectorsInOut', path);
  for (const line of lines.slice(1)) {
    const tok = line.t.split(/\s+/);
    if (tok.length !== cols.length) return p.add('vectorsCount', path, { line: line.n, count: tok.length, columns: cols.length });
    for (let i = 0; i < cols.length; i++) {
      if (cols[i].dir === 'out' && /^<dc>$/i.test(tok[i])) continue;
      const bits = parseVectorValue(tok[i], cols[i].width, cols[i].dir === 'out');
      if (isStr(bits)) return p.add('vectorsValue', path, { line: line.n, column: cols[i].role, message: bits });
    }
  }
}

interface Ctx {
  p: Problems;
  keys: Map<string, string>;
  roles: RoleSpec[];
  ics: Map<string, IcSpec>;
}

function readPartList(v: unknown, path: string, c: Ctx): PartId | PartId[] | undefined {
  const list = Array.isArray(v) ? v : [v];
  if (!list.length || !list.every(isKnownPart)) {
    c.p.add('partList', path, { parts: list.map(String).join(', ') });
    return undefined;
  }
  return Array.isArray(v) ? (v as PartId[]) : (v as PartId);
}

function readRolePin(v: unknown, path: string, c: Ctx): RolePin | undefined {
  if (!isObj(v)) return void c.p.add('pin', path);
  if ('role' in v) {
    if (!isStr(v.role) || !c.roles.some((r) => r.role === v.role)) return void c.p.add('unknownRole', path, { role: String(v.role) });
    return { role: v.role };
  }
  if ('ic' in v) {
    const spec = isStr(v.ic) ? c.ics.get(v.ic) : undefined;
    if (!spec) return void c.p.add('unknownIc', path, { ic: String(v.ic) });
    const ports = Array.isArray(v.port) ? v.port : [v.port];
    if (!ports.length || !ports.every((x) => isStr(x) && spec.ports.some((r) => r.role === x))) return void c.p.add('icPort', path, { ic: spec.id });
    return { ic: spec.id, port: v.port as string | string[] };
  }
  if ('part' in v) {
    const part = readPartList(v.part, `${path}.part`, c);
    if (!part || !isStr(v.pin)) return void c.p.add('pin', path);
    return { part, pin: v.pin };
  }
  if ('starterPart' in v && isStr(v.starterPart) && isStr(v.pin)) return { starterPart: v.starterPart, pin: v.pin };
  return void c.p.add('pin', path);
}

function readCheck(v: unknown, path: string, c: Ctx): Check | undefined {
  const { p } = c;
  if (!isObj(v) || !isStr(v.kind)) return void p.add('check', path);
  if (v.kind === 'truth') return void p.add('checkTruth', path);
  if (!FILE_CHECK_KINDS.includes(v.kind)) return void p.add('checkKind', path, { kind: v.kind, kinds: FILE_CHECK_KINDS.join(', ') });
  const roleNames = (list: unknown, at: string): string[] | undefined => {
    if (!Array.isArray(list) || !list.length) return void p.add('roleList', at);
    for (const r of list) if (!isStr(r) || !c.roles.some((x) => x.role === r)) return void p.add('unknownRole', at, { role: String(r) });
    return list as string[];
  };
  const icId = (id: unknown, at: string): string | undefined => {
    if (!isStr(id) || !c.ics.has(id)) return void p.add('unknownIc', at, { ic: String(id) });
    return id;
  };
  switch (v.kind) {
    case 'roles': {
      const roles = roleNames(v.roles, `${path}.roles`);
      return roles && { kind: 'roles', roles };
    }
    case 'partCount': {
      const part = readPartList(v.part, `${path}.part`, c);
      if ((v.min !== undefined && !isInt(v.min, 0, MAX_PARTS)) || (v.max !== undefined && !isInt(v.max, 0, MAX_PARTS))) return void p.add('minMax', path);
      if (v.deep !== undefined && typeof v.deep !== 'boolean') return void p.add('check', path);
      if (part === undefined) return undefined;
      return { kind: 'partCount', part, ...(v.min !== undefined ? { min: v.min as number } : {}), ...(v.max !== undefined ? { max: v.max as number } : {}), ...(v.deep !== undefined ? { deep: v.deep as boolean } : {}) };
    }
    case 'forbid':
      return { kind: 'forbid' };
    case 'noConflicts':
      return { kind: 'noConflicts' };
    case 'noFloatingInputs':
      if (v.scope !== undefined && v.scope !== 'all' && v.scope !== 'roles') return void p.add('check', path);
      return { kind: 'noFloatingInputs', ...(v.scope ? { scope: v.scope } : {}) };
    case 'connected': {
      const from = readRolePin(v.from, `${path}.from`, c);
      const to = readRolePin(v.to, `${path}.to`, c);
      return from && to ? { kind: 'connected', from, to } : undefined;
    }
    case 'icDefined': {
      const spec = c.ics.get(isStr(v.id) ? v.id : '');
      return spec ? { kind: 'icDefined', ...spec } : void p.add('unknownIc', path, { ic: String(v.id) });
    }
    case 'icUsed': {
      const ic = icId(v.ic, `${path}.ic`);
      if (v.min !== undefined && !isInt(v.min, 0, MAX_PARTS)) return void p.add('minMax', path);
      return ic ? { kind: 'icUsed', ic, ...(v.min !== undefined ? { min: v.min } : {}) } : undefined;
    }
    case 'vectors': {
      let roles: readonly RoleSpec[] = c.roles;
      let on: Extract<Check, { kind: 'vectors' }>['on'];
      if (v.on !== undefined) {
        if (!isObj(v.on) || (v.on.kind !== 'canvas' && v.on.kind !== 'ic')) return void p.add('subject', `${path}.on`);
        if (v.on.kind === 'ic') {
          const ic = icId(v.on.ic, `${path}.on.ic`);
          if (!ic) return undefined;
          roles = c.ics.get(ic)!.ports;
          on = { kind: 'ic', ic };
        } else on = { kind: 'canvas' };
      }
      const before = p.list.length;
      readVectors(v.text, roles, `${path}.text`, p);
      return p.list.length > before ? undefined : { kind: 'vectors', text: v.text as string, ...(on ? { on } : {}) };
    }
    case 'sequence':
      return readSequence(v, path, c);
    case 'program':
      return readProgram(v, path, c);
    case 'serial':
      return readSerial(v, path, c);
  }
  return undefined;
}

/** A value of a sequence step: a whole number from 0, or a text in decimal, 0x hex or 0b binary */
function readSeqValue(v: unknown): bigint | undefined {
  if (typeof v === 'number') return Number.isSafeInteger(v) && v >= 0 ? BigInt(v) : undefined;
  if (!isStr(v)) return undefined;
  const t = v.trim().replace(/_/g, '');
  if (!/^(0x[0-9a-f]+|0b[01]+|[0-9]+)$/i.test(t)) return undefined;
  return BigInt(t);
}

/**
 * The `sequence` check: { kind, on?, inputs, outputs, clock?, steps: [{ set?, tick?, expect? }] }, the roles named as
 * the subject has them (the lesson's roles, or the IC's ports), values as readSeqValue reads them
 */
function readSequence(v: Record<string, unknown>, path: string, c: Ctx): Check | undefined {
  const { p } = c;
  let roles: readonly RoleSpec[] = c.roles;
  let on: Extract<Check, { kind: 'sequence' }>['on'];
  if (v.on !== undefined) {
    if (!isObj(v.on) || (v.on.kind !== 'canvas' && v.on.kind !== 'ic')) return void p.add('subject', `${path}.on`);
    if (v.on.kind === 'ic') {
      const spec = isStr(v.on.ic) ? c.ics.get(v.on.ic) : undefined;
      if (!spec) return void p.add('unknownIc', `${path}.on.ic`, { ic: String(v.on.ic) });
      roles = spec.ports;
      on = { kind: 'ic', ic: spec.id };
    } else on = { kind: 'canvas' };
  }
  const names = (list: unknown, at: string, need: boolean): string[] | undefined => {
    if (list === undefined && !need) return [];
    if (!Array.isArray(list) || (need && !list.length)) return void p.add('roleList', at);
    for (const r of list) if (!isStr(r) || !roles.some((x) => x.role === r)) return void p.add('unknownRole', at, { role: String(r) });
    return list as string[];
  };
  const inputs = names(v.inputs, `${path}.inputs`, false);
  const outputs = names(v.outputs, `${path}.outputs`, true);
  if (v.clock !== undefined && (!isStr(v.clock) || !roles.some((x) => x.role === v.clock))) return void p.add('unknownRole', `${path}.clock`, { role: String(v.clock) });
  if (!inputs || !outputs) return undefined;
  const clock = v.clock as string | undefined;
  if (!Array.isArray(v.steps) || !v.steps.length) return void p.add('seqSteps', `${path}.steps`);
  if (v.steps.length > MAX_ROWS) return void p.add('vectorsRows', `${path}.steps`, { max: MAX_ROWS });
  const width = (role: string) => roles.find((x) => x.role === role)?.width ?? 1;
  const before = p.list.length;
  const values = (m: unknown, allowed: string[], at: string): Record<string, bigint> | undefined => {
    if (m === undefined) return undefined;
    if (!isObj(m)) return void p.add('seqStep', at);
    const out: Record<string, bigint> = {};
    for (const [role, raw] of Object.entries(m)) {
      if (!allowed.includes(role)) return void p.add('seqRole', `${at}.${role}`, { role, roles: allowed.join(', ') });
      const n = readSeqValue(raw);
      const w = width(role);
      if (n === undefined || n >= 1n << BigInt(w)) return void p.add('seqValue', `${at}.${role}`, { value: String(raw), width: w });
      out[role] = n;
    }
    return out;
  };
  const steps: SeqStep[] = [];
  v.steps.forEach((st, i) => {
    const at = `${path}.steps[${i}]`;
    if (!isObj(st) || (st.tick !== undefined && typeof st.tick !== 'boolean')) return p.add('seqStep', at);
    const set = values(st.set, clock ? [...inputs, clock] : inputs, `${at}.set`);
    const expect = values(st.expect, outputs, `${at}.expect`);
    steps.push({ ...(set ? { set } : {}), ...(st.tick ? { tick: true } : {}), ...(expect ? { expect } : {}) });
  });
  if (p.list.length > before) return undefined;
  return { kind: 'sequence', inputs, outputs, ...(clock ? { clock } : {}), steps, ...(on ? { on } : {}) };
}

const MAX_ASM = 65536;
const MAX_CYCLES = 1_000_000;
const isWord = (v: unknown): v is number => isInt(v, 0, 0xffffffff);
const isLabel = (v: unknown): v is string => isStr(v) && v.length > 0 && v.length <= 80;

/** A `program` check: assembly only (a file carries no code), what the run must leave */
function readProgram(v: Record<string, unknown>, path: string, c: Ctx): Check | undefined {
  const { p } = c;
  if (!isObj(v.program) || !isStr(v.program.asm) || v.program.asm.length > MAX_ASM) return void p.add('check', `${path}.program`);
  if (!isInt(v.cycles, 1, MAX_CYCLES)) return void p.add('check', `${path}.cycles`);
  if (v.until !== undefined && v.until !== 'halt' && v.until !== 'cycles') return void p.add('check', `${path}.until`);
  if (v.hold !== undefined && (!Array.isArray(v.hold) || !v.hold.every(isLabel))) return void p.add('check', `${path}.hold`);
  if (!Array.isArray(v.expect)) return void p.add('check', `${path}.expect`);
  const expect: ProgramExpect[] = [];
  for (const [i, e] of v.expect.entries()) {
    const at = `${path}.expect[${i}]`;
    if (!isObj(e)) return void p.add('check', at);
    if (e.kind === 'lockstep') expect.push({ kind: 'lockstep' });
    else if (e.kind === 'tty' && isStr(e.text) && e.text.length <= 4096) expect.push({ kind: 'tty', text: e.text });
    else if (e.kind === 'matrix' && isLabel(e.label) && Array.isArray(e.rows) && e.rows.length <= 256 && e.rows.every(isWord)) expect.push({ kind: 'matrix', label: e.label, rows: e.rows as number[] });
    else if (e.kind === 'register' && isLabel(e.label) && isWord(e.value) && (e.mask === undefined || isWord(e.mask)) && (e.pin === undefined || isStr(e.pin)) && (e.part === undefined || isKnownPart(e.part)))
      expect.push({ kind: 'register', label: e.label, value: e.value, ...(e.mask !== undefined ? { mask: e.mask as number } : {}), ...(isStr(e.pin) ? { pin: e.pin } : {}), ...(e.part !== undefined ? { part: e.part as PartId } : {}) });
    else return void p.add('check', at);
  }
  return {
    kind: 'program',
    program: { asm: v.program.asm },
    cycles: v.cycles,
    expect,
    ...(v.hold ? { hold: v.hold as string[] } : {}),
    ...(v.until ? { until: v.until as 'halt' | 'cycles' } : {}),
  };
}

/** A `serial` check: the line's mode, the bytes, the bit time and the roles it drives or reads */
function readSerial(v: Record<string, unknown>, path: string, c: Ctx): Check | undefined {
  const { p } = c;
  if (v.mode !== 'tx' && v.mode !== 'rx' && v.mode !== 'echo') return void p.add('check', `${path}.mode`);
  if (!Array.isArray(v.bytes) || !v.bytes.length || v.bytes.length > 256 || !v.bytes.every((b) => isInt(b, 0, 255))) return void p.add('check', `${path}.bytes`);
  if (!isInt(v.bitCycles, 1, 1024)) return void p.add('check', `${path}.bitCycles`);
  if (v.hold !== undefined && !isInt(v.hold, 1, 100_000)) return void p.add('check', `${path}.hold`);
  const roles: Partial<Record<'data' | 'send' | 'dout' | 'avail' | 'read', string>> = {};
  for (const k of ['data', 'send', 'dout', 'avail', 'read'] as const) {
    const r = v[k];
    if (r === undefined) continue;
    if (!isStr(r) || !c.roles.some((x) => x.role === r)) return void p.add('unknownRole', `${path}.${k}`, { role: String(r) });
    roles[k] = r;
  }
  return { kind: 'serial', mode: v.mode, bytes: v.bytes as number[], bitCycles: v.bitCycles, ...(v.hold !== undefined ? { hold: v.hold as number } : {}), ...roles };
}

function readTarget(v: unknown, path: string, c: Ctx): Target | undefined {
  if (!isObj(v)) return void c.p.add('target', path);
  switch (v.kind) {
    case 'toolbox':
      return isKnownPart(v.part) ? { kind: 'toolbox', part: v.part as PartId } : void c.p.add('partList', path, { parts: String(v.part) });
    case 'toolboxIc':
      return isStr(v.ic) && c.ics.has(v.ic) ? { kind: 'toolboxIc', ic: v.ic } : void c.p.add('unknownIc', path, { ic: String(v.ic) });
    case 'starterPart':
      return isStr(v.id) ? { kind: 'starterPart', id: v.id, ...(isStr(v.pin) ? { pin: v.pin } : {}) } : void c.p.add('target', path);
    case 'role':
      return isStr(v.role) && c.roles.some((r) => r.role === v.role) ? { kind: 'role', role: v.role } : void c.p.add('unknownRole', path, { role: String(v.role) });
    case 'failing':
      return { kind: 'failing' };
  }
  return void c.p.add('target', path);
}

function readIcSpec(v: unknown, path: string, c: Ctx): IcSpec | undefined {
  if (!isObj(v) || !isStr(v.id) || !TOKEN_RE.test(v.id)) return void c.p.add('icId', path);
  const ports = readRoles(v.ports, `${path}.ports`, c.p);
  if (!ports.length) return undefined;
  return { id: v.id, ports, ...(v.pure !== undefined ? { pure: v.pure === true } : {}), ...(v.reference !== undefined ? { reference: v.reference === true } : {}) };
}

function readStarter(v: unknown, path: string, p: Problems): Starter | undefined {
  if (v === undefined) return { kind: 'empty' };
  if (!isObj(v)) return void p.add('starter', path);
  if (v.kind === 'empty') return { kind: 'empty' };
  if (v.kind === 'preset') {
    if (!isStr(v.presetId) || !CIRCUIT_PRESETS.some((x) => x.id === v.presetId)) return void p.add('starterPreset', path, { preset: String(v.presetId) });
    return { kind: 'preset', presetId: v.presetId };
  }
  if (v.kind === 'project') {
    const circuit = readCircuit(v, path, p);
    return circuit && { kind: 'project', ...circuit };
  }
  return void p.add('starterKind', path, { kind: String(v.kind) });
}

/** Reads a lesson file (its text, or the parsed JSON) */
export function parseLessonFile(input: string | unknown): ParsedLessonFile {
  const p = new Problems();
  let data: unknown = input;
  if (typeof input === 'string') {
    try {
      data = JSON.parse(input);
    } catch (e) {
      return { ok: false, errors: [{ key: 'imported.err.json', params: { message: e instanceof Error ? e.message : String(e) } }] };
    }
  }
  if (!isObj(data) || data.format !== LESSON_FILE_FORMAT) return { ok: false, errors: [{ key: 'imported.err.notLesson' }] };
  if (data.v !== LESSON_FILE_VERSION) return { ok: false, errors: [{ key: 'imported.err.fileVersion', params: { v: String(data.v), supported: LESSON_FILE_VERSION } }] };
  const L = data.lesson;
  if (!isObj(L)) return { ok: false, errors: [{ key: 'imported.err.noLesson' }] };
  if (!isStr(L.id) || L.id.length > 80 || !ID_RE.test(L.id)) p.add('id', 'lesson.id');
  if (L.version !== undefined && !isInt(L.version, 1, 1e6)) p.add('version', 'lesson.version');
  if (L.minutes !== undefined && !isInt(L.minutes, 1, 600)) p.add('minutes', 'lesson.minutes');
  const keys = new Map<string, string>();
  const c: Ctx = { p, keys, roles: readRoles(L.roles, 'lesson.roles', p), ics: new Map() };
  const titleKey = readKey(L.titleKey ?? 'title', 'lesson.titleKey', p, keys);
  const summaryKey = readKey(L.summaryKey ?? 'summary', 'lesson.summaryKey', p, keys);
  let requires: string[] | undefined;
  if (L.requires !== undefined) {
    if (!Array.isArray(L.requires) || !L.requires.every(isStr)) p.add('requires', 'lesson.requires');
    else requires = L.requires as string[];
  }
  let docs: DocLink[] | undefined;
  if (L.docs !== undefined) {
    if (!Array.isArray(L.docs) || !L.docs.every((d) => isObj(d) && isStr(d.doc) && (d.chapter === undefined || isInt(d.chapter, 1, 99)))) p.add('docs', 'lesson.docs');
    else docs = (L.docs as Record<string, unknown>[]).map((d) => ({ doc: d.doc as string, ...(d.chapter !== undefined ? { chapter: d.chapter as number } : {}), ...(isStr(d.anchor) ? { anchor: d.anchor } : {}) }));
  }
  let book: BookRef[] | undefined;
  if (L.book !== undefined) {
    if (!Array.isArray(L.book)) p.add('book', 'lesson.book');
    else {
      book = [];
      L.book.forEach((b, i) => {
        const at = `lesson.book[${i}]`;
        if (!isObj(b) || !isStr(b.section)) return p.add('book', at);
        if (b.url !== undefined && (!isStr(b.url) || !/^https:\/\//.test(b.url))) return p.add('bookUrl', at);
        book!.push({ section: b.section, titleKey: readKey(b.titleKey, `${at}.titleKey`, p, keys), ...(isStr(b.url) ? { url: b.url } : {}) });
      });
    }
  }
  const starter = readStarter(L.starter, 'lesson.starter', p);
  // lesson ICs: the `ics` list and every step's icDefined, before the checks that name them
  if (L.ics !== undefined) {
    if (!Array.isArray(L.ics)) p.add('ics', 'lesson.ics');
    else
      L.ics.forEach((s, i) => {
        const spec = readIcSpec(s, `lesson.ics[${i}]`, c);
        if (spec) c.ics.set(spec.id, spec);
      });
  }
  const stepsIn = Array.isArray(L.steps) ? L.steps : [];
  stepsIn.forEach((s, i) => {
    if (!isObj(s) || !Array.isArray(s.checks)) return;
    s.checks.forEach((k, j) => {
      if (isObj(k) && k.kind === 'icDefined') {
        const spec = readIcSpec(k, `lesson.steps[${i}].checks[${j}]`, c);
        if (spec) c.ics.set(spec.id, spec);
      }
    });
  });
  let palette: Palette | undefined;
  if (L.palette !== undefined) {
    if (!isObj(L.palette)) p.add('palette', 'lesson.palette');
    else {
      palette = {};
      if (L.palette.suggest !== undefined) {
        if (!Array.isArray(L.palette.suggest) || !L.palette.suggest.every(isKnownPart)) p.add('partList', 'lesson.palette.suggest', { parts: String(L.palette.suggest) });
        else palette.suggest = L.palette.suggest as Palette['suggest'];
      }
      if (L.palette.forbid !== undefined) {
        if (!Array.isArray(L.palette.forbid)) p.add('palette', 'lesson.palette.forbid');
        else {
          palette.forbid = [];
          L.palette.forbid.forEach((f, i) => {
            const at = `lesson.palette.forbid[${i}]`;
            if (!isObj(f)) return p.add('forbid', at);
            const partOk = f.part === undefined || f.part === 'anyIc' || f.part === 'hdl' || isKnownPart(f.part);
            if (!partOk || (f.part === undefined && !isStr(f.ic)) || (f.ic !== undefined && !isStr(f.ic))) return p.add('forbid', at);
            const entry: PartForbid = { reasonKey: readKey(f.reasonKey, `${at}.reasonKey`, p, keys) };
            if (f.part !== undefined) entry.part = f.part as PartForbid['part'];
            if (isStr(f.ic)) entry.ic = f.ic;
            if (typeof f.deep === 'boolean') entry.deep = f.deep;
            palette!.forbid!.push(entry);
          });
        }
      }
    }
  }
  if (!Array.isArray(L.steps) || L.steps.length === 0) p.add('steps', 'lesson.steps');
  else if (L.steps.length > MAX_STEPS) p.add('stepsMany', 'lesson.steps', { max: MAX_STEPS });
  const steps: Step[] = [];
  const stepIds = new Set<string>();
  stepsIn.forEach((s, i) => {
    const at = `lesson.steps[${i}]`;
    if (!isObj(s) || !isStr(s.id) || !TOKEN_RE.test(s.id)) return p.add('stepId', at);
    if (stepIds.has(s.id)) return p.add('stepTwice', at, { step: s.id });
    stepIds.add(s.id);
    const textKey = readKey(s.textKey ?? `${s.id}.text`, `${at}.textKey`, p, keys);
    const learnedKey = s.learnedKey === undefined ? undefined : readKey(s.learnedKey, `${at}.learnedKey`, p, keys);
    const hints: HintSpec[] = [];
    if (s.hints !== undefined && !Array.isArray(s.hints)) p.add('hints', `${at}.hints`);
    (Array.isArray(s.hints) ? s.hints : []).forEach((h, j) => {
      const hat = `${at}.hints[${j}]`;
      if (!isObj(h) || (h.level !== 1 && h.level !== 2 && h.level !== 3)) return p.add('hint', hat);
      if (h.when !== undefined && !FILE_FAILURE_KINDS.includes(h.when as FailureKind)) return p.add('hintWhen', hat, { when: String(h.when) });
      hints.push({ key: readKey(h.key, `${hat}.key`, p, keys), level: h.level, ...(h.when ? { when: h.when as FailureKind } : {}) });
    });
    const highlight: Target[] = [];
    if (s.highlight !== undefined && !Array.isArray(s.highlight)) p.add('target', `${at}.highlight`);
    (Array.isArray(s.highlight) ? s.highlight : []).forEach((t, j) => {
      const target = readTarget(t, `${at}.highlight[${j}]`, c);
      if (target) highlight.push(target);
    });
    if (!Array.isArray(s.checks) || s.checks.length === 0) return p.add('checks', `${at}.checks`);
    const checks: Check[] = [];
    s.checks.forEach((k, j) => {
      const check = readCheck(k, `${at}.checks[${j}]`, c);
      if (check) checks.push(check);
    });
    if (s.auto !== undefined && typeof s.auto !== 'boolean') p.add('auto', `${at}.auto`);
    steps.push({ id: s.id, textKey, ...(learnedKey ? { learnedKey } : {}), hints, ...(highlight.length ? { highlight } : {}), checks, ...(s.auto !== undefined ? { auto: s.auto === true } : {}) });
  });
  // texts: every key the lesson names, in English or Turkish (the other language takes it over)
  const texts = isObj(data.texts) ? data.texts : undefined;
  if (!texts) p.add('texts', 'texts');
  const en = isObj(texts?.en) ? (texts!.en as Record<string, unknown>) : {};
  const tr = isObj(texts?.tr) ? (texts!.tr as Record<string, unknown>) : {};
  const warnings: FileProblem[] = [];
  const outEn: Record<string, unknown> = {};
  const outTr: Record<string, unknown> = {};
  const missing: string[] = [];
  let copiedToTr = 0;
  let copiedToEn = 0;
  for (const key of keys.keys()) {
    const a = textAt(en, key);
    const b = textAt(tr, key);
    if (a === undefined && b === undefined) {
      missing.push(key);
      continue;
    }
    if (a === undefined) copiedToEn++;
    if (b === undefined) copiedToTr++;
    setTextAt(outEn, key, a ?? b!);
    setTextAt(outTr, key, b ?? a!);
  }
  if (missing.length) p.add('textsMissing', 'texts', { keys: missing.slice(0, 6).join(', ') + (missing.length > 6 ? ', …' : ''), count: missing.length });
  if (copiedToTr) warnings.push({ key: 'imported.warn.noTr', params: { count: copiedToTr } });
  if (copiedToEn) warnings.push({ key: 'imported.warn.noEn', params: { count: copiedToEn } });
  let solution: FileCircuit | undefined;
  if (data.solution !== undefined) solution = readCircuit(data.solution, 'solution', p);
  if (p.any || !starter) return { ok: false, errors: p.list.length ? p.list : [{ key: 'imported.err.starter', params: { path: 'lesson.starter' } }] };

  // the keys under the lesson's prefix of the 'lesson.imported' namespace
  const id = L.id as string;
  const pre = importedKeyPrefix(id);
  const k = (key: string) => `${pre}.${key}`;
  const lesson: Lesson = {
    id,
    version: (L.version as number | undefined) ?? 1,
    titleKey: k(titleKey),
    summaryKey: k(summaryKey),
    minutes: (L.minutes as number | undefined) ?? 10,
    ...(requires ? { requires } : {}),
    ...(docs ? { docs } : {}),
    ...(book ? { book: book.map((b) => ({ ...b, titleKey: k(b.titleKey) })) } : {}),
    starter,
    roles: c.roles,
    ...(palette ? { palette: { ...palette, ...(palette.forbid ? { forbid: palette.forbid.map((f) => ({ ...f, reasonKey: k(f.reasonKey) })) } : {}) } } : {}),
    ...(c.ics.size ? { ics: [...c.ics.values()] } : {}),
    steps: steps.map((s) => ({
      ...s,
      textKey: k(s.textKey),
      ...(s.learnedKey ? { learnedKey: k(s.learnedKey) } : {}),
      hints: s.hints.map((h) => ({ ...h, key: k(h.key) })),
    })),
  };
  return { ok: true, lesson, texts: { en: { [pre]: outEn }, tr: { [pre]: outTr } }, file: data as unknown as LessonFile, solution, warnings };
}
