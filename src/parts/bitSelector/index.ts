// Bit selector (Plexers): puts group `select` of the data on the output (Aşama 3 part, moved
// into the registry in Aşama 7e-6b). A 40 x 40 trapezoid facing east: data on the left, the group on the right, the
// select below.
import { registerNamespace } from '../../i18n';
import type { CircuitComponentInstance } from '../../types/circuit';
import { bitsToNumber, type SignalValue } from '../../types/logic';
import { partNamespace, registerPart, type HdlContext, type SimContext } from '../registry';
import { compileSimulate } from '../shared/simKernel';
import { WIDTH_OPTIONS } from '../shared/widePin';
import { drawBitSelector } from './draw';
import { PART_ID } from './id';
import en from './locales/en.json';
import tr from './locales/tr.json';
import { configureBitSelector } from './model';

registerNamespace(partNamespace(PART_ID), { en, tr });

// Verilog index / part-select bases are parenthesised unless they are a plain name or literal (the HDL generator's wrap())
const wrap = (e: string) => (/^[A-Za-z0-9_'\\[\]().]+$/.test(e) && !/\s/.test(e) ? e : `(${e})`);

/** Group k of the data (bits k*g .. k*g+g-1); bits past the data read 0, as in the simulator */
function bitSelectorHdl(comp: CircuitComponentInstance, ctx: HdlContext): void {
  if (!ctx.output(0)) return;
  const verilog = ctx.lang === 'verilog';
  const data = ctx.inputBits(0);
  const selW = comp.inputs[1]?.width ?? 1;
  const sel = ctx.concat(ctx.inputBits(1));
  const g = comp.outputs[0].width ?? 1;
  const n = (1 << selW) * g;
  const ext = ctx.signal('ext', n);
  const extended = ctx.concat(Array.from({ length: n }, (_, b) => (b < data.length ? data[b] : ctx.bit(ctx.zero))));
  ctx.lines(verilog ? `  assign ${ext} = ${extended};` : `  ${ext} <= ${extended};`);
  if (verilog) {
    ctx.assign(0, g === 1 ? `${ext}[${sel}]` : `${ext}[${wrap(sel)} * ${g} +: ${g}]`);
    return;
  }
  const s = ctx.named(sel, selW, 'sel');
  const slice = (k: number) => (g === 1 ? `${ext}(${k})` : `${ext}(${k * g + g - 1} downto ${k * g})`);
  const choice = (k: number) => (selW === 1 ? `'${k}'` : `"${k.toString(2).padStart(selW, '0')}"`);
  ctx.lines(
    `  with ${s} select ${ctx.output(0)} <=`,
    ...Array.from({ length: 1 << selW }, (_, k) => `    ${slice(k)} when ${choice(k)},`),
    `    ${g === 1 ? "'X'" : "(others => 'X')"} when others;`
  );
}

registerPart({
  id: PART_ID,
  category: 'combinational',
  group: 'plexers',
  width: 40,
  height: 40,
  inputs: [
    { id: 'in0', name: 'D', type: 'input', relX: 0, relY: 20, width: 8 },
    { id: 'in1', name: 'S', type: 'input', relX: 30, relY: 40, width: 3 },
  ],
  outputs: [{ id: 'out0', name: 'Q', type: 'output', relX: 40, relY: 20 }],
  attributes: [
    {
      key: 'dataWidth',
      kind: 'select',
      options: WIDTH_OPTIONS,
      get: (c) => c.inputs[0]?.width ?? 1,
      set: (c, v) => ((c.inputs[0]?.width ?? 1) === Number(v) ? null : { comp: configureBitSelector(c, { dataWidth: Number(v) }) }),
    },
    {
      key: 'groupWidth',
      kind: 'select',
      options: WIDTH_OPTIONS,
      get: (c) => c.outputs[0]?.width ?? 1,
      set: (c, v) => ((c.outputs[0]?.width ?? 1) === Number(v) ? null : { comp: configureBitSelector(c, { groupWidth: Number(v) }) }),
    },
    { key: 'selectWidth', kind: 'info', get: (c) => c.inputs[1]?.width ?? 1 },
  ],
  // Plexer delay
  delay: () => 3,
  pure: true,
  simulate: simulateBitSelector,
  kernel: { compile: compileSimulate(simulateBitSelector) },
  hdl: bitSelectorHdl,
  // Its bits are only meaningful as a bus: its outputs are not single-bit formulas
  boolean: { kind: 'bus' },
  draw: drawBitSelector,
});

/** Group `select` of the data (bits past the data end are 0); a select with any x/E bit gives all x */
function simulateBitSelector(comp: CircuitComponentInstance, ctx: SimContext): void {
  const dW = comp.inputs[0]?.width ?? 1;
  const gW = comp.outputs[0]?.width ?? 1;
  const data = ctx.readBits(0, dW);
  const sel = bitsToNumber(ctx.readBits(1, comp.inputs[1]?.width ?? 1));
  ctx.setBitsOut(
    0,
    Array.from({ length: gW }, (_, i): SignalValue => {
      if (sel === undefined) return 'X';
      const b = sel * gW + i;
      return b < dW ? data[b] : 0;
    })
  );
}
