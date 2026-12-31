// The author tool (design section 6 step 1): a `.ldslesson` file made from the active sheet. The sheet is the
// lesson's solution: its inputs and outputs become the roles (named as the test vectors name them, the HDL port names),
// its truth table the step's `vectors` check, and the starter holds the same inputs and outputs, unwired, for the
// student to build between. Texts come in both languages as a first draft the teacher rewrites. Node-safe: no DOM.
import i18n, { SUPPORTED_LANGUAGES } from '../../i18n';
import type { CircuitComponentInstance, CircuitWire, CustomSubcircuit } from '../../types/circuit';
import type { SignalValue } from '../../types/logic';
import { evaluateTestRows, getTestSignals, type TvRow } from '../../utils/testVectorRunner';
import { getSubcircuitDefinition } from '../../utils/subcircuitManager';
import { LESSONS_NAMESPACE } from '../ns';
import { LESSON_FILE_FORMAT, LESSON_FILE_VERSION, type LessonFile } from './format';

/** Inputs of a made lesson, in bits: every combination is a row of its table */
export const AUTHOR_MAX_INPUT_BITS = 12;

/** Parts that only carry signals: not suggested in the toolbox */
const IO_LIKE = new Set(['switch', 'switchSmall', 'pushbutton', 'pushbuttonSmall', 'led', 'ledSmall', 'probe', 'probeSmall', 'inputPin', 'outputPin', 'tunnel', 'textLabel', 'image']);

export type AuthorResult = { ok: true; file: LessonFile; rows: number } | { ok: false; key: string; params?: Record<string, string | number> };

export interface AuthorOptions {
  /** The lesson id ('myCourse.majority') */
  id: string;
  /** The lesson title (the sheet's name): the same in both languages until the teacher translates it */
  title: string;
  /** The IC library the sheet's ICs come from (default: the app's) */
  library?: readonly CustomSubcircuit[];
}

const bitsText = (bits: SignalValue[], width: number): string =>
  bits
    .slice(0, width)
    .map((b) => (b === 0 || b === 1 ? String(b) : 'x'))
    .reverse()
    .join('');

/** The ICs the parts use, nested ones too */
function usedIcs(components: readonly CircuitComponentInstance[], library?: readonly CustomSubcircuit[]): CustomSubcircuit[] {
  const out = new Map<string, CustomSubcircuit>();
  const walk = (list: readonly CircuitComponentInstance[]) => {
    for (const c of list) {
      const id = c.type === 'subcircuit' ? (c.state.subcircuitId as string | undefined) : undefined;
      if (!id || out.has(id)) continue;
      const def = library?.find((d) => d.id === id) ?? getSubcircuitDefinition(id);
      if (!def) continue;
      out.set(id, def);
      walk(def.components);
    }
  };
  walk(components);
  return [...out.values()];
}

const text = (key: string, lng: string, params: Record<string, string | number> = {}) => i18n.t(`${LESSONS_NAMESPACE}:${key}`, { lng, ...params });

/** A lesson file whose solution is the given circuit */
export function makeLessonFile(components: CircuitComponentInstance[], wires: CircuitWire[], opts: AuthorOptions): AuthorResult {
  const signals = getTestSignals(components, wires);
  if (signals.some((s) => s.role === 'clock')) return { ok: false, key: 'author.err.clocked' };
  const ins = signals.filter((s) => s.role === 'in');
  const outs = signals.filter((s) => s.role === 'out');
  const unsupported = ins.find((s) => s.unsupported);
  if (unsupported) return { ok: false, key: 'author.err.unsupported', params: { name: unsupported.name } };
  if (!ins.length || !outs.length) return { ok: false, key: 'author.err.noSignals' };
  const bits = ins.reduce((n, s) => n + s.width, 0);
  if (bits > AUTHOR_MAX_INPUT_BITS) return { ok: false, key: 'author.err.tooWide', params: { bits, max: AUTHOR_MAX_INPUT_BITS } };
  // a role is named as its part is labelled when the label is a plain name (A, CIN), else as the test vectors name it
  const token = /^[A-Za-z_][A-Za-z0-9_]*$/;
  const labels = signals.map((s) => (components.find((c) => c.id === s.compId)?.label ?? '').trim());
  const roleNames = signals.map((s, i) => (token.test(labels[i]) && labels.filter((l) => l.toLowerCase() === labels[i].toLowerCase()).length === 1 ? labels[i] : s.name));
  const bad = roleNames.find((n) => !token.test(n));
  if (bad) return { ok: false, key: 'author.err.name', params: { name: bad } };
  const nameOf = new Map(signals.map((s, i) => [s, roleNames[i]]));

  // every combination, inputs in canvas order (the first input is the most significant)
  const columns = [...ins, ...outs];
  const rows: TvRow[] = [];
  for (let r = 0; r < 2 ** bits; r++) {
    let rest = r;
    const vals = ins.map(() => [] as (0 | 1)[]);
    for (let i = ins.length - 1; i >= 0; i--) {
      const w = ins[i].width;
      vals[i] = Array.from({ length: w }, (_, k) => (Math.floor((rest % 2 ** w) / 2 ** k) % 2) as 0 | 1);
      rest = Math.floor(rest / 2 ** w);
    }
    rows.push({ line: 0, set: 0, seq: 0, cells: columns.map((_, i) => (i < ins.length ? { kind: 'val', bits: vals[i] } : { kind: 'dc' })), errors: [] });
  }
  const results = evaluateTestRows(components, wires, columns, rows, undefined, true);
  if (results.some((x) => x.oscillating)) return { ok: false, key: 'author.err.oscillates' };
  const head = columns.map((s) => (s.width > 1 ? `${nameOf.get(s)}[${s.width}]` : nameOf.get(s)!));
  const table = results.map((res, ri) => columns.map((s, i) => (i < ins.length ? bitsText((rows[ri].cells[i] as { bits: SignalValue[] }).bits, s.width) : bitsText(res.actual[i], s.width))));
  const widths = head.map((h, i) => Math.max(h.length, ...table.map((t) => t[i].length)));
  const vectors = [head, ...table].map((r) => r.map((v, i) => v.padEnd(widths[i])).join(' ').trimEnd()).join('\n');

  const io = new Set(signals.map((s) => s.compId));
  const starterParts = components.filter((c) => io.has(c.id));
  const suggest = [...new Set(components.filter((c) => !io.has(c.id) && !IO_LIKE.has(c.type) && c.type !== 'subcircuit').map((c) => c.type))];
  const subcircuits = usedIcs(components, opts.library);
  const texts: LessonFile['texts'] = {};
  for (const lng of SUPPORTED_LANGUAGES) {
    const params = { ins: ins.map((s) => nameOf.get(s)).join(', '), outs: outs.map((s) => nameOf.get(s)).join(', '), title: opts.title };
    texts[lng] = {
      title: opts.title,
      summary: text('author.summary', lng, params),
      build: { text: text('author.stepText', lng, params), hint1: text('author.hint1', lng, params) },
    };
  }
  const file: LessonFile = {
    format: LESSON_FILE_FORMAT,
    v: LESSON_FILE_VERSION,
    lesson: {
      id: opts.id,
      version: 1,
      titleKey: 'title',
      summaryKey: 'summary',
      minutes: 15,
      starter: { kind: 'project', components: starterParts, wires: [] },
      roles: columns.map((s) => ({ role: nameOf.get(s)!, dir: s.role === 'out' ? 'out' : 'in', width: s.width })),
      ...(suggest.length ? { palette: { suggest } } : {}),
      steps: [
        {
          id: 'build',
          textKey: 'build.text',
          hints: [{ key: 'build.hint1', level: 1, when: 'wrongOutput' }],
          checks: [
            { kind: 'roles', roles: columns.map((s) => nameOf.get(s)!) },
            { kind: 'noFloatingInputs', scope: 'roles' },
            { kind: 'vectors', text: vectors },
          ],
        },
      ],
    },
    texts,
    solution: { components, wires, ...(subcircuits.length ? { subcircuits } : {}) },
  };
  return { ok: true, file, rows: rows.length };
}

/** A lesson id made from a name: letters, digits and dashes, under 'teacher.' */
export function lessonIdFrom(name: string): string {
  const base = name
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/ı/g, 'i')
    .replace(/[^A-Za-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 40);
  return `teacher.${/^[A-Za-z]/.test(base) ? base : `lesson-${base || '1'}`}`;
}
