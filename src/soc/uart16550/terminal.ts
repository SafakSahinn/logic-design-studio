// A 16550 UART's line to a terminal session (src/terminal): what the program transmits is fed to a terminal screen
// (screen.ts), and what is typed for the session's inbox id (inbox.ts: the terminal window, a focused part) is sent
// on the UART's receive line: the UART takes one byte per character time while it has any (rxReady / rxTake), with
// no flow control, so a program that does not read in time overruns its receiver as on hardware.
//
// A machine that hosts the UART makes one session per UART, attaches it, gives the UART its time (uart.sync() after
// each run(n) batch) and shows `screen`. The inbox cursor and the screen are plain values, so the machine may keep
// them in its state and restore them with restore().
import { TERM_CLEAR, inboxNext, type InboxCursor } from '../../terminal/inbox';
import { TERM_DEFAULT_OPTIONS, termBlank, termFeed, termText, type TermOptions, type TermScreen } from '../../terminal/screen';
import type { Uart16550, Uart16550Host } from './uart16550';

export interface UartTerminalOptions {
  cols?: number;
  rows?: number;
  term?: TermOptions;
}

export interface UartTerminalState {
  cursor: InboxCursor;
  screen: TermScreen;
}

export class UartTerminalSession implements Uart16550Host {
  /** The inbox id typed bytes come from (a part / machine id) */
  readonly inboxId: string;
  private cursor: InboxCursor = {};
  private shown: TermScreen;
  /** Bytes transmitted and not yet fed to the screen (fed in one go when the screen is read) */
  private out: number[] = [];
  private term: TermOptions;
  private listeners = new Set<() => void>();
  private uart: Uart16550 | null = null;

  constructor(inboxId: string, options: UartTerminalOptions = {}) {
    this.inboxId = inboxId;
    this.term = options.term ?? TERM_DEFAULT_OPTIONS;
    this.shown = termBlank(options.cols ?? 80, options.rows ?? 25);
  }

  /** Makes this session the UART's host */
  attach(uart: Uart16550): void {
    if (this.uart && this.uart !== uart && this.uart.host === this) this.uart.host = null;
    this.uart = uart;
    uart.host = this;
  }

  transmit(byte: number): void {
    this.out.push(byte & 0xff);
    if (this.out.length === 1) for (const l of this.listeners) l();
  }

  /** Whether a typed byte waits to go on the line (a clear request on the way is carried out here) */
  rxReady(): boolean {
    for (;;) {
      const next = inboxNext(this.inboxId, this.cursor);
      if (!next) return false;
      if (next.byte !== TERM_CLEAR) return true;
      this.cursor = next.next;
      this.flush();
      this.shown = termBlank(this.shown.cols, this.shown.rows);
      for (const l of this.listeners) l();
    }
  }

  /** The next typed byte, now on its way to the UART (-1: none) */
  rxTake(): number {
    if (!this.rxReady()) return -1;
    const next = inboxNext(this.inboxId, this.cursor)!;
    this.cursor = next.next;
    return next.byte;
  }

  private flush(): void {
    if (this.out.length === 0) return;
    this.shown = termFeed(this.shown, this.out, this.term);
    this.out = [];
  }

  /** The screen with everything transmitted so far */
  get screen(): TermScreen {
    this.flush();
    return this.shown;
  }

  /** The screen's text (scrollback included when `all`) */
  text(all = true): string {
    return termText(this.screen, all);
  }

  get state(): UartTerminalState {
    return { cursor: { ...this.cursor }, screen: this.screen };
  }

  restore(state: UartTerminalState): void {
    this.cursor = { ...state.cursor };
    this.shown = state.screen;
    this.out = [];
  }

  /** Called when the screen may have changed (the first byte after a read, a clear); returns the unsubscribe */
  subscribe(listener: () => void): () => void {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  }
}
