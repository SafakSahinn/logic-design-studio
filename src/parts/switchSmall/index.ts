// Small switch (input pin): the 1-bit switch in a compact body. It drives 0 / 1, and as a three-state pin also Z,
// with the switch's click, kernel hook, IC port, HDL port, formula, chronogram and test behaviour.
import { registerNamespace } from '../../i18n';
import { partNamespace, registerPart } from '../registry';
import { icInputBit } from '../shared/icInput';
import { PART_ID as SWITCH_ID } from '../switch/id';
import { floatingSwitchState, pokeSwitchBit, switchBits, switchStateFor } from '../switch/model';
import { drawSwitchSmall } from './draw';
import { PART_ID } from './id';
import en from './locales/en.json';
import tr from './locales/tr.json';
import { SMALL_SWITCH_HEIGHT, SMALL_SWITCH_PIN_Y, SMALL_SWITCH_WIDTH } from './model';

registerNamespace(partNamespace(PART_ID), { en, tr });

registerPart({
  id: PART_ID,
  category: 'inputs',
  group: 'wiring',
  width: SMALL_SWITCH_WIDTH,
  height: SMALL_SWITCH_HEIGHT,
  inputs: [],
  outputs: [{ id: 'out', name: 'Q', type: 'output', relX: SMALL_SWITCH_WIDTH, relY: SMALL_SWITCH_PIN_Y }],
  draw: drawSwitchSmall,
  attributes: [
    // Input pin behaviour ('tristate'), as the switch's: a three-state switch starts floating and a click cycles
    // 0 → 1 → Z; turned off, a floating bit becomes 0
    {
      key: 'pinTristate',
      kind: 'buttons',
      options: [
        { value: 'simple', labelKey: 'attributes.pinTristate.options.simple', titleKey: 'attributes.pinTristate.options.simpleTitle' },
        { value: 'tristate', labelKey: 'attributes.pinTristate.options.tristate', titleKey: 'attributes.pinTristate.options.tristateTitle' },
      ],
      get: (c) => (c.state.pinTristate ? 'tristate' : 'simple'),
      set(c, v) {
        const on = v === 'tristate';
        if (!!c.state.pinTristate === on) return null;
        const patch = on ? { pinTristate: true, ...floatingSwitchState(1) } : { pinTristate: undefined, ...switchStateFor(switchBits(c).map((b) => (b === 1 ? 1 : 0))) };
        return { comp: { ...c, state: { ...c.state, ...patch } }, stateOnly: true };
      },
    },
  ],
  // Driven in the source phase: its level (a floating bit or an IC port's value in portValue)
  // The compiled kernel drives it with drive() once after each full start or new outside bits, like the switch
  kernel: { source: true, steady: true },
  drive(comp, ctx) {
    ctx.setOut(0, comp.state.portValue ?? (comp.state.on ? 1 : 0));
  },
  // 0 → 1 → 0, or 0 → 1 → Z → 0 on a three-state pin
  poke: (comp) => pokeSwitchBit(comp, 0),
  clickControl: true,
  // A three-state input pin starts floating again on a reset
  resetState(comp) {
    if (!comp.state.pinTristate) return;
    delete comp.state.portValue;
    Object.assign(comp.state, floatingSwitchState(1));
  },
  icInput: icInputBit,
  hdlIo: {
    role: 'input',
    boundInIc: true,
    // A 1-bit input port; inside an IC an unbound switch is a constant at its current position
    ports(comp, ctx) {
      const out = comp.outputs[0];
      if (ctx.inIc) {
        if (out && !ctx.driven(out.id)) ctx.constant(out.id, comp.state.on ? 1 : 0, 1);
        return;
      }
      // Unlabelled it is named as the switch is (in_switch)
      const pn = ctx.name(`in_${comp.label || SWITCH_ID}`, 'in_sig');
      ctx.port(pn, 'in', 1, { pins: comp.outputs.slice(0, 1).map((p) => p.id) });
      if (out) ctx.drive(out.id, pn);
    },
    // A three-state input pin can leave its net floating
    canFloat: (comp) => !!comp.state.pinTristate,
  },
  analysis: { role: 'input', noDelay: true },
  // A variable of the formulas
  boolean: {
    kind: 'source',
    source: (_comp, name) => name || 'SW',
    variable: {
      value: (comp) => (comp.state.on ? 1 : 0),
      set: (comp, value) => ({ ...comp, state: { ...comp.state, on: value % 2 === 1, portValue: undefined } }),
    },
  },
  chrono: {
    rows: (comp, name) => [{ key: comp.id, name: `${name} (SW)`, kind: 'input', width: 1, value: switchBits(comp)[0] }],
  },
  test: {
    // The test row's bit as it is: 0 / 1 as the position, otherwise the bit itself (floating, unknown)
    drive(comp, bits) {
      const b = bits[0];
      if (b === 0 || b === 1) {
        delete comp.state.portValue;
        comp.state.on = b === 1;
      } else comp.state.portValue = b;
      return null;
    },
    // A three-state pin floats from power-up
    held: (comp, width) => (comp.state.pinTristate ? Array<'Z'>(width).fill('Z') : undefined),
  },
  fpga: { kinds: ['dipSwitch', 'button', 'pin', 'portIo'] },
});
