// Chronogram (timing diagram) model, after Logisim-evolution's gui/log Model: the list of signals that can be
// logged, the user's selection of them (shared with value logging), and the sample history.
//
// Recording follows evolution's default "coarse" granularity:
// - clock mode (a clock is the time source, CLOCK_DUAL): every edge of that clock starts a new time slot;
//   changes between two edges replace the values of the current slot (back-dated to the last edge);
// - step mode (no clock): every change of any logged value starts a new slot.
// A sample holds the values of every candidate signal, so a signal added to the selection later has a history.
import { formatBits, type Radix, type SignalValue } from '../types/logic';
import type { WaveformSample, WaveformValue } from './vcdGenerator';

/** A loggable signal. key: `${componentId}` or `${componentId}_${port}` (also the VCD sample key). */
export interface ChronoSignal {
  key: string;
  name: string;
  /** clock / input (switch, button, keyboard...) / output (LED, probe...) / state (flip-flop, register...) / gate */
  kind: 'clock' | 'input' | 'output' | 'state' | 'gate';
  width: number;
  color: string;
}

/**
 * A run's time slice as the chronogram takes it (part-delay timing only): its time from the start of the slot, in
 * time units, and the logged values right after it. Keys it does not hold keep the slot's final values.
 */
export interface ChronoSlice {
  time: number;
  values: Record<string, WaveformValue>;
}

/** Values inside a slot: from `t` (time units from the slot's start) on, until the next point or the slot's end */
export interface ChronoSubSample {
  t: number;
  values: Record<string, WaveformValue>;
}

/**
 * One slot of the chronogram. `values` are the values the slot ends with (the log file and the VCD export keep only
 * these). With part delays the slot can also hold what its runs went through: `sub` lists each change of a logged
 * value inside the slot, the last point holding `values`; `span` is the slot's length in time units, so a point at
 * `t` is drawn at t / span of the slot. A slot whose values did not change on the way has no `sub`.
 */
export interface ChronoSample extends WaveformSample {
  sub?: ChronoSubSample[];
  span?: number;
}

export interface ChronoLog {
  samples: ChronoSample[];
  /** time of the next slot (slots are numbered 0, 1, 2 ... from the last reset; dropping old samples keeps it) */
  nextTime: number;
  /** clock key the log was recorded against (null = step mode) */
  clockKey: string | null;
  /** level of that clock in the last slot */
  lastClock?: string;
}

/** evolution's default history limit (Model.historyLimit) */
export const CHRONO_DEFAULT_LIMIT = 400;
/** history limits offered in the panel; 0 = unlimited */
export const CHRONO_LIMITS = [100, 400, 2000, 0] as const;

export const emptyChronoLog = (clockKey: string | null = null): ChronoLog => ({ samples: [], nextTime: 0, clockKey });

/** One level as evolution's chronogram writes it: 0, 1, x, z, E */
export const waveSymbol = (v: SignalValue): string => (v === 'E' ? 'E' : v === 'Z' ? 'z' : v === 'X' ? 'x' : String(v));

/** Key that tells two values apart (scalar value or the bit pattern) */
export const waveKey = (v: WaveformValue | undefined): string =>
  v === undefined ? '0' : Array.isArray(v) ? `b${v.join('')}` : String(v);

/** Two sets of logged values hold the same keys with the same values */
export const sameChronoValues = (a: Record<string, WaveformValue>, b: Record<string, WaveformValue>): boolean => {
  const ka = Object.keys(a);
  if (ka.length !== Object.keys(b).length) return false;
  return ka.every((k) => k in b && waveKey(a[k]) === waveKey(b[k]));
};

const trim = (samples: ChronoSample[], limit: number): ChronoSample[] =>
  limit > 0 && samples.length > limit ? samples.slice(samples.length - limit) : samples;

/**
 * The points a slot goes through: the given points, then the slices (shifted by `from` time units, keys they do not
 * hold taken from `values`, keys outside `values` dropped), then `values`; a point equal to the one before it is dropped. Returns the points and
 * the length of the slot in time units.
 */
function slotPoints(
  start: ChronoSubSample[],
  from: number,
  slices: ChronoSlice[] | undefined,
  values: Record<string, WaveformValue>
): { points: ChronoSubSample[]; span: number } {
  const points = [...start];
  let span = from;
  const add = (t: number, v: Record<string, WaveformValue>, final = false) => {
    const prev = points[points.length - 1];
    if (prev && sameChronoValues(prev.values, v)) return;
    // A slot keeps at most CHRONO_MAX_SUB_POINTS points: past them only its final values are added, in place of the
    // last point once the slot is full
    if (points.length >= CHRONO_MAX_SUB_POINTS - (final ? 0 : 1)) {
      if (final) points[points.length - 1] = { t, values: v };
      return;
    }
    points.push({ t, values: v });
  };
  for (const sl of slices ?? []) {
    const v = { ...values };
    for (const k in sl.values) if (k in v) v[k] = sl.values[k];
    add(from + sl.time, v);
    span = Math.max(span, from + sl.time + 1);
  }
  // The slot ends with its final values (the last slice holds them unless a key outside the slices changed)
  const last = points[points.length - 1];
  if (!last || !sameChronoValues(last.values, values)) {
    add(span, values, true);
    span++;
  }
  return { points, span };
}

/** Points one slot keeps at most (an oscillating run cut off at its limit, run again and again within one tick) */
export const CHRONO_MAX_SUB_POINTS = 512;

/** A slot with these points: `sub` only when a logged value changed inside it */
const slotSample = (time: number, values: Record<string, WaveformValue>, pts: { points: ChronoSubSample[]; span: number }): ChronoSample =>
  pts.points.length > 1 ? { time, values, sub: pts.points, span: pts.span } : { time, values };

/**
 * Add the current values to the log. Returns the same object when nothing is recorded, so React skips a render.
 * clockKey: the time source clock (its key in values), or null for step mode. A different clock key than the
 * log's starts a new log (evolution resets the model when the mode changes).
 * slices: the time slices of the runs that led to these values (part-delay timing), times counted from the first
 * run's start; a value that changed on the way shows inside the slot, even when it ended where it started.
 */
export function recordChrono(
  log: ChronoLog,
  values: Record<string, WaveformValue>,
  clockKey: string | null,
  limit: number,
  slices?: ChronoSlice[]
): ChronoLog {
  if (log.clockKey !== clockKey) log = emptyChronoLog(clockKey);
  const last = log.samples[log.samples.length - 1];
  const clock = clockKey === null ? undefined : waveKey(values[clockKey]);
  const fresh = () => slotSample(0, values, slotPoints([], 0, slices, values));
  if (!last) return { samples: [fresh()], nextTime: 1, clockKey, lastClock: clock };
  const glitch = !!slices && slices.some((sl) => Object.keys(sl.values).some((k) => k in values && waveKey(sl.values[k]) !== waveKey(values[k])));
  if ((clockKey !== null && clock === log.lastClock) || (clockKey === null && sameChronoValues(last.values, values))) {
    // no edge (or, in step mode, a run that ended where it started): back-date the change to the current slot,
    // after what the slot already went through
    if (sameChronoValues(last.values, values) && !glitch) return log;
    // Without slices (unit delay) the slot takes the new values from its start, as evolution back-dates them; a slot
    // that already went through changes keeps them, and ends with the new values
    if (!slices && !last.sub) return { ...log, samples: [...log.samples.slice(0, -1), { time: last.time, values }] };
    const start = last.sub ?? [{ t: 0, values: last.values }];
    const pts = slotPoints(start, last.span ?? 1, slices, values);
    return { ...log, samples: [...log.samples.slice(0, -1), slotSample(last.time, values, pts)] };
  }
  return {
    samples: trim([...log.samples, { ...fresh(), time: log.nextTime }], limit),
    nextTime: log.nextTime + 1,
    clockKey,
    lastClock: clock,
  };
}

/** The log trimmed to a new history limit */
export const limitChrono = (log: ChronoLog, limit: number): ChronoLog => {
  const samples = trim(log.samples, limit);
  return samples === log.samples ? log : { ...log, samples };
};

/**
 * Loggable signals of one circuit level: the top-level circuit, or a subcircuit instance with its own parts.
 * Keys inside a subcircuit are `${instanceId}/${innerKey}` (nested levels add more `/` parts).
 */
export interface ChronoTreeNode {
  id: string;
  name: string;
  signals: ChronoSignal[];
  children: ChronoTreeNode[];
}

/**
 * The user's selection: keys in display order, and the top-level keys that existed when it was last edited.
 * A top-level signal that appears later (a new part) is added at the end, as evolution's Model adds new pins
 * and clocks; one the user removed stays removed. null selection = automatic: every top-level signal.
 */
export interface ChronoSelection {
  keys: string[];
  known: string[];
}

/**
 * Chronogram settings of one sheet, saved with it (autosave and project file; not in .circ files: evolution keeps
 * its log selection out of the file too). Every field unset = the default.
 */
export interface ChronoSettings {
  selection?: ChronoSelection | null;
  /** time source: a clock key, null = step mode, unset = automatic */
  clock?: string | null;
  /** display base of wide signals by key (evolution SignalInfo radix); unset = hexadecimal */
  radix?: Record<string, Radix>;
  /** log file: write the header line of signal names (evolution Model.fileHeader); unset = yes */
  fileHeader?: boolean;
}

/** Keys of the selected signals in display order */
export function resolveChronoSelection(topLevel: ChronoSignal[], selection: ChronoSelection | null): string[] {
  if (selection === null) return topLevel.map((s) => s.key);
  const known = new Set(selection.known);
  const keys = new Set(selection.keys);
  return [...selection.keys, ...topLevel.filter((s) => !known.has(s.key) && !keys.has(s.key)).map((s) => s.key)];
}

/** A selection edited to these keys (in this order) */
export const editChronoSelection = (topLevel: ChronoSignal[], keys: string[]): ChronoSelection => ({
  keys: [...new Set(keys)],
  known: topLevel.map((s) => s.key),
});

/** Every signal of a tree, top level first, depth first */
export const flattenChronoTree = (node: ChronoTreeNode): ChronoSignal[] => [
  ...node.signals,
  ...node.children.flatMap(flattenChronoTree),
];

/** The selected signals in their order; keys of parts that no longer exist are skipped */
export function selectedChronoSignals(pool: ChronoSignal[], keys: string[]): ChronoSignal[] {
  const byKey = new Map(pool.map((s) => [s.key, s]));
  return keys.flatMap((k) => {
    const s = byKey.get(k);
    return s ? [s] : [];
  });
}

/** Move the key at index `from` to index `to` (both in the current list) */
export const moveChronoKey = (keys: string[], from: number, to: number): string[] => {
  if (from === to || from < 0 || from >= keys.length || to < 0 || to >= keys.length) return keys;
  const next = [...keys];
  const [k] = next.splice(from, 1);
  next.splice(to, 0, k);
  return next;
};

/**
 * evolution's default order (Model constructor): the time source clock first, then the inputs, then the rest,
 * each group sorted by location (Location.sortHorizontal: x, then y). Rows of one part stay together.
 */
export function sortChronoGroups<T extends { x: number; y: number; input: boolean; clock: boolean }>(groups: T[]): T[] {
  const byLoc = (a: T, b: T) => a.x - b.x || a.y - b.y;
  return [
    ...groups.filter((g) => g.clock).sort(byLoc),
    ...groups.filter((g) => !g.clock && g.input).sort(byLoc),
    ...groups.filter((g) => !g.clock && !g.input).sort(byLoc),
  ];
}

/**
 * A logged value as text (chronogram bus label, table cell, log file field): one level as 0 / 1 / x / z / E, a wide
 * value in its display base (hex digits upper case, x / E digits as Logisim shows them). Missing value: '-' as
 * evolution's Signal.getFormattedValue writes it.
 */
export function chronoValueText(v: WaveformValue | undefined, radix: Radix = '16'): string {
  if (v === undefined) return '-';
  if (!Array.isArray(v)) return waveSymbol(v);
  return radix === '16' ? formatBits(v, '16').toUpperCase().replace(/X/g, 'x') : formatBits(v, radix);
}

// Log file text, as evolution's LogThread writes it:
//   # mode: clocked granularity: coarse        (or "step"; once at the top)
//   CLK<TAB>Q                                  (header line of display names, optional, default on)
//   1<TAB>A<TAB># 5.0 µs                       (values in their display base, then the duration as a comment)
// A line covers a run of slots in which no logged value changes (evolution's Signal merges equal values and writes
// the shortest duration of all signals). In coarse mode a slot lasts evolution's default time scale: 5000 ns per
// clock tick in clocked mode, per stable step in step mode.

/** Line end of log files: PrintWriter.println writes the system line separator, so CRLF on Windows */
export const CHRONO_LOG_EOL = typeof navigator !== 'undefined' && /Windows/i.test(navigator.userAgent) ? '\r\n' : '\n';

/** Length of one slot in the log file (evolution Model.timeScale default) */
export const CHRONO_SLOT_NS = 5000;

/** evolution Model.formatDuration (English strings: "%s ns", "%s µs", "%s ms", "%s s"; one decimal) */
export function formatChronoDuration(t: number): string {
  if (t < 1000 || t % 100 !== 0) return `${t} ns`;
  if (t < 1000000 || t % 100000 !== 0) return `${(t / 1000).toFixed(1)} µs`;
  if (t < 100000000 || t % 100000000 !== 0) return `${(t / 1000000).toFixed(1)} ms`;
  return `${(t / 1000000000).toFixed(1)} s`;
}

/** The mode line at the top of a log file */
export const chronoLogModeLine = (clockKey: string | null): string =>
  `# mode: ${clockKey === null ? 'step' : 'clocked'} granularity: coarse`;

/** The header line: the display names of the logged signals, tab separated */
export const chronoLogHeader = (signals: ChronoSignal[]): string => signals.map((s) => s.name).join('\t');

/** A run of slots with the same logged values: the formatted values and the number of slots */
export interface ChronoLogRun {
  texts: string[];
  slots: number;
}

export const chronoLogLine = (run: ChronoLogRun): string =>
  `${run.texts.join('\t')}\t# ${formatChronoDuration(run.slots * CHRONO_SLOT_NS)}`;

/** The formatted values of the logged signals in one sample */
export const chronoLogTexts = (
  sample: WaveformSample,
  signals: ChronoSignal[],
  radixOf: (key: string) => Radix
): string[] => signals.map((s) => chronoValueText(sample.values[s.key], radixOf(s.key)));

/** Samples merged into runs of equal logged values, oldest first */
export function chronoLogRuns(
  samples: WaveformSample[],
  signals: ChronoSignal[],
  radixOf: (key: string) => Radix
): ChronoLogRun[] {
  const runs: ChronoLogRun[] = [];
  for (const smp of samples) {
    const texts = chronoLogTexts(smp, signals, radixOf);
    const last = runs[runs.length - 1];
    if (last && last.texts.every((t, i) => t === texts[i])) last.slots++;
    else runs.push({ texts, slots: 1 });
  }
  return runs;
}

/** A whole log file for these samples (lines end with eol, the last one too, as PrintWriter.println does) */
export function chronoLogText(
  samples: WaveformSample[],
  signals: ChronoSignal[],
  radixOf: (key: string) => Radix,
  clockKey: string | null,
  header: boolean,
  eol = '\n'
): string {
  const lines = [chronoLogModeLine(clockKey)];
  if (header) lines.push(chronoLogHeader(signals));
  for (const run of chronoLogRuns(samples, signals, radixOf)) lines.push(chronoLogLine(run));
  return lines.map((l) => l + eol).join('');
}

/**
 * A log being written as the history grows (evolution LogThread). It starts with the whole history held when the
 * logging is switched on, as LogThread's cursors start at time 0. The newest slot is not written yet, since in
 * clocked mode it can still change until the next edge; `final` writes it too (logging switched off).
 */
export interface ChronoLogStream {
  /** time of the last slot written into a run, -1 = none */
  lastTime: number;
  /** that slot's sample: a cleared log has new samples at the same times */
  lastSample: WaveformSample | null;
  /** the run being extended, not written yet */
  pending: ChronoLogRun | null;
  /** the mode line written last (null = none yet) */
  mode: string | null;
  /** the signals the last header was written for (null = none yet) */
  signalsKey: string | null;
}

export const newChronoLogStream = (): ChronoLogStream => ({ lastTime: -1, lastSample: null, pending: null, mode: null, signalsKey: null });

/** New lines for the slots added since the last call, and the stream after them */
export function advanceChronoLogStream(
  stream: ChronoLogStream,
  samples: WaveformSample[],
  signals: ChronoSignal[],
  radixOf: (key: string) => Radix,
  clockKey: string | null,
  header: boolean,
  final = false
): { stream: ChronoLogStream; lines: string[] } {
  const lines: string[] = [];
  let { lastTime, lastSample, pending } = stream;
  const flush = () => {
    if (pending) lines.push(chronoLogLine(pending));
    pending = null;
  };
  const mode = chronoLogModeLine(clockKey);
  const signalsKey = signals.map((s) => `${s.key}\u0001${s.name}`).join('\u0000');
  const newest = samples.length > 0 ? samples[samples.length - 1].time : -1;
  // A new time source starts a new log (evolution writes the mode line again); a cleared log starts again at
  // time 0 (evolution signalsReset: writing goes on from time 0)
  if (stream.mode !== null && stream.mode !== mode) lastTime = -1;
  else if (lastTime >= 0) {
    // finished slots are never replaced, so the slot written last is still the same sample unless the log was
    // cleared; it can be missing when the history limit dropped it, then newer slots follow it
    const at = samples.find((smp) => smp.time === lastTime);
    if (at ? at !== lastSample : newest < lastTime) lastTime = -1;
  }
  if (stream.mode !== mode || stream.signalsKey !== signalsKey || lastTime !== stream.lastTime) flush();
  if (stream.mode !== mode) lines.push(mode);
  // the header goes again after the selection changes (evolution selectionChanged -> headerDirty)
  if (stream.signalsKey !== signalsKey && header && signals.length > 0) lines.push(chronoLogHeader(signals));
  if (signals.length > 0) {
    for (const smp of samples) {
      if (smp.time <= lastTime) continue;
      if (!final && smp.time >= newest) break;
      const texts = chronoLogTexts(smp, signals, radixOf);
      if (pending && pending.texts.every((t, i) => t === texts[i])) pending.slots++;
      else {
        flush();
        pending = { texts, slots: 1 };
      }
      lastTime = smp.time;
      lastSample = smp;
    }
  }
  if (final) flush();
  if (lastTime < 0) lastSample = null;
  return { stream: { lastTime, lastSample, pending, mode, signalsKey }, lines };
}

/** Value of a signal in a sample, as a bit array (LSB first); a missing value counts as x */
export const sampleBits = (v: WaveformValue | undefined, width: number): SignalValue[] =>
  Array.isArray(v) ? v : v === undefined ? Array<SignalValue>(width).fill('X') : [v];

// Zoom, as evolution's RightPanel: a level 1..40 (default 20); one slot is 20 * 1.15^(level - 20) pixels wide
export const CHRONO_ZOOM_MIN = 1;
export const CHRONO_ZOOM_MAX = 40;
export const CHRONO_ZOOM_DEFAULT = 20;
/** room after the last slot (RightPanel.EXTRA_SPACE) */
export const CHRONO_EXTRA_SPACE = 40;
/** widest drawing evolution allows (its offscreen image limit); a zoom in past it is refused */
export const CHRONO_MAX_WIDTH = 32000;

export const chronoTickWidth = (zoom: number): number => 20 * Math.pow(1.15, zoom - 20);

export const chronoWidth = (slots: number, zoom: number): number => slots * chronoTickWidth(zoom) + CHRONO_EXTRA_SPACE;

/** The zoom level after one step (sens +1 = in, -1 = out), or the same level when evolution would refuse it */
export function stepChronoZoom(zoom: number, sens: number, slots: number): number {
  const z = zoom + sens;
  if (z < CHRONO_ZOOM_MIN || z > CHRONO_ZOOM_MAX) return zoom;
  if (sens > 0 && chronoWidth(slots, z) > CHRONO_MAX_WIDTH) return zoom;
  return z;
}

/** The largest zoom level that shows every slot in viewWidth pixels (the smallest level when none does) */
export function fitChronoZoom(slots: number, viewWidth: number): number {
  for (let z = CHRONO_ZOOM_MAX; z > CHRONO_ZOOM_MIN; z--) if (chronoWidth(slots, z) <= viewWidth) return z;
  return CHRONO_ZOOM_MIN;
}

/** Slots between two time ruler labels: the smallest 1, 2, 5 x 10^k step at least minPx pixels wide */
export function chronoRulerStep(tickWidth: number, minPx = 50): number {
  for (let p = 1; ; p *= 10) for (const m of [1, 2, 5]) if (m * p * tickWidth >= minPx) return m * p;
}
