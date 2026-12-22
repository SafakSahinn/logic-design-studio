// LED: lights while its input is 1, in one of four colours; wider than 1 bit it shows its bits like an output pin
// Pin (Aşama 0 part, moved into the registry in Aşama 7e-9a).
import { registerNamespace } from '../../i18n';
import type { SignalValue } from '../../types/logic';
import { hdlTypeName, partNamespace, registerPart } from '../registry';
import { WIDTH_OPTIONS } from '../shared/widePin';
import { drawLed } from './draw';
import { PART_ID } from './id';
import en from './locales/en.json';
import tr from './locales/tr.json';
import { LED_HEIGHT, LED_WIDTH, ledSize, ledWidth, ledWithWidth } from './model';

registerNamespace(partNamespace(PART_ID), { en, tr });

type LedColor = 'green' | 'red' | 'blue' | 'yellow';

registerPart({
  id: PART_ID,
  category: 'outputs',
  group: 'displays',
  width: LED_WIDTH,
  height: LED_HEIGHT,
  inputs: [{ id: 'in', name: 'D', type: 'input', relX: 0, relY: 30 }],
  outputs: [],
  widePin: 'input',
  withWidth: ledWithWidth,
  // A wide LED's pin sits on the middle of its left side
  widePinBody: true,
  draw: drawLed,
  size: ledSize,
  attributes: [
    {
      key: 'width',
      kind: 'select',
      options: WIDTH_OPTIONS,
      get: ledWidth,
      set: (c, v) => (ledWidth(c) === Number(v) ? null : { comp: ledWithWidth(c, Number(v)) }),
    },
    {
      key: 'ledColor',
      kind: 'buttons',
      options: [
        { value: 'green', labelKey: 'attributes.ledColor.options.green', swatch: '#10b981' },
        { value: 'red', labelKey: 'attributes.ledColor.options.red', swatch: '#f43f5e' },
        { value: 'blue', labelKey: 'attributes.ledColor.options.blue', swatch: '#3b82f6' },
        { value: 'yellow', labelKey: 'attributes.ledColor.options.yellow', swatch: '#fbbf24' },
      ],
      get: (c) => c.state.ledColor || 'green',
      set: (c, v) =>
        (c.state.ledColor || 'green') === v ? null : { comp: { ...c, state: { ...c.state, ledColor: v as LedColor } }, stateOnly: true },
    },
  ],
  // An output port of an IC made from its circuit
  icOutput: true,
  hdlIo: {
    role: 'output',
    // One output port as wide as the LED's input
    ports(comp, ctx) {
      const pin = comp.inputs[0];
      if (!pin) return;
      const pn = ctx.name(`out_${comp.label || hdlTypeName(comp)}`, 'out_sig');
      const width = pin.width ?? 1;
      ctx.port(pn, 'out', width, { pins: [pin.id] });
      ctx.assign(pn, width > 1 ? ctx.readBits(pin.id, width) : ctx.read(pin.id));
    },
  },
  analysis: { role: 'output', noDelay: true },
  // An observable output: the formula of what drives it
  boolean: { kind: 'sink', sinkName: 'LED' },
  // One output row (a bus row when the LED is wide)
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
