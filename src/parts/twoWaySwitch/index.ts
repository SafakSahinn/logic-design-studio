// Two-way (changeover) switch (Input/Output-Extra): a click moves the lever to the other
// side. In 1in2out mode the input goes to the output on the lever's side, the other output floats; in 2in1out mode the
// output takes the input on the lever's side (Aşama 5h part, moved into the registry in Aşama 7e-3d). The body
// is 40 x 30 with the ports 10 apart; the box here is 40 high (the body 5 below its top), so the ports stay on the grid
// whatever the facing.
import type { CircuitComponentInstance } from '../../types/circuit';
import { registerNamespace } from '../../i18n';
import { partNamespace, registerPart } from '../registry';
import {
  configureExtraSwitch,
  extraSwitchHdl,
  extraSwitchHeld,
  extraSwitchWidthAttribute,
  getExtraSwitchConfig,
  simulateExtraSwitch,
  twoWayPairSwapped,
  type TwoWayMode,
} from '../shared/extraSwitch';
import { compileSimulate } from '../shared/simKernel';
import { switchColorAttribute } from '../shared/switchColor';
import { drawTwoWaySwitch } from './draw';
import { PART_ID } from './id';
import en from './locales/en.json';
import tr from './locales/tr.json';
import { t } from './text';
import { EDGE_ALL_LEVEL } from '../shared/edgeRoles';

registerNamespace(partNamespace(PART_ID), { en, tr });

/**
 * The common end in the middle of one side (left for 1in2out, right for 2in1out), the pair on the other side. As in
 * the first of the pair is always the upper one on screen (the left one facing north / south), so turned by
 * 90 or 180 degrees the pair swaps places in the unrotated body
 */
function twoWayPinPoints(comp: CircuitComponentInstance) {
  const pairY = (i: number) => (twoWayPairSwapped(comp) ? 30 - 20 * i : 10 + 20 * i);
  const oneIn = comp.inputs.length === 1;
  return {
    inputs: comp.inputs.map((_, i) => (oneIn ? { x: 0, y: 20 } : { x: 0, y: pairY(i) })),
    outputs: comp.outputs.map((_, i) => (oneIn ? { x: 40, y: pairY(i) } : { x: 40, y: 20 })),
  };
}

registerPart({
  id: PART_ID,
  category: 'inputs',
  group: 'wiring',
  width: 40,
  height: 40,
  inputs: [{ id: 'in', name: 'in', type: 'input', relX: 0, relY: 20 }],
  outputs: [
    { id: 'out0', name: 'out0', type: 'output', relX: 40, relY: 10 },
    { id: 'out1', name: 'out1', type: 'output', relX: 40, relY: 30 },
  ],
  // A new two-way switch is the default: one input to two outputs, on the first side. Its new pins are put
  // in place here (a new part is not turned)
  create: (comp) => {
    const made = configureExtraSwitch(comp, { width: 1, mode: '1in2out' });
    const at = twoWayPinPoints(made);
    const place = (list: typeof made.inputs, pts: { x: number; y: number }[]) =>
      list.map((pin, i) => ({ ...pin, x: made.x + Math.round(pts[i].x / 10) * 10, y: made.y + Math.round(pts[i].y / 10) * 10 }));
    return { ...made, inputs: place(made.inputs, at.inputs), outputs: place(made.outputs, at.outputs) };
  },
  pinPoints: twoWayPinPoints,
  draw: drawTwoWaySwitch,
  attributes: [
    // The ends swap sides (the body stays); wires on the old ends are left open
    {
      key: 'twoWayMode',
      kind: 'buttons',
      options: [
        { value: '1in2out', labelKey: 'attributes.twoWayMode.options.1in2out' },
        { value: '2in1out', labelKey: 'attributes.twoWayMode.options.2in1out' },
      ],
      get: (c) => getExtraSwitchConfig(c).mode,
      set: (c, v) => (getExtraSwitchConfig(c).mode === v ? null : { comp: configureExtraSwitch(c, { mode: v as TwoWayMode }) }),
    },
    extraSwitchWidthAttribute(),
    switchColorAttribute(),
  ],
  edge: EDGE_ALL_LEVEL,
  simulate: simulateExtraSwitch,
  // On the compiled kernel through the same simulate: a moved lever is a new part object, which recompiles the circuit
  kernel: { compile: compileSimulate(simulateExtraSwitch) },
  // A click moves the lever: a double-click does not open the rename box
  clickControl: true,
  hdl: (comp, ctx) =>
    extraSwitchHdl(comp, ctx, {
      lever: (lever) => t('hdl.lever', { lever }),
      inIc: (closed) => t('hdl.inIc', { position: t(closed ? 'hdl.second' : 'hdl.first') }),
    }),
  // The side away from the lever floats; its bits are no Boolean formula
  hdlIo: { canFloat: () => true },
  boolean: { kind: 'bus' },
  analysis: { role: 'input', noDelay: true },
  test: { held: extraSwitchHeld },
  // The lever's HDL port goes on a board switch
  fpga: { kinds: ['dipSwitch', 'button', 'pin', 'portIo'] },
});
