// The lesson panel (design section 5.2): docked on the right edge of the canvas, collapsible to a narrow strip. Header
// with the lesson and progress dots, the step card, the live binding, Check / Hint / Next, and the results with the
// first failure's counterexample. Never modal: the editor does not wait for it.
import { useEffect, useMemo, useState, type ReactNode } from 'react';
import { Check as CheckIcon, ChevronLeft, ChevronRight, CircleAlert, CircleCheck, CircleDashed, Eye, EyeOff, GraduationCap, Lightbulb, MousePointerClick, RotateCcw, X } from 'lucide-react';
import type { CircuitComponentInstance, CircuitWire, CustomSubcircuit } from '../../types/circuit';
import type { SignalValue } from '../../types/logic';
import { applyRowToParts } from '../check/behaviour';
import type { CheckResult, Counterexample, Finding, SeqTraceStep } from '../check/report';
import { seriesOf } from '../registry';
import { tl, ts } from '../text';
import { stepRoles, type Lesson, type Step } from '../types';
import { countHint, useLessonProgress } from '../progress/store';
import type { LessonHost } from './host';
import { checkStep, closeLesson, firstOpenStep, lessonTitle, nextLesson, orderedHints, restartLesson, showStep, startLesson } from './controller';
import { renderMarkup } from './markup';
import { bookUrl } from '../book';
import { onExternalLinkClick } from './openLink';
import { flashParts, updateLessonSession, useLessonSession } from './session';

export interface LessonPanelProps {
  host: LessonHost;
  lesson: Lesson;
  dark: boolean;
  components: CircuitComponentInstance[];
  wires: CircuitWire[];
  activeSheetId: string;
  library: readonly CustomSubcircuit[];
}

const bin = (v: bigint, w: number) => v.toString(2).padStart(w, '0');
const bitsText = (bits: SignalValue[] | undefined, w: number) =>
  bits ? bits.slice(0, w).reverse().map((b) => (b === 0 || b === 1 ? String(b) : b === 'E' ? 'E' : 'x')).join('') : '?';
const hex = (v: bigint, w: number) => `0x${v.toString(16).toUpperCase().padStart(Math.ceil(w / 4), '0')}`;

/** A value as the counterexample prints it: one bit as 0 / 1, a bus in binary with its hex value */
function valueText(v: bigint | undefined, w: number, mask?: bigint): string {
  if (v === undefined) return '-';
  if (w === 1) return String(v);
  const b = bin(v, w);
  const shown = mask === undefined ? b : [...b].map((ch, i) => (((mask >> BigInt(w - 1 - i)) & 1n) === 1n ? ch : '·')).join('');
  return mask === undefined ? `${shown} (${hex(v, w)})` : shown;
}

export function LessonPanel({ host, lesson, dark, components, wires, activeSheetId, library }: LessonPanelProps) {
  const session = useLessonSession();
  const progress = useLessonProgress();
  const [busy, setBusy] = useState(false);
  const series = seriesOf(lesson.id)!;
  const ns = series.namespace;
  const lp = progress.lessons[lesson.id];
  const step = lesson.steps[session.stepIndex] ?? lesson.steps[0];
  const passed = (s: Step) => !!lp?.steps[s.id]?.passedAt;
  const open = firstOpenStep(lesson);
  const onSheet = activeSheetId === session.sheetId;
  const report = session.report?.stepId === step.id ? session.report : undefined;
  // the circuit as the step found it: no failure is shown until the student edits it or presses Check
  const quiet = !!session.quiet && !!report && !report.passed;
  const failure = quiet ? undefined : report?.firstFailure;

  const c = dark
    ? { panel: 'bg-slate-900 border-slate-700 text-slate-100', sub: 'text-slate-400', card: 'bg-slate-800/60 border-slate-700', btn: 'bg-slate-800 hover:bg-slate-700 text-slate-200 border-slate-600', line: 'border-slate-700' }
    : { panel: 'bg-white border-slate-200 text-slate-900', sub: 'text-slate-500', card: 'bg-slate-50 border-slate-200', btn: 'bg-white hover:bg-slate-100 text-slate-700 border-slate-300', line: 'border-slate-200' };
  const btn = (primary = false) => `inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg text-xs font-semibold cursor-pointer transition-colors border disabled:opacity-50 disabled:cursor-default ${primary ? 'bg-blue-600 hover:bg-blue-500 text-white border-blue-600' : c.btn}`;

  const ws = useMemo(() => ({ components, wires, library }), [components, wires, library]);

  // a step opened anew starts without the old report
  useEffect(() => {
    updateLessonSession({ picking: undefined });
  }, [step.id]);

  const runCheck = () => {
    setBusy(true);
    // let the "Checking…" state paint before a long table runs
    setTimeout(() => {
      try {
        checkStep(lesson, ws, true);
      } finally {
        setBusy(false);
      }
    }, 20);
  };

  const hints = orderedHints(step, failure);
  const shownHints = hints.slice(0, session.hintsShown);
  const labelOf = (id: string) => {
    const comp = components.find((x) => x.id === id);
    return comp ? comp.label || tl('ui.noLabel') : id;
  };
  const flash = (compIds: string[]) => flashParts(compIds, 2500);

  if (session.collapsed) {
    return (
      <div data-lesson-panel="collapsed" className={`w-8 shrink-0 h-full border-l flex flex-col items-center gap-2 py-2 ${c.panel}`}>
        <button title={tl('ui.expand')} onClick={() => updateLessonSession({ collapsed: false })} className={`p-1 rounded cursor-pointer ${dark ? 'hover:bg-slate-800' : 'hover:bg-slate-100'}`}>
          <ChevronLeft className="w-4 h-4" />
        </button>
        <GraduationCap className="w-4 h-4 text-emerald-500" />
        <span className="text-[11px] font-bold font-mono">{session.stepIndex + 1}</span>
      </div>
    );
  }

  const roleRows = stepRoles(lesson, step).map((r) => {
    const b = report?.binding.bound.get(r.role);
    const decided = report?.decided[r.role];
    const inOpen = report?.binding.open.some((o) => o.roles.includes(r.role));
    const ids = b?.candidate.compIds ?? decided ?? [];
    const text = b ? [...new Set(ids.map(labelOf))].join(', ') : decided ? [...new Set(decided.map(labelOf))].join(', ') : inOpen ? tl('ui.byCheck') : tl('ui.notFound');
    return { role: r.role, ids, text, found: ids.length > 0 || !!inOpen };
  });

  const findingText = (f: Finding) => tl(f.key, { ...f.params, reason: f.reasonKey ? ts(ns, f.reasonKey) : '' });
  const learned = step.learnedKey && passed(step) ? ts(ns, step.learnedKey) : undefined;
  const isLast = session.stepIndex === lesson.steps.length - 1;
  const done = lp?.status === 'done';
  const following = nextLesson(lesson);

  return (
    <div data-lesson-panel="open" className={`w-72 shrink-0 h-full border-l flex flex-col text-xs ${c.panel}`} onMouseDown={(e) => e.stopPropagation()}>
      {/* header */}
      <div className={`px-3 py-2 border-b ${c.line}`}>
        <div className="flex items-center justify-between gap-2">
          <span className={`text-[11px] font-semibold truncate ${c.sub}`}>{ts(ns, series.titleKey)}</span>
          <div className="flex items-center gap-0.5 shrink-0">
            <button title={session.highlights ? tl('ui.highlightsOn') : tl('ui.highlightsOff')} onClick={() => updateLessonSession({ highlights: !session.highlights })} className={`p-1 rounded cursor-pointer ${dark ? 'hover:bg-slate-800' : 'hover:bg-slate-100'}`}>
              {session.highlights ? <Eye className="w-3.5 h-3.5" /> : <EyeOff className="w-3.5 h-3.5" />}
            </button>
            <button
              data-lesson-restart
              title={tl('ui.restart')}
              onClick={() => {
                if (!onSheet) return;
                if (window.confirm(tl('ui.restartConfirm'))) restartLesson(host, lesson);
              }}
              disabled={!onSheet}
              className={`p-1 rounded cursor-pointer disabled:opacity-40 ${dark ? 'hover:bg-slate-800' : 'hover:bg-slate-100'}`}
            >
              <RotateCcw className="w-3.5 h-3.5" />
            </button>
            <button title={tl('ui.collapse')} onClick={() => updateLessonSession({ collapsed: true })} className={`p-1 rounded cursor-pointer ${dark ? 'hover:bg-slate-800' : 'hover:bg-slate-100'}`}>
              <ChevronRight className="w-3.5 h-3.5" />
            </button>
            <button data-lesson-close title={tl('ui.exit')} onClick={closeLesson} className={`p-1 rounded cursor-pointer ${dark ? 'hover:bg-slate-800' : 'hover:bg-slate-100'}`}>
              <X className="w-3.5 h-3.5" />
            </button>
          </div>
        </div>
        <div className="text-sm font-bold leading-snug">{lessonTitle(lesson)}</div>
        <div className="mt-1.5 flex items-center gap-1.5">
          <div className="flex items-center gap-1">
            {lesson.steps.map((s, i) => {
              const ok = passed(s);
              const reachable = ok || i <= open || !!progress.unlockAll;
              const here = i === session.stepIndex;
              return (
                <button
                  key={s.id}
                  data-lesson-dot={s.id}
                  disabled={!reachable}
                  title={reachable ? `${i + 1}` : tl('ui.locked')}
                  onClick={() => reachable && showStep(i)}
                  className={`w-3.5 h-3.5 rounded-full border-2 transition-colors ${reachable ? 'cursor-pointer' : 'cursor-not-allowed opacity-50'} ${
                    ok ? 'bg-emerald-500 border-emerald-500' : here ? 'bg-blue-500 border-blue-500' : dark ? 'border-slate-500' : 'border-slate-300'
                  } ${here ? 'ring-2 ring-offset-1 ring-blue-400' : ''} ${dark ? 'ring-offset-slate-900' : ''}`}
                />
              );
            })}
          </div>
          <span className={`text-[11px] ${c.sub}`}>{tl('ui.step', { n: session.stepIndex + 1, total: lesson.steps.length })}</span>
        </div>
      </div>

      <div className="flex-1 min-h-0 overflow-y-auto px-3 py-2.5 space-y-3">
        {!onSheet && (
          <div className={`rounded-lg border p-2 space-y-1.5 ${dark ? 'border-amber-700 bg-amber-900/30' : 'border-amber-300 bg-amber-50'}`}>
            <p>{session.sheetId && host.hasSheet(session.sheetId) ? tl('ui.otherSheet') : tl('ui.sheetGone')}</p>
            {session.sheetId && host.hasSheet(session.sheetId) ? (
              <button className={btn(true)} onClick={() => host.switchSheet(session.sheetId!)}>
                {tl('ui.goToSheet')}
              </button>
            ) : (
              <button className={btn(true)} onClick={() => startLesson(host, lesson, true)}>
                {tl('ui.reopen')}
              </button>
            )}
          </div>
        )}

        {/* step card */}
        <div data-lesson-step={step.id} className="space-y-1">
          <p className="leading-relaxed text-[12.5px]">
            {renderMarkup(ts(ns, step.textKey), {
              dark,
              onPart: (part) => onSheet && host.addPart(part),
              onRoleHover: (role) => {
                const row = role ? roleRows.find((r) => r.role === role) : undefined;
                flashParts(row?.ids ?? [], 1500);
              },
            })}
          </p>
        </div>

        {/* binding */}
        <div className={`rounded-lg border p-2 ${c.card}`}>
          <div className={`text-[10px] font-bold uppercase tracking-wider mb-1 ${c.sub}`}>{tl('ui.signals')}</div>
          <div className="space-y-0.5">
            {roleRows.map((r) => (
              <div key={r.role} data-lesson-role={r.role} className="flex items-center gap-1.5">
                <span className="font-mono font-bold min-w-10 max-w-[50%] truncate shrink-0 pr-1" title={r.role}>{r.role}</span>
                <span className={`flex-1 truncate ${r.found ? '' : quiet ? c.sub : dark ? 'text-amber-300' : 'text-amber-700'}`}>{report ? r.text : '…'}</span>
                {r.ids.length > 0 && (
                  <button title={tl('ui.show')} onClick={() => flash(r.ids)} className={`p-0.5 rounded cursor-pointer ${dark ? 'hover:bg-slate-700' : 'hover:bg-slate-200'}`}>
                    <Eye className="w-3 h-3" />
                  </button>
                )}
                <button
                  title={tl('ui.pick')}
                  disabled={!onSheet}
                  onClick={() => updateLessonSession({ picking: session.picking === r.role ? undefined : r.role })}
                  className={`p-0.5 rounded cursor-pointer disabled:opacity-40 ${session.picking === r.role ? 'bg-blue-600 text-white' : dark ? 'hover:bg-slate-700' : 'hover:bg-slate-200'}`}
                >
                  <MousePointerClick className="w-3 h-3" />
                </button>
              </div>
            ))}
          </div>
          {session.picking && (
            <div className={`mt-1.5 flex items-center justify-between gap-2 text-[11px] ${dark ? 'text-blue-300' : 'text-blue-700'}`}>
              <span>{tl('ui.picking', { role: session.picking })}</span>
              <button className="underline cursor-pointer" onClick={() => updateLessonSession({ picking: undefined })}>
                {tl('ui.cancel')}
              </button>
            </div>
          )}
        </div>

        {/* actions */}
        <div className="flex items-center gap-1.5 flex-wrap">
          <button data-lesson-check className={btn(true)} disabled={busy || !onSheet} onClick={runCheck}>
            <CheckIcon className="w-3.5 h-3.5" />
            {busy ? tl('ui.checking') : tl('ui.check')}
          </button>
          {hints.length > 0 && (
            <button
              data-lesson-hint
              className={btn()}
              disabled={session.hintsShown >= hints.length}
              onClick={() => {
                updateLessonSession((s) => ({ hintsShown: s.hintsShown + 1 }));
                countHint(lesson.id, lesson.version, step.id);
              }}
            >
              <Lightbulb className="w-3.5 h-3.5" />
              {tl('ui.hint', { n: Math.min(session.hintsShown + 1, hints.length), total: hints.length })}
            </button>
          )}
          {session.stepIndex > 0 && (
            <button className={btn()} onClick={() => showStep(session.stepIndex - 1)}>
              {tl('ui.back')}
            </button>
          )}
          {passed(step) && !isLast && (
            <button data-lesson-next className={btn(true)} onClick={() => showStep(session.stepIndex + 1)}>
              {tl('ui.next')}
              <ChevronRight className="w-3.5 h-3.5" />
            </button>
          )}
        </div>

        {shownHints.length > 0 && (
          <div className="space-y-1">
            {shownHints.map((h) => (
              <div key={h.key} data-lesson-hint-text className={`rounded-lg border px-2 py-1.5 flex gap-1.5 ${dark ? 'border-yellow-700/60 bg-yellow-900/20' : 'border-yellow-300 bg-yellow-50'}`}>
                <Lightbulb className="w-3.5 h-3.5 shrink-0 mt-0.5 text-yellow-500" />
                <span>{renderMarkup(ts(ns, h.key), { dark })}</span>
              </div>
            ))}
          </div>
        )}

        {/* passed */}
        {passed(step) && (
          <div data-lesson-passed className={`rounded-lg border px-2 py-1.5 space-y-1 ${dark ? 'border-emerald-700 bg-emerald-900/30' : 'border-emerald-300 bg-emerald-50'}`}>
            <div className="flex items-center gap-1.5 font-semibold">
              <CircleCheck className="w-4 h-4 text-emerald-500" />
              {isLast && done ? tl('ui.lessonDone') : tl('ui.stepPassed')}
            </div>
            {learned && (
              <p>
                <span className="font-semibold">{tl('ui.learned')}</span> {learned}
              </p>
            )}
            {isLast && done && following && (
              <button className={btn(true)} onClick={() => startLesson(host, following)}>
                {tl('ui.nextLesson')}: {lessonTitle(following)}
              </button>
            )}
          </div>
        )}

        {/* results: a neutral line while the step is untouched */}
        {quiet && (
          <p data-lesson-not-yet className={`flex items-start gap-1.5 ${c.sub}`}>
            <CircleDashed className="w-3.5 h-3.5 shrink-0 mt-0.5" />
            {tl('ui.notYet')}
          </p>
        )}
        {report && !quiet && (
          <div data-lesson-results className="space-y-1">
            {report.results.map((r, i) => (
              <ResultLine key={i} r={r} first={r === failure} dark={dark} text={findingText} onApply={onSheet ? (row) => host.setParts(applyRowToParts(components, row)) : undefined} />
            ))}
            {!report.passed && !failure && report.results.some((r) => r.status === 'pending') && <p className={c.sub}>{tl('ui.pending')}</p>}
          </div>
        )}
      </div>

      {lesson.docs?.length || lesson.book?.length ? (
        <div className={`px-3 py-2 border-t text-[11px] space-y-0.5 ${c.line} ${c.sub}`}>
          {lesson.docs?.length ? (
            <div>
              {tl('ui.docs')} {lesson.docs.map((d) => (d.chapter ? tl('ui.docGuide', { chapter: d.chapter }) : d.anchor ? tl('ui.docFileSection', { doc: d.doc, section: d.anchor }) : tl('ui.docFile', { doc: d.doc }))).join(', ')}
            </div>
          ) : null}
          <BookLinks refs={lesson.book} ns={ns} dark={dark} />
        </div>
      ) : null}
    </div>
  );
}

/** The book sections of a lesson, each a link opened in the system browser (src/lessons/book.ts) */
function BookLinks({ refs, ns, dark }: { refs: Lesson['book']; ns: string; dark: boolean }) {
  if (!refs?.length) return null;
  return (
    <div data-lesson-book>
      {tl('book.label')}{' '}
      {refs.map((r, i) => {
        const url = bookUrl(r);
        return (
          <span key={`${r.section}-${i}`}>
            {i > 0 && ', '}
            <a
              href={url}
              target="_blank"
              rel="noopener noreferrer"
              data-lesson-book-link={r.section}
              title={tl('book.tip')}
              onClick={(e) => onExternalLinkClick(e, url)}
              className={`underline underline-offset-2 cursor-pointer ${dark ? 'text-blue-300 hover:text-blue-200' : 'text-blue-700 hover:text-blue-600'}`}
            >
              {tl('book.section', { section: r.section, title: ts(ns, r.titleKey) })}
            </a>
          </span>
        );
      })}
    </div>
  );
}

function ResultLine({ r, first, dark, text, onApply }: { r: CheckResult; first: boolean; dark: boolean; text: (f: Finding) => string; onApply?: (row: Counterexample) => void }) {
  const name = tl(`ui.checkName.${r.check.kind}`);
  const icon: ReactNode =
    r.status === 'pass' ? <CircleCheck className="w-3.5 h-3.5 text-emerald-500 shrink-0" /> : r.status === 'fail' ? <CircleAlert className="w-3.5 h-3.5 text-rose-500 shrink-0" /> : <CircleDashed className="w-3.5 h-3.5 text-slate-400 shrink-0" />;
  const f = r.findings[0];
  return (
    <div data-lesson-result={r.check.kind} data-status={r.status} className={first ? `rounded-lg border p-2 space-y-1.5 ${dark ? 'border-rose-800 bg-rose-950/30' : 'border-rose-300 bg-rose-50'}` : 'flex items-start gap-1.5'}>
      <div className="flex items-start gap-1.5">
        {icon}
        <span className="font-semibold">{name}</span>
        {r.rows !== undefined && r.status === 'pass' && <span className="text-slate-400">· {tl(r.check.kind === 'sequence' ? 'ui.seqSteps' : 'ui.rows', { rows: r.rows })}</span>}
      </div>
      {first && f && <p className="leading-relaxed">{text(f)}</p>}
      {first && f?.row?.trace && <TraceTable trace={f.row.trace} dark={dark} />}
      {first && f?.row && !f.row.trace && <RowTable row={f.row} dark={dark} onApply={onApply} />}
      {first && [...new Set(r.findings.slice(1).map(text))].filter((t) => !f || t !== text(f)).map((t) => <p key={t}>{t}</p>)}
    </div>
  );
}

function RowTable({ row, dark, onApply }: { row: Counterexample; dark: boolean; onApply?: (row: Counterexample) => void }) {
  const cell = `px-1.5 py-0.5 border ${dark ? 'border-slate-700' : 'border-slate-200'}`;
  return (
    <div className="space-y-1.5">
      <table data-lesson-row className="w-full border-collapse font-mono text-[11px]">
        <thead>
          <tr className={dark ? 'text-slate-400' : 'text-slate-500'}>
            <th className={`${cell} text-left font-semibold`} />
            <th className={`${cell} text-left font-semibold`}>{tl('ui.rowExpected')}</th>
            <th className={`${cell} text-left font-semibold`}>{tl('ui.rowGot')}</th>
          </tr>
        </thead>
        <tbody>
          {row.inputs.map((i) => (
            <tr key={`i${i.role}`}>
              <td className={`${cell} font-bold`}>{i.role}</td>
              <td className={cell} colSpan={2}>
                {valueText(i.value, i.width)}
              </td>
            </tr>
          ))}
          {row.outputs.map((o) => (
            <tr key={`o${o.role}`} className={o.ok ? '' : dark ? 'text-rose-300' : 'text-rose-700'}>
              <td className={`${cell} font-bold`}>{o.role}</td>
              <td className={cell} title={tl('ui.rowExpected')}>
                {valueText(o.value, o.width, o.mask)}
              </td>
              <td className={cell} title={tl('ui.rowGot')}>
                {bitsText(o.actual, o.width)}
              </td>
            </tr>
          ))}
        </tbody>
      </table>
      {onApply && (
        <button data-lesson-apply title={tl('ui.applyRowTip')} onClick={() => onApply(row)} className={`inline-flex items-center gap-1 px-2 py-1 rounded-lg text-[11px] font-semibold border cursor-pointer ${dark ? 'border-slate-600 bg-slate-800 hover:bg-slate-700' : 'border-slate-300 bg-white hover:bg-slate-100'}`}>
          {tl('ui.applyRow')}
        </button>
      )}
    </div>
  );
}


/** A value in a sequence trace: a bit, a short bus in binary, a wide one in hex */
const seqValue = (v: bigint | undefined, w: number) => (v === undefined ? '-' : w === 1 ? String(v) : w <= 8 ? bin(v, w) : hex(v, w));

/**
 * A sequence counterexample: the steps up to the wrong one, a row each (the inputs, the clock, then per output the
 * expected value and, when it differs, what was read)
 */
function TraceTable({ trace, dark }: { trace: SeqTraceStep[]; dark: boolean }) {
  const cell = `px-1 py-0.5 border ${dark ? 'border-slate-700' : 'border-slate-200'}`;
  const head = trace[trace.length - 1];
  const clockText = (t: SeqTraceStep) => (t.tick ? '↑' : t.clock === undefined ? '' : String(t.clock));
  const hasClock = trace.some((t) => t.tick || t.clock !== undefined);
  return (
    <div className="overflow-x-auto">
      <table data-lesson-trace className="border-collapse font-mono text-[11px]">
        <thead>
          <tr className={dark ? 'text-slate-400' : 'text-slate-500'}>
            <th className={`${cell} text-left font-semibold`}>{tl('ui.traceStep')}</th>
            {head.inputs.map((i) => (
              <th key={`i${i.role}`} className={`${cell} text-left font-semibold`}>
                {i.role}
              </th>
            ))}
            {hasClock && (
              <th className={`${cell} text-left font-semibold`} title={tl('ui.traceTick')}>
                {tl('ui.traceClock')}
              </th>
            )}
            {head.outputs.map((o) => (
              <th key={`o${o.role}`} className={`${cell} text-left font-semibold`}>
                {o.role}
              </th>
            ))}
          </tr>
        </thead>
        <tbody>
          {trace.map((t) => (
            <tr key={t.step} data-lesson-trace-step={t.step} className={t === head ? 'font-bold' : ''}>
              <td className={cell}>{t.step}</td>
              {t.inputs.map((i) => (
                <td key={`i${i.role}`} className={cell}>
                  {seqValue(i.value, i.width)}
                </td>
              ))}
              {hasClock && (
                <td className={cell} title={t.tick ? tl('ui.traceTick') : undefined}>
                  {clockText(t)}
                </td>
              )}
              {t.outputs.map((o) => (
                <td key={`o${o.role}`} className={`${cell} ${o.ok ? '' : dark ? 'text-rose-300' : 'text-rose-700'}`} title={o.ok ? undefined : `${tl('ui.rowExpected')} / ${tl('ui.rowGot')}`}>
                  {o.value === undefined ? <span className="text-slate-400">{bitsText(o.actual, o.width)}</span> : o.ok ? seqValue(o.value, o.width) : `${seqValue(o.value, o.width)} / ${bitsText(o.actual, o.width)}`}
                </td>
              ))}
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}
