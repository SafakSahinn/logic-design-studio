// VGA timing generator: the two counters (pixel X, line Y) and the decoders behind every VGA picture. One pixel per
// clock; HS / VS / DE / FS decoded from the counters (model.ts), on the engine and the compiled kernel (kernel.ts).
// Its HDL is synthesizable: two counters and comparators (hdl.ts).
import { registerNamespace } from '../../i18n';
import type { CircuitComponentInstance } from '../../types/circuit';
import { numberToBits } from '../../types/logic';
import { partNamespace, registerPart, type PartAttrEdit, type PartAttribute } from '../registry';
import { PART_ID } from './id';
import { genHdl } from './hdl';
import { compileGen } from './kernel';
import en from './locales/en.json';
import tr from './locales/tr.json';
import { hTotalOf, refreshAt, vgaMode, vTotalOf } from './modes';
import {
  CUSTOM_KEYS,
  GEN_HEIGHT,
  GEN_MODE_IDS,
  GEN_PINS,
  GEN_WIDTH,
  configureGen,
  defaultGen,
  genCounters,
  genOutputs,
  genPinKey,
  genPinPoints,
  genStep,
  genTiming,
  getGenConfig,
  type VgaGenConfig,
} from './model';
import { t } from './text';
import { edgeByKey } from '../shared/edgeRoles';

registerNamespace(partNamespace(PART_ID), { en, tr });

const def = defaultGen();

/** New settings; a new timing changes the widths of X and Y (the pins keep their ids, so their wires follow) */
function reconfigure(c: CircuitComponentInstance, patch: Partial<VgaGenConfig>): PartAttrEdit | null {
  const cur = getGenConfig(c);
  const same = (Object.keys(patch) as (keyof VgaGenConfig)[]).every((k) => JSON.stringify(cur[k]) === JSON.stringify(patch[k]));
  if (same) return null;
  return { comp: configureGen(c, patch) };
}

/** One number of a custom timing */
const customRow = (i: number): PartAttribute => ({
  key: `vgaCustom_${CUSTOM_KEYS[i]}`,
  kind: 'int',
  visible: (c) => getGenConfig(c).mode === 'custom',
  get: (c) => getGenConfig(c).custom[i],
  set: (c, v) => {
    const custom = [...getGenConfig(c).custom];
    custom[i] = Number(v);
    return reconfigure(c, { custom });
  },
});

const polarityRow = (key: 'hPol' | 'vPol'): PartAttribute => ({
  key: key === 'hPol' ? 'vgaHPol' : 'vgaVPol',
  kind: 'buttons',
  options: (['neg', 'pos'] as const).map((value) => ({ value, labelKey: `attributes.polarity.options.${value}` })),
  get: (c) => (getGenConfig(c)[key] === 1 ? 'pos' : 'neg'),
  set: (c, v) => reconfigure(c, { [key]: v === 'pos' ? 1 : 0 }),
});

/** Text of a mode: its size and refresh rate, or the custom size */
const modeText = (cfg: VgaGenConfig): string => {
  const m = vgaMode(cfg.mode);
  const tm = genTiming(cfg);
  return m ? `${m.width}×${m.height} @${Math.round(m.refresh)} Hz` : `${tm.width}×${tm.height} ${t('body.custom')}`;
};

registerPart({
  id: PART_ID,
  category: 'outputs',
  group: 'displays',
  width: GEN_WIDTH,
  height: GEN_HEIGHT,
  inputs: def.inputs,
  outputs: def.outputs,
  create: (comp) => configureGen(comp, {}),
  pinPoints: genPinPoints,
  // Body: a box with the title, the mode and the totals, the clock triangle at CLK and the pin names inside the edges
  draw(comp, { cadTheme, isSelected }) {
    const stroke = cadTheme === 'dark' ? '#94a3b8' : '#1e293b';
    const muted = cadTheme === 'dark' ? '#64748b' : '#64748b';
    const cfg = getGenConfig(comp);
    const tm = genTiming(cfg);
    const { x, y } = genCounters(comp);
    const pin = (key: string, text: string, side: 'l' | 'r') => (
      <text
        key={key}
        x={side === 'l' ? GEN_PINS[key].x + 12 : GEN_PINS[key].x - 6}
        y={GEN_PINS[key].y + 3}
        textAnchor={side === 'l' ? 'start' : 'end'}
        fill={stroke}
        style={{ fontSize: 9, fontFamily: 'sans-serif' }}
        className="select-none"
      >
        {text}
      </text>
    );
    const W = GEN_WIDTH;
    const H = GEN_HEIGHT;
    const pol = (p: 0 | 1) => (p ? '+' : '−');
    return (
      <g>
        <rect x={0} y={0} width={W} height={H} rx={6} fill={cadTheme === 'dark' ? '#0f172a' : '#ffffff'} stroke={isSelected ? '#3b82f6' : stroke} strokeWidth={isSelected ? 3 : 2.5} />
        <text x={8} y={16} fill={stroke} style={{ fontSize: 10, fontFamily: 'sans-serif', fontWeight: 'bold' }} className="select-none">
          VGA
        </text>
        <text x={8} y={62} fill={stroke} style={{ fontSize: 8, fontFamily: 'sans-serif' }} className="select-none">
          {modeText(cfg)}
        </text>
        <text x={8} y={74} fill={muted} style={{ fontSize: 7, fontFamily: 'sans-serif' }} className="select-none">
          {`${hTotalOf(tm)}×${vTotalOf(tm)} clk · H${pol(tm.hPol)} V${pol(tm.vPol)}`}
        </text>
        <path d={`M0 ${GEN_PINS.clk.y - 6}L8 ${GEN_PINS.clk.y}L0 ${GEN_PINS.clk.y + 6}`} fill="none" stroke={stroke} strokeWidth={2} />
        {pin('rst', 'RST', 'l')}
        {pin('hs', 'HS', 'r')}
        {pin('vs', 'VS', 'r')}
        {pin('de', 'DE', 'r')}
        {pin('x', 'X', 'r')}
        {pin('y', 'Y', 'r')}
        {pin('fs', 'FS', 'r')}
        <title>{`${t('body.title', { mode: modeText(cfg), hTotal: hTotalOf(tm), vTotal: vTotalOf(tm), x, y })}\n${t('body.pins', {
          hStart: tm.width + tm.hfp,
          hEnd: tm.width + tm.hfp + tm.hs - 1,
          vStart: tm.height + tm.vfp,
          vEnd: tm.height + tm.vfp + tm.vs - 1,
          width: tm.width,
          height: tm.height,
          xMax: hTotalOf(tm) - 1,
          yMax: vTotalOf(tm) - 1,
        })}`}</title>
      </g>
    );
  },
  attributes: [
    {
      key: 'vgaMode',
      kind: 'select',
      options: GEN_MODE_IDS.map((id) => {
        const m = vgaMode(id);
        return m
          ? { value: id, label: `${m.width} × ${m.height} @${Math.round(m.refresh)} Hz`, titleKey: `attributes.vgaMode.options.${m.real ? 'real' : 'small'}` }
          : { value: id, labelKey: 'attributes.vgaMode.options.custom' };
      }),
      get: (c) => getGenConfig(c).mode,
      set: (c, v) => reconfigure(c, { mode: String(v) }),
    },
    ...CUSTOM_KEYS.map((_, i) => customRow(i)),
    polarityRow('hPol'),
    polarityRow('vPol'),
    {
      // The pixel clock the mode needs for its refresh rate, and what the simulator's clock gives (read only)
      key: 'vgaClock',
      kind: 'info',
      get: (c) => {
        const cfg = getGenConfig(c);
        const m = vgaMode(cfg.mode);
        const tm = genTiming(cfg);
        const clocks = hTotalOf(tm) * vTotalOf(tm);
        return m ? t('attributes.vgaClock.mode', { mhz: +(m.clockHz / 1e6).toFixed(3), clocks }) : t('attributes.vgaClock.custom', { clocks, fps1k: +refreshAt(tm, 1000).toFixed(3) });
      },
    },
  ],
  edge: edgeByKey({ clk: 'clock', rst: 'async' }),
  // A run is a rising edge only when the clock went 0 -> 1 (the first evaluation is no edge). On it the counters
  // step, or go back to 0 when RST is 1 (an unwired RST never resets). The outputs follow the counters
  simulate(comp, ctx) {
    const at = (k: string) => comp.inputs.findIndex((p) => genPinKey(comp, p) === k);
    const clk = ctx.readBits(at('clk'), 1)[0];
    const prev = comp.state.lastClk;
    comp.state.lastClk = clk;
    const edge = prev === 0 && clk === 1;
    const ri = at('rst');
    const rst = ri >= 0 && ctx.isConnected(comp.inputs[ri].id) && ctx.readBits(ri, 1)[0] === 1;
    const next = genStep(comp, edge, rst);
    if (next !== comp.state.part) comp.state.part = next;
    const tm = genTiming(getGenConfig(comp));
    const { x, y } = genCounters(comp);
    const o = genOutputs(tm, x, y);
    comp.outputs.forEach((p, i) => {
      const k = genPinKey(comp, p);
      if (k === 'x' || k === 'y') ctx.setBitsOut(i, numberToBits(k === 'x' ? x : y, p.width ?? 1));
      else if (k === 'hs' || k === 'vs' || k === 'de' || k === 'fs') ctx.setOut(i, o[k]);
    });
  },
  kernel: { compile: compileGen },
  hdl: genHdl,
  chrono: {
    rows: (comp, name) =>
      comp.outputs.map((p) => {
        const k = genPinKey(comp, p);
        const w = p.width ?? 1;
        const value = w > 1 ? (p.bits ? [...p.bits] : numberToBits(0, w)) : p.value ?? 'X';
        return { key: `${comp.id}_${k}`, name: `${name} ${k.toUpperCase()}${w > 1 ? `[${w}]` : ''}`, kind: 'state' as const, width: w, value };
      }),
  },
  analysis: { role: 'sequential' },
});

export { GEN_HEIGHT, GEN_WIDTH };
