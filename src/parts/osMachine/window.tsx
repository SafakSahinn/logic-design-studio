// The OS machine's window (the part's dialog: a double-click on the body or "Open window" in its attribute row): a
// floating window over the canvas, which stays usable. The console's terminal (keys typed on the screen go to the
// machine at once; the input line sends a line with CR, as the Terminal part's Enter), the run controls, program
// loading (an ELF file, or the last program the program window compiled), the timebase, the speed, the registers
// and machine CSRs, and the GDB server. Profile V adds a row for the mode and the RAM, and the Linux mode's boot
// payload (linuxRow.tsx), and its display and keyboard (displayPanel.tsx: shown above the terminal by the Display
// toggle, which starts on once the program has drawn something) and its sound output (the Sound button: the state,
// and a click mutes or unmutes this machine; sound.ts) and its save store (savesRow.tsx: the program's saves, which
// outlive the machine); the Profile button opens the trace / profile window
// (src/trace) on the machine's core. Draggable by the title bar, resizable from the bottom-right corner.
import { useEffect, useLayoutEffect, useReducer, useRef, useState, useSyncExternalStore, type ReactNode } from 'react';
import { createPortal } from 'react-dom';
import { useTranslation } from 'react-i18next';
import { Activity, Cpu, Eraser, FileCode2, FileUp, Pause, Play, RotateCcw, SendHorizontal, StepForward, Volume2, VolumeX, X } from 'lucide-react';
import { ABI_NAMES, CSR_NAMES, MAX_ELF_FILE_BYTES } from '../../soc';
import { keyToBytes, textToBytes } from '../../terminal/keys';
import { LineHtml } from '../../terminal/ui/LineHtml';
import { lastCompiledElf, onLastCompiledElf } from '../../rv32iProgram/lastElf';
import type { PartDialogProps } from '../registry';
import { rv32imTraceSource, traceSessionFor } from '../../trace/session';
import { TraceDialog } from '../../trace/ui/TraceDialog';
import { DisplayPanel } from './displayPanel';
import { GdbServerRow } from './gdbRow';
import { LinuxRow } from './linuxRow';
import { SavesRow } from './savesRow';
import { TIMEBASES, machineName, machineState, type MachineCommand } from './model';
import { clearScreen, loadElf, machineRuntime, setMachineMuted, machinesVersion, subscribeMachines, typeInto, type LoadOutcome, type MachineRuntime } from './runtime';
import { NS, hex, statusLine, t, timebaseText } from './text';

const FG = '#d1fae5';
const BG = '#0b1220';
const REFRESH_MS = 250;
/** The S-mode CSRs the Linux mode shows too */
const S_CSRS: [string, number][] = [
  ['sstatus', CSR_NAMES.sstatus],
  ['stvec', CSR_NAMES.stvec],
  ['sepc', CSR_NAMES.sepc],
  ['scause', CSR_NAMES.scause],
  ['stval', CSR_NAMES.stval],
  ['satp', CSR_NAMES.satp],
];
const PRIVILEGE = ['U', 'S', '?', 'M'];
/** The window size the display panel asks for when it opens (the display at 2× beside the registers, a short terminal below it), as the screen allows */
const DISPLAY_WINDOW_W = 920;
const DISPLAY_WINDOW_H = 800;
const CSRS: [string, number][] = [
  ['mstatus', CSR_NAMES.mstatus],
  ['mie', CSR_NAMES.mie],
  ['mip', CSR_NAMES.mip],
  ['mtvec', CSR_NAMES.mtvec],
  ['mepc', CSR_NAMES.mepc],
  ['mcause', CSR_NAMES.mcause],
  ['mtval', CSR_NAMES.mtval],
  ['mscratch', CSR_NAMES.mscratch],
];

/** Where the window was, per part, for the next time it opens */
const places = new Map<string, { x: number; y: number; w: number; h: number }>();

const hex64 = (v: number) => (v >= 2 ** 64 - 1 ? 'FFFFFFFF_FFFFFFFF' : `${hex(Math.floor(v / 2 ** 32)).slice(2)}_${hex(v % 2 ** 32).slice(2)}`);

function Registers({ rt, dark }: { rt: MachineRuntime; dark: boolean }): ReactNode {
  const m = rt.machine;
  const core = m.core;
  const sub = dark ? 'text-slate-400' : 'text-slate-500';
  const mark = dark ? 'bg-blue-900/60' : 'bg-blue-100';
  const row = (name: string, value: string, key: string, marked = false, title?: string) => (
    <div key={key} className={`flex gap-1.5 px-1 ${marked ? mark : ''}`} title={title}>
      <span className={`w-16 shrink-0 ${sub}`}>{name}</span>
      <span>{value}</span>
    </div>
  );
  return (
    <div data-os-machine="registers" className="font-mono text-[11px] leading-[1.35] overflow-y-auto">
      {row('pc', hex(core.pc), 'pc')}
      {Array.from({ length: 32 }, (_, i) => row(`x${i} ${ABI_NAMES[i]}`, core.valid[i] ? hex(core.read(i)) : '??????????', `x${i}`, core.lastWritten === i))}
      <div className={`mt-1 px-1 font-sans font-bold ${sub}`}>{t('window.csrs')}</div>
      {CSRS.map(([name, n]) => row(name, hex(core.csr.read(n)), name))}
      {core.supervisor && row(t('window.privilege'), PRIVILEGE[core.privilege], 'priv')}
      {core.supervisor && S_CSRS.map(([name, n]) => row(name, hex(core.csr.read(n)), name))}
      {row('mtime', hex64(m.timer.mtime), 'mtime')}
      {row('mtimecmp', hex64(m.timer.mtimecmp), 'mtimecmp')}
      {row('instret', String(core.csr.instret), 'instret', false, t('window.instretTitle'))}
      {row('OUT', hex(m.out), 'out')}
    </div>
  );
}

export function OsMachineWindow({ comp, dark, apply, close }: PartDialogProps): ReactNode {
  useTranslation(NS);
  useSyncExternalStore(subscribeMachines, machinesVersion, machinesVersion);
  const compiled = useSyncExternalStore(onLastCompiledElf, lastCompiledElf, lastCompiledElf);
  const [, tick] = useReducer((n: number) => n + 1, 0);
  const rt = machineRuntime(comp);
  const s = machineState(comp);
  const running = rt.runner.status === 'running' || rt.runner.status === 'waiting';
  // the registers and the speed while it runs
  useEffect(() => {
    if (!running) return;
    const id = setInterval(tick, REFRESH_MS);
    return () => clearInterval(id);
  }, [running]);

  const [place, setPlace] = useState(() => {
    const vw = typeof window === 'undefined' ? 1280 : window.innerWidth;
    const w = Math.min(900, vw - 40);
    return places.get(comp.id) ?? { x: Math.max(8, vw - w - 40), y: 80, w, h: 560 };
  });
  useEffect(() => {
    places.set(comp.id, place);
  }, [comp.id, place]);
  const [showRegs, setShowRegs] = useState(true);
  // the Display toggle: null follows the program (on once it has drawn: a PRESENT, or a palette set), the user's choice
  // holds while the window is open
  // (a built-in program that draws, Doom, starts with it on)
  const [displayChoice, setDisplayChoice] = useState<boolean | null>(s.builtIn ? true : null);
  const display = rt.machine.display;
  const drawn = !!display && (display.presents > 0 || display.palette.some((c) => c !== 0));
  const showDisplay = !!display && (displayChoice ?? drawn);
  // (the first time the display shows, the window grows to make room for it)
  const [grown, setGrown] = useState(false);
  if (showDisplay && !grown) {
    setGrown(true);
    setPlace((p) => {
      const w = Math.max(p.w, Math.min(DISPLAY_WINDOW_W, window.innerWidth - 16));
      return { ...p, w, x: Math.max(8, Math.min(p.x, window.innerWidth - w - 8)), h: Math.max(p.h, Math.min(DISPLAY_WINDOW_H, window.innerHeight - p.y - 8)) };
    });
  }
  const [traceOpen, setTraceOpen] = useState(false);
  const [line, setLine] = useState('');
  const [outcome, setOutcome] = useState<LoadOutcome | null>(null);
  const fileRef = useRef<HTMLInputElement>(null);
  const scrollRef = useRef<HTMLDivElement>(null);
  const keysRef = useRef<HTMLDivElement>(null);
  const screen = rt.screen;

  useLayoutEffect(() => {
    const el = scrollRef.current;
    if (el) el.scrollTop = el.scrollHeight;
  }, [screen]);

  const drag = (e: React.PointerEvent, resize: boolean) => {
    if (!resize && (e.target as HTMLElement).closest('button,select,input')) return;
    e.preventDefault();
    const sx = e.clientX;
    const sy = e.clientY;
    const start = { ...place };
    const move = (ev: PointerEvent) => {
      const dx = ev.clientX - sx;
      const dy = ev.clientY - sy;
      if (resize) setPlace({ ...start, w: Math.max(520, start.w + dx), h: Math.max(320, start.h + dy) });
      else setPlace({ ...start, x: Math.min(Math.max(start.x + dx, 80 - start.w), window.innerWidth - 80), y: Math.min(Math.max(start.y + dy, 0), window.innerHeight - 40) });
    };
    const up = () => {
      window.removeEventListener('pointermove', move);
      window.removeEventListener('pointerup', up);
    };
    window.addEventListener('pointermove', move);
    window.addEventListener('pointerup', up);
  };

  const send = (bytes: number[]) => typeInto(rt, bytes);
  const status = statusLine(rt);
  const btn = `inline-flex items-center gap-1 px-2 py-1 rounded-lg border text-xs font-semibold cursor-pointer disabled:opacity-40 disabled:cursor-default ${
    dark ? 'bg-slate-800 hover:bg-slate-700 text-slate-200 border-slate-600' : 'bg-white hover:bg-slate-100 text-slate-700 border-slate-300'
  }`;
  const field = dark ? 'bg-slate-800 text-slate-200 border-slate-600' : 'bg-white text-slate-800 border-slate-300';
  const sub = dark ? 'text-slate-400' : 'text-slate-500';
  const lines = [...screen.sb, ...screen.lines];
  const cursorLine = screen.sb.length + screen.cy;
  const name = machineName(comp);

  return (
    <div
      className={`fixed z-40 rounded-2xl border shadow-2xl flex flex-col text-xs ${dark ? 'bg-slate-900 border-slate-700 text-slate-100' : 'bg-white border-slate-200 text-slate-900'}`}
      style={{ left: place.x, top: place.y, width: place.w, height: place.h, maxWidth: 'calc(100vw - 16px)' }}
      data-os-machine-window={comp.id}
      onPointerDown={(e) => e.stopPropagation()}
      onMouseDown={(e) => e.stopPropagation()}
      onDoubleClick={(e) => e.stopPropagation()}
      onWheel={(e) => e.stopPropagation()}
      onKeyDown={(e) => e.stopPropagation()}
    >
      <style>{'@keyframes lds-term-blink{50%{opacity:0}}.lds-term-cursor{animation:lds-term-blink 1.06s step-end infinite}'}</style>
      <div className={`flex items-center gap-2 px-3 py-2 border-b cursor-move select-none ${dark ? 'border-slate-700' : 'border-slate-200'}`} onPointerDown={(e) => drag(e, false)}>
        <Cpu className="w-3.5 h-3.5 text-emerald-500 shrink-0" />
        <span className="font-extrabold truncate">{t('window.title', { name })}</span>
        <span data-os-machine="status" className={`truncate ${status.error ? 'text-red-500' : sub}`}>
          {status.text}
        </span>
        <span className="flex-1" />
        <button type="button" data-os-machine="close" onClick={close} className={`p-1 rounded-md cursor-pointer ${dark ? 'hover:bg-slate-800' : 'hover:bg-slate-100'}`} title={t('window.close')}>
          <X className="w-3.5 h-3.5" />
        </button>
      </div>

      <div className={`flex flex-wrap items-center gap-1.5 px-3 py-1.5 border-b ${dark ? 'border-slate-700' : 'border-slate-200'}`}>
        <button type="button" data-os-machine="toggle" className={btn} disabled={!rt.image && !running} onClick={() => (running ? rt.runner.pause() : rt.runner.start())} title={t(running ? 'run.pauseTitle' : 'run.startTitle')}>
          {running ? <Pause size={13} /> : <Play size={13} />} {t(running ? 'run.pause' : 'run.start')}
        </button>
        <button type="button" data-os-machine="step" className={btn} disabled={running || !rt.image} onClick={() => rt.runner.step()} title={t('run.stepTitle')}>
          <StepForward size={13} /> {t('run.step')}
        </button>
        <button type="button" data-os-machine="reset" className={btn} onClick={() => rt.runner.reset()} title={t('run.resetTitle')}>
          <RotateCcw size={13} /> {t('run.reset')}
        </button>
        <span className={`mx-1 h-4 border-l ${dark ? 'border-slate-700' : 'border-slate-300'}`} />
        <button type="button" data-os-machine="elf" className={btn} onClick={() => fileRef.current?.click()} title={t('load.fileTitle')}>
          <FileUp size={13} /> {t('load.file')}
        </button>
        <button
          type="button"
          data-os-machine="compiled"
          className={btn}
          disabled={!compiled}
          onClick={() => compiled && setOutcome(loadElf(rt, compiled.elf, compiled.name))}
          title={compiled ? t('load.compiledTitle', { name: compiled.name, time: new Date(compiled.at).toLocaleTimeString() }) : t('load.compiledNone')}
        >
          <FileCode2 size={13} /> {t('load.compiled')}
        </button>
        <input
          ref={fileRef}
          type="file"
          data-os-machine="elf-input"
          accept=".elf,.out,application/x-elf,application/octet-stream"
          className="hidden"
          onChange={async (e) => {
            const file = e.target.files?.[0];
            e.target.value = '';
            if (!file) return;
            if (file.size > MAX_ELF_FILE_BYTES) return setOutcome({ ok: false, message: t('load.tooLarge') });
            try {
              setOutcome(loadElf(rt, new Uint8Array(await file.arrayBuffer()), file.name));
            } catch (err) {
              setOutcome({ ok: false, message: err instanceof Error ? err.message : String(err) });
            }
          }}
        />
        <span className={`mx-1 h-4 border-l ${dark ? 'border-slate-700' : 'border-slate-300'}`} />
        <label className={`inline-flex items-center gap-1 ${sub}`} title={t('timebase.title')}>
          {t('timebase.label')}
          <select
            data-os-machine="timebase"
            value={s.timebaseHz}
            onChange={(e) => apply(JSON.stringify({ op: 'timebase', hz: Number(e.target.value) } satisfies MachineCommand))}
            className={`text-[11px] rounded-md px-1.5 py-1 border cursor-pointer ${field}`}
          >
            {TIMEBASES.map((hz) => (
              <option key={hz} value={hz}>
                {timebaseText(hz)}
              </option>
            ))}
          </select>
        </label>
        <span className="flex-1" />
        <span data-os-machine="speed" className={`font-mono ${sub}`} title={t('window.speedTitle')}>
          {t('window.speed', { mips: rt.runner.mips.toFixed(1) })}
        </span>
        <button type="button" data-os-machine="profile" className={btn} onClick={() => setTraceOpen(true)} title={t('window.profileTitle')}>
          <Activity size={13} className={traceSessionFor(comp.id, rv32imTraceSource(rt.machine.core)).running ? 'text-red-500' : undefined} /> {t('window.profile')}
        </button>
        <button type="button" className={btn} onClick={() => clearScreen(rt)} title={t('window.clearTitle')}>
          <Eraser size={13} />
        </button>
        {rt.machine.audio && (
          <button
            type="button"
            data-os-machine="sound"
            data-sound-state={rt.soundState}
            data-sound-frames={rt.sound?.frames ?? 0}
            data-sound-missing={rt.sound?.missing ?? 0}
            data-music-notes={rt.music?.notes ?? 0}
            className={btn}
            onClick={() => setMachineMuted(rt, !rt.soundMuted)}
            title={t('sound.title')}
          >
            {rt.soundMuted ? <VolumeX size={13} /> : <Volume2 size={13} className={rt.soundState === 'playing' ? 'text-blue-500' : undefined} />}
            {rt.soundMuted ? t('sound.muted') : t(`sound.${rt.soundState}`)}
          </button>
        )}
        {display && (
          <label className={`inline-flex items-center gap-1 ${sub} cursor-pointer`} title={t('display.toggleTitle')}>
            <input type="checkbox" data-os-machine="display-toggle" checked={showDisplay} onChange={(e) => setDisplayChoice(e.target.checked)} /> {t('display.toggle')}
          </label>
        )}
        <label className={`inline-flex items-center gap-1 ${sub} cursor-pointer`}>
          <input type="checkbox" checked={showRegs} onChange={(e) => setShowRegs(e.target.checked)} /> {t('window.registers')}
        </label>
      </div>
      {s.profile === 'V' && <LinuxRow comp={comp} rt={rt} dark={dark} apply={apply} onOutcome={setOutcome} />}
      {s.profile === 'V' && <SavesRow rt={rt} dark={dark} />}
      {outcome && (
        <div data-os-machine="notice" className={`px-3 pt-1 text-[11px] ${outcome.ok ? 'text-emerald-500' : 'text-red-500'}`}>
          {outcome.message}
        </div>
      )}

      <div className="flex-1 min-h-0 flex gap-2 px-3 py-2">
        <div className="flex-1 min-w-0 flex flex-col gap-2">
          {showDisplay && <DisplayPanel rt={rt} dark={dark} />}
          <div
            ref={scrollRef}
            data-os-machine="screen"
            className="flex-1 min-h-0 min-w-0 overflow-auto rounded-lg px-2 py-1.5 font-mono text-[12.5px] leading-[1.3] whitespace-pre select-text"
            style={{ background: BG, color: FG }}
            onClick={() => {
              if (!window.getSelection()?.toString()) keysRef.current?.focus();
            }}
          >
            <div
              ref={keysRef}
              tabIndex={0}
              className="outline-none"
              title={t('window.screenTip')}
              onKeyDown={(e) => {
                if ((e.ctrlKey || e.metaKey) && (e.key === 'c' || e.key === 'v')) return;
                const b = keyToBytes(e, 'cr');
                if (!b) return;
                e.preventDefault();
                send(b);
              }}
              onPaste={(e) => {
                e.preventDefault();
                send(textToBytes(e.clipboardData.getData('text'), 'cr'));
              }}
            >
              {lines.map((l, i) => (
                <LineHtml key={i} line={l} fg={FG} bg={BG} cursorAt={i === cursorLine && !screen.hide ? screen.cx : -1} />
              ))}
            </div>
          </div>
        </div>
        {showRegs && (
          <div className={`w-56 shrink-0 rounded-lg border p-1 flex flex-col min-h-0 ${dark ? 'border-slate-700' : 'border-slate-200'}`}>
            <Registers rt={rt} dark={dark} />
          </div>
        )}
      </div>

      <form
        className="flex items-center gap-1.5 px-3"
        onSubmit={(e) => {
          e.preventDefault();
          send([...textToBytes(line, 'cr'), 13]);
          setLine('');
        }}
      >
        <input
          data-os-machine="input"
          value={line}
          onChange={(e) => setLine(e.target.value)}
          placeholder={t('window.inputPlaceholder')}
          className={`flex-1 min-w-0 text-[11.5px] font-mono rounded-md px-2 py-1.5 border outline-none focus:border-blue-500 ${field}`}
          spellCheck={false}
          autoComplete="off"
        />
        <button type="submit" className="flex items-center gap-1 px-2 py-1.5 rounded-md bg-blue-600 text-white font-semibold cursor-pointer hover:bg-blue-500" title={t('window.sendTip')}>
          <SendHorizontal className="w-3.5 h-3.5" />
          {t('window.send')}
        </button>
      </form>
      <div className={`flex items-end gap-3 px-3 pt-1.5 pb-2 ${sub}`}>
        <GdbServerRow comp={comp} dark={dark} />
        <span className="flex-1" />
        <span className="truncate" title={t('window.machineTitle')}>
          {t('window.machine', { program: rt.programName ?? t('window.noProgram'), pending: rt.machine.inputPending() })}
        </span>
        {traceOpen &&
          createPortal(
            <TraceDialog
              session={traceSessionFor(comp.id, rv32imTraceSource(rt.machine.core))}
              program={rt.image}
              name={name}
              hz={s.timebaseHz || undefined}
              dark={dark}
              onClose={() => setTraceOpen(false)}
            />,
            document.body,
          )}
        <span className="w-3 h-3 shrink-0 cursor-nwse-resize" onPointerDown={(e) => drag(e, true)} title={t('window.resize')}>
          <svg viewBox="0 0 10 10" className="w-3 h-3">
            <path d="M9 1L1 9M9 5L5 9" stroke="currentColor" strokeWidth={1.2} />
          </svg>
        </span>
      </div>
    </div>
  );
}
