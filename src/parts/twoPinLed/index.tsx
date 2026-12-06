// Two-pin LED (evolution's Input/Output-Extra TwoPinLed): lights while the anode is 1 and the cathode 0; a bipolar LED
// also lights the other way round, in its reverse colour (Aşama 3 part, moved into the registry in Aşama 7e-9a).
// Evolution has no HDL for it: the export gives its lit state as output ports.
import i18n, { registerNamespace } from '../../i18n';
import type { CircuitComponentInstance } from '../../types/circuit';
import { partNamespace, registerPart, type PartAttribute, type PartAttrOption } from '../registry';
import { PART_ID } from './id';
import en from './locales/en.json';
import tr from './locales/tr.json';
import { TWO_PIN_LED_DEFAULTS, twoPinLedColor, twoPinLedState } from './model';

registerNamespace(partNamespace(PART_ID), { en, tr });

const t = (key: string, params: Record<string, unknown> = {}): string => i18n.t(`${partNamespace(PART_ID)}:${key}`, params);

const COLOR_CHOICES: PartAttrOption[] = [
  { value: '#f00000', labelKey: 'colors.red', swatch: '#f00000' },
  { value: '#00f000', labelKey: 'colors.green', swatch: '#00f000' },
  { value: '#0000ff', labelKey: 'colors.blue', swatch: '#0000ff' },
  { value: '#ffff00', labelKey: 'colors.yellow', swatch: '#ffff00' },
  { value: '#ff8000', labelKey: 'colors.orange', swatch: '#ff8000' },
  { value: '#ffffff', labelKey: 'colors.white', swatch: '#ffffff' },
];

type ColorKey = 'ioOnColor' | 'ledOffColor' | 'ledReverseColor';

/**
 * A colour row: `extra` choices first, then the common ones; a colour read from a .circ file that is not one of the
 * choices is kept and listed with its own value. The default colour is stored as no colour.
 */
function colorRow(key: ColorKey, dflt: string, extra: PartAttrOption[] = [], visible?: (c: CircuitComponentInstance) => boolean): PartAttribute {
  const list = [...extra, ...COLOR_CHOICES.filter((o) => !extra.some((e) => e.value === o.value))];
  return {
    key,
    kind: 'buttons',
    options: (c) => {
      const cur = c.state[key];
      return cur && !list.some((o) => o.value === cur) ? [...list, { value: cur, label: cur, swatch: cur }] : list;
    },
    get: (c) => c.state[key] ?? dflt,
    set: (c, v) => {
      const color = String(v).toLowerCase();
      if ((c.state[key] ?? dflt) === color) return null;
      return { comp: { ...c, state: { ...c.state, [key]: color === dflt ? undefined : color } }, stateOnly: true };
    },
    ...(visible ? { visible } : {}),
  };
}

registerPart({
  id: PART_ID,
  category: 'outputs',
  group: 'displays',
  // A 20 x 20 round body with the anode and the cathode on opposite sides (facing west in evolution = not turned
  // here: the anode on the left)
  width: 20,
  height: 20,
  inputs: [
    { id: 'anode', name: 'A', type: 'input', relX: 0, relY: 10 },
    { id: 'cathode', name: 'K', type: 'input', relX: 20, relY: 10 },
  ],
  outputs: [],
  // TwoPinLed.paintInstance (facing west, anode on the left): a round LED in its state's colour with the diode symbol
  // through it, the triangle pointing from the anode to the cathode
  draw(comp, { isSelected }) {
    const st = twoPinLedState(comp);
    const line = isSelected ? '#2563eb' : '#000000';
    return (
      <g>
        <title>{t(comp.state.ledBipolar ? 'body.titleBipolar' : 'body.title', { state: t(`body.state.${st}`) })}</title>
        <circle cx={10} cy={10} r={9} fill={twoPinLedColor(comp, st)} stroke={line} strokeWidth={2} />
        <g stroke={line} strokeWidth={1} fill={line}>
          <line x1={0} y1={10} x2={20} y2={10} />
          <polygon points="7,5 7,15 13,10" />
          <line x1={13} y1={6} x2={13} y2={14} />
        </g>
      </g>
    );
  },
  attributes: [
    colorRow('ioOnColor', TWO_PIN_LED_DEFAULTS.on),
    colorRow('ledOffColor', TWO_PIN_LED_DEFAULTS.off, [
      { value: TWO_PIN_LED_DEFAULTS.off, labelKey: 'colors.darkGray', swatch: TWO_PIN_LED_DEFAULTS.off },
      { value: '#000000', labelKey: 'colors.black', swatch: '#000000' },
    ]),
    {
      key: 'ledBipolar',
      kind: 'buttons',
      options: [
        { value: 'no', labelKey: 'attributes.ledBipolar.options.no' },
        { value: 'yes', labelKey: 'attributes.ledBipolar.options.yes' },
      ],
      get: (c) => (c.state.ledBipolar ? 'yes' : 'no'),
      set: (c, v) =>
        (c.state.ledBipolar ? 'yes' : 'no') === v ? null : { comp: { ...c, state: { ...c.state, ledBipolar: v === 'yes' ? true : undefined } }, stateOnly: true },
    },
    colorRow('ledReverseColor', TWO_PIN_LED_DEFAULTS.reverse, [], (c) => !!c.state.ledBipolar),
  ],
  hdlIo: {
    role: 'output',
    // 1 while the LED lights forward (anode 1, cathode 0); a bipolar LED also has a _rev output, 1 while it lights in
    // reverse. An open pin keeps the LED off, as in the simulator. The outputs are the LED's state, not one of its
    // pins, so a test vector cannot name them
    ports(comp, ctx) {
      const label = comp.label || comp.type;
      const [an, ka] = [comp.inputs[0]?.id, comp.inputs[1]?.id];
      const fwd = ctx.name(`out_${label}`, 'out_led');
      ctx.port(fwd, 'out', 1, { pins: [] });
      ctx.assign(fwd, ctx.and([ctx.read(an, ctx.zero), ctx.not(ctx.read(ka, ctx.one))]));
      if (comp.state.ledBipolar) {
        const rev = ctx.name(`out_${label}_rev`, 'out_led_rev');
        ctx.port(rev, 'out', 1, { group: 'rev', pins: [] });
        ctx.assign(rev, ctx.and([ctx.not(ctx.read(an, ctx.one)), ctx.read(ka, ctx.zero)]));
      }
    },
  },
  analysis: { role: 'output', noDelay: true },
  fpga: { kinds: ['led', 'ledArray', 'pin', 'portIo'] },
});
