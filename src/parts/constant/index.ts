// Constant: drives a fixed value of 1-32 bits (Aşama 0 part, moved into the registry in Aşama 7e-2).
import { registerNamespace } from '../../i18n';
import { numberToBits } from '../../types/logic';
import { partNamespace, registerPart } from '../registry';
import { widePinWidthAttribute } from '../shared/widePin';
import { drawConstant } from './draw';
import { PART_ID } from './id';
import en from './locales/en.json';
import tr from './locales/tr.json';
import { constantSize, constantValue, constantWidth } from './model';

registerNamespace(partNamespace(PART_ID), { en, tr });

registerPart({
  id: PART_ID,
  category: 'inputs',
  group: 'wiring',
  width: 30,
  height: 20,
  inputs: [],
  outputs: [{ id: 'out', name: 'K', type: 'output', relX: 30, relY: 10 }],
  widePin: 'output',
  // A new constant drives 1
  create(comp) {
    comp.state.constValue = 1;
    return comp;
  },
  draw: drawConstant,
  size: constantSize,
  // The output on the middle of the right side, whatever the width
  pinPoints(comp) {
    const size = constantSize(comp);
    return { inputs: [], outputs: [{ x: size.width, y: Math.round(size.height / 2 / 10) * 10 }] };
  },
  attributes: [
    widePinWidthAttribute('output'),
    {
      key: 'constValue',
      kind: 'hex',
      get: constantValue,
      // Upper bits that do not fit the width are dropped
      set(c, v) {
        const n = Number(v) % 2 ** constantWidth(c);
        return n === constantValue(c) ? null : { comp: { ...c, state: { ...c.state, constValue: n } }, stateOnly: true };
      },
    },
  ],
  // Driven in the source phase of every step, like a switch
  // The compiled kernel drives it with drive() once after each full start (its value never changes while it runs)
  kernel: { source: true, steady: true },
  drive(comp, ctx) {
    const w = constantWidth(comp);
    if (w === 1) ctx.setOut(0, constantValue(comp) % 2 === 1 ? 1 : 0);
    else ctx.setBitsOut(0, numberToBits(constantValue(comp), w));
  },
  // In the HDL the value itself, no port
  hdlIo: {
    role: 'input',
    ports(comp, ctx) {
      const out = comp.outputs[0];
      if (out) ctx.constant(out.id, constantValue(comp), out.width ?? 1);
    },
  },
  // Counted with the circuit's inputs, no logic level, no transistors
  analysis: { role: 'input', noDelay: true },
  // A 1-bit constant is its level in the formulas; a wide one has no formula
  boolean: { kind: 'source', source: (comp) => (constantWidth(comp) > 1 ? null : String(constantValue(comp) % 2)) },
});
