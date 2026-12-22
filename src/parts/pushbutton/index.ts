// Push button: 1 while held down, 0 again when let go (Aşama 0 part, moved into the registry in
// Aşama 7e-3b).
import { registerNamespace } from '../../i18n';
import { hdlTypeName, partNamespace, registerPart } from '../registry';
import { icInputBit } from '../shared/icInput';
import { drawPushbutton } from './draw';
import { PART_ID } from './id';
import en from './locales/en.json';
import tr from './locales/tr.json';

registerNamespace(partNamespace(PART_ID), { en, tr });

registerPart({
  id: PART_ID,
  category: 'inputs',
  group: 'wiring',
  width: 60,
  height: 52,
  inputs: [],
  outputs: [{ id: 'out', name: 'OUT', type: 'output', relX: 60, relY: 30 }],
  draw: drawPushbutton,
  // Driven in the source phase: its level (an IC port bound to it drives portValue)
  // The compiled kernel drives it with drive() once after each full start or new outside bits, like a switch
  kernel: { source: true, steady: true },
  drive(comp, ctx) {
    ctx.setOut(0, comp.state.portValue ?? (comp.state.on ? 1 : 0));
  },
  // A pointer release anywhere lets it go
  release: (comp) => (comp.state.on ? { ...comp, state: { ...comp.state, on: false } } : null),
  clickControl: true,
  icInput: icInputBit,
  hdlIo: {
    role: 'input',
    boundInIc: true,
    // A 1-bit input port; inside an IC an unbound button is a constant at its current position
    ports(comp, ctx) {
      const out = comp.outputs[0];
      if (ctx.inIc) {
        if (out && !ctx.driven(out.id)) ctx.constant(out.id, comp.state.on ? 1 : 0, 1);
        return;
      }
      const pn = ctx.name(`in_${comp.label || hdlTypeName(comp)}`, 'in_sig');
      ctx.port(pn, 'in', 1, { pins: comp.outputs.slice(0, 1).map((p) => p.id) });
      if (out) ctx.drive(out.id, pn);
    },
  },
  analysis: { role: 'input', noDelay: true },
  boolean: {
    kind: 'source',
    source: (comp, name) => ((comp.outputs[0]?.width ?? 1) > 1 ? null : name || 'BTN'),
    variable: {
      value: (comp) => (comp.state.on ? 1 : 0),
      set: (comp, value) => ({ ...comp, state: { ...comp.state, on: value % 2 === 1, portValue: undefined } }),
    },
  },
  chrono: {
    rows: (comp, name) => [{ key: comp.id, name: `${name} (BTN)`, kind: 'input', width: 1, value: comp.state.on ? 1 : 0 }],
  },
  test: {
    // A test row holds it down (1) or lets it go (0); other bits drive the port as they are
    drive(comp, bits) {
      const b = bits[0];
      if (b === 0 || b === 1) {
        delete comp.state.portValue;
        comp.state.on = b === 1;
      } else comp.state.portValue = b;
      return null;
    },
  },
  fpga: { kinds: ['button', 'dipSwitch', 'pin', 'portIo'] },
});
