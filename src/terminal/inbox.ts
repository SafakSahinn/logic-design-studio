// Bytes typed into a terminal part or a UART from outside the circuit (the canvas with the part focused, the
// terminal window), waiting for the circuit to take them.
//
// Each part (by component id) has an append-only log of the bytes typed for it, numbered from the log's session
// start. The part keeps in its state the session it read and the number of the next byte to take, and takes bytes
// only on its clock edges, so reading the log changes nothing in it: a run that is thrown away, the engine and the
// compiled kernel running the same circuit, or an undo all see the same bytes. A state that names another session
// (a file saved before, a part copied) starts at the oldest byte the log still holds.
//
// A byte of TERM_CLEAR (-1) asks the part to clear its own screen (the window's Clear button), in the order typed.

/** Not a byte: the terminal clears its screen when it takes this one */
export const TERM_CLEAR = -1;

/** Bytes a log keeps; older ones are dropped in chunks */
const LOG_KEEP = 4096;
const LOG_SLACK = 1024;

interface Log {
  session: number;
  /** Number of bytes[0] */
  start: number;
  bytes: number[];
}

const logs = new Map<string, Log>();
const listeners = new Set<() => void>();
let nextSession = 1;
let version = 0;

/** Where a part is in its log: the session it read and the number of its next byte */
export interface InboxCursor {
  inSes?: number;
  inSeq?: number;
}

function logOf(id: string): Log {
  let log = logs.get(id);
  if (!log) {
    // sessions differ from those of an earlier page load, so a saved state never matches a new log by chance
    log = { session: Date.now() * 1000 + (nextSession++ % 1000), start: 0, bytes: [] };
    logs.set(id, log);
  }
  return log;
}

function changed(): void {
  version++;
  for (const l of listeners) l();
}

/** Bytes typed for part `id` (0-255, or TERM_CLEAR) */
export function inboxType(id: string, bytes: readonly number[]): void {
  if (bytes.length === 0) return;
  const log = logOf(id);
  for (const b of bytes) log.bytes.push(b === TERM_CLEAR ? TERM_CLEAR : b & 255);
  if (log.bytes.length > LOG_KEEP + LOG_SLACK) {
    const drop = log.bytes.length - LOG_KEEP;
    log.bytes.splice(0, drop);
    log.start += drop;
  }
  changed();
}

/** The next byte waiting for a part at `cursor`, and the cursor after taking it; null when none waits */
export function inboxNext(id: string, cursor: InboxCursor): { byte: number; next: Required<InboxCursor> } | null {
  const log = logs.get(id);
  if (!log || log.bytes.length === 0) return null;
  const at = cursor.inSes === log.session ? Math.max(cursor.inSeq ?? 0, log.start) : log.start;
  const i = at - log.start;
  if (i >= log.bytes.length) return null;
  return { byte: log.bytes[i], next: { inSes: log.session, inSeq: at + 1 } };
}

/** Bytes waiting for a part at `cursor` */
export function inboxPending(id: string, cursor: InboxCursor): number {
  const log = logs.get(id);
  if (!log) return 0;
  const at = cursor.inSes === log.session ? Math.max(cursor.inSeq ?? 0, log.start) : log.start;
  return Math.max(0, log.start + log.bytes.length - at);
}

/** The cursor past every byte typed so far (a reset part does not send what was typed before) */
export function inboxEnd(id: string): Required<InboxCursor> | null {
  const log = logs.get(id);
  return log ? { inSes: log.session, inSeq: log.start + log.bytes.length } : null;
}

/** Calls `listener` on every byte typed; returns the unsubscribe function */
export function onInbox(listener: () => void): () => void {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

/** Changes on every byte typed (for useSyncExternalStore) */
export const inboxVersion = (): number => version;

/** A part's log as a copy that can be posted (the simulation worker runs the circuit on a copy of the logs) */
export interface InboxLog {
  id: string;
  session: number;
  start: number;
  bytes: number[];
}

/** Every log, copied */
export function inboxCopy(): InboxLog[] {
  return [...logs].map(([id, l]) => ({ id, session: l.session, start: l.start, bytes: l.bytes.slice() }));
}

/** The logs become these (the simulation worker: the page's logs, posted on every byte typed) */
export function inboxLoad(copy: readonly InboxLog[]): void {
  logs.clear();
  for (const l of copy) logs.set(l.id, { session: l.session, start: l.start, bytes: l.bytes.slice() });
  changed();
}

/** Test hook: every log emptied */
export function resetInboxForTests(): void {
  logs.clear();
  nextSession = 1;
  version = 0;
}
