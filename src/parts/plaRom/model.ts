// PLA ROM model (Logisim-evolution std/io/extra PlaRom + PlaRomData): moved out of circuitEngine in Aşama 7e-5d.
// Unlike the PLA's priority table this is a real two-level array: each AND gate takes the input bits it has a dot on
// (the bit or its inverse), each output ORs the AND gates it has a dot on. Columns run most significant bit first, as
// evolution's editor draws them, so a matrix row string reads left to right like the editor.
import type { CircuitComponentInstance, CircuitPin } from '../../types/circuit';
import type { SignalValue } from '../../types/logic';
import type { SimContext } from '../registry';
import { pinWithWidth } from '../shared/widePin';

export const PLA_ROM_MAX = 32;

export interface PlaRomConfig {
  inputs: number;
  terms: number;
  outputs: number;
  /** Per AND gate, per input bit (most significant first): '1' the bit, '0' its inverse, '-' none */
  and: string[];
  /** Per AND gate, per output bit (most significant first): '1' feeds the output */
  or: string[];
  csHigh: boolean;
}

// A pin made for a new setting, at the part's origin until the pins are placed again
const newPin = (comp: CircuitComponentInstance, id: string, name: string, type: 'input' | 'output'): CircuitPin => ({
  id: `${comp.id}_${id}`,
  name,
  type,
  value: 'X',
  x: comp.x,
  y: comp.y,
});

const clampPlaRom = (n: number) => Math.max(1, Math.min(PLA_ROM_MAX, Math.round(n) || 1));
// A matrix row at a new width: evolution's updateSize keeps the first (left, most significant) columns and adds empty
// ones on the right
const plaRomFit = (s: string | undefined, n: number, allowed: string, empty: string): string => {
  const clean = [...(s ?? '')].slice(0, n).map((ch) => (allowed.includes(ch) ? ch : empty)).join('');
  return clean + empty.repeat(n - clean.length);
};

export function getPlaRomConfig(comp: CircuitComponentInstance): PlaRomConfig {
  const inputs = comp.inputs[0]?.width ?? 1;
  const outputs = comp.outputs[0]?.width ?? 1;
  const terms = comp.state.plaRomAnd?.length || 4;
  return {
    inputs,
    terms,
    outputs,
    and: Array.from({ length: terms }, (_, t) => plaRomFit(comp.state.plaRomAnd?.[t], inputs, '01-', '-')),
    or: Array.from({ length: terms }, (_, t) => plaRomFit(comp.state.plaRomOr?.[t], outputs, '01', '0')),
    csHigh: comp.state.plaRomCsHigh === true,
  };
}

/**
 * New sizes (1-32 each) / matrices / chip select of a PLA ROM. Like evolution's updateSize the dots of the gates and
 * columns that stay are kept, new ones are empty (pin ids are kept). The pins are not placed again: the attribute path
 * and the .circ importer do that.
 */
export function configurePlaRom(
  comp: CircuitComponentInstance,
  patch: { inputs?: number; terms?: number; outputs?: number; and?: string[]; or?: string[]; csHigh?: boolean }
): CircuitComponentInstance {
  const cur = getPlaRomConfig(comp);
  const inputs = clampPlaRom(patch.inputs ?? cur.inputs);
  const outputs = clampPlaRom(patch.outputs ?? cur.outputs);
  const terms = clampPlaRom(patch.terms ?? cur.terms);
  const andSrc = patch.and ?? cur.and;
  const orSrc = patch.or ?? cur.or;
  const state = {
    ...comp.state,
    plaRomAnd: Array.from({ length: terms }, (_, t) => plaRomFit(andSrc[t], inputs, '01-', '-')),
    plaRomOr: Array.from({ length: terms }, (_, t) => plaRomFit(orSrc[t], outputs, '01', '0')),
  };
  if (patch.csHigh ?? cur.csHigh) state.plaRomCsHigh = true;
  else delete state.plaRomCsHigh;
  return {
    ...comp,
    inputs: [pinWithWidth(comp.inputs[0] ?? newPin(comp, 'in', 'in', 'input'), inputs), pinWithWidth(comp.inputs[1] ?? newPin(comp, 'cs', 'sel', 'input'), 1)],
    outputs: [pinWithWidth(comp.outputs[0] ?? newPin(comp, 'out', 'out', 'output'), outputs)],
    state,
  };
}

/** The chip select lets the part work: anything but the inactive level (open, x and E included) enables it (PlaRom.propagate) */
export const plaRomSelected = (csHigh: boolean, cs: SignalValue): boolean => !((cs === 0 && csHigh) || (cs === 1 && !csHigh));

/**
 * PlaRomData.setAndValue: per AND gate, 0 if a dotted literal is defined and 0; otherwise E if a dotted input is
 * undefined (x, E, open); otherwise 1. A gate without a dot is E. `input` is LSB first
 */
export function plaRomTermValues(cfg: PlaRomConfig, input: SignalValue[]): SignalValue[] {
  return cfg.and.map((row) => {
    let dot = false;
    let err = false;
    for (let c = 0; c < cfg.inputs; c++) {
      const ch = row[c];
      if (ch !== '0' && ch !== '1') continue;
      dot = true;
      const v = input[cfg.inputs - 1 - c];
      if (v !== 0 && v !== 1) err = true;
      else if ((ch === '1') !== (v === 1)) return 0;
    }
    return dot && !err ? 1 : 'E';
  });
}

/**
 * PlaRomData.setOutputValue: per output, the OR (Logisim Value.or) of its dotted gates: 1 if one is 1, 0 if all are
 * 0, E otherwise; an output without a dot is E. Returned LSB first, as the output pin takes it
 */
export function plaRomOutputValues(cfg: PlaRomConfig, terms: SignalValue[]): SignalValue[] {
  return Array.from({ length: cfg.outputs }, (_, bit): SignalValue => {
    const col = cfg.outputs - 1 - bit;
    let dot = false;
    let acc: SignalValue = 0;
    for (let t = 0; t < cfg.terms; t++) {
      if (cfg.or[t][col] !== '1') continue;
      dot = true;
      const v = terms[t];
      if (v === 1) acc = 1;
      else if (v !== 0 && acc !== 1) acc = 'E';
    }
    return dot ? acc : 'E';
  });
}

/** Evolution's "Contents" text: the AND matrix (0 none, 1 inverse, 2 the bit) then the OR matrix (0 / 1), each as
 *  runs ("v*n " for three or more, else "v " each); no dot at all gives "" (PlaRomData.saveData) */
export function plaRomContents(cfg: PlaRomConfig): string {
  const runs = (vals: string[]) => {
    let out = '';
    for (let i = 0; i < vals.length; ) {
      let j = i;
      while (j < vals.length && vals[j] === vals[i]) j++;
      const n = j - i;
      out += n >= 3 ? `${vals[i]}*${n} ` : `${vals[i]} `.repeat(n);
      i = j;
    }
    return out;
  };
  const a = cfg.and.flatMap((row) => [...row].map((ch) => (ch === '0' ? '1' : ch === '1' ? '2' : '0')));
  const o = cfg.or.flatMap((row) => [...row]);
  if (!a.some((v) => v !== '0') && !o.some((v) => v !== '0')) return '';
  return runs(a) + runs(o);
}

/**
 * Reads evolution's "Contents" text into matrices of the given sizes (PlaRomData.decodeSavedData): values fill the
 * AND matrix gate by gate, then the OR matrix; "v*n" repeats v n times. A value out of range leaves its place empty
 * (evolution prints an error and skips it), values past the end are ignored. `bad` counts the unreadable entries
 */
export function parsePlaRomContents(text: string, inputs: number, terms: number, outputs: number): { and: string[]; or: string[]; bad: number } {
  const andM = Array.from({ length: terms }, () => new Array<string>(inputs).fill('-'));
  const orM = Array.from({ length: terms }, () => new Array<string>(outputs).fill('0'));
  let bad = 0;
  let cnt = 0;
  const write = (v: number) => {
    if (cnt < inputs * terms) {
      const r = Math.floor(cnt / inputs);
      const ch = v === 0 ? '-' : v === 1 ? '0' : v === 2 ? '1' : null;
      if (ch === null) bad++;
      else andM[r][cnt - r * inputs] = ch;
    } else if (cnt < inputs * terms + outputs * terms) {
      const k = cnt - inputs * terms;
      const r = Math.floor(k / outputs);
      if (v === 0 || v === 1) orM[r][k - r * outputs] = v ? '1' : '0';
      else bad++;
    }
    cnt++;
  };
  for (const tok of (text ?? '').split(/\s+/).filter(Boolean)) {
    const m = /^(-?\d+)(?:\*(\d+))?$/.exec(tok);
    if (!m) {
      bad++;
      continue;
    }
    const v = parseInt(m[1], 10);
    const n = m[2] === undefined ? 1 : parseInt(m[2], 10);
    for (let i = 0; i < n && cnt < (inputs + outputs) * terms; i++) write(v);
  }
  return { and: andM.map((r) => r.join('')), or: orM.map((r) => r.join('')), bad };
}

/**
 * Logisim-evolution PlaRom.propagate: a chip select at its inactive level floats the output; otherwise the AND gates
 * take their dotted literals and the outputs OR their dotted gates. An open input reads as x (evolution finds no value
 * there and keeps its first, unknown one)
 */
export function simulatePlaRom(comp: CircuitComponentInstance, ctx: SimContext): void {
  const cfg = getPlaRomConfig(comp);
  const csPin = comp.inputs[1];
  const cs = csPin && ctx.isConnected(csPin.id) ? ctx.readBits(1, 1)[0] : 'X';
  if (!plaRomSelected(cfg.csHigh, cs)) {
    ctx.setBitsOut(0, new Array<SignalValue>(cfg.outputs).fill('Z'));
    return;
  }
  const inPin = comp.inputs[0];
  const inBits = inPin && ctx.isConnected(inPin.id) ? ctx.readBits(0, cfg.inputs) : new Array<SignalValue>(cfg.inputs).fill('X');
  ctx.setBitsOut(0, plaRomOutputValues(cfg, plaRomTermValues(cfg, inBits)));
}
