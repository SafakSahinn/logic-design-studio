// Lesson mode's marks on the canvas (design section 5.3): outlines around the parts the step points at (starter parts,
// the parts bound to its roles), the parts the last failed check names (with the counterexample's values next to
// them), and the parts a Show button flashes. Drawn inside the canvas's pan / zoom layer, in circuit coordinates,
// never catching the mouse. Also the toolbox pulse: the step's toolbox entries glow and their groups open.
import { useEffect, useState } from 'react';
import type { CircuitComponentInstance } from '../../types/circuit';
import { getComponentSize } from '../../utils/componentModel';
import { getAllSubcircuits } from '../../utils/subcircuitManager';
import { findIc, icSpecOf } from '../check/ics';
import { getLesson } from '../registry';
import type { Lesson, Step } from '../types';
import type { StepReport } from '../check/report';
import type { LessonHost } from './host';
import { useLessonSession } from './session';

type Tone = 'hint' | 'fail' | 'flash';
interface Mark {
  id: string;
  tone: Tone;
  tag?: string;
}

const COLORS: Record<Tone, string> = { hint: '#10b981', fail: '#f43f5e', flash: '#3b82f6' };

/** The parts to outline for the step and its last report */
function lessonMarks(step: Step, report: StepReport | undefined, flash: string[]): Mark[] {
  const out = new Map<string, Mark>();
  const put = (id: string, tone: Tone, tag?: string) => {
    const was = out.get(id);
    if (!was || tone !== 'hint') out.set(id, { id, tone, tag: tag ?? was?.tag });
  };
  for (const t of step.highlight ?? []) {
    if (t.kind === 'starterPart') put(t.id, 'hint');
    else if (t.kind === 'role') {
      const b = report?.binding.bound.get(t.role);
      for (const id of b?.candidate.compIds ?? report?.decided[t.role] ?? []) put(id, 'hint');
    }
  }
  const failure = report?.firstFailure;
  if (failure) {
    for (const f of failure.findings) {
      for (const id of f.targets ?? []) put(id, 'fail');
      const row = f.row;
      if (!row) continue;
      for (const w of row.wrongParts) {
        const o = row.outputs.find((x) => x.role === w.role);
        const tag = o ? `${o.role}: ${o.value?.toString(2) ?? '-'} ≠ ${o.actual ? o.actual.slice(0, o.width).reverse().map((b) => (b === 0 || b === 1 ? b : 'x')).join('') : '?'}` : undefined;
        for (const id of w.compIds) put(id, 'fail', tag);
      }
      for (const p of row.inputParts) {
        const i = row.inputs.find((x) => x.role === p.role);
        for (const id of p.compIds) if (!out.has(id)) out.set(id, { id, tone: 'hint', tag: i ? `${i.role} = ${i.value?.toString(2) ?? '-'}` : undefined });
      }
    }
  }
  for (const id of flash) put(id, 'flash');
  return [...out.values()];
}

/** The outlines, inside the canvas's <g transform=...> */
export function LessonCanvasMarks({ components }: { components: readonly CircuitComponentInstance[] }) {
  const session = useLessonSession();
  const lesson = session.lessonId ? getLesson(session.lessonId) : undefined;
  const flashOn = useFlash(session.flash);
  if (!lesson || !session.highlights) return null;
  const step = lesson.steps[session.stepIndex];
  if (!step) return null;
  const report = session.report?.stepId === step.id ? session.report : undefined;
  // a quiet report (the step untouched yet) outlines no failure
  const marks = lessonMarks(step, report && session.quiet && !report.passed ? { ...report, firstFailure: undefined } : report, flashOn ? session.flash!.compIds : []);
  if (!marks.length) return null;
  const byId = new Map(components.map((c) => [c.id, c]));
  return (
    <g data-lesson-marks className="pointer-events-none">
      {marks.map((m) => {
        const c = byId.get(m.id);
        if (!c) return null;
        const { width, height } = getComponentSize(c);
        const color = COLORS[m.tone];
        return (
          <g key={m.id} data-lesson-mark={m.tone}>
            <rect x={c.x - 6} y={c.y - 6} width={width + 12} height={height + 12} rx={8} fill="none" stroke={color} strokeWidth={2.5} strokeDasharray={m.tone === 'hint' ? '6,4' : undefined} opacity={0.9}>
              {m.tone !== 'fail' && <animate attributeName="opacity" values="0.95;0.35;0.95" dur="1.6s" repeatCount="indefinite" />}
            </rect>
            {m.tag && (
              <g transform={`translate(${c.x - 6}, ${c.y - 24})`}>
                <rect width={m.tag.length * 6.6 + 12} height={16} rx={4} fill={color} />
                <text x={6} y={11.5} fontSize={10.5} fontFamily="ui-monospace, monospace" fontWeight={700} fill="#fff">
                  {m.tag}
                </text>
              </g>
            )}
          </g>
        );
      })}
    </g>
  );
}

/** True while the Show flash lasts */
function useFlash(flash: { until: number } | undefined): boolean {
  const [on, setOn] = useState<{ until: number } | undefined>(undefined);
  useEffect(() => {
    const left = flash ? flash.until - Date.now() : 0;
    if (!flash || left <= 0) return;
    const start = setTimeout(() => setOn(flash), 0);
    const stop = setTimeout(() => setOn(undefined), left);
    return () => {
      clearTimeout(start);
      clearTimeout(stop);
    };
  }, [flash]);
  return !!on && on === flash;
}

/** The toolbox entry of a lesson IC: the student's IC that matches its spec (none yet: no entry) */
function icSelector(lesson: Lesson, ic: string): string {
  const spec = icSpecOf(lesson, ic);
  const def = spec ? findIc({ components: [], wires: [], library: getAllSubcircuits() }, spec).match?.def : undefined;
  return def ? `[data-toolbox-ic="${def.id}"]` : '';
}

/** The toolbox entries the step points at glow; their groups open when the step is shown */
export function LessonToolboxPulse({ host }: { host: LessonHost }) {
  const session = useLessonSession();
  const lesson: Lesson | undefined = session.lessonId ? getLesson(session.lessonId) : undefined;
  const step = lesson?.steps[session.stepIndex];
  const targets = session.highlights ? (step?.highlight ?? []).filter((t) => t.kind === 'toolbox' || t.kind === 'toolboxIc') : [];
  const key = targets.map((t) => (t.kind === 'toolbox' ? `p:${t.part}` : t.kind === 'toolboxIc' ? `i:${t.ic}` : '')).join(',');
  useEffect(() => {
    if (!key) return;
    for (const t of targets) {
      if (t.kind === 'toolbox') host.revealToolbox({ part: t.part });
      else if (t.kind === 'toolboxIc') host.revealToolbox({ ic: t.ic });
    }
    // once per step and target set
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [key, step?.id]);
  if (!key || !lesson) return null;
  const sel = targets.map((t) => (t.kind === 'toolbox' ? `[data-toolbox-part="${t.part}"]` : t.kind === 'toolboxIc' ? icSelector(lesson, t.ic) : '')).filter(Boolean).join(',');
  if (!sel) return null;
  return (
    <style>{`@keyframes lds-lesson-pulse{0%,100%{box-shadow:0 0 0 0 rgba(16,185,129,.0)}50%{box-shadow:0 0 0 3px rgba(16,185,129,.55)}}
${sel}{animation:lds-lesson-pulse 1.4s ease-in-out infinite;border-radius:8px;outline:1.5px solid rgba(16,185,129,.8)}`}</style>
  );
}
