// Logisim-evolution Input/Output-Extra Programmable Generator: the waveform model.
import type { CircuitComponentInstance } from '../../types/circuit';

const clampRange = (n: number, lo: number, hi: number) => Math.max(lo, Math.min(hi, Math.round(n)));

// A 1-bit source with a Probe-sized 20 x 20 body, the output on its facing side. It has 1-32 states, each a high and a
// low duration in ticks: on every tick it counts one more tick in the current state, giving 1 for the state's first
// `high` ticks and 0 for the next `low` ones, then it goes on to the next state (after the last, the first). Evolution
// never calls its tick() (the part is switched off in its library for that), so there only a click steps it; ours
// takes the simulation's ticks: every tick of the global clock rate, every manual step, and a click on a clock (all
// ticks together), while a click on the generator itself is one tick of its own, as evolution's poke.

export const PG_MIN_STATES = 1;
export const PG_MAX_STATES = 32;
export const PG_DEFAULT_STATES = 4;
const JAVA_INT_MAX = 2147483647;

export function pgStateCount(comp: CircuitComponentInstance): number {
  return clampRange(comp.state.pgStates ?? PG_DEFAULT_STATES, PG_MIN_STATES, PG_MAX_STATES);
}

/** Java Integer.parseInt: an optional sign and decimal digits, inside the int range; undefined where Java throws */
function javaParseInt(s: string): number | undefined {
  if (!/^[+-]?\d+$/.test(s)) return undefined;
  const n = Number(s);
  return n >= -JAVA_INT_MAX - 1 && n <= JAVA_INT_MAX ? n : undefined;
}

/** Java String.split with a one-character literal separator: trailing empty strings are dropped */
function javaSplit(s: string, sep: string): string[] {
  const parts = s.split(sep);
  if (parts.length === 1) return parts;
  while (parts.length > 0 && parts[parts.length - 1] === '') parts.pop();
  return parts;
}

/**
 * The high and low durations a Contents string gives for n states (ProgrammableGeneratorState.decodeSavedData): every
 * value missing is 1; values after the first 2n are dropped. Where evolution's parser throws (a word that is not a
 * whole number, 'v*' without a count) evolution cannot use the part at all; ours keeps the values read before it
 */
export function pgDecode(contents: string | undefined, n: number): { high: number[]; low: number[] } {
  const high = new Array<number>(n).fill(1);
  const low = new Array<number>(n).fill(1);
  if (!contents) return { high, low };
  let cnt = 0;
  const write = (v: number) => {
    if (cnt < n) high[cnt] = v;
    else if (cnt < 2 * n) low[cnt - n] = v;
    cnt++;
  };
  for (const datum of javaSplit(contents, ' ')) {
    if (cnt >= 2 * n) break;
    if (datum.includes('*')) {
      const tmp = javaSplit(datum, '*');
      const count = tmp.length > 1 ? javaParseInt(tmp[1]) : undefined;
      if (count === undefined) break;
      if (count <= 0) continue;
      const v = javaParseInt(tmp[0]);
      if (v === undefined) break;
      for (let j = 0; j < count && cnt < 2 * n; j++) write(v);
    } else {
      const v = javaParseInt(datum);
      if (v === undefined) break;
      write(v);
    }
  }
  return { high, low };
}

/**
 * The Contents string evolution saves (ProgrammableGeneratorState.saveData): the high durations then the low ones,
 * three or more equal values in a row as 'v*n', each followed by a space; '' when every duration is 1
 */
export function pgEncode(high: number[], low: number[]): string {
  const vals = [...high, ...low].map(String);
  const size = vals.length;
  if (vals.every((v) => v === '1')) return '';
  let data = '';
  let last = 'x';
  let count = 0;
  for (let i = 0; i < size; i++) {
    const val = vals[i];
    if (val === last) count++;
    else if (last === 'x') {
      last = val;
      count++;
    }
    if (val !== last || i === size - 1) {
      if (count >= 3) data += `${last}*${count} `;
      else for (let j = 0; j < count; j++) data += `${last} `;
      if (val !== last && i === size - 1) data += `${val} `;
      count = 1;
      last = val;
    }
  }
  return data;
}

/**
 * One tick (ProgrammableGenerator.tick / Poker): one more tick in the current state, on to the next state once the
 * ticks pass high + low (a Java int sum), and the output 1 while ticks - 1 < high. Returns the same part when nothing
 * changed (never: the tick count always moves)
 */
export function pgTick(comp: CircuitComponentInstance): CircuitComponentInstance {
  const n = pgStateCount(comp);
  const { high, low } = pgDecode(comp.state.pgContents, n);
  let ticks = (comp.state.pgTicks ?? 0) + 1;
  let cur = comp.state.pgCur ?? 0;
  if (cur >= n) cur = 0;
  if (ticks > ((high[cur] + low[cur]) | 0)) {
    ticks = 1;
    cur = cur + 1 >= n ? 0 : cur + 1;
  }
  const on = ticks - 1 < high[cur];
  return { ...comp, state: { ...comp.state, pgTicks: ticks, pgCur: cur, on } };
}

/**
 * A new number of states (ProgrammableGeneratorState.updateSize): the first states keep their durations, new ones get
 * 1 / 1, the Contents string is written again, and the generator starts over at the first state (the output level
 * stays until the next tick). The same number changes nothing
 */
export function configurePg(comp: CircuitComponentInstance, patch: { states?: number }): CircuitComponentInstance {
  const n = pgStateCount(comp);
  const next = clampRange(patch.states ?? n, PG_MIN_STATES, PG_MAX_STATES);
  if (next === n) return comp;
  const old = pgDecode(comp.state.pgContents, n);
  const fresh = pgDecode('', next);
  for (let i = 0; i < Math.min(n, next); i++) {
    fresh.high[i] = old.high[i];
    fresh.low[i] = old.low[i];
  }
  const state = { ...comp.state, pgStates: next, pgContents: pgEncode(fresh.high, fresh.low) };
  delete state.pgTicks;
  delete state.pgCur;
  return { ...comp, state };
}

/** New durations from the editor (the run state stays, as evolution edits its live data) */
export function setPgDurations(comp: CircuitComponentInstance, high: number[], low: number[]): CircuitComponentInstance {
  return { ...comp, state: { ...comp.state, pgContents: pgEncode(high, low) } };
}

/** Evolution's "Clear contents" (clearValues): every duration 1 and back to the first state; the output level stays */
export function clearPg(comp: CircuitComponentInstance): CircuitComponentInstance {
  const state = { ...comp.state, pgContents: '' };
  delete state.pgTicks;
  delete state.pgCur;
  return { ...comp, state };
}

/** Back to power-up (a simulation reset: evolution drops the part's data): first state, no ticks, output 0 */
export function resetPgState(state: CircuitComponentInstance['state']): void {
  delete state.pgTicks;
  delete state.pgCur;
  state.on = false;
}
