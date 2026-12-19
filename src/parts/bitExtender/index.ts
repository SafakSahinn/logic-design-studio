// Bit extender (Wiring): widens or narrows a bus; the new high bits are 0, 1, the top input bit
// (sign) or a 1-bit extension input on top (Aşama 2 part, moved into the registry in Aşama 7e-4a). Facing east: the
// input on the left, the output on the right.
import { registerNamespace } from '../../i18n';
import { partNamespace, registerPart, type HdlBit } from '../registry';
import { compileSimulate } from '../shared/simKernel';
import { WIDTH_OPTIONS } from '../shared/widePin';
import { drawBitExtender } from './draw';
import { PART_ID } from './id';
import en from './locales/en.json';
import tr from './locales/tr.json';
import { configureBitExtender, simulateBitExtender, type ExtendType } from './model';

registerNamespace(partNamespace(PART_ID), { en, tr });

registerPart({
  id: PART_ID,
  category: 'combinational',
  group: 'wiring',
  width: 40,
  height: 40,
  // The extension input (type 'input' only; configureBitExtender drops it otherwise) on top
  inputs: [
    { id: 'in0', name: 'in', type: 'input', relX: 0, relY: 20, width: 8 },
    { id: 'in1', name: 'ext', type: 'input', relX: 20, relY: 0 },
  ],
  outputs: [{ id: 'out0', name: 'out', type: 'output', relX: 40, relY: 20, width: 16 }],
  // A new bit extender is type zero (the default), which has no extension input. A new part is not turned,
  // so its kept pins are already in place
  create: (comp) => configureBitExtender(comp, {}),
  draw: drawBitExtender,
  attributes: [
    {
      key: 'inWidth',
      kind: 'select',
      options: WIDTH_OPTIONS,
      get: (c) => c.inputs[0]?.width ?? 1,
      set: (c, v) => ((c.inputs[0]?.width ?? 1) === Number(v) ? null : { comp: configureBitExtender(c, { inWidth: Number(v) }) }),
    },
    {
      key: 'outWidth',
      kind: 'select',
      options: WIDTH_OPTIONS,
      get: (c) => c.outputs[0]?.width ?? 1,
      set: (c, v) => ((c.outputs[0]?.width ?? 1) === Number(v) ? null : { comp: configureBitExtender(c, { outWidth: Number(v) }) }),
    },
    {
      key: 'extendType',
      kind: 'buttons',
      options: [
        { value: 'zero', label: '0', titleKey: 'attributes.extendType.titles.zero' },
        { value: 'one', label: '1', titleKey: 'attributes.extendType.titles.one' },
        { value: 'sign', labelKey: 'attributes.extendType.options.sign', titleKey: 'attributes.extendType.titles.sign' },
        { value: 'input', labelKey: 'attributes.extendType.options.input', titleKey: 'attributes.extendType.titles.input' },
      ],
      get: (c) => c.state.extendType ?? 'zero',
      set: (c, v) => ((c.state.extendType ?? 'zero') === v ? null : { comp: configureBitExtender(c, { type: v as ExtendType }) }),
    },
  ],
  pure: true,
  simulate: simulateBitExtender,
  kernel: { compile: compileSimulate(simulateBitExtender) },
  // Lower bits pass, the rest are filled (0, 1, the top input bit or the extension input); a narrower output keeps
  // only the low bits
  hdl: (comp, ctx) => {
    if (!ctx.output(0)) return;
    const src = ctx.inputBits(0);
    const outW = comp.outputs[0].width ?? 1;
    const type = comp.state.extendType ?? 'zero';
    let fill: HdlBit = ctx.bit(type === 'one' ? ctx.one : ctx.zero);
    if (type === 'sign') fill = src[src.length - 1];
    if (type === 'input') fill = ctx.bit(ctx.input(1));
    ctx.assign(0, ctx.concat(Array.from({ length: outW }, (_, b) => (b < src.length ? src[b] : fill))));
  },
  // Its bits are no Boolean formula; it is wiring, adding no logic level to the critical path
  boolean: { kind: 'bus' },
  analysis: { noDelay: true },
});
