// 7400-series TTL chips (Logisim-evolution std/ttl, Aşama 4), moved into the registry in Aşama 7e-11c. The chips are
// data (chips.ts: pins, logic, texts; hdl.ts: their Verilog / VHDL modules), so one shared factory makes the part of
// every chip; its id is 'ttl' + the chip id (7e-11c-1 the combinational chips, 7e-11c-2 the sequential ones).
//
// The texts are the chip table's, still Turkish in both UI languages: their translation is a later step.
import { registerNamespace } from '../../i18n';
import type { CircuitComponentInstance } from '../../types/circuit';
import { partNamespace, registerPart, type PartAttribute, type PartDefinition } from '../registry';
import {
  ENG_PRESETS,
  evalTtl,
  formatEng,
  formatMonoWidth,
  monoWidthNanos,
  TTL_CHIPS,
  ttlInKey,
  ttlNow,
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
import { hasTtlHdl, renderTtlModule, ttlHdlPorts } from './hdl';
import type { TtlType } from './ids';
import { configureTtlPins, getTtlConfig, placeTtlPins, ttlPinKeyOf, ttlPinPoints } from './model';
import { drawTtlBody } from './draw';
import { ttlTransistors } from './transistors';

/** Texts of a chip's namespace: its name, description, toolbox entry and attribute rows */
function chipTexts(chip: TtlChip): Record<string, unknown> {
  return {
    meta: {
      name: `${chip.id} ${chip.title}`,
      description: `${chip.pins} bacaklı DIP, VCC ${chip.vcc} / GND ${chip.gnd}. ${chip.description}`,
      toolbox: chip.title,
      badge: chip.id,
    },
    attributes: {
      ttlVccGnd: {
        label: 'VCC/GND bacakları',
        title:
          'Açık: VCC ve GND bacakları bağlanması gereken pinler olur; GND = 0 ve VCC = 1 değilse bütün çıkışlar boşta kalır. Kapalı: çip her zaman beslenmiş sayılır',
      },
      ttlInternal: { label: 'İç yapı', title: 'Gövdenin içinde bacak işlevlerini (1A, 1B, 1Y...) göster' },
      ...(chip.expire ? monoRcTexts() : {}),
    },
  };
}

/** 74123: texts of the external R / C rows of both halves */
function monoRcTexts(): Record<string, unknown> {
  const rows: Record<string, unknown> = {};
  for (const half of [1, 2]) {
    rows[`ttlRext${half}`] = {
      label: `${half}Rext`,
      title: `${half}. yarının dış direnci (2 kΩ - 1 MΩ). Sade sayı kΩ'dur; 47k, 1M, 470kΩ gibi birimli de yazılabilir (tam kΩ olmalı). Darbe tW = 0,45 · R · C`,
    };
    rows[`ttlCext${half}`] = {
      label: `${half}Cext`,
      title: `${half}. yarının dış kondansatörü (10 nF - 1000 µF). Sade sayı pF'dir; 100n, 4.7u, 1000uF gibi birimli de yazılabilir. Darbe tW = 0,45 · R · C`,
    };
  }
  return rows;
}

// ---- Attribute rows: VCC / GND pins come and go (the other pins keep their wires), the pin functions on the body --
const vccGndAttr: PartAttribute = {
  key: 'ttlVccGnd',
  kind: 'buttons',
  options: [
    { value: 'off', label: 'Kapalı' },
    { value: 'on', label: 'Açık' },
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
    { value: 'off', label: 'Gizli' },
    { value: 'on', label: 'Göster' },
  ],
  get: (c) => (c.state.ttlInternal ? 'on' : 'off'),
  set: (c, v) => {
    const on = v === 'on';
    if (!!c.state.ttlInternal === on) return null;
    return { comp: { ...c, state: { ...c.state, ttlInternal: on || undefined } }, stateOnly: true };
  },
};

/** 74123 external R / C of each half (evolution 1Rext / 1Cext / 2Rext / 2Cext), stored in kΩ / pF */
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
    // Evolution AbstractTtlGate.propagate: inputs read as Logisim values (an open pin is x)
    simulate(comp, { readBits, setOut }) {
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
    },
    // Pins with a built-in pull-up (evolution setPullPorts, the 7447's BI'/RBO')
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
      groupName: () => `TTL ${chip.id} (${chip.title})`,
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
    const tw = [0, 1].map((h) => `${h + 1}. yarı ${formatEng(rc.rext[h], 'kohm')} x ${formatEng(rc.cext[h], 'pf')} = ${formatMonoWidth(monoWidthNanos(rc.rext[h], rc.cext[h]))}`);
    ctx.comment(`${c.label || chip.id}: darbe süresi simülatörde ${tw.join(', ')}; HDL'de modellenmez (Q yalnız RD' = 0 ile biter)`);
    ctx.warn(`${c.label || c.type}: 74123'ün darbe süresi (tW = 0,45 x R x C) HDL'de modellenmez; Q tetiklenince 1 olur, yalnız RD' = 0 ile 0'a döner.`, true);
  }
  ctx.instance(mod, '', maps);
}

for (const chip of Object.values(TTL_CHIPS)) {
  const part = ttlPart(chip);
  const texts = chipTexts(chip);
  registerNamespace(partNamespace(part.id), { en: texts, tr: texts });
  registerPart(part);
}
