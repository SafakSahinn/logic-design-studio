// Programmable generator (Input/Output-Extra): a 1-bit source with 1-32 states, each a high and a low
// duration in ticks, moved by the simulation's ticks (its own count) and by a click on it (Aşama 5 part, moved into
// the registry in Aşama 7e-3a).
import { registerNamespace } from '../../i18n';
import { partNamespace, registerPart } from '../registry';
import { drawProgrammableGenerator } from './draw';
import { PG_CLEAR, PgDurationsRow, type PgDurationsEdit } from './DurationsRow';
import { PART_ID } from './id';
import en from './locales/en.json';
import tr from './locales/tr.json';
import { PG_MAX_STATES, PG_MIN_STATES, clearPg, configurePg, pgStateCount, pgTick, resetPgState, setPgDurations } from './model';
import { t } from './text';

registerNamespace(partNamespace(PART_ID), { en, tr });

registerPart({
  id: PART_ID,
  category: 'inputs',
  group: 'wiring',
  // Probe's 20 x 20 body, the output on the facing side (east = not turned)
  width: 20,
  height: 20,
  inputs: [],
  outputs: [{ id: 'out', name: 'out', type: 'output', relX: 20, relY: 10 }],
  draw: drawProgrammableGenerator,
  attributes: [
    {
      key: 'pgStates',
      kind: 'select',
      options: Array.from({ length: PG_MAX_STATES - PG_MIN_STATES + 1 }, (_, i) => ({ value: PG_MIN_STATES + i, label: String(PG_MIN_STATES + i) })),
      get: (c) => pgStateCount(c),
      set: (c, v) => (pgStateCount(c) === Number(v) ? null : { comp: configurePg(c, { states: Number(v) }), stateOnly: true }),
    },
    // The durations: the editor gives them as JSON (its Clear starts the generator over at its first state, as
    // clear; a plain save keeps the state it is in), the row's Clear gives 'clear'
    {
      key: 'pgDurations',
      kind: 'editor',
      singleOnly: true,
      editor: PgDurationsRow,
      get: (c) => c.state.pgContents ?? '',
      set(c, v) {
        if (v === PG_CLEAR) return { comp: clearPg(c), stateOnly: true };
        const edit = JSON.parse(String(v)) as PgDurationsEdit;
        return { comp: setPgDurations(edit.cleared ? clearPg(c) : c, edit.high, edit.low), stateOnly: true };
      },
    },
  ],
  // Driven in the source phase: the level its last tick gave (ProgrammableGenerator.propagate: 'sending'). On the
  // kernel a source of every wave, as the clock
  kernel: { source: true },
  drive(comp, ctx) {
    ctx.setOut(0, comp.state.portValue ?? (comp.state.on ? 1 : 0));
  },
  // Its own tick count: every tick of the global clock rate, every manual step, a click on a clock
  tick: {
    advance: (comp) => pgTick(comp),
    benchNote: (ports) => t('test.benchNote', { ports: ports.join(', ') }),
  },
  // A click on it is one tick of its own (a poke)
  poke: (comp) => pgTick(comp),
  clickControl: true,
  // Back to power-up when the circuit is reset (the part's data is dropped): first state, no ticks, output 0
  resetState(comp) {
    resetPgState(comp.state);
  },
  // There is no HDL for it. Its waveform comes from the simulation's ticks: inside an IC the level it gives now,
  // on the top level an input of the module (a board signal, or the testbench, gives the waveform)
  hdlIo: {
    role: 'input',
    ports(comp, ctx) {
      const out = comp.outputs[0];
      if (ctx.inIc) {
        const lvl = comp.state.on ? 1 : 0;
        if (out && !ctx.driven(out.id)) ctx.drive(out.id, lvl ? ctx.one : ctx.zero);
        ctx.warn(t('hdl.inIc', { name: comp.label || t('hdl.defaultName'), level: lvl }));
        return;
      }
      const pn = ctx.name(comp.label ? `pg_${comp.label}` : 'pg', 'pg');
      ctx.port(pn, 'in', 1, { pins: out ? [out.id] : [] });
      if (out) ctx.drive(out.id, pn);
      ctx.warn(t('hdl.port', { name: pn }));
    },
  },
  analysis: { role: 'input', noDelay: true },
  // An input variable named after the part
  boolean: { kind: 'source', source: (comp) => comp.label || comp.type },
  // A source like a clock, but not a time base (logged as a 1-bit value)
  chrono: {
    rows: (comp, name) => [{ key: comp.id, name: `${name} (PG)`, kind: 'input', width: 1, value: comp.state.on ? 1 : 0 }],
  },
  test: {
    unsupportedInput: () => t('test.unsupported'),
  },
  // No board resource gives its waveform: the mapping leaves it out with a note
  fpga: { noResource: true },
});
