// Slider (Input/Output-Extra): a knob dragged along a track gives a number of 1-8 bits
// (Aşama 5h-b part, moved into the registry in Aşama 7e-3c). The 280 x 40 box holds the 275 x 30 body 5 below
// its top and 5 short of the output side, so the output stays on the grid; the body turns with the
// part.
import type { CircuitComponentInstance } from '../../types/circuit';
import { registerNamespace } from '../../i18n';
import { numberToBits } from '../../types/logic';
import { partNamespace, registerPart, type SimContext } from '../registry';
import { radixAttribute } from '../shared/radix';
import { compileSimulate } from '../shared/simKernel';
import { switchColorAttribute } from '../shared/switchColor';
import { drawSlider } from './draw';
import { PART_ID } from './id';
import en from './locales/en.json';
import tr from './locales/tr.json';
import { SLIDER_MAX_BITS, configureSlider, getSliderConfig, sliderValue } from './model';
import { t } from './text';

registerNamespace(partNamespace(PART_ID), { en, tr });

/** Always a known value, the knob's */
function simulateSlider(comp: CircuitComponentInstance, ctx: SimContext): void {
  ctx.setBitsOut(0, numberToBits(sliderValue(comp), getSliderConfig(comp).width));
}

registerPart({
  id: PART_ID,
  category: 'inputs',
  group: 'wiring',
  width: 280,
  height: 40,
  inputs: [],
  outputs: [{ id: 'out', name: 'out', type: 'output', relX: 280, relY: 20 }],
  // A new slider: 8 bits, left to right, the knob at the start
  create: (comp) => configureSlider(comp, { width: SLIDER_MAX_BITS }),
  draw: drawSlider,
  attributes: [
    {
      key: 'sliderWidth',
      kind: 'select',
      options: Array.from({ length: SLIDER_MAX_BITS }, (_, i) => ({ value: i + 1, label: String(i + 1) })),
      get: (c) => getSliderConfig(c).width,
      set: (c, v) => (getSliderConfig(c).width === Number(v) ? null : { comp: configureSlider(c, { width: Number(v) }), stateOnly: true }),
    },
    // A new direction mirrors the knob, so the value stays
    {
      key: 'sliderRtl',
      kind: 'buttons',
      options: [
        { value: 'ltr', labelKey: 'attributes.sliderRtl.options.ltr' },
        { value: 'rtl', labelKey: 'attributes.sliderRtl.options.rtl' },
      ],
      get: (c) => (getSliderConfig(c).rtl ? 'rtl' : 'ltr'),
      set: (c, v) => ((getSliderConfig(c).rtl ? 'rtl' : 'ltr') === v ? null : { comp: configureSlider(c, { rtl: v === 'rtl' }), stateOnly: true }),
    },
    radixAttribute(),
    switchColorAttribute(),
  ],
  simulate: simulateSlider,
  // On the compiled kernel through the same simulate: a moved knob is a new part object, which recompiles the circuit
  kernel: { compile: compileSimulate(simulateSlider) },
  // Dragging the knob works the part: a double-click does not open the rename box
  clickControl: true,
  hdlIo: {
    role: 'input',
    // The knob's value from outside, as wide as the slider (on a board, switches). An IC
    // has no pins of its own for it: there it is a constant at the knob's current value
    ports(comp, ctx) {
      const out = comp.outputs[0];
      const outW = out?.width ?? 1;
      if (ctx.inIc) {
        const v = sliderValue(comp);
        if (out && !ctx.driven(out.id)) ctx.constant(out.id, v, outW);
        ctx.warn(t('hdl.inIc', { name: comp.label || t('hdl.defaultName'), value: v }));
        return;
      }
      const pn = ctx.name(`in_${comp.label || comp.type}`, 'in_sld');
      ctx.port(pn, 'in', outW, { pins: comp.outputs.slice(0, 1).map((p) => p.id) });
      if (out) ctx.drive(out.id, pn);
    },
  },
  analysis: { role: 'input', noDelay: true },
  // Not an input variable: a 1-bit slider is named in the formulas, a wider one has none; never an observable output
  boolean: {
    kind: 'source',
    source: (comp) => ((comp.outputs[0]?.width ?? 1) > 1 ? null : comp.label || comp.type),
  },
  test: { unsupportedInput: () => t('test.unsupported') },
  fpga: { kinds: ['dipSwitch', 'button', 'pin', 'portIo'] },
});
