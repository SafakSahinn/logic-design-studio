// Power-on reset: a pulse of 1-10 seconds of real time at power-on (Aşama 3 part after Logisim-evolution's std/wiring
// PowerOnReset, moved into the registry in Aşama 7e-2).
import { registerNamespace } from '../../i18n';
import { partNamespace, registerPart } from '../registry';
import { drawPowerOnReset } from './draw';
import { PART_ID } from './id';
import en from './locales/en.json';
import tr from './locales/tr.json';
import { POR_MAX_SECONDS, POR_MIN_SECONDS, getPorConfig, porActive, porDeadline, porLevel, porSizeOf, restartPor, stepPor } from './model';
import { t } from './text';

registerNamespace(partNamespace(PART_ID), { en, tr });

const porSize = (comp: Parameters<typeof getPorConfig>[0]) => porSizeOf(getPorConfig(comp).size);

registerPart({
  id: PART_ID,
  category: 'inputs',
  group: 'wiring',
  // The wide body; size() gives the other sizes
  width: 200,
  height: 40,
  inputs: [],
  outputs: [{ id: 'out', name: 'POR', type: 'output', relX: 200, relY: 20 }],
  draw: drawPowerOnReset,
  size: porSize,
  // The output on the middle of the right side, whatever the size
  pinPoints(comp) {
    const size = porSize(comp);
    return { inputs: [], outputs: [{ x: size.width, y: size.height / 2 }] };
  },
  attributes: [
    {
      key: 'porSize',
      kind: 'buttons',
      options: [
        { value: 'wide', labelKey: 'attributes.porSize.options.wide' },
        { value: 'medium', labelKey: 'attributes.porSize.options.medium' },
        { value: 'narrow', labelKey: 'attributes.porSize.options.narrow' },
      ],
      get: (c) => getPorConfig(c).size,
      // The body and its pin change: not a state-only edit
      set: (c, v) => (getPorConfig(c).size === v ? null : { comp: { ...c, state: { ...c.state, porSize: v as 'wide' | 'medium' | 'narrow' } } }),
    },
    // The level follows the new setting at once (evolution keeps the levels of the pulse it started until a restart)
    {
      key: 'porTransition',
      kind: 'buttons',
      options: [
        { value: 'hl', label: '1 → 0' },
        { value: 'lh', label: '0 → 1' },
      ],
      get: (c) => (getPorConfig(c).startHigh ? 'hl' : 'lh'),
      set: (c, v) =>
        (getPorConfig(c).startHigh ? 'hl' : 'lh') === v ? null : { comp: { ...c, state: { ...c.state, porTransition: v as 'hl' | 'lh' } }, stateOnly: true },
    },
    // A new length starts the pulse again
    {
      key: 'porDuration',
      kind: 'int',
      get: (c) => getPorConfig(c).seconds,
      set(c, v) {
        const n = Math.min(POR_MAX_SECONDS, Math.max(POR_MIN_SECONDS, Math.round(Number(v)) || POR_MIN_SECONDS));
        if (n === getPorConfig(c).seconds) return null;
        const state = { ...c.state, porDuration: n };
        restartPor(state);
        return { comp: { ...c, state }, stateOnly: true };
      },
    },
  ],
  // Driven in the source phase of every step: the pulse advances on the run's wall clock
  drive(comp, ctx) {
    const st = stepPor(comp, ctx.now);
    if (st !== comp.state) comp.state = st;
    ctx.setOut(0, comp.state.portValue ?? porLevel(comp));
  },
  // The pulse ends on the wall clock, whether the simulation runs or not (evolution's Swing timer). A pulse no run
  // has started yet (a part just placed or loaded) is due at once; inside an IC only pulses already started count
  wakeAt: (comp, top) => (porActive(comp) ? (porDeadline(comp) ?? (top ? 0 : undefined)) : undefined),
  // A click on the part starts its pulse again (evolution's poke)
  poke(comp) {
    const state = { ...comp.state };
    restartPor(state);
    return { ...comp, state };
  },
  // Power on again when the circuit is reset (test vectors): a new pulse starts
  resetState(comp) {
    restartPor(comp.state);
  },
  // Evolution has no HDL for it. The pulse is real time: inside an IC the level it settles on, on the top level an
  // input of the module (the board's reset circuit, or the testbench, gives the pulse)
  hdlIo: {
    role: 'input',
    ports(comp, ctx) {
      const por = getPorConfig(comp);
      const levels = { seconds: por.seconds, start: por.startHigh ? 1 : 0, end: por.startHigh ? 0 : 1 };
      const out = comp.outputs[0];
      if (ctx.inIc) {
        if (out && !ctx.driven(out.id)) ctx.drive(out.id, por.startHigh ? ctx.zero : ctx.one);
        ctx.warn(t('hdl.inIc', { name: comp.label || t('hdl.defaultName'), ...levels }));
        return;
      }
      const pn = ctx.name(comp.label ? `por_${comp.label}` : 'por', 'por');
      ctx.port(pn, 'in', 1, { pins: out ? [out.id] : [] });
      if (out) ctx.drive(out.id, pn);
      ctx.warn(t('hdl.port', { name: pn, ...levels }));
    },
  },
  // Counted with the circuit's inputs, no logic level, no transistors
  analysis: { role: 'input', noDelay: true },
  boolean: { kind: 'source', source: () => 'POR' },
  test: {
    unsupportedInput: () => t('test.unsupported'),
    // The testbench holds it at the level of its pulse, as the test runner's reset leaves it
    held: (comp) => [getPorConfig(comp).startHigh ? 1 : 0],
  },
  // A board button (a real power-on pulse needs the board's reset circuit: the mapping adds a note)
  fpga: { kinds: ['button', 'dipSwitch', 'pin', 'portIo'] },
});
