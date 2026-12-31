// Lesson mode for teachers (design section 9 and 5.4), at the foot of the lesson list: import a teacher's lesson
// (.ldslesson), make one from the active sheet (the author tool), export the student's progress, and open a class's
// progress files as one table (saved as CSV; a student's own file can be merged back into their progress).
import { useRef, useState } from 'react';
import { ChevronDown, ChevronRight, Download, FileUp, Table2, Wand2, X } from 'lucide-react';
import type { CircuitComponentInstance, CircuitWire, CustomSubcircuit } from '../../types/circuit';
import { lessonIdFrom, makeLessonFile } from '../imported/author';
import { LESSON_FILE_EXT, type FileProblem } from '../imported/format';
import { installLessonFile } from '../imported/install';
import { exportProgress, mergeProgress, parseProgressFile, progressCsv, progressTable, PROGRESS_FILE_EXT, timeText, type ProgressExport } from '../progress/exchange';
import { getProgress, replaceProgress, setStudentName, useLessonProgress } from '../progress/store';
import { getLesson } from '../registry';
import { tl } from '../text';
import { lessonTitle } from './controller';
import { downloadText, fileNameOf, readPickedFiles } from './files';

export interface TeacherToolsProps {
  dark: boolean;
  /** The active sheet, for the author tool */
  components?: CircuitComponentInstance[];
  wires?: CircuitWire[];
  library?: readonly CustomSubcircuit[];
}

interface Message {
  tone: 'ok' | 'error';
  lines: string[];
}

const problemText = (p: FileProblem) => tl(p.key, p.params ?? {});

export function TeacherTools({ dark, components = [], wires = [], library }: TeacherToolsProps) {
  const progress = useLessonProgress();
  const [open, setOpen] = useState(false);
  const [message, setMessage] = useState<Message | null>(null);
  const [table, setTable] = useState<ProgressExport[] | null>(null);
  const [title, setTitle] = useState('');
  const lessonInput = useRef<HTMLInputElement>(null);
  const progressInput = useRef<HTMLInputElement>(null);
  const btn = `inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg text-xs font-semibold cursor-pointer transition-colors border disabled:opacity-50 disabled:cursor-default ${
    dark ? 'bg-slate-800 hover:bg-slate-700 text-slate-200 border-slate-600' : 'bg-white hover:bg-slate-100 text-slate-700 border-slate-300'
  }`;
  const field = `px-2 py-1 rounded-md border text-xs min-w-0 ${dark ? 'bg-slate-800 border-slate-600 text-slate-100' : 'bg-white border-slate-300 text-slate-800'}`;
  const sub = dark ? 'text-slate-400' : 'text-slate-500';

  const importLessons = async () => {
    const input = lessonInput.current;
    if (!input) return;
    const lines: string[] = [];
    let failed = false;
    for (const f of await readPickedFiles(input)) {
      const r = installLessonFile(f.text);
      if (r.ok) {
        lines.push(tl(r.replaced ? 'teacher.lessonReplaced' : 'teacher.lessonImported', { title: lessonTitle(r.lesson), file: f.name }), ...r.warnings.map(problemText));
      } else {
        failed = true;
        lines.push(tl('teacher.lessonRefused', { file: f.name }), ...r.errors.map(problemText));
      }
    }
    if (lines.length) setMessage({ tone: failed ? 'error' : 'ok', lines });
  };

  const exportOwn = () => {
    const file = exportProgress(getProgress(), progress.student ?? '', getLesson, lessonTitle);
    downloadText(`${fileNameOf(file.student, 'student')}${PROGRESS_FILE_EXT}`, JSON.stringify(file, null, 2));
    setMessage({ tone: 'ok', lines: [tl('teacher.progressExported', { count: Object.keys(file.lessons).length })] });
  };

  const openProgress = async () => {
    const input = progressInput.current;
    if (!input) return;
    const files: ProgressExport[] = [];
    const errors: string[] = [];
    for (const f of await readPickedFiles(input)) {
      const r = parseProgressFile(f.text);
      if (r.ok) files.push(r.ok && !r.file.student ? { ...r.file, student: f.name.replace(/\.[^.]+$/, '') } : r.file);
      else errors.push(`${f.name}: ${tl(r.key, r.params ?? {})}`);
    }
    if (errors.length) setMessage({ tone: 'error', lines: errors });
    if (files.length) setTable(files);
  };

  const author = () => {
    const name = title.trim() || tl('teacher.defaultTitle');
    const r = makeLessonFile(components, wires, { id: lessonIdFrom(name), title: name, library });
    if (!r.ok) {
      setMessage({ tone: 'error', lines: [tl(r.key, r.params ?? {})] });
      return;
    }
    downloadText(`${fileNameOf(name, 'lesson')}${LESSON_FILE_EXT}`, JSON.stringify(r.file, null, 2));
    setMessage({ tone: 'ok', lines: [tl('teacher.lessonMade', { rows: r.rows, file: `${fileNameOf(name, 'lesson')}${LESSON_FILE_EXT}` })] });
  };

  return (
    <div data-lesson-teacher className={`border-t ${dark ? 'border-slate-700' : 'border-slate-200'}`}>
      <button data-lesson-teacher-toggle onClick={() => setOpen(!open)} className={`w-full flex items-center gap-1.5 px-5 py-2 text-xs font-semibold cursor-pointer ${dark ? 'hover:bg-slate-800' : 'hover:bg-slate-50'}`}>
        {open ? <ChevronDown className="w-3.5 h-3.5" /> : <ChevronRight className="w-3.5 h-3.5" />}
        {tl('teacher.title')}
        <span className={`font-normal ${sub}`}>{tl('teacher.subtitle')}</span>
      </button>
      {open && (
        <div className="px-5 pb-3 space-y-2.5 text-xs">
          <div className="flex items-center gap-2 flex-wrap">
            <span className="font-semibold w-36 shrink-0">{tl('teacher.yourProgress')}</span>
            <input data-lesson-student className={`${field} w-40`} placeholder={tl('teacher.studentName')} value={progress.student ?? ''} onChange={(e) => setStudentName(e.target.value)} />
            <button data-lesson-export-progress className={btn} onClick={exportOwn} disabled={!Object.keys(progress.lessons).length}>
              <Download className="w-3.5 h-3.5" />
              {tl('teacher.exportProgress')}
            </button>
          </div>
          <div className="flex items-center gap-2 flex-wrap">
            <span className="font-semibold w-36 shrink-0">{tl('teacher.classProgress')}</span>
            <button data-lesson-progress-open className={btn} onClick={() => progressInput.current?.click()}>
              <Table2 className="w-3.5 h-3.5" />
              {tl('teacher.openProgress')}
            </button>
            <input ref={progressInput} data-lesson-progress-file type="file" multiple accept={`${PROGRESS_FILE_EXT},.json`} className="hidden" onChange={() => void openProgress()} />
          </div>
          <div className="flex items-center gap-2 flex-wrap">
            <span className="font-semibold w-36 shrink-0">{tl('teacher.lessons')}</span>
            <button data-lesson-import className={btn} onClick={() => lessonInput.current?.click()}>
              <FileUp className="w-3.5 h-3.5" />
              {tl('teacher.importLesson')}
            </button>
            <input ref={lessonInput} data-lesson-import-file type="file" multiple accept={`${LESSON_FILE_EXT},.json`} className="hidden" onChange={() => void importLessons()} />
          </div>
          <div className="flex items-center gap-2 flex-wrap">
            <span className="font-semibold w-36 shrink-0">{tl('teacher.author')}</span>
            <input data-lesson-author-title className={`${field} w-40`} placeholder={tl('teacher.defaultTitle')} value={title} onChange={(e) => setTitle(e.target.value)} />
            <button data-lesson-author className={btn} onClick={author} disabled={!components.length} title={tl('teacher.authorTip')}>
              <Wand2 className="w-3.5 h-3.5" />
              {tl('teacher.makeLesson')}
            </button>
          </div>
          {message && (
            <div data-lesson-teacher-message={message.tone} className={`rounded-lg border px-2.5 py-1.5 flex gap-2 ${message.tone === 'ok' ? (dark ? 'border-emerald-700 bg-emerald-900/30' : 'border-emerald-300 bg-emerald-50') : dark ? 'border-rose-800 bg-rose-950/30' : 'border-rose-300 bg-rose-50'}`}>
              <div className="flex-1 space-y-0.5">
                {message.lines.map((l, i) => (
                  <p key={i} className={i > 0 ? 'pl-2' : 'font-semibold'}>
                    {l}
                  </p>
                ))}
              </div>
              <button onClick={() => setMessage(null)} title={tl('ui.close')} className="self-start cursor-pointer">
                <X className="w-3.5 h-3.5" />
              </button>
            </div>
          )}
        </div>
      )}
      {table && <ProgressTable files={table} dark={dark} onClose={() => setTable(null)} />}
    </div>
  );
}

/** The class's progress: one row per lesson step of every file */
function ProgressTable({ files, dark, onClose }: { files: ProgressExport[]; dark: boolean; onClose: () => void }) {
  const rows = progressTable(files, tl('teacher.unnamed'));
  const cell = `px-2 py-1 border-b text-left ${dark ? 'border-slate-700' : 'border-slate-200'}`;
  const btn = `inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg text-xs font-semibold cursor-pointer border ${dark ? 'bg-slate-800 hover:bg-slate-700 text-slate-200 border-slate-600' : 'bg-white hover:bg-slate-100 text-slate-700 border-slate-300'}`;
  const header = ['student', 'lessonId', 'lesson', 'stepNo', 'step', 'passed', 'time', 'hints'].map((k) => tl(`teacher.col.${k}`));
  const saveCsv = () => downloadText(`${fileNameOf(tl('teacher.csvName'), 'progress')}.csv`, `\ufeff${progressCsv(rows, header, tl('teacher.yes'), tl('teacher.no'))}`, 'text/csv');
  const merge = () => {
    if (!window.confirm(tl('teacher.mergeConfirm', { student: files[0].student }))) return;
    replaceProgress(mergeProgress(getProgress(), files[0]));
    onClose();
  };
  const summary = files.map((f) => {
    const ls = Object.values(f.lessons);
    return tl('teacher.summary', { student: f.student || tl('teacher.unnamed'), done: ls.filter((l) => l.status === 'done').length, lessons: ls.length });
  });
  return (
    <div data-lesson-progress-table className="fixed inset-0 z-[61] flex items-center justify-center bg-black/40 p-4" onMouseDown={onClose}>
      <div className={`w-full max-w-4xl max-h-[85vh] flex flex-col rounded-2xl border shadow-2xl ${dark ? 'bg-slate-900 border-slate-700 text-slate-100' : 'bg-white border-slate-200 text-slate-900'}`} onMouseDown={(e) => e.stopPropagation()}>
        <div className={`flex items-start justify-between gap-3 px-5 py-3 border-b ${dark ? 'border-slate-700' : 'border-slate-200'}`}>
          <div>
            <h3 className="text-base font-bold">{tl('teacher.tableTitle')}</h3>
            <p className={`text-xs ${dark ? 'text-slate-400' : 'text-slate-500'}`}>{summary.join(' · ')}</p>
          </div>
          <button onClick={onClose} title={tl('ui.close')} className="p-1.5 rounded-lg cursor-pointer">
            <X className="w-4 h-4" />
          </button>
        </div>
        <div className="flex-1 overflow-auto px-5 py-3">
          <table className="w-full border-collapse text-xs">
            <thead>
              <tr className={dark ? 'text-slate-400' : 'text-slate-500'}>
                {[0, 2, 3, 5, 6, 7].map((i) => (
                  <th key={i} className={`${cell} font-semibold`}>
                    {header[i]}
                  </th>
                ))}
              </tr>
            </thead>
            <tbody>
              {rows.map((r, i) => (
                <tr key={i} data-lesson-progress-row={r.passed ? 'passed' : 'open'}>
                  <td className={cell}>{r.student}</td>
                  <td className={cell}>{r.lesson}</td>
                  <td className={`${cell} font-mono`}>
                    {r.stepNo}. {r.step}
                  </td>
                  <td className={`${cell} font-semibold ${r.passed ? 'text-emerald-600' : dark ? 'text-slate-500' : 'text-slate-400'}`}>{r.passed ? tl('teacher.yes') : tl('teacher.no')}</td>
                  <td className={`${cell} font-mono`}>{timeText(r.passedAt)}</td>
                  <td className={`${cell} font-mono`}>{r.hints}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
        <div className={`flex items-center justify-end gap-2 px-5 py-3 border-t ${dark ? 'border-slate-700' : 'border-slate-200'}`}>
          {files.length === 1 && (
            <button data-lesson-progress-merge className={btn} onClick={merge} title={tl('teacher.mergeTip')}>
              {tl('teacher.merge')}
            </button>
          )}
          <button data-lesson-progress-csv className={btn} onClick={saveCsv}>
            <Download className="w-3.5 h-3.5" />
            {tl('teacher.saveCsv')}
          </button>
          <button className={btn} onClick={onClose}>
            {tl('ui.close')}
          </button>
        </div>
      </div>
    </div>
  );
}
