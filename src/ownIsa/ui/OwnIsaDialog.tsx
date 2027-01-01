// The "Own processor program…" window (v2.0 step B): edits the circuit's own-processor project (../model.ts) in four
// tabs (the ISA description, the C mapping, an assembly program and a C program), builds the chosen program with
// the own-ISA toolchain (../build.ts) and puts it into the labelled memories of the circuit. Everything runs in the
// page, so the web and the desktop builds work the same.
//
// The editor has a line gutter that marks the lines with problems (Tab inserts 4 spaces, Ctrl+Enter builds); the
// diagnostics below it name their text and open it at the line on a click. The right side shows the listing of the
// last build (address, contents, source and its disassembly) or, for a C program, the generated assembly. The
// program is the assembly tab, the C tab, or C + assembly (the tab assembled after the generated code, 6.x).
// The sample box (../samples.ts) replaces the project with one of the LDS-16 samples (the C and the assembly
// sample, the timer interrupt, the cooperative and the preemptive kernel), asking first when the texts are the
// user's own work; it shows the sample the project is as it comes. "Load into circuit" builds and hands the result
// to onLoad, which places it and resets the processor (see the props).
//
// The project belongs to the circuit and the caller keeps it; every change goes through ownIsaReducer. Typing is
// held in a local draft and handed over after a short pause (and before any other action), as in the RV32I window.
import { useCallback, useEffect, useMemo, useRef, useState, type Dispatch, type ReactNode, type SetStateAction } from 'react';
import { useTranslation } from 'react-i18next';
import { Cpu, Hammer, Upload, X } from 'lucide-react';
import i18n from '../../i18n';
import type { IsaModel } from '../../isa';
import {
  OWN_ISA_NAMESPACE,
  OWN_ISA_SAMPLES,
  OWN_ISA_SOURCES,
  OWN_ISA_TABS,
  buildOwnIsa,
  loadedOwnIsaSample,
  ownIsaIsUserWork,
  ownIsaProblemMessage,
  ownIsaProblems,
  ownIsaReducer,
  ownIsaSample,
  ownIsaSampleProject,
  sampleOwnIsaProject,
  type OwnAsmResult,
  type OwnBuildResult,
  type OwnDiagnosticPlace,
  type OwnIsaAction,
  type OwnIsaProject,
  type OwnIsaSample,
  type OwnIsaTab,
  type OwnLoadOutcome,
  type OwnLoadProblem,
  type PlacedDiagnostic,
} from '../index';

const LINE_HEIGHT = 18;
const DRAFT_DELAY_MS = 400;

function colors(dark: boolean) {
  return dark
    ? { panel: 'bg-slate-900 border-slate-700 text-slate-100', head: 'border-slate-700 bg-slate-800/60', field: 'bg-slate-950 border-slate-600 text-slate-100', gutter: 'bg-slate-900 text-slate-500 border-slate-700', btn: 'bg-slate-800 hover:bg-slate-700 text-slate-200 border-slate-600', sub: 'text-slate-400', ok: 'text-emerald-400', warn: 'text-amber-400', err: 'text-red-400', row: 'hover:bg-slate-800', active: 'bg-blue-900/60 text-white', side: 'border-slate-700 bg-slate-900', markErr: 'bg-red-500/30 text-red-200', link: 'hover:bg-slate-800' }
    : { panel: 'bg-white border-slate-200 text-slate-900', head: 'border-slate-200 bg-slate-50', field: 'bg-white border-slate-300 text-slate-900', gutter: 'bg-slate-50 text-slate-400 border-slate-200', btn: 'bg-white hover:bg-slate-100 text-slate-700 border-slate-300', sub: 'text-slate-500', ok: 'text-emerald-700', warn: 'text-amber-700', err: 'text-red-600', row: 'hover:bg-slate-100', active: 'bg-blue-100 text-blue-900', side: 'border-slate-200 bg-slate-50', markErr: 'bg-red-200 text-red-800', link: 'hover:bg-slate-100' };
}

/** The data-* test hook of a control */
const hook = (name: string) => ({ 'data-own-isa': name });

type Notice = { tone: 'ok' | 'warn' | 'err'; text: string } | null;

/** "0x10" or "16" -> 16; null when it is not an address */
function parseAddress(text: string): number | null {
  const t = text.trim().replace(/_/g, '');
  const v = /^0x[0-9a-f]+$/i.test(t) ? Number.parseInt(t.slice(2), 16) : /^[0-9]+$/.test(t) ? Number(t) : NaN;
  return Number.isInteger(v) && v >= 0 && v <= 0xffffffff ? v : null;
}
const hexOf = (v: number) => `0x${v.toString(16)}`;

/** A unit value in hex, as wide as the unit */
const unitHex = (v: number, bits: number) => v.toString(16).padStart(Math.ceil(bits / 4), '0');

export interface OwnIsaDialogProps {
  /** The circuit's project; null while it has none (the window then shows the LDS-16 sample) */
  project: OwnIsaProject | null;
  setProject: Dispatch<SetStateAction<OwnIsaProject | null>>;
  dark: boolean;
  onClose(): void;
  /**
   * Puts a built program into the circuit and presses the project's reset button: ownLoad(components, project,
   * asm, model) (../load.ts), then RESET. Without it the window has no load button.
   */
  onLoad?(project: OwnIsaProject, asm: OwnAsmResult, model: IsaModel): OwnLoadOutcome;
}

export function OwnIsaDialog(props: OwnIsaDialogProps): ReactNode {
  const { t } = useTranslation(OWN_ISA_NAMESPACE);
  const { dark, setProject } = props;
  const c = colors(dark);
  const base = useMemo(() => sampleOwnIsaProject(), []);
  const stored = props.project ?? base;

  const dispatch = useCallback((action: OwnIsaAction) => setProject((p) => ownIsaReducer(p ?? base, action)), [setProject, base]);

  // Typing goes into the draft of the open tab; flush() hands it over
  const [draft, setDraft] = useState<{ tab: OwnIsaTab; text: string } | null>(null);
  const draftRef = useRef<{ tab: OwnIsaTab; text: string } | null>(null);
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const flush = useCallback(() => {
    if (timer.current) clearTimeout(timer.current);
    timer.current = null;
    const d = draftRef.current;
    if (!d) return;
    draftRef.current = null;
    setDraft(null);
    dispatch({ type: 'edit', tab: d.tab, text: d.text });
  }, [dispatch]);
  useEffect(() => flush, [flush]);

  const project = useMemo(() => (draft ? ownIsaReducer(stored, { type: 'edit', tab: draft.tab, text: draft.text }) : stored), [stored, draft]);
  const tab = project.tab;
  const text = project[tab];

  const edit = (value: string) => {
    const next = { tab, text: value };
    draftRef.current = next;
    setDraft(next);
    if (timer.current) clearTimeout(timer.current);
    timer.current = setTimeout(flush, DRAFT_DELAY_MS);
  };
  const act = (action: OwnIsaAction) => {
    flush();
    dispatch(action);
  };

  // ---- build and load
  const [result, setResult] = useState<OwnBuildResult | null>(null);
  /** The texts the last build saw: diagnostics of a text changed since are marked out of date */
  const [built, setBuilt] = useState<OwnIsaProject | null>(null);
  const [notice, setNotice] = useState<Notice>(null);
  const [view, setView] = useState<'listing' | 'generated'>('listing');
  const problems = ownIsaProblems(project);

  const problemText = (p: ReturnType<typeof ownIsaProblems>[number]) => {
    const m = ownIsaProblemMessage(p);
    const params = { ...m.params };
    if (typeof params.what === 'string') params.what = t(`targets.${params.what}`);
    if (typeof params.tab === 'string') params.tab = t(`tab.${params.tab}`);
    return t(m.key, params);
  };

  const build = (): OwnBuildResult | null => {
    flush();
    const now = draftRef.current ? ownIsaReducer(project, { type: 'edit', tab: draftRef.current.tab, text: draftRef.current.text }) : project;
    if (ownIsaProblems(now).length) {
      setNotice({ tone: 'err', text: t('build.problems', { count: ownIsaProblems(now).length }) });
      return null;
    }
    const r = buildOwnIsa(now);
    setResult(r);
    setBuilt(now);
    if (r.generated !== null) setView('generated');
    if (r.ok && r.asm && r.model) setNotice({ tone: 'ok', text: t('build.ok', { text: r.asm.textUnits, data: r.asm.dataUnits, unit: r.model.unitBits }) });
    else setNotice({ tone: 'err', text: t('build.failed', { count: r.diagnostics.length }) });
    return r;
  };

  const loadText = (p: OwnLoadProblem) => t(`load.error.${p.code}`, 'params' in p ? p.params : {});
  const load = () => {
    if (!props.onLoad) return;
    const r = build();
    if (!r || !r.ok || !r.asm || !r.model) return;
    const out = props.onLoad(built ?? project, r.asm, r.model);
    if (!out.ok) return setNotice({ tone: 'err', text: loadText(out.problem) });
    const memories = out.plan.memories.map((m) => t('load.memory', { units: m.units, label: m.label })).join(', ');
    setNotice(
      out.plan.resetId
        ? { tone: 'ok', text: t('load.done', { memories }) }
        : { tone: 'warn', text: t('load.doneNoReset', { memories, label: project.resetLabel }) },
    );
  };

  // Samples: one replaces the project; asked first when the texts are the user's own work
  const [sampleAsk, setSampleAsk] = useState<OwnIsaSample | null>(null);
  const applySample = (s: OwnIsaSample) => {
    setSampleAsk(null);
    act({ type: 'replace', project: ownIsaSampleProject(s) });
    setResult(null);
    setBuilt(null);
    setNotice({ tone: 'ok', text: t('samples.loaded', { name: t(`samples.${s.id}.name`) }) });
  };
  const shownSample = loadedOwnIsaSample(project)?.id ?? '';
  const chooseSample = (id: string) => {
    const s = ownIsaSample(id);
    if (!s) return;
    flush();
    if (ownIsaIsUserWork(project)) setSampleAsk(s);
    else applySample(s);
  };

  // ---- the editor
  const area = useRef<HTMLTextAreaElement>(null);
  const gutter = useRef<HTMLDivElement>(null);
  const lines = useMemo(() => text.split('\n').length, [text]);
  const stale = (place: OwnDiagnosticPlace) => {
    if (!built) return false;
    if (place === 'generated') return built.c !== project.c || built.mapping !== project.mapping || built.isa !== project.isa;
    return built[place] !== project[place];
  };
  const marks = useMemo(() => {
    const m = new Map<number, string[]>();
    if (!result || stale(tab)) return m;
    for (const d of result.diagnostics) {
      if (d.place !== tab) continue;
      const list = m.get(d.line) ?? [];
      list.push(message(d));
      m.set(d.line, list);
    }
    return m;
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [result, tab, project, built]);

  function message(d: PlacedDiagnostic): string {
    return i18n.t(`${d.ns}:${d.key}`, d.args ?? {});
  }

  const goTo = (place: OwnDiagnosticPlace, line: number, col: number) => {
    if (place === 'generated') {
      setView('generated');
      requestAnimationFrame(() => document.querySelector(`[data-own-isa="generated"] [data-line="${line}"]`)?.scrollIntoView({ block: 'center' }));
      return;
    }
    act({ type: 'tab', tab: place });
    requestAnimationFrame(() => {
      const el = area.current;
      if (!el) return;
      const at = el.value.split('\n').slice(0, line).reduce((n, l) => n + l.length + 1, 0) + col;
      el.focus();
      el.setSelectionRange(at, at);
      el.scrollTop = Math.max(0, line * LINE_HEIGHT - el.clientHeight / 2);
    });
  };

  const close = () => {
    flush();
    props.onClose();
  };

  const btn = `inline-flex items-center gap-1 px-2 py-1 rounded-lg border text-xs font-semibold cursor-pointer disabled:opacity-40 disabled:cursor-default ${c.btn}`;
  const input = `rounded-md border px-1.5 py-0.5 font-mono text-xs outline-none ${c.field}`;

  // ---- targets
  const [baseText, setBaseText] = useState<{ code: string; data: string }>({ code: hexOf(project.codeBase), data: hexOf(project.dataBase ?? 0) });
  useEffect(() => {
    setBaseText((b) => ({
      code: parseAddress(b.code) === project.codeBase ? b.code : hexOf(project.codeBase),
      data: project.dataBase === null || parseAddress(b.data) === project.dataBase ? b.data : hexOf(project.dataBase),
    }));
  }, [project.codeBase, project.dataBase]);

  const targets = (
    <div {...hook('targets')} className={`px-3 py-1.5 border-b flex flex-wrap items-center gap-x-3 gap-y-1 text-[11px] ${c.head}`}>
      <label className="inline-flex items-center gap-1" title={t('targets.codeTitle')}>
        {t('targets.code')}
        <input {...hook('code-label')} className={`${input} w-20`} value={project.codeLabel} spellCheck={false} onChange={(e) => act({ type: 'targets', codeLabel: e.target.value })} />
      </label>
      <label className="inline-flex items-center gap-1" title={t('targets.baseTitle')}>
        {t('targets.codeBase')}
        <input
          {...hook('code-base')}
          className={`${input} w-24 ${parseAddress(baseText.code) === null ? c.err : ''}`}
          value={baseText.code}
          spellCheck={false}
          onChange={(e) => {
            setBaseText((b) => ({ ...b, code: e.target.value }));
            const v = parseAddress(e.target.value);
            if (v !== null) act({ type: 'targets', codeBase: v });
          }}
        />
      </label>
      <label className="inline-flex items-center gap-1" title={t('targets.dataTitle')}>
        {t('targets.data')}
        <input {...hook('data-label')} className={`${input} w-20`} value={project.dataLabel} spellCheck={false} onChange={(e) => act({ type: 'targets', dataLabel: e.target.value })} />
      </label>
      <label className="inline-flex items-center gap-1" title={t('targets.afterCodeTitle')}>
        <input type="checkbox" {...hook('data-after-code')} checked={project.dataBase === null} onChange={(e) => act({ type: 'targets', dataBase: e.target.checked ? null : (parseAddress(baseText.data) ?? 0) })} />
        {t('targets.afterCode')}
      </label>
      {project.dataBase !== null && (
        <label className="inline-flex items-center gap-1" title={t('targets.baseTitle')}>
          {t('targets.dataBase')}
          <input
            {...hook('data-base')}
            className={`${input} w-24 ${parseAddress(baseText.data) === null ? c.err : ''}`}
            value={baseText.data}
            spellCheck={false}
            onChange={(e) => {
              setBaseText((b) => ({ ...b, data: e.target.value }));
              const v = parseAddress(e.target.value);
              if (v !== null) act({ type: 'targets', dataBase: v });
            }}
          />
        </label>
      )}
      <label className="inline-flex items-center gap-1" title={t('targets.resetTitle')}>
        {t('targets.reset')}
        <input {...hook('reset-label')} className={`${input} w-20`} value={project.resetLabel} spellCheck={false} onChange={(e) => act({ type: 'targets', resetLabel: e.target.value })} />
      </label>
    </div>
  );

  // ---- the right side: listing or generated assembly
  const unitBits = result?.model?.unitBits ?? 8;
  const listing = (asm: OwnAsmResult): ReactNode => (
    <table className="w-full font-mono text-[11px] border-collapse">
      <thead className={c.sub}>
        <tr>
          <th className="text-left px-1 font-normal">{t('view.address')}</th>
          <th className="text-left px-1 font-normal">{t('view.units')}</th>
          <th className="text-left px-1 font-normal">{t('view.source')}</th>
        </tr>
      </thead>
      <tbody>
        {asm.listing.slice(0, 5000).map((row, i) => (
          <tr key={i} data-row={i} className={c.row}>
            <td className={`px-1 align-top whitespace-nowrap ${c.sub}`}>
              {row.section === 'data' ? 'D ' : ''}
              {hexOf(row.address)}
            </td>
            <td className="px-1 align-top whitespace-nowrap">
              {row.units.slice(0, 8).map((u) => unitHex(u, unitBits)).join(' ')}
              {row.units.length > 8 ? ' …' : ''}
            </td>
            <td className="px-1 align-top whitespace-pre">
              {row.source.trim()}
              {row.disasm && <span className={`ml-2 ${c.sub}`}>; {row.disasm}</span>}
            </td>
          </tr>
        ))}
      </tbody>
    </table>
  );
  const generatedMarks = useMemo(() => new Set((result?.diagnostics ?? []).filter((d) => d.place === 'generated').map((d) => d.line)), [result]);
  const generated = (asm: string): ReactNode => (
    <div {...hook('generated')} className="font-mono text-[11px]">
      {asm.split('\n').map((l, i) => (
        <div key={i} data-line={i} className={`whitespace-pre px-1 ${generatedMarks.has(i) ? c.markErr : ''}`}>
          <span className={`inline-block w-10 text-right mr-2 select-none ${c.sub}`}>{i + 1}</span>
          {l}
        </div>
      ))}
    </div>
  );

  const diagnostics = (result?.diagnostics ?? []).slice(0, 200);

  return (
    <div
      className="fixed inset-0 z-[90] bg-slate-900/60 backdrop-blur-xs flex items-center justify-center p-4"
      onMouseDown={(e) => e.stopPropagation()}
      onKeyDown={(e) => {
        e.stopPropagation();
        if (e.key === 'Escape') close();
      }}
    >
      <div role="dialog" aria-modal="true" aria-label={t('dialog.title')} {...hook('dialog')} className={`rounded-2xl w-full max-w-6xl h-[88vh] border shadow-2xl overflow-hidden flex flex-col ${c.panel}`}>
        <div className={`px-4 py-2.5 border-b flex items-center gap-2 ${c.head}`}>
          <Cpu size={16} />
          <h2 className="font-semibold text-sm truncate flex-1">{t('dialog.title')}</h2>
          <button type="button" {...hook('close')} className={`p-1.5 rounded-lg border cursor-pointer ${c.btn}`} onClick={close} aria-label={t('dialog.close')} title={t('dialog.close')}>
            <X size={16} />
          </button>
        </div>

        {/* tabs, the program choice and the sample */}
        <div className={`px-3 pt-1.5 border-b flex flex-wrap items-end gap-1 ${c.head}`}>
          {OWN_ISA_TABS.map((k) => (
            <button
              key={k}
              type="button"
              data-own-isa-tab={k}
              role="tab"
              aria-selected={k === tab}
              className={`px-3 py-1 rounded-t-lg border border-b-0 text-xs font-semibold cursor-pointer ${k === tab ? c.active : c.btn}`}
              onClick={() => act({ type: 'tab', tab: k })}
              title={t(`tab.${k}Title`)}
            >
              {t(`tab.${k}`)}
              {result && !stale(k) && result.diagnostics.some((d) => d.place === k) && <span className={`ml-1 ${c.err}`}>●</span>}
            </button>
          ))}
          <span className="flex-1" />
          <span className="inline-flex items-center gap-1 text-[11px] pb-1" title={t('source.title')}>
            {t('source.label')}
            {OWN_ISA_SOURCES.map((s) => (
              <label key={s} className="inline-flex items-center gap-0.5 cursor-pointer" title={s === 'cAsm' ? t('source.cAsmTitle') : undefined}>
                <input type="radio" name="own-isa-source" {...hook(`source-${s}`)} checked={project.source === s} onChange={() => act({ type: 'source', source: s })} />
                {t(`source.${s}`)}
              </label>
            ))}
          </span>
          <select
            {...hook('samples')}
            className={`mb-1 min-w-0 max-w-full truncate rounded-lg border px-1 py-1 text-xs font-semibold cursor-pointer ${c.btn}`}
            value={shownSample}
            title={t('samples.title')}
            aria-label={t('samples.title')}
            onChange={(e) => chooseSample(e.target.value)}
          >
            <option value="">{t('samples.pick')}</option>
            {OWN_ISA_SAMPLES.map((s) => (
              <option key={s.id} value={s.id} title={t(`samples.${s.id}.description`)}>
                {t(`samples.${s.id}.name`)}
              </option>
            ))}
          </select>
        </div>

        {sampleAsk && (
          <div {...hook('sample-confirm')} className={`px-3 py-1.5 border-b flex flex-wrap items-center gap-2 text-[11px] ${c.head}`}>
            <span className={c.warn}>{t('samples.confirm', { name: t(`samples.${sampleAsk.id}.name`) })}</span>
            <button type="button" {...hook('sample-replace')} className={btn} onClick={() => applySample(sampleAsk)}>
              {t('samples.replace')}
            </button>
            <button type="button" {...hook('sample-cancel')} className={btn} onClick={() => setSampleAsk(null)}>
              {t('samples.cancel')}
            </button>
          </div>
        )}

        {targets}

        <div className="flex-1 min-h-0 flex">
          {/* the editor */}
          <div className="flex-1 min-w-0 flex flex-col">
            <div className="flex-1 min-h-0 flex font-mono text-xs">
              <div ref={gutter} className={`overflow-hidden select-none text-right border-r py-2 ${c.gutter}`} style={{ lineHeight: `${LINE_HEIGHT}px`, minWidth: '3.5em' }}>
                {Array.from({ length: lines }, (_, i) => {
                  const m = marks.get(i);
                  if (!m) return <div key={i} className="px-2">{i + 1}</div>;
                  return (
                    <div key={i} data-mark="error" data-line={i + 1} className={`px-2 font-semibold ${c.markErr}`} title={m.join('\n')}>
                      {i + 1}
                    </div>
                  );
                })}
              </div>
              <textarea
                ref={area}
                key={tab}
                {...hook('source')}
                autoFocus
                className={`flex-1 resize-none outline-none p-2 whitespace-pre ${c.field}`}
                style={{ lineHeight: `${LINE_HEIGHT}px` }}
                spellCheck={false}
                value={text}
                onChange={(e) => edit(e.target.value)}
                onBlur={flush}
                onScroll={(e) => {
                  if (gutter.current) gutter.current.scrollTop = e.currentTarget.scrollTop;
                }}
                onKeyDown={(e) => {
                  if (e.key === 'Tab' && !e.ctrlKey && !e.altKey) {
                    e.preventDefault();
                    const el = e.currentTarget;
                    const { selectionStart: a, selectionEnd: b } = el;
                    edit(text.slice(0, a) + '    ' + text.slice(b));
                    requestAnimationFrame(() => el.setSelectionRange(a + 4, a + 4));
                  } else if (e.key === 'Enter' && (e.ctrlKey || e.metaKey)) {
                    e.preventDefault();
                    build();
                  }
                }}
              />
            </div>
            {problems.length > 0 && (
              <div {...hook('problems')} className={`max-h-24 overflow-y-auto border-t px-3 py-1.5 flex flex-col gap-0.5 text-[11px] ${c.head} ${c.err}`}>
                {problems.map((p, i) => (
                  <div key={i}>{problemText(p)}</div>
                ))}
              </div>
            )}
            {diagnostics.length > 0 && (
              <div {...hook('diagnostics')} className={`max-h-40 overflow-y-auto border-t px-2 py-1 flex flex-col gap-0.5 font-mono text-[11px] ${c.head}`}>
                {diagnostics.map((d, i) => (
                  <div
                    key={i}
                    data-diag={i}
                    data-place={d.place}
                    className={`px-1 rounded cursor-pointer ${c.err} ${c.link} ${stale(d.place) ? 'opacity-60' : ''}`}
                    onClick={() => goTo(d.place, d.line, d.col)}
                    title={t('diag.goTo')}
                  >
                    {t(`diag.place.${d.place}`)}:{d.line + 1}:{d.col + 1}: {message(d)}
                  </div>
                ))}
              </div>
            )}
          </div>

          {/* listing / generated assembly */}
          <div className={`w-[42%] shrink-0 border-l flex flex-col min-h-0 ${c.side}`}>
            <div className="px-2 pt-1.5 flex gap-1">
              {(['listing', 'generated'] as const).map((v) => (
                <button key={v} type="button" {...hook(`view-${v}`)} className={`px-2 py-0.5 rounded-md text-[11px] font-semibold cursor-pointer ${v === view ? c.active : c.row}`} onClick={() => setView(v)}>
                  {t(`view.${v}`)}
                </button>
              ))}
            </div>
            <div {...hook('view')} className="flex-1 min-h-0 overflow-auto p-2">
              {view === 'listing' ? (
                result?.asm ? listing(result.asm) : <div className={`text-xs ${c.sub}`}>{t('view.none')}</div>
              ) : result?.generated ? (
                generated(result.generated)
              ) : (
                <div className={`text-xs ${c.sub}`}>{t('view.noGenerated')}</div>
              )}
            </div>
          </div>
        </div>

        <div className={`px-4 py-2 border-t flex flex-wrap items-center gap-2 ${c.head}`}>
          <button type="button" {...hook('build')} className={btn} onClick={() => void build()} title={t('build.runTitle')}>
            <Hammer size={13} /> {t('build.run')}
          </button>
          {props.onLoad && (
            <button type="button" {...hook('load')} className="inline-flex items-center gap-1 px-2 py-1 rounded-lg text-xs font-semibold cursor-pointer bg-blue-600 hover:bg-blue-500 text-white" onClick={load} title={t('load.runTitle')}>
              <Upload size={13} /> {t('load.run')}
            </button>
          )}
          {notice && (
            <span {...hook('notice')} className={`text-[11px] ${notice.tone === 'ok' ? c.ok : notice.tone === 'warn' ? c.warn : c.err}`}>
              {notice.text}
            </span>
          )}
        </div>
      </div>
    </div>
  );
}
