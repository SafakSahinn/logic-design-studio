// Input switch (input pin): drives 0 / 1, or a value of up to 32 bits, and as a three-state pin also Z
// (Aşama 0 part, moved into the registry in Aşama 7e-3b).
import { registerNamespace } from '../../i18n';
import { numberToBits, type SignalValue } from '../../types/logic';
import { partNamespace, registerPart } from '../registry';
import { icInputBit, icPortLevel } from '../shared/icInput';
import { widePinWidthAttribute } from '../shared/widePin';
import { drawSwitch } from './draw';
import { PART_ID } from './id';
import en from './locales/en.json';
import tr from './locales/tr.json';
import { floatingSwitchState, pokeSwitchBit, switchBits, switchSize, switchStateFor, switchWidth, switchWithWidth } from './model';

registerNamespace(partNamespace(PART_ID), { en, tr });

registerPart({
  id: PART_ID,
  category: 'inputs',
  group: 'wiring',
  width: 70,
  height: 60,
  inputs: [],
  outputs: [{ id: 'out', name: 'Q', type: 'output', relX: 70, relY: 30 }],
  widePin: 'output',
  withWidth: switchWithWidth,
  draw: drawSwitch,
  size: switchSize,
  // A wide switch's pin sits on the middle of its right side
  widePinBody: true,
  attributes: [
    { ...widePinWidthAttribute('output'), set: (c, v) => (switchWidth(c) === Number(v) ? null : { comp: switchWithWidth(c, Number(v)) }) },
    // Input pin behaviour ('tristate'): a three-state switch starts floating and a click cycles
    // 0 → 1 → Z; turned off, its floating bits become 0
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
        const patch = on
          ? { pinTristate: true, ...floatingSwitchState(c.outputs[0]?.width ?? 1) }
          : { pinTristate: undefined, ...switchStateFor(switchBits(c).map((b) => (b === 1 ? 1 : 0))) };
        return { comp: { ...c, state: { ...c.state, ...patch } }, stateOnly: true };
      },
    },
  ],
  // Driven in the source phase: the outside bits of a wide IC port as they are (x/E/Z included), its number, or its
  // level (a floating bit or an IC port's value in portValue)
  // The compiled kernel drives it with drive() once after each full start or new outside bits (an edit or a click
  // starts a new run from new parts)
  kernel: { source: true, steady: true },
  drive(comp, ctx) {
    const out = comp.outputs[0];
    const portBits = comp.state.portBits;
    if (portBits && portBits.length > 1 && out) ctx.setBitsOut(0, [...portBits]);
    else if ((out?.width ?? 1) > 1) ctx.setBitsOut(0, numberToBits(comp.state.inputValue ?? 0, out!.width!));
    else ctx.setOut(0, comp.state.portValue ?? (comp.state.on ? 1 : 0));
  },
  // 0 → 1 → 0, or 0 → 1 → Z → 0 on a three-state pin
  poke: (comp) => pokeSwitchBit(comp, 0),
  pokeBit: pokeSwitchBit,
  clickControl: true,
  // A three-state input pin starts floating again on a reset
  resetState(comp) {
    if (!comp.state.pinTristate) return;
    delete comp.state.portValue;
    delete comp.state.portBits;
    Object.assign(comp.state, floatingSwitchState(comp.outputs[0]?.width ?? 1));
  },
  // A wide switch drives the outside bits instead of its own number
  icInput(comp, bits) {
    if (bits.length <= 1) {
      icInputBit(comp, bits);
      return;
    }
    comp.state.portBits = [...bits];
    if (comp.outputs[0]) {
      comp.outputs[0].bits = [...bits];
      comp.outputs[0].value = icPortLevel(bits);
    }
  },
  hdlIo: {
    role: 'input',
    boundInIc: true,
    // An input port as wide as the switch; inside an IC an unbound switch is a constant at its current position
    ports(comp, ctx) {
      const out = comp.outputs[0];
      const outW = out?.width ?? 1;
      if (ctx.inIc) {
        if (out && !ctx.driven(out.id)) ctx.constant(out.id, outW > 1 ? comp.state.inputValue ?? 0 : comp.state.on ? 1 : 0, outW);
        return;
      }
      const pn = ctx.name(`in_${comp.label || comp.type}`, 'in_sig');
      ctx.port(pn, 'in', outW, { pins: comp.outputs.slice(0, 1).map((p) => p.id) });
      if (out) ctx.drive(out.id, pn);
    },
    // A three-state input pin can leave its net floating
    canFloat: (comp) => !!comp.state.pinTristate,
  },
  analysis: { role: 'input', noDelay: true },
  // A variable of the formulas; a wide switch has no formula
  boolean: {
    kind: 'source',
    source: (comp, name) => ((comp.outputs[0]?.width ?? 1) > 1 ? null : name || 'SW'),
    variable: {
      width: switchWidth,
      value: (comp) => (switchWidth(comp) > 1 ? comp.state.inputValue ?? 0 : comp.state.on ? 1 : 0),
      set: (comp, value) =>
        switchWidth(comp) > 1
          ? { ...comp, state: { ...comp.state, inputValue: value, portBits: undefined } }
          : { ...comp, state: { ...comp.state, on: value % 2 === 1, portValue: undefined } },
    },
  },
  // A wide switch is one bus row in the chronogram, named with its width
  chrono: {
    rows(comp, name) {
      const w = comp.outputs[0]?.width ?? 1;
      const value: SignalValue | SignalValue[] =
        w > 1 ? (comp.outputs[0].bits ? [...comp.outputs[0].bits] : numberToBits(comp.state.inputValue ?? 0, w)) : switchBits(comp)[0];
      return [{ key: comp.id, name: `${name}${w > 1 ? `[${w}]` : ''} (SW)`, kind: 'input', width: w, value }];
    },
  },
  test: {
    // The test row's bits as they are: known bits as the value, otherwise the bits themselves (floating, unknown)
    drive(comp, bits) {
      const st = comp.state;
      const known = bits.every((b) => b === 0 || b === 1);
      if (bits.length > 1) {
        if (known) {
          delete st.portBits;
          st.inputValue = bits.reduce<number>((n, b, k) => n + (b === 1 ? 2 ** k : 0), 0);
        } else st.portBits = bits as SignalValue[];
        return null;
      }
      const b = bits[0];
      if (b === 0 || b === 1) {
        delete st.portValue;
        st.on = b === 1;
      } else st.portValue = b;
      return null;
    },
    // A three-state pin floats from power-up
    held: (comp, width) => (comp.state.pinTristate ? Array<'Z'>(width).fill('Z') : undefined),
  },
  fpga: { kinds: ['dipSwitch', 'button', 'pin', 'portIo'] },
});
