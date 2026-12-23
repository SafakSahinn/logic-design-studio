// 3D graphics chip: draws rotating 3D shapes (triangle, square, pyramid, cube, custom triangles) on its own screen,
// one command per clock edge (model.ts), double buffered (PRESENT shows the finished picture), rendered with integer
// fixed-point math (render.ts) through one pixel screen (draw.ts), on the engine and the compiled kernel (kernel.ts).
import { registerNamespace } from '../../i18n';
import type { CircuitComponentInstance } from '../../types/circuit';
import { bitsToNumber, numberToBits, type SignalValue } from '../../types/logic';
import { partNamespace, registerPart, type PartAttrEdit } from '../registry';
import { PixelScreen } from '../pixelScreen';
import { paintG3d } from './draw';
import { PART_ID } from './id';
import { compileG3d } from './kernel';
import en from './locales/en.json';
import tr from './locales/tr.json';
import {
  G3D_COLOR_MODELS,
  G3D_RESOLUTIONS,
  G3D_SCALE_MAX,
  configureG3d,
  defaultG3d,
  g3dGeometry,
  g3dPinKey,
  g3dPinPoints,
  g3dRunOf,
  g3dSize,
  g3dStep,
  getG3dConfig,
  type G3dConfig,
} from './model';
import { t } from './text';
import { edgeByKey } from '../shared/edgeRoles';

registerNamespace(partNamespace(PART_ID), { en, tr });

const def = defaultG3d();

/** A new size or scale moves the pins along the bottom edge (they keep their ids); new colours change nothing outside */
function reconfigure(c: CircuitComponentInstance, patch: Partial<G3dConfig>): PartAttrEdit | null {
  const cur = getG3dConfig(c);
  if ((Object.keys(patch) as (keyof G3dConfig)[]).every((k) => cur[k] === patch[k])) return null;
  const next = configureG3d(c, patch);
  return 'color' in patch ? { comp: next, stateOnly: true } : { comp: next };
}

registerPart({
  id: PART_ID,
  category: 'outputs',
  group: 'displays',
  width: def.width,
  height: def.height,
  inputs: def.inputs,
  outputs: [],
  create: (comp) => configureG3d(comp, {}),
  size: g3dSize,
  pinPoints: g3dPinPoints,
  // Body: rounded box, the screen frame 12 in and the picture 14 in at 2 * scale units per pixel, the clock triangle
  // at CLK pointing in, the pin names along the bottom edge
  draw(comp, { cadTheme, isSelected }) {
    const stroke = cadTheme === 'dark' ? '#94a3b8' : '#1e293b';
    const cfg = getG3dConfig(comp);
    const { width: W, height: H, screen, pins } = g3dGeometry(cfg);
    const SW = screen * cfg.width;
    const SH = screen * cfg.height;
    const run = g3dRunOf(comp);
    const list = run?.front.length ? run.front : undefined;
    const label = (key: string, text: string) => (
      <text key={key} x={pins[key].x} y={H - 4} textAnchor="middle" fill={stroke} style={{ fontSize: 8, fontFamily: 'sans-serif' }} className="select-none">
        {text}
      </text>
    );
    const model = G3D_COLOR_MODELS.find((m) => m.id === cfg.color)?.circ ?? cfg.color;
    return (
      <g>
        <rect x={0} y={0} width={W} height={H} rx={6} fill={cadTheme === 'dark' ? '#0f172a' : '#ffffff'} stroke={isSelected ? '#3b82f6' : stroke} strokeWidth={isSelected ? 3 : 2.5} />
        <rect x={12} y={12} width={SW + 4} height={SH + 4} fill="#000000" stroke={stroke} strokeWidth={2} />
        <PixelScreen
          source={list}
          look={cfg.color}
          pw={cfg.width}
          ph={cfg.height}
          paint={(pixels, w, h) => list && paintG3d(list, cfg.color, pixels, w, h)}
          x={14}
          y={14}
          width={SW}
          height={SH}
        />
        <text x={W - 10} y={H - 4} textAnchor="end" fill={stroke} style={{ fontSize: 8, fontFamily: 'sans-serif', fontWeight: 'bold' }} className="select-none">
          3D
        </text>
        <path d={`M${pins.clk.x - 6} ${H}L${pins.clk.x} ${H - 8}L${pins.clk.x + 6} ${H}`} fill="none" stroke={stroke} strokeWidth={2} />
        {label('rst', 'RST')}
        {label('we', 'WE')}
        {label('cmd', 'CMD')}
        {label('data', 'DATA')}
        <title>{`${t('body.title', { width: cfg.width, height: cfg.height, model, scale: cfg.scale, frames: run?.frames ?? 0, entries: run?.front.length ?? 0 })}\n${t('body.pins')}`}</title>
      </g>
    );
  },
  attributes: [
    {
      key: 'g3dResolution',
      kind: 'select',
      options: G3D_RESOLUTIONS.map(([w, h]) => ({ value: `${w}x${h}`, label: `${w} × ${h}` })),
      get: (c) => {
        const { width, height } = getG3dConfig(c);
        return `${width}x${height}`;
      },
      set: (c, v) => {
        const [width, height] = String(v).split('x').map(Number);
        return reconfigure(c, { width, height });
      },
    },
    {
      key: 'g3dColor',
      kind: 'select',
      options: G3D_COLOR_MODELS.map((m) => ({ value: m.id, labelKey: `attributes.g3dColor.options.${m.id}` })),
      get: (c) => getG3dConfig(c).color,
      set: (c, v) => reconfigure(c, { color: v as G3dConfig['color'] }),
    },
    {
      key: 'g3dScale',
      kind: 'select',
      options: Array.from({ length: G3D_SCALE_MAX }, (_, i) => ({ value: i + 1, label: String(i + 1) })),
      get: (c) => getG3dConfig(c).scale,
      set: (c, v) => reconfigure(c, { scale: Number(v) }),
    },
  ],
  edge: edgeByKey({ rst: 'async', clk: 'clock', we: 'level', cmd: 'level', data: 'level' }),
  // State.tick as the RGB video: a run is a rising edge when there is no previous clock level or the clock went
  // 0 -> 1. RST = 1 goes back to power-on at once; otherwise on an edge with WE = 1 (an unwired WE counts as 1) the
  // command on CMD runs with DATA (an unwired one reads 0; an undefined CMD or DATA runs nothing)
  simulate(comp, ctx) {
    const at = (k: string) => comp.inputs.findIndex((p) => g3dPinKey(comp, p) === k);
    const word = (k: string) => {
      const i = at(k);
      const p = comp.inputs[i];
      if (!p || !ctx.isConnected(p.id)) return 0;
      return bitsToNumber(ctx.readBits(i, p.width ?? 1)) ?? -1;
    };
    const level = (k: string) => {
      const i = at(k);
      const p = comp.inputs[i];
      return p && ctx.isConnected(p.id) ? ctx.readBits(i, 1)[0] : undefined;
    };
    const clk = ctx.readBits(at('clk'), 1)[0];
    const prev = comp.state.lastClk;
    comp.state.lastClk = clk;
    const tick = prev === undefined || (prev === 0 && clk === 1);
    const we = level('we');
    const write = tick && (we === undefined || we === 1);
    const next = g3dStep(comp, level('rst') === 1, write, write ? word('cmd') : -1, write ? word('data') : -1);
    if (next !== comp.state.part) comp.state.part = next;
  },
  kernel: { compile: compileG3d },
  // No HDL: the picture lives in the simulator. At the top level the chip is the outside world's, like the RGB video:
  // everything it reads goes out through output ports for an outside renderer. Inside an IC it reads nothing.
  hdl(comp, ctx) {
    const label = comp.label || comp.type;
    if (ctx.inIc) {
      ctx.comment(t('hdl.icComment', { label }));
      return;
    }
    const inIdx = (k: string) => comp.inputs.findIndex((p) => g3dPinKey(comp, p) === k);
    const outPort = (k: string, w: number, rhs: string) => {
      const i = inIdx(k);
      const pn = ctx.topPort(`out_${label}_${k}`, 'out', w, { fallback: 'out_g3d', group: k, pins: i < 0 ? [] : [comp.inputs[i].id] })!;
      ctx.assignTo(pn, rhs);
    };
    for (const k of ['rst', 'clk', 'we']) {
      const i = inIdx(k);
      // an unwired WE counts as 1 in the simulator
      outPort(k, 1, i < 0 ? ctx.zero : ctx.input(i, false, k === 'we' ? ctx.one : ctx.zero));
    }
    for (const k of ['cmd', 'data']) {
      const i = inIdx(k);
      const pin = i < 0 ? undefined : comp.inputs[i];
      const w = pin?.width ?? 1;
      const zeros = ctx.concat(numberToBits(0, w).map(() => ctx.bit(ctx.zero)));
      if (!pin || !ctx.attached(i)) outPort(k, w, zeros);
      else {
        if (!ctx.defined(i)) ctx.comment(t('hdl.undefined', { label, pin: k.toUpperCase() }));
        outPort(k, w, ctx.concat(ctx.inputBits(i, true)));
      }
    }
    ctx.comment(t('hdl.comment', { label }));
    ctx.warn(t('hdl.warning', { label }), true);
  },
  chrono: {
    rows: (comp, name) =>
      (['cmd', 'data', 'we', 'rst'] as const).map((k) => {
        const p = comp.inputs.find((q) => g3dPinKey(comp, q) === k);
        const w = p?.width ?? 1;
        const value = w > 1 ? (p?.bits ? [...p.bits] : Array<SignalValue>(w).fill('X')) : p?.value ?? 'Z';
        return { key: `${comp.id}_${k}`, name: `${name} ${k.toUpperCase()}${w > 1 ? `[${w}]` : ''}`, kind: 'output' as const, width: w, value };
      }),
  },
  // A display: no logic (the picture is the outside world's in the HDL)
  analysis: { role: 'output', noDelay: true },
  fpga: { noResource: true },
});
