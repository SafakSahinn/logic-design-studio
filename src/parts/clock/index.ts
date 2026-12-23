// Clock: a square wave with high / low durations and a phase offset in ticks.
// All clocks share the simulation's one tick count; the run loop ticks each at its own rate or the global one.
// Moved into the registry in Aşama 7e-3a.
import { registerNamespace } from '../../i18n';
import { hdlTypeName, partNamespace, registerPart } from '../registry';
import { icInputBit } from '../shared/icInput';
import { drawClock } from './draw';
import { PART_ID } from './id';
import en from './locales/en.json';
import tr from './locales/tr.json';
import {
  CLOCK_CUSTOM_MAX_HZ,
  CLOCK_CUSTOM_MIN_HZ,
  CLOCK_DURATION_MAX,
  CLOCK_RATES,
  clockAt,
  formatHz,
  clockLevelAt,
  getClockConfig,
  parseHz,
  resetClockState,
  type ClockConfig,
} from './model';
import { t } from './text';

registerNamespace(partNamespace(PART_ID), { en, tr });

// The durations in ticks. The level follows at once from the tick count the clock has reached (a simulator could wait for
// the next tick).
const ticksAttribute = (key: 'clockHigh' | 'clockLow' | 'clockPhase', field: keyof ClockConfig) => ({
  key,
  kind: 'int' as const,
  get: (c: Parameters<typeof getClockConfig>[0]) => getClockConfig(c)[field],
  set(c: Parameters<typeof getClockConfig>[0], v: string | number) {
    const min = field === 'phase' ? 0 : 1;
    const n = Math.min(CLOCK_DURATION_MAX, Math.max(min, Math.round(Number(v)) || min));
    if (n === getClockConfig(c)[field]) return null;
    const next = { ...c, state: { ...c.state, [key]: n } };
    next.state.on = clockLevelAt(c.state.clockTick ?? 0, getClockConfig(next));
    return { comp: next, stateOnly: true };
  },
});

registerPart({
  id: PART_ID,
  category: 'inputs',
  group: 'wiring',
  width: 60,
  height: 44,
  inputs: [],
  outputs: [{ id: 'out', name: 'CLK', type: 'output', relX: 60, relY: 30 }],
  draw: drawClock,
  attributes: [
    // Its own run loop rate, or the global one
    {
      key: 'clockRateHz',
      kind: 'select',
      // A rate the list does not offer (set in an older version, or by hand in the file) stays shown in its place
      options: (c, ctx) => [
        { value: 'global', label: t('attributes.clockRateHz.options.global', { hz: formatHz(ctx.clockHz) }), titleKey: 'attributes.clockRateHz.options.globalTitle' },
        ...[...CLOCK_RATES, c.state.clockRateHz]
          .filter((hz, i, all): hz is number => typeof hz === 'number' && hz > 0 && all.indexOf(hz) === i)
          .sort((a, b) => a - b)
          .map((hz) => ({ value: hz, label: formatHz(hz) })),
      ],
      // "Custom…": a typed rate in the global clock's custom range (4.2 kHz, 4,2k, 1MHz); listed above once set
      custom: {
        parse: parseHz,
        format: (v) => (typeof v === 'number' ? formatHz(v) : ''),
        params: () => ({ min: formatHz(CLOCK_CUSTOM_MIN_HZ), max: formatHz(CLOCK_CUSTOM_MAX_HZ) }),
      },
      get: (c) => c.state.clockRateHz ?? 'global',
      set(c, v) {
        if ((c.state.clockRateHz ?? 'global') === v) return null;
        if (v === 'global') {
          const { clockRateHz: _drop, ...rest } = c.state;
          void _drop;
          return { comp: { ...c, state: rest }, stateOnly: true };
        }
        return { comp: { ...c, state: { ...c.state, clockRateHz: Number(v) } }, stateOnly: true };
      },
    },
    ticksAttribute('clockHigh', 'high'),
    ticksAttribute('clockLow', 'low'),
    ticksAttribute('clockPhase', 'phase'),
  ],
  // Driven in the source phase: the level its last tick gave (an IC port bound to it drives portValue)
  // The compiled kernel drives it with drive() at the start of every run
  kernel: { source: true },
  drive(comp, ctx) {
    ctx.setOut(0, comp.state.portValue ?? (comp.state.on ? 1 : 0));
  },
  tick: {
    count: (comp) => comp.state.clockTick ?? 0,
    advance: clockAt,
    rateHz: (comp, globalHz) => comp.state.clockRateHz ?? globalHz,
    pokeTicksAll: true,
  },
  clickControl: true,
  // An IC input port: the outside value as it is
  icInput: icInputBit,
  // Back to tick 0 when the circuit is reset (test vectors)
  resetState(comp) {
    resetClockState(comp.state);
  },
  // An input of the module: its durations only shape the simulator's (and the testbench's) wave
  hdlIo: {
    role: 'input',
    ports(comp, ctx) {
      const label = comp.label || hdlTypeName(comp);
      const pn = ctx.name(/clk|saat|clock/i.test(label) ? label : `clk_${label}`, 'clk');
      const out = comp.outputs[0];
      ctx.port(pn, 'in', 1, { pins: out ? [out.id] : [] });
      if (out) ctx.drive(out.id, pn);
      const ck = getClockConfig(comp);
      if (ck.high !== 1 || ck.low !== 1 || ck.phase !== 0)
        ctx.warn(t(ck.phase ? 'hdl.wavePhase' : 'hdl.wave', { name: pn, high: ck.high, low: ck.low, phase: ck.phase }));
    },
  },
  analysis: { role: 'input', noDelay: true },
  boolean: { kind: 'source', source: () => 'CLK' },
  // The time base of the chronogram
  chrono: {
    rows: (comp, name) => [{ key: comp.id, name: `${name} (CLK)`, kind: 'clock', width: 1, value: comp.state.on ? 1 : 0 }],
  },
  // A test runs its rows in order from a reset, the clock ticking before each
  test: { hasState: true },
});
