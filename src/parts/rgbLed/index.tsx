// RGB LED (evolution's RgbLed): red, green and blue inputs, each lighting its colour on a 1 (common cathode) or on a 0
// (common anode); drawn twice Logisim's size, rotation 0 is evolution's default facing west (Aşama 5a part, moved into
// the registry in Aşama 7e-9a).
import { registerNamespace } from '../../i18n';
import type { CircuitComponentInstance } from '../../types/circuit';
import { partNamespace, registerPart } from '../registry';
import { PART_ID } from './id';
import en from './locales/en.json';
import tr from './locales/tr.json';
import { rgbLedBits } from './model';

registerNamespace(partNamespace(PART_ID), { en, tr });

// Facing west: red on the left, green on top, blue at the bottom
const PIN_POINTS: Record<string, { x: number; y: number }> = { r: { x: 0, y: 20 }, g: { x: 20, y: 0 }, b: { x: 20, y: 40 } };

/** The pin's key: its id without the part's id */
const pinKeyOf = (comp: CircuitComponentInstance, id: string): string => (id.startsWith(`${comp.id}_`) ? id.slice(comp.id.length + 1) : id);

registerPart({
  id: PART_ID,
  category: 'outputs',
  group: 'displays',
  width: 40,
  height: 40,
  inputs: [
    { id: 'r', name: 'R', type: 'input', relX: 0, relY: 20 },
    { id: 'g', name: 'G', type: 'input', relX: 20, relY: 0 },
    { id: 'b', name: 'B', type: 'input', relX: 20, relY: 40 },
  ],
  outputs: [],
  // Each pin by its key (a pin of an older file keeps its place whatever its order)
  pinPoints: (comp) => ({ inputs: comp.inputs.map((p) => PIN_POINTS[pinKeyOf(comp, p.id)] ?? { x: 0, y: 0 }), outputs: [] }),
  // RgbLed.paintInstance: the colour of the lit inputs (black when none), outlined circle
  draw(comp, { cadTheme, isSelected }) {
    const bits = rgbLedBits(comp);
    const fill = `rgb(${bits & 1 ? 255 : 0}, ${bits & 2 ? 255 : 0}, ${bits & 4 ? 255 : 0})`;
    const stroke = cadTheme === 'dark' ? '#94a3b8' : '#1e293b';
    return (
      <g>
        <circle cx={20} cy={20} r={18} fill={fill} stroke={isSelected ? '#3b82f6' : stroke} strokeWidth={isSelected ? 3 : 2.5} filter={bits ? `drop-shadow(0 0 5px ${fill})` : undefined} />
        <title>{`R=${bits & 1 ? 1 : 0} G=${bits & 2 ? 1 : 0} B=${bits & 4 ? 1 : 0}`}</title>
      </g>
    );
  },
  attributes: [
    {
      key: 'ioActive',
      kind: 'buttons',
      options: [
        { value: 'high', labelKey: 'attributes.ioActive.options.high' },
        { value: 'low', labelKey: 'attributes.ioActive.options.low' },
      ],
      get: (c) => (c.state.ioActiveLow ? 'low' : 'high'),
      set: (c, v) => ((c.state.ioActiveLow ? 'low' : 'high') === v ? null : { comp: { ...c, state: { ...c.state, ioActiveLow: v === 'low' } }, stateOnly: true }),
    },
  ],
  hdlIo: {
    role: 'output',
    // One port per colour input (the input level: lit on 1, active low is the board pin's)
    ports(comp, ctx) {
      const label = comp.label || comp.type;
      for (const p of comp.inputs) {
        const k = pinKeyOf(comp, p.id);
        const pn = ctx.name(`out_${label}_${k}`, 'out_sig');
        const width = p.width ?? 1;
        ctx.port(pn, 'out', width, { group: k, pins: [p.id] });
        ctx.assign(pn, width > 1 ? ctx.readBits(p.id, width) : ctx.read(p.id));
      }
    },
  },
  analysis: { role: 'output', noDelay: true },
});
