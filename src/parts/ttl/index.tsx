// 7400-series TTL chips (Aşama 4), moved into the registry in Aşama 7e-11c. The chips are
// data (chips.ts: pins, logic; hdl.ts: their Verilog / VHDL modules), so one shared factory makes the part of
// every chip; its id is 'ttl' + the chip id (7e-11c-1 the combinational chips, 7e-11c-2 the sequential ones).
// Their texts are in text.ts and locales/ (Aşama 7f-1a).
import { registerNamespace } from '../../i18n';
import type { CircuitComponentInstance } from '../../types/circuit';
import { partNamespace, registerPart, type PartAttribute, type PartDefinition, type SimContext } from '../registry';
import { compileSimulate } from '../shared/simKernel';
import {
  ENG_PRESETS,
  evalTtl,
  formatEng,
  formatMonoWidth,
  monoWidthNanos,
  TTL_CHIPS,
  ttlInKey,
  ttlNow,
  ttlPinKey,
  ttlPinOfKey,
  ttlPinPoint,
  ttlPorts,
  ttlRcOf,
  ttlSeqCopy,
  ttlSeqInit,
  ttlSize,
  type EngUnit,
  type TtlChip,
} from './chips';
import { hasTtlHdl, renderTtlModule, ttlHdlPorts, ttlOutputDeps } from './hdl';
import type { TtlType } from './ids';
import { configureTtlPins, getTtlConfig, placeTtlPins, ttlPinKeyOf, ttlPinPoints } from './model';
import { ttlDelay } from './delays';
import { ttlEdge } from './edge';
import { drawTtlBody } from './draw';
import { chipTexts, t, ttlTitle } from './text';
import { ttlTransistors } from './transistors';

// ---- Attribute rows: VCC / GND pins come and go (the other pins keep their wires), the pin functions on the body --
const vccGndAttr: PartAttribute = {
  key: 'ttlVccGnd',
  kind: 'buttons',
  options: [
    { value: 'off', labelKey: 'attributes.ttlVccGnd.options.off' },
    { value: 'on', labelKey: 'attributes.ttlVccGnd.options.on' },
  ],
  get: (c) => (getTtlConfig(c).vccGnd ? 'on' : 'off'),
  set: (c, v) => {
    const vccGnd = v === 'on';
    if (getTtlConfig(c).vccGnd === vccGnd) return null;
    const next = configureTtlPins(c, { vccGnd });
    // The wires at a pin that stays follow it; those at the VCC / GND pins that go stay as open ends
    const kept = new Set([...next.inputs, ...next.outputs].map((p) => p.id));
    const remap = new Map<string, string | null>();
    for (const p of [...c.outputs, ...c.inputs]) remap.set(`${Math.round(p.x / 10) * 10},${Math.round(p.y / 10) * 10}`, kept.has(p.id) ? p.id : null);
    return { comp: next, remap };
  },
};

const internalAttr: PartAttribute = {
  key: 'ttlInternal',
  kind: 'buttons',
  options: [
    { value: 'off', labelKey: 'attributes.ttlInternal.options.off' },
    { value: 'on', labelKey: 'attributes.ttlInternal.options.on' },
  ],
  get: (c) => (c.state.ttlInternal ? 'on' : 'off'),
  set: (c, v) => {
    const on = v === 'on';
    if (!!c.state.ttlInternal === on) return null;
    return { comp: { ...c, state: { ...c.state, ttlInternal: on || undefined } }, stateOnly: true };
  },
};

/** 74123 external R / C of each half (1Rext / 1Cext / 2Rext / 2Cext), stored in kΩ / pF */
const monoRcAttr = (half: 0 | 1, unit: EngUnit): PartAttribute => {
  const res = unit === 'kohm';
  const key = res ? 'ttlRext' : 'ttlCext';
  return {
    key: `${key}${half + 1}`,
    kind: 'eng',
    unit,
    options: ENG_PRESETS(unit).map((v) => ({ value: v, label: formatEng(v, unit) })),
    get: (c) => ttlRcOf(c.state)[res ? 'rext' : 'cext'][half],
    set: (c, v) => {
      const pair = [...ttlRcOf(c.state)[res ? 'rext' : 'cext']] as [number, number];
      if (pair[half] === Number(v)) return null;
      pair[half] = Number(v);
      return { comp: { ...c, state: { ...c.state, [key]: pair } }, stateOnly: true };
    },
  };
};
const monoRcAttrs = [monoRcAttr(0, 'kohm'), monoRcAttr(0, 'pf'), monoRcAttr(1, 'kohm'), monoRcAttr(1, 'pf')];

/** The registry part of one chip */
function ttlPart(chip: TtlChip): PartDefinition {
  const id = `ttl${chip.id}` as TtlType;
  const size = ttlSize(chip);
  const ports = ttlPorts(chip, false);
  // Default pins (VCC / GND pins off): an in/out pin is an output (p<n>) plus an input (p<n>in) on the same point
  const pin = (p: { pin: number; key: string; name: string; dir: string }, type: 'input' | 'output') => {
    const at = ttlPinPoint(chip, p.pin);
    return { id: type === 'input' && p.dir === 'inout' ? ttlInKey(p.pin) : p.key, name: `${p.name} (${p.pin})`, type, relX: at.x, relY: at.y };
  };
  const pullUp = chip.pullUp;
  let outputDeps: Map<number, number[]> | undefined;
  // inputs read as signal values (an open pin is x)
  const simulate = (comp: CircuitComponentInstance, { readBits, setOut }: SimContext): void => {
    const byKey = new Map(comp.inputs.map((p, i) => [ttlPinKeyOf(comp, p), i]));
    // A sequential chip works on a copy of its stored state (the previous step's part may share the old object)
    const prev = comp.state.ttlSeq;
    const st = chip.seq ? (prev ? ttlSeqCopy(prev) : ttlSeqInit(chip)) : undefined;
    const read = (key: string) => {
      const i = byKey.get(key);
      return i === undefined ? 'X' : readBits(i, 1)[0];
    };
    const outs = evalTtl(chip, comp.state.ttlVccGnd === true, read, st, { ...ttlRcOf(comp.state), now: ttlNow() });
    if (st) comp.state.ttlSeq = st;
    comp.outputs.forEach((p, i) => {
      const v = outs.get(ttlPinKeyOf(comp, p));
      if (v !== undefined) setOut(i, v);
    });
  };
  return {
    id,
    category: 'ttl',
    group: `ttl_${chip.group}`,
    width: size.width,
    height: size.height,
    inputs: ports.filter((p) => p.dir !== 'output').map((p) => pin(p, 'input')),
    outputs: ports.filter((p) => p.dir !== 'input').map((p) => pin(p, 'output')),
    create: (comp) => placeTtlPins(configureTtlPins(comp, {})),
    size: () => ttlSize(chip),
    pinPoints: (comp) => ttlPinPoints(comp),
    attributes: chip.expire ? [vccGndAttr, internalAttr, ...monoRcAttrs] : [vccGndAttr, internalAttr],
    // A monostable (74123) reads the live run clock (ttlNow), so its pulse can end with no input change
    volatile: !!chip.expire,
    // A chip of gates only: no stored values, no clock, no pin that reads back its own output's net
    pure: !chip.seq && !chip.expire && !chip.inout,
    // Each output depends on the inputs its model reads, and the VCC / GND pins when they are on: one gate of the chip
    // wired into another is no loop in fast mode
    pureDeps: (comp) => {
      const deps = (outputDeps ??= ttlOutputDeps(chip) ?? new Map<number, number[]>());
      const supply = new Set([ttlPinKey(chip.vcc), ttlPinKey(chip.gnd)]);
      const inputAt = new Map(comp.inputs.map((p, i) => [ttlPinKeyOf(comp, p), i]));
      const always = comp.inputs.flatMap((p, i) => (supply.has(ttlPinKeyOf(comp, p)) ? [i] : []));
      return comp.outputs.map((p) => {
        const pins = deps.get(ttlPinOfKey(ttlPinKeyOf(comp, p)));
        // An output the model does not know reads every input
        if (!pins) return comp.inputs.map((_, i) => i);
        return [...always, ...pins.flatMap((n) => inputAt.get(ttlPinKey(n)) ?? [])];
      });
    },
    delay: (comp, i) => {
      const p = comp.outputs[i];
      return ttlDelay(chip.id, p ? ttlPinOfKey(ttlPinKeyOf(comp, p)) : 0);
    },
    // The roles of the inputs of a chip that is not pure (its clocks, clears, ...)
    edge: !chip.seq && !chip.expire && !chip.inout ? undefined : ttlEdge(chip),
    simulate,
    // The kernel runs the chip's own simulate (not the monostable: it reads the live run clock)
    kernel: chip.expire ? undefined : { compile: compileSimulate(simulate, !!chip.seq) },
    // Pins with a built-in pull-up (the 7447's BI'/RBO')
    net: pullUp
      ? { pinPull: (comp, p) => (pullUp.includes(ttlPinOfKey(ttlPinKeyOf(comp, p))) ? 1 : undefined) }
      : undefined,
    // Outputs that can float: open collector, an in/out pin, or VCC / GND pins (no power = floating)
    hdlIo: { canFloat: (c) => !!chip.openCollector || !!chip.triState || !!chip.inout || c.state.ttlVccGnd === true },
    // An instance of the chip's ttl<number> module, pins bound by their physical number (a chip without a model is
    // reported as not convertible)
    hdl: hasTtlHdl(id) ? (c, ctx) => ttlHdl(chip, c, ctx) : undefined,
    analysis: {
      // A sequential chip holds state: it counts as sequential and timing paths end at its inputs
      role: chip.seq ? 'sequential' : undefined,
      breaksPath: chip.seq ? () => true : undefined,
      transistors: () => ttlTransistors(chip.id),
      groupName: () => t('analysis.groupName', { id: chip.id, title: ttlTitle(chip.id) }),
    },
    // A sequential chip keeps its flip-flops / counters between test steps; a test starts them from power-up
    test: chip.seq ? { hasState: true } : undefined,
    resetState: chip.seq
      ? (comp) => {
          delete comp.state.ttlSeq;
        }
      : undefined,
    draw: (comp, { cadTheme, isSelected, strokeColor }) => drawTtlBody(chip, comp, { cadTheme, isSelected, strokeColor }),
  };
}

function ttlHdl(chip: TtlChip, c: CircuitComponentInstance, ctx: Parameters<NonNullable<PartDefinition['hdl']>>[1]): void {
  const mod = ctx.module('chip', `ttl${chip.id}`, (lang, name) => renderTtlModule(lang, chip, name), chip.id);
  const inIdx = new Map(c.inputs.map((p, i) => [ttlPinKeyOf(c, p), i]));
  const outIdx = new Map(c.outputs.map((p, i) => [ttlPinKeyOf(c, p), i]));
  const power = c.state.ttlVccGnd === true;
  const maps = ttlHdlPorts(chip).map((hp): [string, string] => {
    if (hp.key === 'vcc' || hp.key === 'gnd') {
      const k = `p${hp.key === 'vcc' ? chip.vcc : chip.gnd}`;
      return [hp.name, power && inIdx.has(k) ? ctx.input(inIdx.get(k)!) : hp.key === 'vcc' ? ctx.one : ctx.zero];
    }
    if (hp.dir === 'in') return [hp.name, inIdx.has(hp.key) ? ctx.input(inIdx.get(hp.key)!) : ctx.zero];
    return [hp.name, outIdx.has(hp.key) ? ctx.output(outIdx.get(hp.key)!) : ''];
  });
  if (chip.expire) {
    // 74123: the pulse width lives in the simulator only
    const rc = ttlRcOf(c.state);
    const tw = [0, 1].map((h) =>
      t('hdl.monoHalf', {
        half: h + 1,
        r: formatEng(rc.rext[h], 'kohm'),
        c: formatEng(rc.cext[h], 'pf'),
        width: formatMonoWidth(monoWidthNanos(rc.rext[h], rc.cext[h])),
      })
    );
    ctx.comment(t('hdl.monoComment', { label: c.label || chip.id, widths: tw.join(', ') }));
    ctx.warn(t('hdl.monoWarning', { label: c.label || c.type }), true);
  }
  ctx.instance(mod, '', maps);
}

for (const chip of Object.values(TTL_CHIPS)) {
  const part = ttlPart(chip);
  registerNamespace(partNamespace(part.id), chipTexts(chip));
  registerPart(part);
}
