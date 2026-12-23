// Tile and sprite graphics processor: a scrolling tile map background and 64 sprites on its own 256-pixel-wide screen,
// driven over a word bus (ADDR, DIN, DOUT, WE, RE) with a VBLANK output for frame pacing (model.ts, the register map
// in docs/tile-sprite-registers.md), drawn line by line (render.ts) through one pixel screen (draw.ts). The engine and
// the compiled kernel run the same simulate (shared/simKernel.ts), so both keep exactly the same state.
import { registerNamespace } from '../../i18n';
import type { CircuitComponentInstance } from '../../types/circuit';
import { bitsToNumber, numberToBits, type SignalValue } from '../../types/logic';
import { partNamespace, registerPart, type PartAttrEdit, type SimContext } from '../registry';
import { compileSimulate } from '../shared/simKernel';
import { PixelScreen } from '../pixelScreen';
import { paintTs } from './draw';
import { PART_ID } from './id';
import en from './locales/en.json';
import tr from './locales/tr.json';
import {
  TS_DATA_BITS,
  TS_HEIGHTS,
  TS_PIN_LABELS,
  TS_SCALE_MAX,
  TS_SPRITE_LIMITS,
  TS_TIMINGS,
  TS_WIDTH,
  configureTs,
  defaultTs,
  getTsConfig,
  tsFrameClocks,
  tsGeometry,
  tsPinKey,
  tsPinPoints,
  tsRead,
  tsRunOf,
  tsSize,
  tsStep,
  tsVblankPin,
  type TsConfig,
} from './model';
import { t } from './text';
import { edgeByKey } from '../shared/edgeRoles';

registerNamespace(partNamespace(PART_ID), { en, tr });

const def = defaultTs();

/** A new height or scale moves the pins along the bottom edge (they keep their ids); the limit and timing change nothing outside */
function reconfigure(c: CircuitComponentInstance, patch: Partial<TsConfig>): PartAttrEdit | null {
  const cur = getTsConfig(c);
  if ((Object.keys(patch) as (keyof TsConfig)[]).every((k) => cur[k] === patch[k])) return null;
  const next = configureTs(c, patch);
  return 'height' in patch || 'scale' in patch ? { comp: next } : { comp: next, stateOnly: true };
}

/** Option key of a timing (k = -3 .. 6): m3 .. m1, 0 .. 6 */
const timingKey = (k: number) => (k < 0 ? `m${-k}` : String(k));

/**
 * One evaluation. A run is a rising edge when there is no previous clock level or the clock went 0 -> 1. RST = 1
 * puts the registers, beam and screen back to power-on at once; otherwise on an edge a write (WE = 1; an unwired WE
 * counts as 0) stores DIN at ADDR (an unwired ADDR or DIN reads 0, an undefined one writes nothing), then the beam
 * moves one clock. DOUT shows the word at ADDR while RE is 1 (an unwired RE counts as 1) and floats while RE is 0;
 * VBLANK is 1 in the vertical blank while CTRL enables it.
 */
export function simulateTileSprite(comp: CircuitComponentInstance, ctx: SimContext): void {
  const inAt = (k: string) => comp.inputs.findIndex((p) => tsPinKey(comp, p) === k);
  const word = (k: string) => {
    const i = inAt(k);
    const p = comp.inputs[i];
    if (!p || !ctx.isConnected(p.id)) return 0;
    return bitsToNumber(ctx.readBits(i, p.width ?? 1)) ?? -1;
  };
  const level = (k: string): SignalValue | undefined => {
    const i = inAt(k);
    const p = comp.inputs[i];
    return p && ctx.isConnected(p.id) ? ctx.readBits(i, 1)[0] : undefined;
  };
  const clk = ctx.readBits(inAt('clk'), 1)[0];
  const prev = comp.state.lastClk;
  comp.state.lastClk = clk;
  const tick = prev === undefined || (prev === 0 && clk === 1);
  const write = tick && level('we') === 1;
  const addr = word('addr');
  const next = tsStep(comp, level('rst') === 1, tick, write, addr, write ? word('din') : -1);
  if (next !== comp.state.part) comp.state.part = next;
  const cfg = getTsConfig(comp);
  const run = tsRunOf(comp);
  const re = level('re');
  comp.outputs.forEach((p, i) => {
    const k = tsPinKey(comp, p);
    if (k === 'vbl') ctx.setOut(i, tsVblankPin(run, cfg) ? 1 : 0);
    else if (k === 'dout') {
      if (re === 0) ctx.setBitsOut(i, Array<SignalValue>(TS_DATA_BITS).fill('Z'));
      else if (re !== undefined && re !== 1) ctx.setBitsOut(i, Array<SignalValue>(TS_DATA_BITS).fill('X'));
      else if (addr < 0) ctx.setBitsOut(i, Array<SignalValue>(TS_DATA_BITS).fill('X'));
      else ctx.setBitsOut(i, numberToBits(tsRead(run, cfg, addr), TS_DATA_BITS));
    }
  });
}

registerPart({
  id: PART_ID,
  category: 'outputs',
  group: 'displays',
  width: def.width,
  height: def.height,
  inputs: def.inputs,
  outputs: def.outputs,
  create: (comp) => configureTs(comp, {}),
  size: tsSize,
  pinPoints: tsPinPoints,
  // Body: rounded box, the screen frame 12 in and the picture 14 in at `scale` units per pixel, the clock triangle at
  // CLK pointing in, the pin names along the bottom edge
  draw(comp, { cadTheme, isSelected }) {
    const stroke = cadTheme === 'dark' ? '#94a3b8' : '#1e293b';
    const cfg = getTsConfig(comp);
    const { width: W, height: H, screen, pins } = tsGeometry(cfg);
    const SW = screen * TS_WIDTH;
    const SH = screen * cfg.height;
    const run = tsRunOf(comp);
    const frame = run?.front;
    const label = (key: string) => (
      <text key={key} x={pins[key].x} y={H - 4} textAnchor="middle" fill={stroke} style={{ fontSize: key === 'vbl' ? 7 : 8, fontFamily: 'sans-serif' }} className="select-none">
        {key === 'vbl' ? 'VBL' : TS_PIN_LABELS[key]}
      </text>
    );
    const hex = (n: number, d: number) => n.toString(16).toUpperCase().padStart(d, '0');
    return (
      <g>
        <rect x={0} y={0} width={W} height={H} rx={6} fill={cadTheme === 'dark' ? '#0f172a' : '#ffffff'} stroke={isSelected ? '#3b82f6' : stroke} strokeWidth={isSelected ? 3 : 2.5} />
        <rect x={12} y={12} width={SW + 4} height={SH + 4} fill="#000000" stroke={stroke} strokeWidth={2} />
        <PixelScreen
          source={frame}
          look={`${cfg.height}/${cfg.limit}`}
          pw={TS_WIDTH}
          ph={cfg.height}
          paint={(pixels) => frame && paintTs(frame, cfg.height, cfg.limit, pixels)}
          x={14}
          y={14}
          width={SW}
          height={SH}
        />
        <text x={W - 10} y={H - 4} textAnchor="end" fill={stroke} style={{ fontSize: 8, fontFamily: 'sans-serif', fontWeight: 'bold' }} className="select-none">
          {t('meta.badge')}
        </text>
        <path d={`M${pins.clk.x - 6} ${H}L${pins.clk.x} ${H - 8}L${pins.clk.x + 6} ${H}`} fill="none" stroke={stroke} strokeWidth={2} />
        {(['rst', 'we', 're', 'addr', 'din', 'dout', 'vbl'] as const).map(label)}
        <title>
          {`${t('body.title', {
            height: cfg.height,
            scale: cfg.scale,
            limit: cfg.limit,
            clocks: tsFrameClocks(cfg.timing),
            frames: run?.frame ?? 0,
            line: run?.line ?? 0,
            ctrl: hex(run?.ctrl ?? 7, 1),
            sx: run?.sx ?? 0,
            sy: run?.sy ?? 0,
            vaddr: hex(run?.vaddr ?? 0, 4),
          })}\n${t('body.pins')}\n${t('body.registers')}`}
        </title>
      </g>
    );
  },
  attributes: [
    {
      key: 'tsResolution',
      kind: 'select',
      options: TS_HEIGHTS.map((h) => ({ value: h, label: `${TS_WIDTH} × ${h}` })),
      get: (c) => getTsConfig(c).height,
      set: (c, v) => reconfigure(c, { height: Number(v) }),
    },
    {
      key: 'tsScale',
      kind: 'select',
      options: Array.from({ length: TS_SCALE_MAX }, (_, i) => ({ value: i + 1, label: String(i + 1) })),
      get: (c) => getTsConfig(c).scale,
      set: (c, v) => reconfigure(c, { scale: Number(v) }),
    },
    {
      key: 'tsSpriteLimit',
      kind: 'select',
      options: TS_SPRITE_LIMITS.map((n) => ({ value: n, labelKey: `attributes.tsSpriteLimit.options.n${n}` })),
      get: (c) => getTsConfig(c).limit,
      set: (c, v) => reconfigure(c, { limit: Number(v) }),
    },
    {
      key: 'tsTiming',
      kind: 'select',
      options: TS_TIMINGS.map((k) => ({ value: k, labelKey: `attributes.tsTiming.options.${timingKey(k)}` })),
      get: (c) => getTsConfig(c).timing,
      set: (c, v) => reconfigure(c, { timing: Number(v) }),
    },
  ],
  edge: edgeByKey({ rst: 'async', clk: 'clock', we: 'level', re: 'level', addr: 'level', din: 'level' }),
  simulate: simulateTileSprite,
  kernel: { compile: compileSimulate(simulateTileSprite, true) },
  // No HDL: the picture and the video memory live in the simulator. At the top level the chip is the outside world's,
  // like the keyboard: what it reads goes out through output ports, DOUT and VBLANK come in through input ports.
  // Inside an IC nothing answers: DOUT and VBLANK read 0.
  hdl(comp, ctx) {
    const label = comp.label || comp.type;
    const inIdx = (k: string) => comp.inputs.findIndex((p) => tsPinKey(comp, p) === k);
    const outIdx = (k: string) => comp.outputs.findIndex((p) => tsPinKey(comp, p) === k);
    const zeros = (w: number) => (w === 1 ? ctx.zero : ctx.concat(Array.from({ length: w }, () => ctx.bit(ctx.zero))));
    if (ctx.inIc) {
      for (const [k, w] of [['dout', TS_DATA_BITS], ['vbl', 1]] as const) {
        const i = outIdx(k);
        if (i >= 0) ctx.assign(i, zeros(w));
      }
      ctx.comment(t('hdl.icComment', { label }));
      return;
    }
    for (const [k, w] of [['dout', TS_DATA_BITS], ['vbl', 1]] as const) {
      const i = outIdx(k);
      if (i < 0) continue;
      const pn = ctx.topPort(`in_${label}_${k}`, 'in', w, { fallback: 'in_tilesprite', group: k, pins: [comp.outputs[i].id] })!;
      ctx.assign(i, pn);
    }
    for (const k of ['rst', 'clk', 'we', 're', 'addr', 'din']) {
      const i = inIdx(k);
      const pin = i < 0 ? undefined : comp.inputs[i];
      const w = pin?.width ?? 1;
      // an unwired RE counts as 1 in the simulator, the other open pins as 0
      const rhs = !pin || !ctx.attached(i) ? (k === 're' ? ctx.one : zeros(w)) : w === 1 ? ctx.input(i) : ctx.concat(ctx.inputBits(i, true));
      const pn = ctx.topPort(`out_${label}_${k}`, 'out', w, { fallback: 'out_tilesprite', group: k, pins: i < 0 ? [] : [comp.inputs[i].id] })!;
      ctx.assignTo(pn, rhs);
    }
    ctx.comment(t('hdl.comment', { label }));
    ctx.warn(t('hdl.warning', { label }), true);
  },
  chrono: {
    rows: (comp, name) => [
      ...(['addr', 'din', 'we', 're'] as const).map((k) => {
        const p = comp.inputs.find((q) => tsPinKey(comp, q) === k);
        const w = p?.width ?? 1;
        const value = w > 1 ? (p?.bits ? [...p.bits] : Array<SignalValue>(w).fill('X')) : p?.value ?? 'Z';
        return { key: `${comp.id}_${k}`, name: `${name} ${TS_PIN_LABELS[k]}${w > 1 ? `[${w}]` : ''}`, kind: 'output' as const, width: w, value };
      }),
      ...(['dout', 'vbl'] as const).map((k) => {
        const p = comp.outputs.find((q) => tsPinKey(comp, q) === k);
        const w = p?.width ?? 1;
        const value = w > 1 ? (p?.bits ? [...p.bits] : Array<SignalValue>(w).fill('X')) : p?.value ?? 'Z';
        return { key: `${comp.id}_${k}`, name: `${name} ${TS_PIN_LABELS[k]}${w > 1 ? `[${w}]` : ''}`, kind: 'input' as const, width: w, value };
      }),
    ],
  },
  // A display with a bus: no logic of its own (the picture and the memory are the outside world's in the HDL)
  analysis: { role: 'output', noDelay: true },
  // DOUT and VBLANK come from its memory and beam: no formula
  boolean: { hidden: true },
  test: {
    unsupportedInput: () => t('test.unsupported'),
  },
  fpga: { noResource: true },
});
