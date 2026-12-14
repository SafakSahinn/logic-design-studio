// PLA (Logisim-evolution Gates "PLA"): a programmable logic array, a table of input patterns and their outputs tried
// from top to bottom (Aşama 5g-e part, moved into the registry in Aşama 7e-5d). A 50 x 50 body whose ports sit 50
// apart on its middle line; the part's box is 60 x 60 (the body 5 below its top, 10 short of its right side), so the
// ports stay on the grid whatever the facing.
import { registerNamespace } from '../../i18n';
import type { CircuitComponentInstance, PlaRow } from '../../types/circuit';
import type { SignalValue } from '../../types/logic';
import { partNamespace, registerPart, type HdlContext } from '../registry';
import { WIDTH_OPTIONS } from '../shared/widePin';
import { drawPla } from './draw';
import { PART_ID } from './id';
import en from './locales/en.json';
import tr from './locales/tr.json';
import { configurePla, getPlaConfig, plaMatch, simulatePla } from './model';
import { PlaProgramDialog } from './ProgramDialog';
import { PlaProgramRow } from './ProgramRow';
import { t } from './text';

registerNamespace(partNamespace(PART_ID), { en, tr });

// Verilog ?: arms are parenthesised unless they are a plain name or literal (the HDL generator's wrap())
const wrap = (e: string) => (/^[A-Za-z0-9_'\\[\]().]+$/.test(e) && !/\s/.test(e) ? e : `(${e})`);

/**
 * Logisim-evolution PlaHdlGeneratorFactory: the rows tried top to bottom, the first fitting one gives the output, none:
 * 0. Written as a Verilog ?: / VHDL when-else chain over "input masked by the row's defined bits equals its value" (a
 * row of only x fits everything and ends the chain). An input that is not fully defined reads all ones in the
 * simulator and one with nothing attached reads 0: both give a fixed row, written as that constant
 */
function plaHdl(comp: CircuitComponentInstance, ctx: HdlContext): void {
  if (!ctx.output(0)) return;
  const cfg = getPlaConfig(comp);
  const literal = (bits: (0 | 1)[]) => ctx.concat(bits.map((b) => ctx.bit(b ? ctx.one : ctx.zero)));
  const lsb = (s: string): (0 | 1)[] => [...s].reverse().map((ch) => (ch === '1' ? 1 : 0));
  const valueOf = (row: PlaRow | undefined) => literal(row ? lsb(row.out) : new Array<0 | 1>(cfg.outWidth).fill(0));
  const attached = ctx.attached(0);
  if (!attached || !ctx.defined(0)) {
    const level: SignalValue = attached ? 1 : 0;
    const row = plaMatch(cfg.rows, new Array<SignalValue>(cfg.inWidth).fill(level));
    ctx.comment(t(attached ? 'hdl.undefined' : 'hdl.open'));
    ctx.assign(0, valueOf(row));
    return;
  }
  const verilog = ctx.lang === 'verilog';
  const arms: Array<[string, string]> = [];
  let last = valueOf(undefined);
  const inExpr = cfg.rows.length ? ctx.named(ctx.input(0, true), cfg.inWidth, 'in') : '';
  for (const row of cfg.rows) {
    const mask = [...row.in].reverse().map((ch): 0 | 1 => (ch === 'x' ? 0 : 1));
    if (!mask.includes(1)) {
      last = valueOf(row);
      break;
    }
    const val = literal(lsb(row.in.replace(/x/g, '0')));
    const full = !mask.includes(0);
    const masked = full ? inExpr : verilog ? `(${inExpr} & ${literal(mask)})` : `(${inExpr} and ${literal(mask)})`;
    arms.push([verilog ? `(${masked} == ${val})` : `${masked} = ${val}`, valueOf(row)]);
  }
  if (verilog) ctx.assign(0, arms.reduceRight((acc, [cond, v]) => `${cond} ? ${wrap(v)} : ${wrap(acc)}`, last));
  else ctx.lines(`  ${ctx.output(0)} <= ${arms.map(([cond, v]) => `${v} when ${cond} else `).join('')}${last};`);
}

registerPart({
  id: PART_ID,
  category: 'gates',
  group: 'gates',
  width: 60,
  height: 60,
  inputs: [{ id: 'in', name: 'in', type: 'input', relX: 0, relY: 30, width: 2 }],
  outputs: [{ id: 'out', name: 'out', type: 'output', relX: 50, relY: 30, width: 2 }],
  // A new PLA is evolution's: 2 input bits, 2 output bits, an empty program
  create: (comp) => configurePla(comp, { rows: [] }),
  draw: drawPla,
  attributes: [
    {
      key: 'plaInWidth',
      kind: 'select',
      options: WIDTH_OPTIONS,
      get: (c) => getPlaConfig(c).inWidth,
      set: (c, v) => (getPlaConfig(c).inWidth === Number(v) ? null : { comp: configurePla(c, { inWidth: Number(v) }) }),
    },
    {
      key: 'plaOutWidth',
      kind: 'select',
      options: WIDTH_OPTIONS,
      get: (c) => getPlaConfig(c).outWidth,
      set: (c, v) => (getPlaConfig(c).outWidth === Number(v) ? null : { comp: configurePla(c, { outWidth: Number(v) }) }),
    },
    // The program as JSON rows, edited in the program window (the widths stay those of the part)
    {
      key: 'program',
      kind: 'editor',
      editor: PlaProgramRow,
      singleOnly: true,
      get: (c) => JSON.stringify(getPlaConfig(c).rows),
      set: (c, v) => {
        if (JSON.stringify(getPlaConfig(c).rows) === v) return null;
        const rows = JSON.parse(String(v)) as PlaRow[];
        return { comp: configurePla(c, { rows }), stateOnly: true };
      },
    },
  ],
  // Evolution's "Edit PLA Program…"
  dialog: { attribute: 'program', component: PlaProgramDialog },
  pure: true,
  simulate: simulatePla,
  hdl: plaHdl,
  // Its bits are only meaningful as a bus: the analyser cannot read its table
  boolean: { kind: 'bus' },
  analysis: {
    // The logic the HDL describes (evolution has no count): an inverter per input bit for its complement, per row an
    // AND of its defined bits (NAND + NOT, 2k + 2) and a 2:1 MUX per output bit choosing it over the rows below (14
    // each). A row of only x needs no AND and ends the chain in place of the 0 default; the rows after it are never
    // reached
    transistors: (c) => {
      const cfg = getPlaConfig(c);
      let total = cfg.rows.length ? 2 * cfg.inWidth : 0;
      for (const row of cfg.rows) {
        const k = [...row.in].filter((ch) => ch !== 'x').length;
        if (k === 0) break;
        total += 2 * k + 2 + 14 * cfg.outWidth;
      }
      return total;
    },
    groupName: (c) => {
      const cfg = getPlaConfig(c);
      return t('analysis.group', { inW: cfg.inWidth, outW: cfg.outWidth, rows: cfg.rows.length });
    },
  },
});
