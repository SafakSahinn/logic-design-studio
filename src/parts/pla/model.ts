// PLA model (Logisim-evolution std/gates Pla + PlaTable): moved out of circuitEngine in Aşama 7e-5d. The program is a
// list of rows "input pattern -> output value", tried top to bottom: the first row whose pattern fits the input gives
// the output (it is a priority table, not an OR of product terms); no row: 0.
import type { CircuitComponentInstance, CircuitPin, PlaRow } from '../../types/circuit';
import { MAX_BIT_WIDTH, type SignalValue } from '../../types/logic';
import type { SimContext } from '../registry';
import { clampBitWidth, pinWithWidth } from '../shared/widePin';
import { t } from './text';

export interface PlaConfig {
  inWidth: number;
  outWidth: number;
  rows: PlaRow[];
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

// A row pattern at a new width: the low bits stay, new high bits are 0 (PlaTable.Row.truncate)
const plaFit = (bits: string, w: number, allowed: string): string => {
  const clean = [...bits].map((ch) => (allowed.includes(ch) ? ch : '0')).join('');
  return clean.length >= w ? clean.slice(clean.length - w) : '0'.repeat(w - clean.length) + clean;
};

export function getPlaConfig(comp: CircuitComponentInstance): PlaConfig {
  return { inWidth: comp.inputs[0]?.width ?? 1, outWidth: comp.outputs[0]?.width ?? 1, rows: comp.state.plaRows ?? [] };
}

/**
 * New PLA widths / program; the rows are cut or padded to the widths (pin ids are kept). The pins are not placed
 * again: the attribute path and the .circ importer do that.
 */
export function configurePla(
  comp: CircuitComponentInstance,
  patch: { inWidth?: number; outWidth?: number; rows?: PlaRow[] }
): CircuitComponentInstance {
  const cur = getPlaConfig(comp);
  const inW = clampBitWidth(patch.inWidth ?? cur.inWidth);
  const outW = clampBitWidth(patch.outWidth ?? cur.outWidth);
  const rows = (patch.rows ?? cur.rows).map((r) => {
    const row: PlaRow = { in: plaFit(r.in, inW, '01x'), out: plaFit(r.out, outW, '01') };
    const comment = (r.comment ?? '').trim();
    if (comment) row.comment = comment;
    return row;
  });
  return {
    ...comp,
    inputs: [pinWithWidth(comp.inputs[0] ?? newPin(comp, 'in', 'in', 'input'), inW)],
    outputs: [pinWithWidth(comp.outputs[0] ?? newPin(comp, 'out', 'out', 'output'), outW)],
    state: { ...comp.state, plaRows: rows },
  };
}

/**
 * The row the input selects (PlaTable.valueFor): the first one whose pattern fits. An input with any undefined
 * bit (x, E, open) reads as all ones, as evolution's Value.toLongValue gives -1 for it.
 */
export function plaMatch(rows: PlaRow[], input: SignalValue[]): PlaRow | undefined {
  const w = input.length;
  const ones = input.some((b) => b !== 0 && b !== 1);
  return rows.find((r) => {
    for (let i = 0; i < w; i++) {
      const ch = r.in[r.in.length - 1 - i] ?? '0';
      if (ch === 'x') continue;
      if ((ch === '1') !== (ones || input[i] === 1)) return false;
    }
    return true;
  });
}

/** The body text for a row (the one the simulation found, state.plaHit): its comment up to a '#', "n/a" for none */
export function plaRowComment(row: PlaRow | undefined): string {
  if (!row) return 'n/a';
  const c = row.comment ?? '';
  const cut = c.indexOf('#');
  return (cut >= 0 ? c.slice(0, cut) : c).trim();
}

/** The program as evolution writes it: one "inputs outputs # comment" line per row */
export function plaTableText(rows: PlaRow[]): string {
  return rows.map((r) => `${r.in} ${r.out}${r.comment?.trim() ? ` # ${r.comment.trim()}` : ''}\n`).join('');
}

/**
 * Reads a program text like evolution's PlaTable.parse: per line "0x1 10" or "0 x 1 || 1 0", an optional
 * "# comment" after it; other lines are skipped. The first row sets the widths, rows of another width are
 * reported and left out. No row at all: null.
 */
export function parsePlaTable(text: string): { inWidth: number; outWidth: number; rows: PlaRow[]; errors: string[] } | null {
  const rows: PlaRow[] = [];
  const errors: string[] = [];
  let inW = 0;
  let outW = 0;
  for (const raw of text.split(/\r?\n/)) {
    const hash = raw.indexOf('#');
    const io = (hash >= 0 ? raw.slice(0, hash) : raw).trim();
    const comment = hash >= 0 ? raw.slice(hash + 1).trim() : '';
    let a: string;
    let b: string;
    if (/^[01x]+\s+[01]+$/.test(io)) [a, b] = io.split(/\s+/);
    else if (io.includes('||')) {
      const cut = io.indexOf('||');
      a = io.slice(0, cut).replace(/[|\s]/g, '');
      b = io.slice(cut + 1).replace(/[|\s]/g, '');
      if (!a && !b) continue;
      const badIn = [...a].find((ch) => !'01x'.includes(ch));
      const badOut = [...b].find((ch) => !'01x'.includes(ch));
      if (badIn !== undefined) {
        errors.push(t('parse.badInBit', { line: io, bit: badIn }));
        continue;
      }
      if (badOut !== undefined) {
        errors.push(t('parse.badOutBit', { line: io, bit: badOut }));
        continue;
      }
      // (an x among the outputs counts as 0, as evolution computes it)
      b = b.replace(/x/g, '0');
    } else continue;
    if (rows.length === 0) {
      inW = a.length;
      outW = b.length;
    }
    if (a.length !== inW) {
      errors.push(t('parse.inBits', { line: io, n: inW }));
      continue;
    }
    if (b.length !== outW) {
      errors.push(t('parse.outBits', { line: io, n: outW }));
      continue;
    }
    rows.push(comment ? { in: a, out: b, comment } : { in: a, out: b });
  }
  if (rows.length === 0 || inW < 1 || outW < 1 || inW > MAX_BIT_WIDTH || outW > MAX_BIT_WIDTH) return null;
  return { inWidth: inW, outWidth: outW, rows, errors };
}

/**
 * Logisim-evolution Pla.propagate: the output is always a fully defined value, the first fitting row's or 0. An input
 * with nothing attached reads 0 (evolution finds no bus there: Value.NIL, whose long value is 0); an attached but
 * undriven one is x like any other. The row found is kept in state.plaHit (the body shows its comment, the editor
 * marks it).
 */
export function simulatePla(comp: CircuitComponentInstance, ctx: SimContext): void {
  const cfg = getPlaConfig(comp);
  const pin = comp.inputs[0];
  const inBits = pin && ctx.isConnected(pin.id) ?ctx.readBits(0, cfg.inWidth) : new Array<SignalValue>(cfg.inWidth).fill(0);
  const row = plaMatch(cfg.rows, inBits);
  comp.state.plaHit = row ? cfg.rows.indexOf(row) : -1;
  ctx.setBitsOut(0, Array.from({ length: cfg.outWidth }, (_, i) => (row?.out[row.out.length - 1 - i] === '1' ? 1 : 0)));
}
