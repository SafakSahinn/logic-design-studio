// Digital oscilloscope: draws its inputs' levels in a new column at every change of the clock's level (Aşama 5h-e
// part, moved into the registry in Aşama 7e-9d). Settings, layout and run state: model.ts; body: draw.tsx.
import { registerNamespace } from '../../i18n';
import type { CircuitComponentInstance } from '../../types/circuit';
import { partNamespace, registerPart, type PartAttrOption, type SimContext } from '../registry';
import { compileSimulate } from '../shared/simKernel';
import { displayPorts } from '../shared/ioDisplayPart';
import { drawOscilloscope } from './draw';
import { PART_ID } from './id';
import en from './locales/en.json';
import tr from './locales/tr.json';
import {
  configureOscPins,
  getOscConfig,
  OSC_DEFAULT_COLOR,
  OSC_DEFAULT_HEIGHT,
  OSC_DEFAULT_PINS,
  OSC_DEFAULT_WIDTH,
  OSC_MAX_INPUTS,
  OSC_MAX_STATES,
  OSC_MIN_INPUTS,
  OSC_MIN_STATES,
  oscPinKey,
  oscPinPoints,
  oscRunOf,
  oscSize,
  oscStep,
  oscStoreRun,
  reconfigureOsc,
  type OscFrontLines,
  type OscLevel,
} from './model';
import { edgeByKey, family } from '../shared/edgeRoles';

registerNamespace(partNamespace(PART_ID), { en, tr });

// DigitalOscilloscope.propagate (oscStep). A pin wired to nothing reads as NIL ('N'), which is neither x nor a level: an
// open clock still runs (but never changes), open enable / clear do not stop or clear it, an open input draws nothing
function simulateOsc(comp: CircuitComponentInstance, { isConnected, readBits }: SimContext): void {
  const cfg = getOscConfig(comp);
  const levels = comp.inputs.map((p, i) => (!isConnected(p.id) ? 'N' : readBits(i, 1)[0]) as OscLevel);
  const before = oscRunOf(comp);
  const r = oscStep(before, 2 * cfg.states, levels);
  if (r.used !== before.used || r.last !== before.last || r.moveBack !== before.moveBack || r.clockNo !== before.clockNo || r.rows.some((row, i) => row !== before.rows[i])) {
    oscStoreRun(comp.state, r, cfg.states);
  }
}

const numberOptions = (from: number, to: number): PartAttrOption[] =>
  Array.from({ length: to - from + 1 }, (_, i) => ({ value: from + i, label: String(from + i) }));

const COLORS: [string, string][] = [
  [OSC_DEFAULT_COLOR, 'turquoise'],
  ['#f0c000', 'yellow'],
  ['#40c040', 'green'],
  ['#8080ff', 'blue'],
  ['#c0c0c0', 'grey'],
];

/** A state-only edit: the pins stay where they are */
const withState = (c: Parameters<typeof getOscConfig>[0], patch: Partial<Parameters<typeof getOscConfig>[0]['state']>) => ({
  comp: { ...c, state: { ...c.state, ...patch } },
  stateOnly: true,
});

registerPart({
  id: PART_ID,
  category: 'outputs',
  group: 'displays',
  width: OSC_DEFAULT_WIDTH,
  height: OSC_DEFAULT_HEIGHT,
  inputs: OSC_DEFAULT_PINS,
  outputs: [],
  // A new oscilloscope is the reference's: 3 inputs, 10 cycles, the clock trace shown, the label above the body
  create: (comp) => configureOscPins({ ...comp, state: { ...comp.state, labelPos: 'top' } }, {}),
  size: oscSize,
  pinPoints: oscPinPoints,
  edge: edgeByKey({ clk: 'clock', en: 'level', clr: 'async' }, (k) => (family(k, 'in') ? 'level' : undefined)),
  // DigitalOscilloscope.propagate (oscStep). A pin wired to nothing reads as NIL ('N'), which is neither x nor a
  // level: an open clock still runs (but never changes), open enable / clear do not stop or clear it, an open input
  // draws nothing
  simulate: simulateOsc,
  // The same simulate on the compiled kernel (its run state in the kernel's copy of the part)
  kernel: { compile: compileSimulate(simulateOsc, true) },
  draw: drawOscilloscope,
  attributes: [
    {
      key: 'oscInputs',
      kind: 'select',
      options: numberOptions(OSC_MIN_INPUTS, OSC_MAX_INPUTS),
      get: (c) => getOscConfig(c).inputs,
      set: (c, v) => (getOscConfig(c).inputs === Number(v) ? null : reconfigureOsc(c, { inputs: Number(v) })),
    },
    {
      key: 'oscStates',
      kind: 'select',
      options: numberOptions(OSC_MIN_STATES, OSC_MAX_STATES),
      get: (c) => getOscConfig(c).states,
      set: (c, v) => (getOscConfig(c).states === Number(v) ? null : reconfigureOsc(c, { states: Number(v) })),
    },
    {
      key: 'oscFrontLines',
      kind: 'buttons',
      options: (['no', 'rising', 'falling', 'both'] as const).map((v) => ({ value: v, labelKey: `attributes.oscFrontLines.options.${v}` })),
      get: (c) => getOscConfig(c).frontLines,
      set: (c, v) => (getOscConfig(c).frontLines === v ? null : withState(c, { oscFrontLines: v === 'rising' ? undefined : (v as OscFrontLines) })),
    },
    {
      key: 'oscShowClock',
      kind: 'buttons',
      options: [
        { value: 'yes', labelKey: 'attributes.oscShowClock.options.yes' },
        { value: 'no', labelKey: 'attributes.oscShowClock.options.no' },
      ],
      get: (c) => (getOscConfig(c).showClock ? 'yes' : 'no'),
      set: (c, v) => ((getOscConfig(c).showClock ? 'yes' : 'no') === v ? null : reconfigureOsc(c, { showClock: v === 'yes' })),
    },
    {
      // A colour from a .circ file is kept and listed
      key: 'oscColor',
      kind: 'buttons',
      options: (c) => {
        const list: PartAttrOption[] = COLORS.map(([value, name]) => ({ value, labelKey: `attributes.oscColor.options.${name}`, swatch: value }));
        const cur = c.state.oscColor;
        return cur && !list.some((o) => o.value === cur) ? [...list, { value: cur, label: cur, swatch: cur }] : list;
      },
      get: (c) => getOscConfig(c).color,
      set: (c, v) => {
        const color = String(v).toLowerCase();
        return getOscConfig(c).color === color ? null : withState(c, { oscColor: color === OSC_DEFAULT_COLOR ? undefined : color });
      },
    },
  ],
  hdlIo: {
    role: 'output',
    // One port per input (clock, inputs, enable, clear) for a logic analyzer: an FPGA's built-in one or an outside
    // one (the reference has no HDL for it)
    ports: (comp, ctx) =>
      displayPorts(
        comp,
        ctx,
        'out',
        comp.inputs.map((p) => ({ suffix: oscPinKey(comp, p), pins: [p] })),
      ),
  },
  analysis: { role: 'output', noDelay: true },
  fpga: { noResource: true },
});
