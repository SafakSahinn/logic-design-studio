// The RV32I debugger window (v2.0 step C-5c): a floating panel beside the canvas, which keeps running under it.
// Continue / Pause / Step / Reset, the PC and the cycle counter, the disassembly around the PC with the program's
// symbols (a click on a line sets or clears a breakpoint), the registers by ABI name (the ones the last run or step
// changed are marked), the breakpoints (added by symbol or address), a memory view, the TTY output and the bindings
// of a processor of one's own (C-5d), a Profile button and, on the desktop, the GDB server (v4 F1). F5 continues or
// pauses, F10 steps.
//
// The window only reads the components the canvas hands it; every action goes to the caller (CircuitSimulator),
// which owns the run loop and the breakpoints. While the simulation runs, the window reads the circuit a few times a
// second, not on every frame.
import { useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { useTranslation } from 'react-i18next';
import type { TFunction } from 'i18next';
import { BarChart3, Bug, Pause, Play, RotateCcw, StepForward, Trash2, X } from 'lucide-react';
import type { CircuitComponentInstance } from '../../types/circuit';
import { RV32I_RAM_BASE } from '../../presets/rv32i/memoryMap';
import { rv32iMemBytesOf } from '../../rv32iProgram/load';
import { RV32I_DEBUG_NAMESPACE } from '../index';
import { ABI_NAMES, debuggable, findDebugTarget, type DebugRole, type DebugTarget } from '../target';
import { memWord, readSnapshot, type DebugSnapshot } from '../read';
import { SymbolTable, listing } from '../symbols';
import { getLdsGdb } from '../../gdb/net';
import { CanvasGdbRow } from './GdbRow';

type C = CircuitComponentInstance;

/** How often the window reads the circuit while it runs */
const RUNNING_REFRESH_MS = 250;
const LISTING_ROWS = 40;
const MEM_ROWS = 16;

const hex8 = (v: number | null | undefined) => (v === null || v === undefined ? '--------' : (v >>> 0).toString(16).padStart(8, '0'));

/** A data-* test hook */
const hook = (name: string) => ({ 'data-rv32i-debug': name });

function colors(dark: boolean) {
  return dark
    ? { panel: 'bg-slate-900 border-slate-700 text-slate-100', head: 'bg-slate-800 border-slate-700', btn: 'bg-slate-800 hover:bg-slate-700 border-slate-600 text-slate-200', field: 'bg-slate-950 border-slate-600 text-slate-100', sub: 'text-slate-400', box: 'border-slate-700', pcRow: 'bg-blue-900/70 text-white', row: 'hover:bg-slate-800', label: 'text-amber-300', changed: 'text-amber-300 font-bold', err: 'text-red-400', ok: 'text-emerald-400' }
    : { panel: 'bg-white border-slate-300 text-slate-900', head: 'bg-slate-50 border-slate-200', btn: 'bg-white hover:bg-slate-100 border-slate-300 text-slate-700', field: 'bg-white border-slate-300 text-slate-900', sub: 'text-slate-500', box: 'border-slate-200', pcRow: 'bg-blue-100 text-blue-900', row: 'hover:bg-slate-100', label: 'text-amber-700', changed: 'text-amber-700 font-bold', err: 'text-red-600', ok: 'text-emerald-700' };
}

export interface DebuggerWindowProps {
  components: readonly C[];
  running: boolean;
  breakpoints: ReadonlySet<number>;
  /** The breakpoint the run last stopped at, until the run goes on */
  hit: number | null;
  dark: boolean;
  onContinue(): void;
  onPause(): void;
  onStep(): void;
  onReset(): void;
  onToggleBreakpoint(address: number): void;
  onClearBreakpoints(): void;
  /** Gives part `id` a role (null: none), so a processor of one's own binds */
  onSetRole(id: string, role: DebugRole | null): void;
  /** The profiler records (the run loop samples the PC) */
  profiling?: boolean;
  /** Opens the Profile window */
  onProfile?(): void;
  onClose(): void;
}

export function DebuggerWindow(props: DebuggerWindowProps): ReactNode {
  const { t } = useTranslation(RV32I_DEBUG_NAMESPACE);
  const c = colors(props.dark);
  const { components, running } = props;

  // The circuit as the window shows it: every change while paused, a few times a second while running (from the
  // circuit as the run began)
  const [sampled, setSampled] = useState(components);
  const [sampling, setSampling] = useState(running);
  if (sampling !== running) {
    setSampling(running);
    setSampled(components);
  }
  const shown = running ? sampled : components;
  const latest = useRef(components);
  useEffect(() => {
    latest.current = components;
  });
  useEffect(() => {
    if (!running) return;
    const timer = setInterval(() => setSampled(latest.current), RUNNING_REFRESH_MS);
    return () => clearInterval(timer);
  }, [running]);

  const target: DebugTarget = useMemo(() => findDebugTarget(shown), [shown]);
  const snap: DebugSnapshot = useMemo(() => readSnapshot(shown, target), [shown, target]);
  const byId = useMemo(() => new Map(shown.map((p) => [p.id, p])), [shown]);
  const imem = target.imem ? byId.get(target.imem) : undefined;
  const dmem = target.dmem ? byId.get(target.dmem) : undefined;
  const symbols = useMemo(() => new SymbolTable(imem?.state.programSymbols ?? []), [imem?.state.programSymbols]);

  // Registers changed by the last run or step: against the registers when the run last stopped
  const [before, setBefore] = useState<(number | null)[] | null>(null);
  const stopped = useRef<{ pc: number | null; regs: (number | null)[] } | null>(null);
  useEffect(() => {
    if (running) return;
    const prev = stopped.current;
    if (prev && prev.pc !== snap.pc) setBefore(prev.regs);
    stopped.current = { pc: snap.pc, regs: snap.regs };
  }, [running, snap]);

  // The listing: around the PC while following it, else from where the user went
  const [follow, setFollow] = useState(true);
  const [listFrom, setListFrom] = useState(0);
  const [goText, setGoText] = useState('');
  const pc = snap.pc;
  const from = follow && pc !== null ? Math.max(0, pc - 8 * 4) : listFrom;
  const rows = useMemo(() => (imem ? listing((w) => memWord(imem, w), from, LISTING_ROWS, symbols) : []), [imem, from, symbols]);

  const [bpText, setBpText] = useState('');
  const [bpError, setBpError] = useState('');
  const addBreakpoint = () => {
    const a = symbols.resolve(bpText);
    if (a === undefined) {
      setBpError(t('bp.unknown', { text: bpText }));
      return;
    }
    setBpError('');
    if (!props.breakpoints.has(a)) props.onToggleBreakpoint(a);
    setBpText('');
  };

  const [memText, setMemText] = useState('');
  const [memFrom, setMemFrom] = useState<number>(RV32I_RAM_BASE);
  // (each memory by its own size: the ROM is 64 or 128 KB)
  const memPart = memFrom >= RV32I_RAM_BASE && memFrom < RV32I_RAM_BASE + rv32iMemBytesOf(dmem) ? dmem : memFrom < rv32iMemBytesOf(imem) ? imem : undefined;
  const memBase = memPart === dmem ? RV32I_RAM_BASE : 0;

  // F5: continue / pause, F10: step (not while typing in a field)
  const keys = useRef(props);
  useEffect(() => {
    keys.current = props;
  });
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const el = e.target as HTMLElement | null;
      if (el && (el.tagName === 'INPUT' || el.tagName === 'TEXTAREA' || el.isContentEditable)) return;
      if (e.key === 'F5') {
        e.preventDefault();
        if (keys.current.running) keys.current.onPause();
        else keys.current.onContinue();
      } else if (e.key === 'F10') {
        e.preventDefault();
        keys.current.onStep();
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, []);

  // Dragging the window by its title bar
  const [pos, setPos] = useState<{ x: number; y: number } | null>(null);
  const drag = useRef<{ dx: number; dy: number } | null>(null);
  const panel = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const move = (e: PointerEvent) => {
      if (!drag.current) return;
      setPos({ x: Math.max(0, e.clientX - drag.current.dx), y: Math.max(0, e.clientY - drag.current.dy) });
    };
    const up = () => (drag.current = null);
    window.addEventListener('pointermove', move);
    window.addEventListener('pointerup', up);
    return () => {
      window.removeEventListener('pointermove', move);
      window.removeEventListener('pointerup', up);
    };
  }, []);

  const where = (a: number) => symbols.describe(a) ?? `0x${hex8(a)}`;
  const status = !debuggable(target)
    ? { text: t('state.noTarget'), cls: c.err }
    : running
      ? { text: t('state.running'), cls: c.ok }
      : props.hit !== null
        ? { text: t('state.breakpoint', { where: where(props.hit) }), cls: c.err }
        : { text: t('state.paused'), cls: c.sub };

  const btn = `px-2 py-1 rounded-lg border text-xs font-semibold flex items-center gap-1 cursor-pointer disabled:opacity-40 disabled:cursor-default ${c.btn}`;
  const field = `px-2 py-1 rounded-lg border text-xs font-mono min-w-0 ${c.field}`;
  const title = `text-[11px] font-bold uppercase tracking-wide mb-1 ${c.sub}`;
  const ok = debuggable(target);

  return (
    <div
      ref={panel}
      {...hook('window')}
      className={`fixed z-50 border rounded-xl shadow-2xl flex flex-col overflow-hidden ${c.panel}`}
      style={{ width: 'min(760px, 96vw)', height: 'min(640px, 88vh)', ...(pos ? { left: pos.x, top: pos.y } : { right: 16, top: 72 }) }}
    >
      <div
        className={`px-3 py-2 border-b flex items-center gap-2 cursor-move select-none ${c.head}`}
        onPointerDown={(e) => {
          if ((e.target as HTMLElement).closest('button')) return;
          const r = panel.current!.getBoundingClientRect();
          drag.current = { dx: e.clientX - r.left, dy: e.clientY - r.top };
        }}
      >
        <Bug className="w-4 h-4 text-blue-500" />
        <span className="font-bold text-sm">{t('title')}</span>
        <span {...hook('status')} className={`text-xs truncate ${status.cls}`}>{status.text}</span>
        <span className="flex-1" />
        <button {...hook('close')} className={btn} onClick={props.onClose} title={t('close')}>
          <X className="w-3.5 h-3.5" />
        </button>
      </div>

      <div className={`px-3 py-2 border-b flex items-center gap-2 flex-wrap ${c.box}`}>
        {running ? (
          <button {...hook('pause')} className={btn} onClick={props.onPause} title={t('run.pauseTitle')}>
            <Pause className="w-3.5 h-3.5" /> {t('run.pause')}
          </button>
        ) : (
          <button {...hook('continue')} className={btn} onClick={props.onContinue} title={t('run.continueTitle')} disabled={!ok}>
            <Play className="w-3.5 h-3.5" /> {t('run.continue')}
          </button>
        )}
        <button {...hook('step')} className={btn} onClick={props.onStep} title={t('run.stepTitle')} disabled={!ok}>
          <StepForward className="w-3.5 h-3.5" /> {t('run.step')}
        </button>
        <button {...hook('reset')} className={btn} onClick={props.onReset} title={t('run.resetTitle')}>
          <RotateCcw className="w-3.5 h-3.5" /> {t('run.reset')}
        </button>
        {props.onProfile && (
          <button {...hook('profile')} className={btn} onClick={props.onProfile} title={t('profile.title')}>
            <BarChart3 className="w-3.5 h-3.5" /> {t('profile.open')}
            {props.profiling && <span {...hook('profiling')} className={c.err}>●</span>}
          </button>
        )}
        <span className="flex-1" />
        <span className="text-xs font-mono">
          {t('pc')} <strong {...hook('pc')}>{hex8(pc)}</strong>
          {pc !== null && symbols.describe(pc) ? <span className={c.label}> {symbols.describe(pc)}</span> : null}
        </span>
        <span className="text-xs font-mono">
          {t('cycles')} <strong {...hook('cycles')}>{snap.cycles ?? '-'}</strong>
        </span>
      </div>

      {getLdsGdb() && (
        <div className={`px-3 py-1.5 border-b ${c.box}`}>
          <CanvasGdbRow dark={props.dark} />
        </div>
      )}

      <div className="flex-1 min-h-0 flex">
        {/* listing */}
        <div className={`flex-[3] min-w-0 flex flex-col border-r ${c.box}`}>
          <div className="px-3 pt-2 flex items-center gap-2">
            <span className={title}>{t('listing.title')}</span>
            {symbols.list.length > 0 && <span className={`text-[10px] ${c.sub}`}>{t('symbols', { count: symbols.list.length })}</span>}
            <span className="flex-1" />
            <label className="text-[11px] flex items-center gap-1 cursor-pointer">
              <input type="checkbox" checked={follow} onChange={(e) => setFollow(e.target.checked)} {...hook('follow')} />
              {t('listing.follow')}
            </label>
          </div>
          <form
            className="px-3 py-1 flex gap-1"
            onSubmit={(e) => {
              e.preventDefault();
              const a = symbols.resolve(goText);
              if (a === undefined) return;
              setFollow(false);
              setListFrom(a & ~3);
            }}
          >
            <input className={`${field} flex-1`} value={goText} onChange={(e) => setGoText(e.target.value)} placeholder={t('listing.goPlaceholder')} {...hook('go-text')} />
            <button type="submit" className={btn} {...hook('go')}>
              {t('listing.go')}
            </button>
          </form>
          <div {...hook('listing')} className="flex-1 min-h-0 overflow-auto font-mono text-[11px] leading-[17px] px-1 pb-2">
            {!imem && <div className={`px-2 ${c.sub}`}>{t('listing.noImem')}</div>}
            {rows.map((r) => {
              const isPc = r.address === pc;
              const bp = props.breakpoints.has(r.address);
              return (
                <div key={r.address}>
                  {r.label && <div className={`px-2 pt-1 ${c.label}`}>{r.label}:</div>}
                  <div
                    data-address={hex8(r.address)}
                    data-pc={isPc ? '1' : undefined}
                    data-bp={bp ? '1' : undefined}
                    className={`flex gap-2 px-1 rounded cursor-pointer whitespace-pre ${isPc ? c.pcRow : c.row}`}
                    title={t('listing.toggle')}
                    onClick={() => props.onToggleBreakpoint(r.address)}
                  >
                    <span className={`w-3 text-center ${bp ? 'text-red-500' : 'opacity-0'}`}>●</span>
                    <span className={c.sub}>{hex8(r.address)}</span>
                    <span className={c.sub}>{hex8(r.word)}</span>
                    <span>{r.text}</span>
                  </div>
                </div>
              );
            })}
          </div>
        </div>

        {/* registers, breakpoints, TTY */}
        <div className="flex-[2] min-w-0 overflow-auto px-3 py-2 flex flex-col gap-3">
          <div>
            <div className={title}>{t('regs.title')}</div>
            <div {...hook('regs')} className="grid grid-cols-2 gap-x-3 font-mono text-[11px] leading-[16px]">
              {snap.regs.map((v, i) => {
                const changed = before !== null && before[i] !== v && !running;
                return (
                  <div key={i} data-reg={`x${i}`} data-value={v === null ? '' : hex8(v)} className="flex gap-1" title={changed ? t('regs.changed') : undefined}>
                    <span className={`w-8 ${c.sub}`}>{ABI_NAMES[i]}</span>
                    <span className={changed ? c.changed : ''}>{v === null ? t('regs.unbound') : hex8(v)}</span>
                  </div>
                );
              })}
            </div>
          </div>

          <div>
            <div className={title}>{t('bp.title')}</div>
            <form
              className="flex gap-1"
              onSubmit={(e) => {
                e.preventDefault();
                addBreakpoint();
              }}
            >
              <input className={`${field} flex-1`} value={bpText} onChange={(e) => setBpText(e.target.value)} placeholder={t('bp.placeholder')} {...hook('bp-text')} />
              <button type="submit" className={btn} {...hook('bp-add')}>
                {t('bp.add')}
              </button>
            </form>
            {bpError && <div className={`text-[11px] mt-1 ${c.err}`}>{bpError}</div>}
            <div {...hook('bp-list')} className="mt-1 font-mono text-[11px]">
              {props.breakpoints.size === 0 && <div className={`font-sans ${c.sub}`}>{t('bp.none')}</div>}
              {[...props.breakpoints].sort((a, b) => a - b).map((a) => (
                <div key={a} className="flex items-center gap-2">
                  <span className="text-red-500">●</span>
                  <span>{hex8(a)}</span>
                  <span className={c.label}>{symbols.describe(a) ?? ''}</span>
                  <span className="flex-1" />
                  <button className="cursor-pointer opacity-60 hover:opacity-100" onClick={() => props.onToggleBreakpoint(a)} title={t('bp.remove')}>
                    <Trash2 className="w-3 h-3" />
                  </button>
                </div>
              ))}
              {props.breakpoints.size > 1 && (
                <button className={`mt-1 ${btn}`} onClick={props.onClearBreakpoints}>
                  {t('bp.clear')}
                </button>
              )}
            </div>
          </div>

          <div>
            <div className={title}>{t('tty.title')}</div>
            <pre {...hook('tty')} className={`font-mono text-[11px] whitespace-pre-wrap border rounded-lg p-2 max-h-28 overflow-auto ${c.box}`}>
              {snap.tty.join('\n').trim() || t('tty.empty')}
            </pre>
          </div>
        </div>
      </div>

      {/* memory and bindings */}
      <div className={`border-t px-3 py-2 flex gap-3 max-h-[38%] min-h-0 ${c.box}`}>
        <div className="flex-[3] min-w-0 flex flex-col min-h-0">
          <form
            className="flex items-center gap-1 mb-1"
            onSubmit={(e) => {
              e.preventDefault();
              const a = symbols.resolve(memText);
              if (a !== undefined) setMemFrom((a & ~0xf) >>> 0);
            }}
          >
            <span className={title}>{t('mem.title')}</span>
            <input className={`${field} w-40`} value={memText} onChange={(e) => setMemText(e.target.value)} placeholder={t('mem.placeholder')} {...hook('mem-text')} />
            <button type="submit" className={btn} {...hook('mem-show')}>
              {t('mem.show')}
            </button>
          </form>
          <div {...hook('mem')} className="overflow-auto font-mono text-[11px] leading-[15px]">
            {!memPart && <div className={c.sub}>{t('mem.none')}</div>}
            {memPart &&
              Array.from({ length: MEM_ROWS }, (_, row) => {
                const a = (memFrom + 16 * row) >>> 0;
                const w0 = (a - memBase) >>> 2;
                return (
                  <div key={a} className="flex gap-2 whitespace-pre">
                    <span className={c.sub}>{hex8(a)}</span>
                    {[0, 1, 2, 3].map((k) => (
                      <span key={k}>{hex8(memWord(memPart, w0 + k))}</span>
                    ))}
                    <span className={c.label}>{symbols.nameAt(a) ?? ''}</span>
                  </div>
                );
              })}
          </div>
        </div>
        <Bindings components={shown} target={target} t={t} field={field} btn={btn} sub={c.sub} titleCls={title} onSetRole={props.onSetRole} />
      </div>
    </div>
  );
}

const ROLES: DebugRole[] = ['pc', 'imem', 'dmem', ...Array.from({ length: 31 }, (_, i) => `x${i + 1}` as DebugRole)];

function Bindings(props: {
  components: readonly C[];
  target: DebugTarget;
  t: TFunction<typeof RV32I_DEBUG_NAMESPACE>;
  field: string;
  btn: string;
  sub: string;
  titleCls: string;
  onSetRole(id: string, role: DebugRole | null): void;
}): ReactNode {
  const { t, target } = props;
  const [role, setRole] = useState<DebugRole>('pc');
  const [part, setPart] = useState('');
  const name = (id: string | null | undefined) => {
    if (!id) return t('bind.missing');
    const p = props.components.find((x) => x.id === id);
    return p ? p.label || p.id : id;
  };
  const regs = target.regs.slice(1).filter(Boolean).length;
  const candidates = props.components.filter((p) =>
    role === 'imem' ? p.type === 'rom' || p.type === 'ram' || p.type === 'dualRam' : role === 'dmem' ? p.type === 'ram' : p.outputs.length > 0,
  );
  return (
    <div {...{ 'data-rv32i-debug': 'bind' }} className="flex-[2] min-w-0 text-[11px] overflow-auto">
      <div className={props.titleCls}>{t('bind.title')}</div>
      <div className={`mb-1 ${props.sub}`}>{t('bind.found', { pc: name(target.pc?.id), imem: name(target.imem), dmem: name(target.dmem), regs })}</div>
      <div className="flex gap-1 flex-wrap items-center">
        <select className={props.field} value={role} onChange={(e) => setRole(e.target.value as DebugRole)} title={t('bind.role')} data-rv32i-debug="bind-role">
          {ROLES.map((r) => (
            <option key={r} value={r}>
              {r.startsWith('x') ? `${r} (${ABI_NAMES[Number(r.slice(1))]})` : r.toUpperCase()}
            </option>
          ))}
        </select>
        <select className={`${props.field} max-w-40`} value={part} onChange={(e) => setPart(e.target.value)} title={t('bind.part')} data-rv32i-debug="bind-part">
          <option value="">{t('bind.part')}…</option>
          {candidates.map((p) => (
            <option key={p.id} value={p.id}>
              {(p.label || p.type) + (p.state.debugRole ? ` [${p.state.debugRole}]` : '')}
            </option>
          ))}
        </select>
        <button className={props.btn} disabled={!part} onClick={() => props.onSetRole(part, role)} data-rv32i-debug="bind-set">
          {t('bind.set')}
        </button>
        <button className={props.btn} disabled={!part} onClick={() => props.onSetRole(part, null)} data-rv32i-debug="bind-clear">
          {t('bind.clear')}
        </button>
      </div>
      <div className={`mt-1 ${props.sub}`}>{t('bind.hint')}</div>
    </div>
  );
}
