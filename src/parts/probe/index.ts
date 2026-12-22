// Logic probe (also an output Pin of an imported circuit): shows the value on its net, one bit or a bus
// in the chosen base (Aşama 0 part, moved into the registry in Aşama 7e-3c). Its pin takes the width of its net.
import { registerNamespace } from '../../i18n';
import type { SignalValue } from '../../types/logic';
import { hdlTypeName, partNamespace, registerPart } from '../registry';
import { radixAttribute } from '../shared/radix';
import { drawProbe } from './draw';
import { PART_ID } from './id';
import en from './locales/en.json';
import tr from './locales/tr.json';

registerNamespace(partNamespace(PART_ID), { en, tr });

registerPart({
  id: PART_ID,
  category: 'outputs',
  group: 'wiring',
  width: 50,
  height: 40,
  inputs: [{ id: 'in', name: 'IN', type: 'input', relX: 0, relY: 30 }],
  outputs: [],
  draw: drawProbe,
  attributes: [radixAttribute()],
  net: { widthFollower: true },
  // An output port of an IC made from its circuit
  icOutput: true,
  hdlIo: {
    role: 'output',
    // One output port as wide as its net (or as its own pin, when that is wide)
    ports(comp, ctx) {
      const pin = comp.inputs[0];
      if (!pin) return;
      const pn = ctx.name(`out_${comp.label || hdlTypeName(comp)}`, 'out_sig');
      const width = (pin.width ?? 1) > 1 ? pin.width! : Math.max(1, ctx.netWidth(pin.id));
      ctx.port(pn, 'out', width, { pins: [pin.id] });
      ctx.assign(pn, width > 1 ? ctx.readBits(pin.id, width) : ctx.read(pin.id));
    },
  },
  analysis: { role: 'output', noDelay: true },
  // An observable output: the formula of what drives it
  boolean: { kind: 'sink', sinkName: 'Prob' },
  // One output row (a bus row when its net is wide)
  chrono: {
    rows(comp, name) {
      const p = comp.inputs[0];
      const w = p?.width ?? 1;
      const value: SignalValue | SignalValue[] = w > 1 ? (p?.bits ? [...p.bits] : Array<SignalValue>(w).fill('X')) : p?.value ?? 0;
      return [{ key: comp.id, name: `${name}${w > 1 ? `[${w}]` : ''} (OUT)`, kind: 'output', width: w, value }];
    },
  },
  fpga: { kinds: ['led', 'ledArray', 'pin', 'portIo'] },
});
