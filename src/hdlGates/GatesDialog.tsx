// v6 M6: the "Expand to gates" / "Import HDL as gates" window (docs/design/v6-hdl-to-gates.md section 9). It runs a
// generation (run.ts: synthesis through the tool runner, the IC build in its worker) with progress and cancel, shows
// the summary, asks about generated ICs edited by hand, and hands the definitions to save to the canvas (onPlace).
import { useEffect, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Cpu, FileUp, Square, X } from 'lucide-react';
import type { HdlDiagnostic } from '../hdl/types';
import type { HdlGatesPhase } from '../gatesynth/pipeline';
import { ToolError, describeToolStatus, prepareTool, runTool, useToolDownloadConsent } from '../tools';
import type { CustomSubcircuit } from '../types/circuit';
import { getAllSubcircuits, peekSubcircuitDefinition } from '../utils/subcircuitManager';
import { buildInWorker } from './client';
import { editedICs, generatedFrom, libraryUpdate, samePins, type EditedChoice } from './origin';
import type { GatesPlacementMode } from './placement';
import { generateGates, type GatesOutcome } from './run';
import { NS, gateErrorText } from './text';

export type GatesDialogRequest =
  | { kind: 'part'; compId: string; partName: string; language: 'verilog' | 'vhdl'; source: string; settings: string }
  | { kind: 'file' };

export interface GatesPlaceRequest {
  /** Definitions to save to the IC library (the generation's, shared cells it lacks, kept copies) */
  save: CustomSubcircuit[];
  /** The top IC (among `save`) and what its instance needs driven */
  top: CustomSubcircuit;
  onePort?: string;
  zeroPort?: string;
  dataPorts: Record<string, string>;
  mode: GatesPlacementMode;
  /** The HDL part (replace, beside) */
  compId?: string;
  /** For the canvas's message */
  ics: number;
  copies: number;
}

export interface GatesDialogProps {
  request: GatesDialogRequest;
  dark: boolean;
  onPlace(p: GatesPlaceRequest): void;
  onClose(): void;
}

type Done = Extract<GatesOutcome, { ok: true }> & { edited: CustomSubcircuit[] };
type View =
  | { step: 'setup' }
  | { step: 'running'; phase: HdlGatesPhase | 'tool'; started: number }
  | { step: 'error'; message: string; diagnostics: HdlDiagnostic[] }
  | { step: 'done'; done: Done };

const MAX_WARNINGS = 30;

const languageOf = (name: string): 'verilog' | 'vhdl' => (/\.(vhdl?|vho)$/i.test(name) ? 'vhdl' : 'verilog');

export function GatesDialog({ request, dark, onPlace, onClose }: GatesDialogProps) {
  const { t } = useTranslation(NS);
  const { confirmDownload, downloadDialog } = useToolDownloadConsent(dark);
  const [view, setView] = useState<View>({ step: 'setup' });
  // (a part generated before, or a sample's core: updating the library alone is offered, and chosen first)
  const [regenerating] = useState(() => request.kind === 'part' && generatedFrom(`part:${request.compId}`, getAllSubcircuits()));
  const [mode, setMode] = useState<GatesPlacementMode>(request.kind === 'part' ? (regenerating ? 'library' : 'replace') : 'free');
  const [files, setFiles] = useState<{ name: string; text: string }[]>([]);
  const [fileError, setFileError] = useState(false);
  const [language, setLanguage] = useState<'verilog' | 'vhdl'>(request.kind === 'part' ? request.language : 'verilog');
  const [settings, setSettings] = useState(request.kind === 'part' ? request.settings : '');
  const [now, setNow] = useState(() => performance.now());
  const abortRef = useRef<AbortController | null>(null);
  const fileRef = useRef<HTMLInputElement>(null);

  // the elapsed time while it runs
  useEffect(() => {
    if (view.step !== 'running') return;
    const timer = setInterval(() => setNow(performance.now()), 200);
    return () => clearInterval(timer);
  }, [view.step]);
  // a closed window stops its run
  useEffect(() => () => abortRef.current?.abort(), []);

  const busy = view.step === 'running';
  const canRun = !busy && (request.kind === 'part' || files.length > 0);

  const start = async () => {
    const ac = new AbortController();
    abortRef.current = ac;
    setView({ step: 'running', phase: 'tool', started: performance.now() });
    try {
      for (const tool of language === 'vhdl' ? (['ghdl', 'yosys'] as const) : (['yosys'] as const)) {
        const status = await prepareTool(tool, confirmDownload);
        if (ac.signal.aborted) return;
        if (!status.available) {
          const message = status.reason === 'download-required' ? t('downloadDeclined', { size: status.downloadMB ?? 0 }) : t('toolMissing', { message: describeToolStatus(status) });
          setView({ step: 'error', message, diagnostics: [] });
          return;
        }
      }
      const job =
        request.kind === 'part'
          ? { language, source: request.source, settings, sourceKey: `part:${request.compId}` }
          : { language, source: files.map((f) => f.text).join('\n'), settings, sourceKey: `file:${files.map((f) => f.name).join('+')}` };
      const r = await generateGates(job, runTool, (stored, options) => buildInWorker(stored, options, ac.signal), {
        signal: ac.signal,
        onPhase: (phase) => !ac.signal.aborted && setView((v) => (v.step === 'running' ? { ...v, phase } : v)),
      });
      if (ac.signal.aborted) return;
      if (!r.ok) {
        if (r.kind === 'settings') setView({ step: 'error', message: t('settingsInvalid', { settings: t(`settings.${language}`), message: r.message }), diagnostics: [] });
        else setView({ step: 'error', message: t('synthFailed', { count: r.diagnostics.filter((d) => d.severity === 'error').length }), diagnostics: r.diagnostics });
        return;
      }
      setView({ step: 'done', done: { ...r, edited: editedICs(r.defs, r.base, r.origin.source, peekSubcircuitDefinition) } });
    } catch (e) {
      if (ac.signal.aborted || (e instanceof ToolError && e.kind === 'cancelled')) {
        setView({ step: 'setup' });
        return;
      }
      setView({ step: 'error', message: t('failed', { message: e instanceof Error ? gateErrorText(e) : String(e) }), diagnostics: [] });
    } finally {
      if (abortRef.current === ac) abortRef.current = null;
    }
  };

  const cancel = () => {
    abortRef.current?.abort();
    setView({ step: 'setup' });
  };

  /** "library" keeps the circuit's instances as they are: the library's top IC must have the new one's pins */
  const libraryOk = (done: Done) => {
    const lib = peekSubcircuitDefinition(done.base);
    const top = done.defs.find((d) => d.id === done.base);
    return !!lib && !!top && samePins(lib, top);
  };

  const place = (done: Done, choice: EditedChoice) => {
    const save = libraryUpdate(done.defs, done.base, done.edited, choice, peekSubcircuitDefinition, (name) => t('copyName', { name }));
    const top = done.defs.find((d) => d.id === done.base)!;
    onPlace({
      save,
      top,
      onePort: done.build.onePort,
      zeroPort: done.build.zeroPort,
      dataPorts: done.build.dataPorts,
      mode,
      compId: request.kind === 'part' ? request.compId : undefined,
      ics: done.build.stats.ics,
      copies: choice === 'keepCopies' ? done.edited.length : 0,
    });
  };

  const c = dark
    ? { panel: 'bg-slate-900 border-slate-700 text-slate-100', head: 'border-slate-700 bg-slate-800/60', btn: 'bg-slate-800 hover:bg-slate-700 text-slate-200 border-slate-600', sub: 'text-slate-400', box: 'border-slate-700 bg-slate-950', field: 'bg-slate-950 border-slate-600 text-slate-100' }
    : { panel: 'bg-white border-slate-200 text-slate-900', head: 'border-slate-200 bg-slate-50', btn: 'bg-white hover:bg-slate-100 text-slate-700 border-slate-300', sub: 'text-slate-500', box: 'border-slate-200 bg-slate-50', field: 'bg-white border-slate-300 text-slate-900' };
  const btn = `inline-flex items-center gap-1 px-2.5 py-1 rounded-lg border text-xs font-semibold cursor-pointer disabled:opacity-40 disabled:cursor-default ${c.btn}`;
  const primary = 'inline-flex items-center gap-1 px-2.5 py-1 rounded-lg text-xs font-semibold cursor-pointer bg-blue-600 hover:bg-blue-500 text-white disabled:opacity-40 disabled:cursor-default';
  const errorCls = dark ? 'text-red-400' : 'text-red-600';
  const warnCls = dark ? 'text-amber-300' : 'text-amber-700';
  const title = request.kind === 'part' ? t('title.part', { name: request.partName }) : t('title.file');

  const warnings = view.step === 'done' ? view.done.diagnostics.filter((d) => d.severity === 'warning') : [];
  const errorDiagnostics = view.step === 'error' ? view.diagnostics.filter((d) => d.severity !== 'note') : [];

  return (
    <div
      className="fixed inset-0 z-[90] bg-slate-900/60 backdrop-blur-xs flex items-center justify-center p-4"
      onMouseDown={(e) => e.stopPropagation()}
      onKeyDown={(e) => {
        e.stopPropagation();
        if (e.key === 'Escape' && !busy) onClose();
      }}
    >
      <div role="dialog" aria-modal="true" aria-label={title} className={`rounded-2xl w-full max-w-2xl max-h-[85vh] border shadow-2xl overflow-hidden flex flex-col ${c.panel}`}>
        <div className={`px-4 py-2.5 border-b flex items-center gap-2 ${c.head}`}>
          <Cpu size={16} className="text-teal-500" />
          <h2 className="font-semibold text-sm truncate flex-1">{title}</h2>
          <button type="button" className={btn} onClick={onClose} disabled={busy} aria-label={t('close')}>
            <X size={14} />
          </button>
        </div>

        <div className="p-4 overflow-auto flex flex-col gap-3 text-xs">
          <p className={c.sub}>{request.kind === 'part' ? t('intro.part', { language: t(`languages.${request.language}`) }) : t('intro.file')}</p>

          {request.kind === 'file' && (
            <div className="flex flex-col gap-1">
              <div className="flex items-center gap-2">
                <span className="font-semibold w-24">{t('files')}</span>
                <button type="button" className={btn} disabled={busy} onClick={() => fileRef.current?.click()} title={t('chooseFilesTitle')}>
                  <FileUp size={14} /> {t('chooseFiles')}
                </button>
                <input
                  ref={fileRef}
                  type="file"
                  multiple
                  accept=".v,.sv,.vh,.svh,.vhd,.vhdl,.txt,text/plain"
                  className="hidden"
                  onChange={async (e) => {
                    const list = Array.from(e.target.files ?? []);
                    e.target.value = '';
                    if (!list.length) return;
                    try {
                      const read = await Promise.all(list.map(async (f) => ({ name: f.name, text: (await f.text()).replace(/\r\n?/g, '\n') })));
                      setFiles(read);
                      setFileError(false);
                      setLanguage(languageOf(read[0].name));
                      setView({ step: 'setup' });
                    } catch {
                      setFileError(true);
                    }
                  }}
                />
              </div>
              <div className={`pl-26 font-mono ${fileError ? errorCls : c.sub}`}>{fileError ? t('readFailed') : files.length ? files.map((f) => f.name).join(', ') : t('noFiles')}</div>
              <div className="flex items-center gap-2">
                <span className="font-semibold w-24">{t('language')}</span>
                <select className={`rounded border px-1.5 py-0.5 ${c.field}`} value={language} disabled={busy} onChange={(e) => setLanguage(e.target.value as 'verilog' | 'vhdl')}>
                  <option value="verilog">{t('languages.verilog')}</option>
                  <option value="vhdl">{t('languages.vhdl')}</option>
                </select>
              </div>
            </div>
          )}

          <div className="flex items-center gap-2">
            <span className="font-semibold w-24">{t(`settings.${language}`)}</span>
            {request.kind === 'part' ? (
              <span className="font-mono">{settings.trim() || t('settingsNone')}</span>
            ) : (
              <input
                className={`flex-1 rounded border px-1.5 py-0.5 font-mono ${c.field}`}
                value={settings}
                disabled={busy}
                placeholder={t('settingsPlaceholder')}
                onChange={(e) => setSettings(e.target.value)}
              />
            )}
          </div>

          {request.kind === 'part' && (
            <fieldset className="flex flex-col gap-1" disabled={busy}>
              <legend className="font-semibold mb-1">{t('placement')}</legend>
              {(regenerating ? (['library', 'replace', 'beside'] as const) : (['replace', 'beside'] as const)).map((m) => (
                <label key={m} className="flex items-center gap-2 cursor-pointer">
                  <input type="radio" name="gates-placement" checked={mode === m} onChange={() => setMode(m)} />
                  {t(`placements.${m}`)}
                </label>
              ))}
            </fieldset>
          )}

          {view.step === 'running' && (
            <div className={`rounded-lg border p-3 flex items-center gap-3 ${c.box}`} role="status">
              <span className="inline-block w-3 h-3 rounded-full border-2 border-teal-500 border-t-transparent animate-spin" />
              <span className="flex-1">{t(`phase.${view.phase}`)}</span>
              <span className={`font-mono ${c.sub}`}>{t('elapsed', { seconds: ((now - view.started) / 1000).toFixed(1) })}</span>
            </div>
          )}

          {view.step === 'error' && (
            <div className={`rounded-lg border p-3 flex flex-col gap-1 ${c.box}`}>
              <div className={`font-semibold ${errorCls}`}>{view.message}</div>
              {errorDiagnostics.slice(0, MAX_WARNINGS).map((d, i) => (
                <div key={i} className="font-mono text-[11px]">
                  <span className={c.sub}>{d.line !== undefined ? `${d.line}:${d.column ?? 1}` : d.source}</span> <span className={d.severity === 'error' ? errorCls : warnCls}>{d.severity}</span> {d.message}
                </div>
              ))}
            </div>
          )}

          {view.step === 'done' && <Summary done={view.done} warnings={warnings} box={c.box} sub={c.sub} warnCls={warnCls} />}

          {view.step === 'done' && mode === 'library' && !libraryOk(view.done) && (
            <div className={warnCls}>{t('libraryUnavailable')}</div>
          )}

          {view.step === 'done' && view.done.edited.length > 0 && (
            <div className={`rounded-lg border p-3 flex flex-col gap-1 ${dark ? 'border-amber-700 bg-amber-950/40' : 'border-amber-300 bg-amber-50'}`}>
              <div className={`font-semibold ${warnCls}`}>{t('edited.title', { count: view.done.edited.length })}</div>
              <div>{t('edited.text')}</div>
              <ul className="list-disc pl-5 font-mono text-[11px]">
                {view.done.edited.map((d) => (
                  <li key={d.id}>
                    {d.name} {d.origin?.source !== view.done.origin.source && <span className={c.sub}>{t('edited.notOurs')}</span>}
                  </li>
                ))}
              </ul>
            </div>
          )}
        </div>

        <div className={`px-4 py-2.5 border-t flex items-center justify-end gap-2 ${c.head}`}>
          {busy ? (
            <button type="button" className={btn} onClick={cancel}>
              <Square size={12} /> {t('cancel')}
            </button>
          ) : view.step === 'done' ? (
            <>
              <button type="button" className={btn} onClick={start}>
                {t('regenerate')}
              </button>
              {view.done.edited.length > 0 ? (
                <>
                  <button type="button" className={btn} onClick={onClose}>
                    {t('edited.cancel')}
                  </button>
                  <button type="button" className={btn} disabled={mode === 'library' && !libraryOk(view.done)} onClick={() => place(view.done, 'keepCopies')}>
                    {t('edited.keepCopies')}
                  </button>
                  <button type="button" className={primary} disabled={mode === 'library' && !libraryOk(view.done)} onClick={() => place(view.done, 'overwrite')}>
                    {t('edited.overwrite')}
                  </button>
                </>
              ) : (
                <button type="button" className={primary} disabled={mode === 'library' && !libraryOk(view.done)} onClick={() => place(view.done, 'overwrite')}>
                  {t(mode === 'library' ? 'update' : 'place')}
                </button>
              )}
            </>
          ) : (
            <>
              <button type="button" className={btn} onClick={onClose}>
                {t('close')}
              </button>
              <button type="button" className={primary} disabled={!canRun} onClick={start}>
                {t('generate')}
              </button>
            </>
          )}
        </div>
      </div>
      {downloadDialog}
    </div>
  );
}

function Summary({ done, warnings, box, sub, warnCls }: { done: Done; warnings: HdlDiagnostic[]; box: string; sub: string; warnCls: string }) {
  const { t } = useTranslation(NS);
  const s = done.build.stats;
  const rows: [string, string][] = [
    [t('summary.parts'), t('summary.partsValue', { gates: s.gates, nots: s.nots, muxes: s.muxes })],
    [t('summary.flipFlops'), String(s.flipFlops)],
    [t('summary.memories'), String(s.memories)],
    [t('summary.ics'), t('summary.icsValue', { ics: s.ics, levels: s.levels, maxParts: s.maxParts })],
    [t('summary.depth'), String(s.depth)],
    [t('summary.time'), t('summary.timeValue', { seconds: done.seconds.toFixed(1) })],
  ];
  return (
    <div className={`rounded-lg border p-3 flex flex-col gap-2 ${box}`}>
      <div className="font-semibold text-emerald-600">{t('summary.title', { top: done.origin.top })}</div>
      <table className="text-xs">
        <tbody>
          {rows.map(([k, v]) => (
            <tr key={k}>
              <td className={`pr-4 ${sub}`}>{k}</td>
              <td className="font-mono">{v}</td>
            </tr>
          ))}
        </tbody>
      </table>
      {s.undefinedBits > 0 && <div className={warnCls}>{t('summary.undefinedBits', { count: s.undefinedBits })}</div>}
      {done.notes.map((n, i) => (
        <div key={i} className={warnCls}>
          {t(`notes.${n.code}`, n.params)}
        </div>
      ))}
      {warnings.length > 0 && (
        <details>
          <summary className={`cursor-pointer ${warnCls}`}>{t('summary.warnings', { count: warnings.length })}</summary>
          <div className="flex flex-col mt-1">
            {warnings.slice(0, MAX_WARNINGS).map((d, i) => (
              <div key={i} className="font-mono text-[11px]">
                <span className={sub}>{d.line !== undefined ? `${d.line}:${d.column ?? 1}` : d.source}</span> {d.message}
              </div>
            ))}
            {warnings.length > MAX_WARNINGS && <div className={sub}>{t('summary.moreWarnings', { count: warnings.length - MAX_WARNINGS })}</div>}
          </div>
        </details>
      )}
    </div>
  );
}
