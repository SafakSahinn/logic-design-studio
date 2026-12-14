// PLA ROM (Logisim-evolution Input/Output-Extra "PlaRom"): an AND matrix of input literals and an OR matrix of the AND
// terms, with a chip select (Aşama 5h-c part, moved into the registry in Aşama 7e-5d). A 60 x 60 body, the input on the
// left middle, the output on the right middle and the chip select in the middle of the bottom (evolution's bounds 0,
// -30, 60, 60 from the input).
import { registerNamespace } from '../../i18n';
import type { CircuitComponentInstance } from '../../types/circuit';
import { partNamespace, registerPart, type HdlContext, type PartAttribute } from '../registry';
import { PART_ID } from './id';
import { drawPlaRom } from './draw';
import en from './locales/en.json';
import tr from './locales/tr.json';
import { PlaRomMatrixDialog } from './MatrixDialog';
import { PlaRomMatrixRow } from './MatrixRow';
import { PLA_ROM_MAX, configurePlaRom, getPlaRomConfig, simulatePlaRom } from './model';
import { t } from './text';

registerNamespace(partNamespace(PART_ID), { en, tr });

/**
 * Logisim-evolution has no HDL for its PlaRom: written here as the sum of products it draws, each output the OR of its
 * dotted AND gates, each gate the AND of its dotted input bits or their inverses. Where the simulator gives E (a gate
 * without a dot, an output without one, an open input) the HDL has no such value: an empty gate is left out of the OR
 * and an output with no gate is 0. A chip select at its inactive level floats the output, as in the simulator; an open
 * chip select keeps the part working
 */
function plaRomHdl(comp: CircuitComponentInstance, ctx: HdlContext): void {
  if (!ctx.output(0)) return;
  const cfg = getPlaRomConfig(comp);
  const attached = ctx.attached(0);
  const defined = attached && ctx.defined(0);
  const csOn = ctx.attached(1);
  const cs = csOn ? ctx.input(1) : '';
  const gated = (e: string) => (csOn ? (cfg.csHigh ? ctx.mux(cs, e, ctx.highZ(1)) : ctx.mux(cs, ctx.highZ(1), e)) : e);
  const drive = (b: number, e: string) => (cfg.outputs > 1 ? ctx.assignBit(0, b, e) : ctx.assign(0, e));
  if (!defined) {
    ctx.comment(t(attached ? 'hdl.undefined' : 'hdl.open'));
    for (let b = 0; b < cfg.outputs; b++) drive(b, gated(ctx.zero));
    return;
  }
  const v = cfg.inputs > 1 ? ctx.named(ctx.input(0, true), cfg.inputs, 'in') : ctx.input(0);
  const bitOf = (col: number) => (cfg.inputs > 1 ? ctx.index(v, cfg.inputs - 1 - col) : v);
  const terms = cfg.and.map((row) => [...row].flatMap((ch, col) => (ch === '1' ? [bitOf(col)] : ch === '0' ? [ctx.not(bitOf(col))] : [])));
  const empty = terms.map((tm, i) => (tm.length ? -1 : i)).filter((i) => i >= 0);
  if (empty.length) ctx.comment(t('hdl.emptyGates', { gates: empty.join(', ') }));
  const termName = terms.map((tm, i) => {
    if (!tm.length) return '';
    if (!cfg.or[i].includes('1')) return '';
    return ctx.named(ctx.and(tm), 1, `t${i}`);
  });
  for (let b = 0; b < cfg.outputs; b++) {
    const col = cfg.outputs - 1 - b;
    const ts = cfg.or.flatMap((s, i) => (s[col] === '1' && termName[i] ? [termName[i]] : []));
    if (!ts.length) ctx.comment(t('hdl.noGate', { bit: b }));
    drive(b, gated(ts.length ? ctx.or(ts) : ctx.zero));
  }
}

// A new size keeps the dots of the columns and gates that stay (the first, most significant columns and the top gates)
const SIZES = Array.from({ length: PLA_ROM_MAX }, (_, i) => ({ value: i + 1, label: String(i + 1) }));
const sizeRow = (key: 'inputs' | 'terms' | 'outputs'): PartAttribute => ({
  key: `plaRom_${key}`,
  kind: 'select',
  options: SIZES,
  get: (c) => getPlaRomConfig(c)[key],
  set: (c, v) => (getPlaRomConfig(c)[key] === Number(v) ? null : { comp: configurePlaRom(c, { [key]: Number(v) }) }),
});
const matrixOf = (c: CircuitComponentInstance) => {
  const cfg = getPlaRomConfig(c);
  return JSON.stringify({ and: cfg.and, or: cfg.or });
};

registerPart({
  id: PART_ID,
  category: 'gates',
  group: 'gates',
  width: 60,
  height: 60,
  inputs: [
    { id: 'in', name: 'in', type: 'input', relX: 0, relY: 30, width: 4 },
    { id: 'cs', name: 'sel', type: 'input', relX: 30, relY: 60 },
  ],
  outputs: [{ id: 'out', name: 'out', type: 'output', relX: 60, relY: 30, width: 4 }],
  // A new PLA ROM is evolution's: 4 inputs, 4 AND gates, 4 outputs, no dots, chip select active low
  create: (comp) => configurePlaRom(comp, { inputs: 4, terms: 4, outputs: 4 }),
  draw: drawPlaRom,
  // Evolution's "Bit width in", "Number of And gates", "Bit width out", "Select"
  attributes: [
    sizeRow('inputs'),
    sizeRow('terms'),
    sizeRow('outputs'),
    {
      key: 'plaRomCsHigh',
      kind: 'buttons',
      options: [
        { value: 'low', labelKey: 'attributes.plaRomCsHigh.options.low' },
        { value: 'high', labelKey: 'attributes.plaRomCsHigh.options.high' },
      ],
      get: (c) => (getPlaRomConfig(c).csHigh ? 'high' : 'low'),
      set: (c, v) => ((getPlaRomConfig(c).csHigh ? 'high' : 'low') === v ? null : { comp: configurePlaRom(c, { csHigh: v === 'high' }), stateOnly: true }),
    },
    // The AND and OR matrices as JSON, edited in the matrix window (the sizes stay those of the part)
    {
      key: 'matrix',
      kind: 'editor',
      editor: PlaRomMatrixRow,
      singleOnly: true,
      get: matrixOf,
      set: (c, v) => {
        if (matrixOf(c) === v) return null;
        const m = JSON.parse(String(v)) as { and: string[]; or: string[] };
        return { comp: configurePlaRom(c, { and: m.and, or: m.or }), stateOnly: true };
      },
    },
  ],
  // Evolution's "Edit…"
  dialog: { attribute: 'matrix', component: PlaRomMatrixDialog },
  // Logisim-evolution PlaRom: Mem.DELAY
  delay: () => 10,
  pure: true,
  simulate: simulatePlaRom,
  hdl: plaRomHdl,
  // Its bits are only meaningful as a bus: the analyser cannot read its matrices
  boolean: { kind: 'bus' },
  analysis: {
    // The logic the HDL describes (evolution has no count): an inverter per input bit used inverted, per AND gate of
    // k > 1 literals NAND + NOT (2k + 2), per output of j > 1 gates NOR + NOT (2j + 2), and with a wired chip select a
    // three-state buffer per output bit (6). Empty gates are left out, as in the HDL
    transistors: (c, ctx) => {
      const cfg = getPlaRomConfig(c);
      const lits = (row: string) => [...row].filter((ch) => ch !== '-').length;
      let total = 0;
      for (let col = 0; col < cfg.inputs; col++) if (cfg.and.some((row) => row[col] === '0')) total += 2;
      cfg.and.forEach((row, i) => {
        const k = lits(row);
        if (k > 1 && cfg.or[i].includes('1')) total += 2 * k + 2;
      });
      for (let col = 0; col < cfg.outputs; col++) {
        const j = cfg.or.filter((s, i) => s[col] === '1' && lits(cfg.and[i]) > 0).length;
        if (j > 1) total += 2 * j + 2;
      }
      if (c.inputs[1] && ctx.wired.has(c.inputs[1].id)) total += 6 * cfg.outputs;
      return total;
    },
    groupName: (c) => {
      const cfg = getPlaRomConfig(c);
      return t('analysis.group', { inputs: cfg.inputs, terms: cfg.terms, outputs: cfg.outputs });
    },
  },
});
