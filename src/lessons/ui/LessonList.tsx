// The lesson list (design section 5.1): the series with their lessons, time, status and soft locks.
import { GraduationCap, X } from 'lucide-react';
import { allSeries, getLesson } from '../registry';
import { tl, ts } from '../text';
import { setUnlockAll, useLessonProgress } from '../progress/store';
import type { Lesson } from '../types';
import type { LessonHost } from './host';
import { lessonTitle, startLesson } from './controller';
import { updateLessonSession } from './session';
import { TeacherTools } from './TeacherTools';
import { IMPORTED_SERIES_ID, removeImportedLesson, useImportedLessons } from '../imported/store';
import type { CircuitComponentInstance, CircuitWire, CustomSubcircuit } from '../../types/circuit';

export interface LessonListProps {
  host: LessonHost;
  dark: boolean;
  /** The active sheet and the IC library, for the author tool */
  components?: CircuitComponentInstance[];
  wires?: CircuitWire[];
  library?: readonly CustomSubcircuit[];
}

export function LessonList({ host, dark, components, wires, library }: LessonListProps) {
  const progress = useLessonProgress();
  // the imported lessons join allSeries(): re-render when they change
  useImportedLessons();
  const close = () => updateLessonSession({ listOpen: false });
  const status = (l: Lesson) => {
    const p = progress.lessons[l.id];
    if (!p) return { text: tl('ui.notStarted'), tone: 'idle' as const };
    if (p.status === 'done') return { text: tl('ui.done'), tone: 'done' as const };
    const done = l.steps.filter((s) => p.steps[s.id]?.passedAt).length;
    return { text: tl('ui.inProgress', { done, total: l.steps.length }), tone: 'busy' as const };
  };
  const btn = (primary: boolean) =>
    `px-3 py-1.5 rounded-lg text-xs font-semibold cursor-pointer transition-colors ${
      primary ? 'bg-blue-600 hover:bg-blue-500 text-white' : dark ? 'bg-slate-800 hover:bg-slate-700 text-slate-200 border border-slate-600' : 'bg-white hover:bg-slate-100 text-slate-700 border border-slate-300'
    }`;
  return (
    <div data-lesson-list className="fixed inset-0 z-[60] flex items-center justify-center bg-black/40 p-4" onMouseDown={close}>
      <div
        className={`w-full max-w-2xl max-h-[85vh] flex flex-col rounded-2xl border shadow-2xl ${dark ? 'bg-slate-900 border-slate-700 text-slate-100' : 'bg-white border-slate-200 text-slate-900'}`}
        onMouseDown={(e) => e.stopPropagation()}
      >
        <div className={`flex items-start justify-between gap-3 px-5 py-4 border-b ${dark ? 'border-slate-700' : 'border-slate-200'}`}>
          <div className="flex items-start gap-3">
            <div className={`p-2 rounded-xl ${dark ? 'bg-emerald-900/50 text-emerald-300' : 'bg-emerald-50 text-emerald-700'}`}>
              <GraduationCap className="w-5 h-5" />
            </div>
            <div>
              <h3 className="text-base font-bold">{tl('ui.listTitle')}</h3>
              <p className={`text-xs ${dark ? 'text-slate-400' : 'text-slate-500'}`}>{tl('ui.listSubtitle')}</p>
            </div>
          </div>
          <button onClick={close} title={tl('ui.close')} className={`p-1.5 rounded-lg cursor-pointer ${dark ? 'hover:bg-slate-800 text-slate-400' : 'hover:bg-slate-100 text-slate-500'}`}>
            <X className="w-4 h-4" />
          </button>
        </div>
        <div className="flex-1 overflow-y-auto px-5 py-4 space-y-5">
          {allSeries().map((series) => (
            <section key={series.id} className="space-y-2">
              <div>
                <h4 className="text-sm font-bold">{ts(series.namespace, series.titleKey)}</h4>
                {series.summaryKey && <p className={`text-xs ${dark ? 'text-slate-400' : 'text-slate-500'}`}>{ts(series.namespace, series.summaryKey)}</p>}
              </div>
              <ol className="space-y-2">
                {series.lessons.map((l, i) => {
                  const st = status(l);
                  const missing = (l.requires ?? []).filter((id) => progress.lessons[id]?.status !== 'done').map((id) => getLesson(id)).filter((x): x is Lesson => !!x);
                  const p = progress.lessons[l.id];
                  const started = !!p?.sheetId && host.hasSheet(p.sheetId);
                  return (
                    <li key={l.id} data-lesson-entry={l.id} className={`rounded-xl border p-3 ${dark ? 'border-slate-700 bg-slate-800/40' : 'border-slate-200 bg-slate-50/60'}`}>
                      <div className="flex items-start justify-between gap-3">
                        <div className="min-w-0">
                          <div className="flex items-center gap-2 flex-wrap">
                            <span className={`text-[11px] font-mono font-bold ${dark ? 'text-slate-400' : 'text-slate-500'}`}>{i + 1}.</span>
                            <span className="text-sm font-semibold">{lessonTitle(l)}</span>
                            <span className={`text-[10px] px-1.5 py-0.5 rounded-full font-semibold ${dark ? 'bg-slate-700 text-slate-300' : 'bg-slate-200 text-slate-600'}`}>{tl('ui.minutes', { n: l.minutes })}</span>
                            <span
                              className={`text-[10px] px-1.5 py-0.5 rounded-full font-semibold ${
                                st.tone === 'done' ? (dark ? 'bg-emerald-900/60 text-emerald-300' : 'bg-emerald-100 text-emerald-800') : st.tone === 'busy' ? (dark ? 'bg-amber-900/50 text-amber-300' : 'bg-amber-100 text-amber-800') : dark ? 'bg-slate-700 text-slate-400' : 'bg-white text-slate-500 border border-slate-200'
                              }`}
                            >
                              {st.text}
                            </span>
                          </div>
                          <p className={`mt-1 text-xs leading-relaxed ${dark ? 'text-slate-300' : 'text-slate-600'}`}>{ts(series.namespace, l.summaryKey)}</p>
                          {missing.length > 0 && <p className={`mt-1 text-[11px] ${dark ? 'text-amber-300' : 'text-amber-700'}`}>{tl('ui.requires', { title: lessonTitle(missing[0]) })}</p>}
                        </div>
                        <div className="flex flex-col gap-1.5 shrink-0">
                          {started ? (
                            <>
                              <button data-lesson-start={l.id} className={btn(true)} onClick={() => startLesson(host, l)}>
                                {tl('ui.continue')}
                              </button>
                              <button
                                className={btn(false)}
                                onClick={() => {
                                  if (window.confirm(tl('ui.startOverConfirm', { title: lessonTitle(l) }))) startLesson(host, l, true);
                                }}
                              >
                                {tl('ui.startOver')}
                              </button>
                            </>
                          ) : (
                            <button data-lesson-start={l.id} className={btn(missing.length === 0)} onClick={() => startLesson(host, l, !!p)}>
                              {missing.length ? tl('ui.openAnyway') : tl('ui.start')}
                            </button>
                          )}
                          {series.id === IMPORTED_SERIES_ID && (
                            <button
                              data-lesson-remove={l.id}
                              className={btn(false)}
                              onClick={() => {
                                if (window.confirm(tl('teacher.removeConfirm', { title: lessonTitle(l) }))) removeImportedLesson(l.id);
                              }}
                            >
                              {tl('teacher.remove')}
                            </button>
                          )}
                        </div>
                      </div>
                    </li>
                  );
                })}
              </ol>
            </section>
          ))}
        </div>
        <TeacherTools dark={dark} components={components} wires={wires} library={library} />
        <div className={`flex items-center justify-between gap-3 px-5 py-3 border-t ${dark ? 'border-slate-700' : 'border-slate-200'}`}>
          <label className="flex items-center gap-2 text-xs cursor-pointer" title={tl('ui.unlockAllTip')}>
            <input type="checkbox" checked={!!progress.unlockAll} onChange={(e) => setUnlockAll(e.target.checked)} />
            <span>{tl('ui.unlockAll')}</span>
          </label>
          <button className={btn(false)} onClick={close}>
            {tl('ui.close')}
          </button>
        </div>
      </div>
    </div>
  );
}
