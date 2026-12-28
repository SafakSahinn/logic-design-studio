// The processor's "Profile" window (v4 §3.5): start / stop recording, the flat profile (hottest functions with their
// instruction mix), the trap log, the last instructions of the trace, and the exports (text trace, text profile,
// Chrome trace-event JSON of the task timeline). It works on a TraceSession only, so any part built on the core (the
// RV32IM part, the OS machine) can show it; the part passes the session and its loaded program.
import { useEffect, useReducer, useState, type ReactNode } from 'react';
import { useTranslation } from 'react-i18next';
import { Download, Eraser, Play, RotateCcw, Square, X } from 'lucide-react';
import type { ProgramImage } from '../../soc/program';
import { INSTRUCTION_CLASSES, causeId, isInterrupt } from '../classify';
import { totalMix, type FunctionProfile } from '../profile';
import { formatRecords } from '../ring';
import type { TraceSession } from '../session';
import { TRACE_NAMESPACE } from '../index';

const REFRESH_MS = 500;
/** Rows shown (the exports have everything) */
const PROFILE_ROWS = 60;
const TRAP_ROWS = 500;
const TRACE_ROWS = 300;

type Tab = 'profile' | 'traps' | 'trace';

const hex8 = (n: number) => '0x' + (n >>> 0).toString(16).toUpperCase().padStart(8, '0');

function colors(dark: boolean) {
  return dark
    ? { panel: 'bg-slate-900 border-slate-700 text-slate-100', head: 'border-slate-700 bg-slate-800/60', btn: 'bg-slate-800 hover:bg-slate-700 text-slate-200 border-slate-600', sub: 'text-slate-400', rec: 'text-red-400', row: 'border-slate-800', bar: 'bg-blue-500/60', tabOn: 'bg-slate-700 text-white', tabOff: 'text-slate-400 hover:bg-slate-800' }
    : { panel: 'bg-white border-slate-200 text-slate-900', head: 'border-slate-200 bg-slate-50', btn: 'bg-white hover:bg-slate-100 text-slate-700 border-slate-300', sub: 'text-slate-500', rec: 'text-red-600', row: 'border-slate-100', bar: 'bg-blue-400/50', tabOn: 'bg-slate-200 text-slate-900', tabOff: 'text-slate-500 hover:bg-slate-100' };
}

function download(name: string, text: string, type: string): void {
  const blob = new Blob([text], { type });
  const a = document.createElement('a');
  a.href = URL.createObjectURL(blob);
  a.download = name;
  a.click();
  window.setTimeout(() => URL.revokeObjectURL(a.href), 1000);
}

const tag = (name: string) => ({ 'data-trace': name });

export interface TraceDialogProps {
  session: TraceSession;
  /** The program loaded in the processor (its symbols name the functions) */
  program: ProgramImage | null;
  /** The part's name (title, file names) */
  name: string;
  /** Cycles per second for the timeline's time axis (default: one cycle = 1 µs) */
  hz?: number;
  dark: boolean;
  /**
   * The processor has stopped (the program ended): its PC no longer moves, so a recording counts nothing until it runs
   * again. With onRestart the window says so and offers to clear, record and restart it in one click.
   */
  halted?: boolean;
  /** Restarts the program from its entry (RESET), the clock running */
  onRestart?(): void;
  /**
   * The processor has a trap unit (default true). A processor without one (the plain RV32I template: ECALL / EBREAK
   * halt it) cannot take a trap: the window says so instead of counting none.
   */
  trapUnit?: boolean;
  onClose(): void;
}

export function TraceDialog(props: TraceDialogProps): ReactNode {
  const { session, dark } = props;
  const { t } = useTranslation(TRACE_NAMESPACE);
  const c = colors(dark);
  const [tab, setTab] = useState<Tab>('profile');
  const [, tick] = useReducer((n: number) => n + 1, 0);
  useEffect(() => {
    const id = setInterval(tick, REFRESH_MS);
    return () => clearInterval(id);
  }, []);
  session.syncProgram(props.program, 0);

  const file = props.name.replace(/[^\w.-]+/g, '_') || 'cpu';
  const act = (f: () => void) => () => {
    f();
    tick();
  };
  const btn = `inline-flex items-center gap-1 px-2 py-1 rounded-lg border text-xs font-semibold cursor-pointer ${c.btn}`;
  const running = session.running;
  const trapUnit = props.trapUnit ?? true;
  const events = session.timeline.events.length;

  const footer = (
    <>
      <button type="button" {...tag('export-trace')} className={btn} title={t('export.traceTitle')} onClick={() => download(`${file}-trace.txt`, session.textTrace(props.name), 'text/plain')}>
        <Download size={13} /> {t('export.trace')}
      </button>
      <button type="button" {...tag('export-profile')} className={btn} title={t('export.profileTitle')} onClick={() => download(`${file}-profile.txt`, session.textProfile(props.name), 'text/plain')}>
        <Download size={13} /> {t('export.profile')}
      </button>
      <button type="button" {...tag('export-chrome')} className={btn} title={t('export.chromeTitle')} onClick={() => download(`${file}-timeline.json`, session.chromeJson({ name: props.name, hz: props.hz }), 'application/json')}>
        <Download size={13} /> {t('export.chrome')}
      </button>
      <span className={`text-[11px] ${c.sub}`}>{session.timeline.registerSeen ? t('timeline.register', { events }) : t('timeline.heuristic')}</span>
    </>
  );

  return (
    <div
      className="fixed inset-0 z-[90] bg-slate-900/60 backdrop-blur-xs flex items-center justify-center p-4"
      onMouseDown={(e) => e.stopPropagation()}
      onKeyDown={(e) => {
        e.stopPropagation();
        if (e.key === 'Escape') props.onClose();
      }}
    >
      <div role="dialog" aria-modal="true" aria-label={t('title', { name: props.name })} className={`rounded-2xl w-full max-w-4xl h-[85vh] border shadow-2xl overflow-hidden flex flex-col ${c.panel}`}>
        <div className={`px-4 py-2.5 border-b flex items-center gap-2 ${c.head}`}>
          <h2 className="font-semibold text-sm truncate flex-1">{t('title', { name: props.name })}</h2>
          <button type="button" className={`p-1.5 rounded-lg border cursor-pointer ${c.btn}`} onClick={props.onClose} aria-label={t('close')} title={t('close')}>
            <X size={16} />
          </button>
        </div>
        <div className={`px-4 py-2 border-b flex flex-wrap items-center gap-2 ${c.head}`}>
          {running ? (
            <button type="button" {...tag('stop')} className={btn} title={t('stopTitle')} onClick={act(() => session.stop())}>
              <Square size={13} /> {t('stop')}
            </button>
          ) : (
            <button type="button" {...tag('start')} className={btn} title={t('startTitle')} onClick={act(() => session.start())}>
              <Play size={13} /> {t('start')}
            </button>
          )}
          <button type="button" {...tag('clear')} className={btn} title={t('clearTitle')} onClick={act(() => session.clear())}>
            <Eraser size={13} /> {t('clear')}
          </button>
          <span {...tag('state')} className={`text-[11px] font-bold ${running ? c.rec : c.sub}`}>
            {running ? `● ${t('recording')}` : t('stopped')}
          </span>
          <span {...tag('summary')} className={`text-[11px] ${c.sub}`}>
            {trapUnit
              ? t('summary', { instructions: session.instructions.toLocaleString(), traps: session.traps.length + session.trapsDropped, events })
              : t('summaryNoTraps', { instructions: session.instructions.toLocaleString(), events })}
          </span>
          <div className="flex-1" />
          {(['profile', 'traps', 'trace'] as const).map((k) => (
            <button key={k} type="button" {...tag(`tab-${k}`)} className={`px-2 py-1 rounded-md text-xs font-semibold cursor-pointer ${tab === k ? c.tabOn : c.tabOff}`} onClick={() => setTab(k)}>
              {t(`tabs.${k}`)}
            </button>
          ))}
        </div>
        {props.halted && props.onRestart && (
          <div {...tag('halted')} className={`px-4 py-2 border-b flex flex-wrap items-center gap-2 text-xs ${dark ? 'border-amber-800 bg-amber-950/40 text-amber-200' : 'border-amber-200 bg-amber-50 text-amber-800'}`}>
            <span className="flex-1 min-w-0">{t('halted.text')}</span>
            <button
              type="button"
              {...tag('restart')}
              className={btn}
              title={t('halted.restartTitle')}
              onClick={act(() => {
                session.clear();
                session.start();
                props.onRestart!();
              })}
            >
              <RotateCcw size={13} /> {t('halted.restart')}
            </button>
          </div>
        )}
        <div className="flex-1 min-h-0 overflow-auto text-xs">
          {tab === 'profile' && <ProfileTable session={session} dark={dark} />}
          {tab === 'traps' && <TrapTable session={session} dark={dark} trapUnit={trapUnit} />}
          {tab === 'trace' && <TraceLines session={session} dark={dark} />}
        </div>
        <div className={`px-4 py-2 border-t flex flex-wrap items-center gap-2 ${c.head}`}>{footer}</div>
      </div>
    </div>
  );
}

function mixText(t: (k: string) => string, r: Pick<FunctionProfile, 'mix' | 'self'>): string {
  return INSTRUCTION_CLASSES.filter((k) => r.mix[k] > 0)
    .sort((a, b) => r.mix[b] - r.mix[a])
    .slice(0, 4)
    .map((k) => `${t(`class.${k}`)} ${Math.round((100 * r.mix[k]) / Math.max(1, r.self))}%`)
    .join(', ');
}

export function ProfileTable({ session, dark }: { session: TraceSession; dark: boolean }): ReactNode {
  const { t } = useTranslation(TRACE_NAMESPACE);
  const c = colors(dark);
  const rows = session.flatProfile();
  if (rows.length === 0) return <div className={`p-4 ${c.sub}`}>{t('profile.empty')}</div>;
  const total = session.profile.total;
  const all = { mix: totalMix(rows), self: total };
  return (
    <div className="p-2">
      {session.functions.list.length === 0 && <div className={`px-2 pb-2 ${c.sub}`}>{t('profile.noSymbols')}</div>}
      <table {...tag('profile')} className="w-full border-collapse">
        <thead>
          <tr className={`text-left ${c.sub}`}>
            <th className="px-2 py-1 font-semibold">{t('profile.function')}</th>
            <th className="px-2 py-1 font-semibold">{t('profile.address')}</th>
            <th className="px-2 py-1 font-semibold text-right">{t('profile.self')}</th>
            <th className="px-2 py-1 font-semibold w-40">{t('profile.percent')}</th>
            <th className="px-2 py-1 font-semibold">{t('profile.mix')}</th>
          </tr>
        </thead>
        <tbody>
          {rows.slice(0, PROFILE_ROWS).map((r) => (
            <tr key={r.address + (r.name ?? '?')} className={`border-t ${c.row}`} data-function={r.name ?? ''}>
              <td className="px-2 py-0.5 font-mono truncate max-w-56">{r.name ?? t('profile.unknown')}</td>
              <td className={`px-2 py-0.5 font-mono ${c.sub}`}>{hex8(r.address)}</td>
              <td className="px-2 py-0.5 font-mono text-right">{r.self.toLocaleString()}</td>
              <td className="px-2 py-0.5">
                <div className="flex items-center gap-1">
                  <div className="flex-1 h-2 rounded bg-slate-500/15 overflow-hidden">
                    <div className={`h-full ${c.bar}`} style={{ width: `${r.percent}%` }} />
                  </div>
                  <span className="font-mono w-12 text-right">{r.percent.toFixed(1)}%</span>
                </div>
              </td>
              <td className={`px-2 py-0.5 ${c.sub}`}>{mixText(t, r)}</td>
            </tr>
          ))}
          <tr className={`border-t font-semibold ${c.row}`}>
            <td className="px-2 py-1">{t('profile.total')}</td>
            <td />
            <td className="px-2 py-1 font-mono text-right">{total.toLocaleString()}</td>
            <td />
            <td className={`px-2 py-1 font-normal ${c.sub}`}>{mixText(t, all)}</td>
          </tr>
        </tbody>
      </table>
    </div>
  );
}

export function TrapTable({ session, dark, trapUnit = true }: { session: TraceSession; dark: boolean; trapUnit?: boolean }): ReactNode {
  const { t } = useTranslation(TRACE_NAMESPACE);
  const c = colors(dark);
  if (!trapUnit) {
    return (
      <div {...tag('no-trap-unit')} className={`p-4 ${c.sub}`}>
        {t('traps.noUnit')}
      </div>
    );
  }
  const traps = session.traps;
  if (traps.length === 0) return <div className={`p-4 ${c.sub}`}>{t('traps.empty')}</div>;
  return (
    <div className="p-2">
      <table {...tag('traps')} className="w-full border-collapse font-mono">
        <thead>
          <tr className={`text-left font-sans ${c.sub}`}>
            <th className="px-2 py-1 font-semibold text-right">{t('traps.index')}</th>
            <th className="px-2 py-1 font-semibold text-right">{t('traps.cycle')}</th>
            <th className="px-2 py-1 font-semibold">{t('traps.cause')}</th>
            <th className="px-2 py-1 font-semibold">{t('traps.where')}</th>
            <th className="px-2 py-1 font-semibold">{t('traps.tval')}</th>
          </tr>
        </thead>
        <tbody>
          {traps.slice(-TRAP_ROWS).map((r, i) => (
            <tr key={i} className={`border-t ${c.row}`}>
              <td className="px-2 py-0.5 text-right">{r.index.toLocaleString()}</td>
              <td className="px-2 py-0.5 text-right">{r.cycle.toLocaleString()}</td>
              <td className="px-2 py-0.5 font-sans">
                {t(`cause.${causeId(r.cause)}`)} <span className={c.sub}>({hex8(r.cause)}{isInterrupt(r.cause) ? `, ${t('traps.interrupt')}` : ''})</span>
              </td>
              <td className="px-2 py-0.5">
                {hex8(r.epc)} <span className={c.sub}>{session.functions.describe(r.epc) ?? ''}</span>
              </td>
              <td className="px-2 py-0.5">{hex8(r.tval)}</td>
            </tr>
          ))}
        </tbody>
      </table>
      {session.trapsDropped > 0 && <div className={`px-2 pt-2 ${c.sub}`}>{t('traps.dropped', { count: session.trapsDropped })}</div>}
    </div>
  );
}

export function TraceLines({ session, dark }: { session: TraceSession; dark: boolean }): ReactNode {
  const { t } = useTranslation(TRACE_NAMESPACE);
  const c = colors(dark);
  const tr = session.trace;
  if (tr.size === 0) return <div className={`p-4 ${c.sub}`}>{t('trace.empty')}</div>;
  const records = tr.records(TRACE_ROWS);
  return (
    <div className="p-2">
      <div className={`px-2 pb-1 ${c.sub}`}>{t('trace.shown', { shown: records.length, kept: tr.size, dropped: tr.dropped })}</div>
      <pre {...tag('trace')} className="px-2 font-mono text-[11px] leading-4 whitespace-pre">
        {formatRecords(records, session.functions).join('\n')}
      </pre>
    </div>
  );
}
