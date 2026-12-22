// Terminal window: the session of one Terminal part (its screen and scrollback) or one UART (what it sends on TX,
// through a screen of the window's own) in a larger floating window. Typing goes to the part's inbox: keys typed on
// the screen go at once, the input line sends a whole line with the chosen line ending, like a serial monitor.
// Copy, paste, clear and save the log in the title bar; the link settings in the footer. Draggable by the title bar,
// resizable from the bottom-right corner.
import { useLayoutEffect, useMemo, useRef, useState, useSyncExternalStore, type ReactNode } from 'react';
import { useTranslation } from 'react-i18next';
import { ClipboardCopy, ClipboardPaste, Download, Eraser, SendHorizontal, SquareTerminal, X } from 'lucide-react';
import type { CircuitComponentInstance } from '../../types/circuit';
import { requestSimulation } from '../../parts/registry';
import { UART_POWER_ON, uartBaud } from '../../parts/uart/core';
import { getUartConfig, uartRunOf } from '../../parts/uart/model';
import { TERM_THEMES, getTermConfig, termScreenOf } from '../../parts/terminal/model';
import { TERM_CLEAR, inboxPending, inboxType, inboxVersion, onInbox } from '../inbox';
import { keyToBytes, textToBytes } from '../keys';
import { termBlank, termColors, termFeed, termRuns, termText, type TermLine, type TermScreen } from '../screen';
import { tt } from '../text';
import { closeTerminalWindow, moveTerminalWindow, raiseTerminalWindow, type TerminalWindowState } from './store';

/** Screen of a UART's window: what it sent on TX */
const UART_COLS = 80;
const UART_ROWS = 24;
const UART_SCROLLBACK = 1000;

type LineEnding = 'none' | 'cr' | 'lf' | 'crlf';
const LINE_ENDINGS: LineEnding[] = ['none', 'lf', 'cr', 'crlf'];
const ENDING_BYTES: Record<LineEnding, number[]> = { none: [], cr: [13], lf: [10], crlf: [13, 10] };

export interface TerminalWindowProps {
  comp: CircuitComponentInstance;
  win: TerminalWindowState;
  dark: boolean;
  /** Run loop's clock rate (Hz), for the baud rate shown */
  clockHz: number;
}

/** The UART's TX bytes since the window was cleared, through a screen of its own */
function useUartScreen(comp: CircuitComponentInstance, clearedAt: number): TermScreen {
  const run = comp.type === 'uart' ? uartRunOf(comp) : UART_POWER_ON;
  return useMemo(() => {
    const n = Math.min(run.txHist.length, Math.max(0, run.txTotal - clearedAt));
    return termFeed(termBlank(UART_COLS, UART_ROWS), run.txHist.slice(run.txHist.length - n), { lineEnd: 'lf', bsErase: true, scrollback: UART_SCROLLBACK });
  }, [run.txHist, run.txTotal, clearedAt]);
}

function LineHtml({ line, fg, bg, cursorAt }: { line: TermLine; fg: string; bg: string; cursorAt: number }): ReactNode {
  const runs = termRuns(line);
  const out: ReactNode[] = [];
  for (const r of runs) {
    const c = termColors(r.attr, fg, bg);
    const style = { color: c.fg, background: c.bg ?? undefined, fontWeight: c.bold ? 700 : 400, textDecoration: c.underline ? 'underline' : undefined };
    if (cursorAt >= r.col && cursorAt < r.col + r.text.length) {
      const i = cursorAt - r.col;
      out.push(
        <span key={r.col} style={style}>
          {r.text.slice(0, i)}
          <span className="lds-term-cursor" style={{ background: fg, color: bg }}>
            {r.text[i]}
          </span>
          {r.text.slice(i + 1)}
        </span>,
      );
    } else
      out.push(
        <span key={r.col} style={style}>
          {r.text}
        </span>,
      );
  }
  return <div>{out}</div>;
}

export function TerminalWindow({ comp, win, dark, clockHz }: TerminalWindowProps) {
  useTranslation(); // re-render on a language change
  const isUart = comp.type === 'uart';
  useSyncExternalStore(onInbox, inboxVersion, inboxVersion);
  const [clearedAt, setClearedAt] = useState(0);
  const [line, setLine] = useState('');
  const [ending, setEnding] = useState<LineEnding>(() => (isUart ? 'lf' : (getTermConfig(comp).enter as LineEnding)));
  const [note, setNote] = useState('');
  const uartScreen = useUartScreen(comp, clearedAt);
  const screen = isUart ? uartScreen : termScreenOf(comp);
  const cfg = isUart ? null : getTermConfig(comp);
  const theme = cfg ? TERM_THEMES[cfg.theme] : TERM_THEMES.white;
  const scrollRef = useRef<HTMLDivElement>(null);
  const keysRef = useRef<HTMLDivElement>(null);
  const pending = inboxPending(comp.id, (comp.state.part ?? {}) as { inSes?: number; inSeq?: number });

  // keep the newest line in view
  useLayoutEffect(() => {
    const el = scrollRef.current;
    if (el) el.scrollTop = el.scrollHeight;
  }, [screen]);

  const send = (bytes: number[]) => {
    if (bytes.length === 0) return;
    inboxType(comp.id, bytes);
    requestSimulation();
  };
  const flash = (text: string) => {
    setNote(text);
    window.setTimeout(() => setNote((n) => (n === text ? '' : n)), 1600);
  };
  const enterMode = ending === 'none' ? 'cr' : ending;
  const copy = () => {
    void navigator.clipboard?.writeText(termText(screen, true)).then(() => flash(tt('copied')));
  };
  const paste = () => {
    void navigator.clipboard?.readText().then((text) => send(textToBytes(text, enterMode)));
  };
  const clear = () => {
    if (isUart) setClearedAt(uartRunOf(comp).txTotal);
    else send([TERM_CLEAR]);
  };
  const save = () => {
    const blob = new Blob([termText(screen, true) + '\n'], { type: 'text/plain' });
    const a = document.createElement('a');
    a.href = URL.createObjectURL(blob);
    a.download = `${(comp.label || comp.type).replace(/[^\w.-]+/g, '_')}-log.txt`;
    a.click();
    window.setTimeout(() => URL.revokeObjectURL(a.href), 1000);
  };

  const drag = (e: React.PointerEvent, resize: boolean) => {
    if (!resize && (e.target as HTMLElement).closest('button')) return;
    e.preventDefault();
    raiseTerminalWindow(win.id);
    const sx = e.clientX;
    const sy = e.clientY;
    const start = { ...win };
    const move = (ev: PointerEvent) => {
      const dx = ev.clientX - sx;
      const dy = ev.clientY - sy;
      if (resize) moveTerminalWindow(win.id, { w: Math.max(360, start.w + dx), h: Math.max(260, start.h + dy) });
      else
        moveTerminalWindow(win.id, {
          x: Math.min(Math.max(start.x + dx, 80 - start.w), window.innerWidth - 80),
          y: Math.min(Math.max(start.y + dy, 0), window.innerHeight - 40),
        });
    };
    const up = () => {
      window.removeEventListener('pointermove', move);
      window.removeEventListener('pointerup', up);
    };
    window.addEventListener('pointermove', move);
    window.addEventListener('pointerup', up);
  };

  const div = isUart ? getUartConfig(comp).div : cfg!.div;
  const link =
    isUart || cfg!.mode === 'serial'
      ? tt('linkSerial', { div, baud: Math.round(uartBaud(clockHz, div) * 100) / 100 })
      : tt('linkParallel');
  const name = comp.label || (isUart ? 'UART' : tt('terminal'));
  const btn = `p-1 rounded-md cursor-pointer ${dark ? 'hover:bg-slate-800' : 'hover:bg-slate-100'}`;
  const lines = [...screen.sb, ...screen.lines];
  const cursorLine = screen.sb.length + screen.cy;

  return (
    <div
      className={`fixed z-40 rounded-2xl border shadow-2xl flex flex-col text-xs ${dark ? 'bg-slate-900 border-slate-700 text-slate-100' : 'bg-white border-slate-200 text-slate-900'}`}
      style={{ left: win.x, top: win.y, width: win.w, height: win.h, maxWidth: 'calc(100vw - 16px)' }}
      data-lds-terminal-window={comp.id}
      onPointerDown={(e) => {
        e.stopPropagation();
        raiseTerminalWindow(win.id);
      }}
      onMouseDown={(e) => e.stopPropagation()}
      onDoubleClick={(e) => e.stopPropagation()}
      onWheel={(e) => e.stopPropagation()}
    >
      <style>{'@keyframes lds-term-blink{50%{opacity:0}}.lds-term-cursor{animation:lds-term-blink 1.06s step-end infinite}'}</style>
      <div className={`flex items-center gap-2 px-3 py-2 border-b cursor-move select-none ${dark ? 'border-slate-700' : 'border-slate-200'}`} onPointerDown={(e) => drag(e, false)}>
        <SquareTerminal className="w-3.5 h-3.5 text-emerald-500 shrink-0" />
        <span className="font-extrabold truncate">{tt('title', { name })}</span>
        <span className={`truncate ${dark ? 'text-slate-400' : 'text-slate-500'}`}>{isUart ? tt('uartSource') : ''}</span>
        <span className="flex-1" />
        {note && <span className="text-emerald-500 shrink-0">{note}</span>}
        <button onClick={copy} className={btn} title={tt('copy')}>
          <ClipboardCopy className="w-3.5 h-3.5" />
        </button>
        <button onClick={paste} className={btn} title={tt('paste')}>
          <ClipboardPaste className="w-3.5 h-3.5" />
        </button>
        <button onClick={clear} className={btn} title={isUart ? tt('clearUart') : tt('clear')}>
          <Eraser className="w-3.5 h-3.5" />
        </button>
        <button onClick={save} className={btn} title={tt('save')}>
          <Download className="w-3.5 h-3.5" />
        </button>
        <button onClick={() => closeTerminalWindow(win.id)} className={btn} title={tt('close')}>
          <X className="w-3.5 h-3.5" />
        </button>
      </div>
      <div
        ref={scrollRef}
        className="flex-1 min-h-0 overflow-auto px-3 py-2 font-mono text-[12.5px] leading-[1.3] whitespace-pre select-text"
        style={{ background: theme.bg, color: theme.fg }}
        onClick={() => {
          if (!window.getSelection()?.toString()) keysRef.current?.focus();
        }}
      >
        <div
          ref={keysRef}
          tabIndex={0}
          className="outline-none"
          title={tt('screenTip')}
          onKeyDown={(e) => {
            if ((e.ctrlKey || e.metaKey) && (e.key === 'c' || e.key === 'v')) return;
            const b = keyToBytes(e, enterMode);
            if (!b) return;
            e.preventDefault();
            e.stopPropagation();
            send(b);
          }}
          onPaste={(e) => {
            e.preventDefault();
            send(textToBytes(e.clipboardData.getData('text'), enterMode));
          }}
        >
          {lines.map((l, i) => (
            <LineHtml key={i} line={l} fg={theme.fg} bg={theme.bg} cursorAt={i === cursorLine && !screen.hide ? screen.cx : -1} />
          ))}
        </div>
      </div>
      <form
        className="flex items-center gap-1.5 px-3 pt-2"
        onSubmit={(e) => {
          e.preventDefault();
          send([...textToBytes(line, enterMode), ...ENDING_BYTES[ending]]);
          setLine('');
        }}
      >
        <input
          value={line}
          onChange={(e) => setLine(e.target.value)}
          placeholder={tt('inputPlaceholder')}
          className={`flex-1 min-w-0 text-[11.5px] font-mono rounded-md px-2 py-1.5 border outline-none ${
            dark ? 'bg-slate-800 text-slate-200 border-slate-600 focus:border-blue-500' : 'bg-white text-slate-800 border-slate-300 focus:border-blue-500'
          }`}
          spellCheck={false}
          autoComplete="off"
        />
        <select
          value={ending}
          onChange={(e) => setEnding(e.target.value as LineEnding)}
          title={tt('endingTip')}
          className={`text-[11px] rounded-md px-1.5 py-1.5 border cursor-pointer ${dark ? 'bg-slate-800 border-slate-600 text-slate-200' : 'bg-white border-slate-300 text-slate-800'}`}
        >
          {LINE_ENDINGS.map((k) => (
            <option key={k} value={k}>
              {tt(`ending.${k}`)}
            </option>
          ))}
        </select>
        <button type="submit" className="flex items-center gap-1 px-2 py-1.5 rounded-md bg-blue-600 text-white font-semibold cursor-pointer hover:bg-blue-500" title={tt('sendTip')}>
          <SendHorizontal className="w-3.5 h-3.5" />
          {tt('send')}
        </button>
      </form>
      <div className={`flex items-center gap-3 px-3 pt-1.5 pb-2 ${dark ? 'text-slate-400' : 'text-slate-500'}`}>
        <span className="truncate" title={tt('linkTip')}>
          {link}
        </span>
        <span className="truncate" title={tt('encodingTip')}>
          {tt('encoding')}
        </span>
        <span className="flex-1" />
        <span className={`shrink-0 ${pending > 0 ? 'text-amber-500' : ''}`} title={tt('pendingTip')}>
          {tt('pending', { count: pending })}
        </span>
        <span className="w-3 h-3 shrink-0 cursor-nwse-resize" onPointerDown={(e) => drag(e, true)} title={tt('resize')}>
          <svg viewBox="0 0 10 10" className="w-3 h-3">
            <path d="M9 1L1 9M9 5L5 9" stroke="currentColor" strokeWidth={1.2} />
          </svg>
        </span>
      </div>
    </div>
  );
}
