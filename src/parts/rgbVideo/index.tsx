// RGB Video: a pixel screen; on the rising clock edge with WE at 1 it paints
// pixel (X, Y) in the DATA colour, RST turns it black (asynchronously or with the clock). Aşama 5d part, moved into
// the registry in Aşama 7e-10d.
import { registerNamespace } from '../../i18n';
import type { CircuitComponentInstance } from '../../types/circuit';
import { bitsToNumber, numberToBits, type SignalValue } from '../../types/logic';
import { partNamespace, registerPart, type PartAttrEdit } from '../registry';
import { PixelScreen } from '../pixelScreen';
import { releasePages } from '../shared/pages';
import { paintVideo } from './draw';
import { compileVideo } from './kernel';
import { PART_ID } from './id';
import en from './locales/en.json';
import tr from './locales/tr.json';
import {
  VIDEO_COLOR_MODELS,
  VIDEO_RESOLUTIONS,
  VIDEO_SCALE_MAX,
  VIDEO_SIZE_MAX,
  VIDEO_SIZE_MIN,
  configureVideoPins,
  defaultVideo,
  getVideoConfig,
  videoGeometry,
  videoPinKey,
  videoPinPoints,
  videoRgb,
  videoShownPages,
  videoSize,
  videoWrite,
  type VideoConfig,
} from './model';
import { t } from './text';
import { edgeByKey } from '../shared/edgeRoles';

registerNamespace(partNamespace(PART_ID), { en, tr });

const def = defaultVideo();

/**
 * A new size or scale moves the pins along the bottom edge (the top-left corner stays, the pins keep their ids so
 * their wires follow); a new colour model only changes DATA's width; reset and cursor change nothing on the outside
 */
function reconfigure(c: CircuitComponentInstance, patch: Partial<VideoConfig>): PartAttrEdit | null {
  const cur = getVideoConfig(c);
  if ((Object.keys(patch) as (keyof VideoConfig)[]).every((k) => cur[k] === patch[k])) return null;
  let next = configureVideoPins(c, patch);
  // a new size picks the matching list entry again
  if (('width' in patch || 'height' in patch) && next.state.videoCustom) next = { ...next, state: { ...next.state, videoCustom: undefined } };
  if (!('width' in patch || 'height' in patch || 'scale' in patch || 'color' in patch || 'frame' in patch)) return { comp: next, stateOnly: true };
  return { comp: next };
}

/** Resolution choice: one of the list or 'custom' (any other size, "Custom") */
const resolutionOf = (c: CircuitComponentInstance): string => {
  const { width, height } = getVideoConfig(c);
  return !c.state.videoCustom && VIDEO_RESOLUTIONS.some(([w, h]) => w === width && h === height) ? `${width}x${height}` : 'custom';
};

const sizeRow = (key: 'width' | 'height') => ({
  key: key === 'width' ? 'videoWidth' : 'videoHeight',
  kind: 'int' as const,
  visible: (c: CircuitComponentInstance) => resolutionOf(c) === 'custom',
  get: (c: CircuitComponentInstance) => getVideoConfig(c)[key],
  set: (c: CircuitComponentInstance, v: string | number) =>
    reconfigure(c, { [key]: Math.min(VIDEO_SIZE_MAX, Math.max(VIDEO_SIZE_MIN, Math.round(Number(v)))) }),
});

registerPart({
  id: PART_ID,
  category: 'outputs',
  group: 'displays',
  width: def.width,
  height: def.height,
  inputs: def.inputs,
  outputs: [],
  create: (comp) => configureVideoPins(comp, {}),
  size: videoSize,
  pinPoints: videoPinPoints,
  // Body (x2): rounded box, the screen frame 12 in and the image 14 in at 2 * scale
  // units per pixel, the clock triangle at CLK pointing in, and the blinking cursor (1 s on, 1 s off)
  // on the last (X, Y) in the colour on DATA. Pin names are ours.
  draw(comp, { cadTheme, isSelected }) {
    const io5Stroke = cadTheme === 'dark' ? '#94a3b8' : '#1e293b';
    const cfg = getVideoConfig(comp);
    const { width: W, height: H, pins } = videoGeometry(cfg);
    const px = 2 * cfg.scale;
    const SW = px * cfg.width;
    const SH = px * cfg.height;
    // with the frame latch, the image latched at the last FR edge (until the first one, the painted one)
    const pages = videoShownPages(comp);
    const vx = comp.state.videoX ?? -1;
    const vy = comp.state.videoY ?? -1;
    const showCursor = cfg.cursor && vx >= 0 && vx < cfg.width && vy >= 0 && vy < cfg.height;
    const model = VIDEO_COLOR_MODELS.find((m) => m.id === cfg.color)?.circ ?? cfg.color;
    const label = (key: string, text: string) => (
      <text key={key} x={pins[key].x} y={H - 4} textAnchor="middle" fill={io5Stroke} style={{ fontSize: 8, fontFamily: 'sans-serif' }} className="select-none">
        {text}
      </text>
    );
    return (
      <g>
        <rect x={0} y={0} width={W} height={H} rx={6} fill={cadTheme === 'dark' ? '#0f172a' : '#ffffff'} stroke={isSelected ? '#3b82f6' : io5Stroke} strokeWidth={isSelected ? 3 : 2.5} />
        <rect x={12} y={12} width={SW + 4} height={SH + 4} fill="#000000" stroke={io5Stroke} strokeWidth={2} />
        <PixelScreen
          source={pages}
          pw={cfg.width}
          ph={cfg.height}
          paint={(pixels, w, h) => pages && paintVideo(pages, pixels, w, h)}
          x={14}
          y={14}
          width={SW}
          height={SH}
        />
        {showCursor && (
          <rect x={14 + vx * px} y={14 + vy * px} width={px} height={px} fill={`#${videoRgb(cfg.color, comp.state.videoData ?? -1).toString(16).padStart(6, '0')}`}>
            <animate attributeName="opacity" values="1;0" dur="2s" calcMode="discrete" repeatCount="indefinite" />
          </rect>
        )}
        <path d={`M${pins.clk.x - 6} ${H}L${pins.clk.x} ${H - 8}L${pins.clk.x + 6} ${H}`} fill="none" stroke={io5Stroke} strokeWidth={2} />
        {label('rst', 'RST')}
        {label('we', 'WE')}
        {label('x', 'X')}
        {label('y', 'Y')}
        {label('data', 'DATA')}
        {cfg.frame && label('fr', 'FR')}
        <title>{t('body.title', { width: cfg.width, height: cfg.height, model, scale: cfg.scale, x: vx < 0 ? '?' : vx, y: vy < 0 ? '?' : vy })}</title>
      </g>
    );
  },
  attributes: [
    {
      key: 'videoResolution',
      kind: 'select',
      options: [
        ...VIDEO_RESOLUTIONS.map(([w, h]) => ({ value: `${w}x${h}`, label: `${w} × ${h}` })),
        { value: 'custom', labelKey: 'attributes.videoResolution.options.custom' },
      ],
      get: resolutionOf,
      set: (c, v) => {
        if (v === resolutionOf(c)) return null;
        // "Custom" keeps the size and offers the width / height fields
        if (v === 'custom') return { comp: { ...c, state: { ...c.state, videoCustom: true } }, stateOnly: true };
        const [w, h] = String(v).split('x').map(Number);
        const base = c.state.videoCustom ? { ...c, state: { ...c.state, videoCustom: undefined } } : c;
        return reconfigure(base, { width: w, height: h }) ?? { comp: base, stateOnly: true };
      },
    },
    sizeRow('width'),
    sizeRow('height'),
    {
      key: 'videoColor',
      kind: 'select',
      options: VIDEO_COLOR_MODELS.map((m) => ({ value: m.id, labelKey: `attributes.videoColor.options.${m.id}` })),
      get: (c) => getVideoConfig(c).color,
      set: (c, v) => reconfigure(c, { color: v as VideoConfig['color'] }),
    },
    {
      key: 'videoReset',
      kind: 'buttons',
      options: (['async', 'sync'] as const).map((value) => ({ value, labelKey: `attributes.videoReset.options.${value}` })),
      get: (c) => getVideoConfig(c).reset,
      set: (c, v) => reconfigure(c, { reset: v === 'sync' ? 'sync' : 'async' }),
    },
    {
      key: 'videoCursor',
      kind: 'buttons',
      options: (['on', 'off'] as const).map((value) => ({ value, labelKey: `attributes.videoCursor.options.${value}` })),
      get: (c) => (getVideoConfig(c).cursor ? 'on' : 'off'),
      set: (c, v) => reconfigure(c, { cursor: v === 'on' }),
    },
    {
      key: 'videoScale',
      kind: 'select',
      options: Array.from({ length: VIDEO_SCALE_MAX }, (_, i) => ({ value: i + 1, label: String(i + 1) })),
      get: (c) => getVideoConfig(c).scale,
      set: (c, v) => reconfigure(c, { scale: Number(v) }),
    },
    {
      key: 'videoFrameLatch',
      kind: 'buttons',
      options: (['on', 'off'] as const).map((value) => ({ value, labelKey: `attributes.videoFrameLatch.options.${value}` })),
      get: (c) => (getVideoConfig(c).frame ? 'on' : 'off'),
      set: (c, v) => reconfigure(c, { frame: v === 'on' }),
    },
  ],
  edge: edgeByKey({ rst: 'async', clk: 'clock', we: 'level', x: 'level', y: 'level', data: 'level', fr: 'clock' }),
  // Video.propagate: X, Y and DATA are read every run (an undefined value is -1, an unwired end reads NIL = 0) and
  // kept for the cursor. State.tick counts a run as a rising edge when there is no previous clock level (a new State:
  // first run, new size) or the clock went 0 -> 1; on it, WE = 1 paints the pixel (outside the screen nothing
  // happens), and with synchronous reset RST = 1 then blackens the screen. Asynchronous reset: RST = 1 blackens it on
  // every run. Frame latch (ours, off by default): FR is read every run like CLK; a 0 -> 1 change (not the first run)
  // copies the painted image to the shown one after this run's write and reset, so a pixel written on the same edge
  // is in the frame. RST blackens the shown image too (the screen goes black at once either way).
  simulate(comp, ctx) {
    const at = (k: string) => comp.inputs.findIndex((p) => videoPinKey(comp, p) === k);
    const cfg = getVideoConfig(comp);
    const value = (k: string) => {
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
    const x = value('x');
    const y = value('y');
    const data = value('data');
    if (comp.state.videoX !== x) comp.state.videoX = x;
    if (comp.state.videoY !== y) comp.state.videoY = y;
    if (comp.state.videoData !== data) comp.state.videoData = data;
    const clk = ctx.readBits(at('clk'), 1)[0];
    const prev = comp.state.lastClk;
    comp.state.lastClk = clk;
    const tick = prev === undefined || (prev === 0 && clk === 1);
    let frEdge = false;
    if (cfg.frame) {
      const fr = ctx.readBits(at('fr'), 1)[0];
      frEdge = comp.state.lastFr === 0 && fr === 1;
      comp.state.lastFr = fr;
    }
    const rst = level('rst') === 1;
    if (tick && level('we') === 1) {
      if (x >= 0 && x < cfg.width && y >= 0 && y < cfg.height) videoWrite(comp, y * cfg.width + x, videoRgb(cfg.color, data));
      if (cfg.reset === 'sync' && rst) {
        comp.state.videoPages = undefined;
        if (cfg.frame) comp.state.videoShown = null;
      }
    }
    if (cfg.reset === 'async' && rst) {
      if (comp.state.videoPages) comp.state.videoPages = undefined;
      if (cfg.frame && comp.state.videoShown !== null) comp.state.videoShown = null;
    }
    if (frEdge) {
      // the shown image shares the painted pages: they are released so the next write copies them first
      comp.state.videoShown = comp.state.videoPages ?? null;
      releasePages();
    }
  },
  // Test vectors start from power-on: the screen shows the painted image again until the next FR edge
  resetState(comp) {
    if (!getVideoConfig(comp).frame) return;
    delete comp.state.videoShown;
    delete comp.state.lastFr;
  },
  // The compiled kernel runs the same rules on bit planes (kernel.ts)
  kernel: { compile: compileVideo },
  // The RGB Video has no HDL (its image lives in the simulator). At the top level the screen is the
  // outside world's, like the terminal: everything it reads goes out through output ports and an external display
  // driver (a VGA / HDMI controller with a frame buffer) shows the picture. Inside an IC it reads nothing.
  hdl(comp, ctx) {
    const label = comp.label || comp.type;
    if (ctx.inIc) {
      ctx.comment(t('hdl.icComment', { label }));
      return;
    }
    const cfg = getVideoConfig(comp);
    const inIdx = (k: string) => comp.inputs.findIndex((p) => videoPinKey(comp, p) === k);
    // RST / CLK / WE: an open or undefined level is not 1 in the simulator (no reset, no write, no edge)
    const ctrl = (k: string) => {
      const i = inIdx(k);
      return i < 0 ? ctx.zero : ctx.input(i, false, ctx.zero);
    };
    // X / Y / DATA: an unwired input reads 0, a word with any undefined bit -1 (all bits 1 at the pin width)
    const word = (k: string): { w: number; rhs: string } => {
      const i = inIdx(k);
      const pin = i < 0 ? undefined : comp.inputs[i];
      const w = pin?.width ?? 1;
      const all = (v: 0 | 1) => (w === 1 ? (v ? ctx.one : ctx.zero) : ctx.concat(numberToBits(v ? 2 ** w - 1 : 0, w).map((b) => ctx.bit(b === 1 ? ctx.one : ctx.zero))));
      if (!pin || !ctx.attached(i)) return { w, rhs: all(0) };
      if (!ctx.defined(i)) {
        const pinName = k.toUpperCase();
        const atari = k === 'data' && cfg.color === 'atari';
        ctx.comment(t(atari ? 'hdl.undefinedAtari' : k === 'data' ? 'hdl.undefinedData' : 'hdl.undefinedCoord', { label, pin: pinName }));
        // All ones is a pixel on the screen when the size is a power of two; the Atari table has no entry 127
        const size = k === 'x' ? cfg.width : k === 'y' ? cfg.height : 0;
        if (size && 2 ** w - 1 < size) ctx.warn(t(k === 'x' ? 'hdl.undefinedXWarning' : 'hdl.undefinedYWarning', { label, pin: pinName, value: 2 ** w - 1 }), true);
        if (atari) ctx.warn(t('hdl.undefinedAtariWarning', { label }), true);
        return { w, rhs: all(1) };
      }
      return { w, rhs: ctx.concat(ctx.inputBits(i, true)) };
    };
    const outPort = (k: string, w: number, rhs: string) => {
      const i = inIdx(k);
      const pn = ctx.topPort(`out_${label}_${k}`, 'out', w, { fallback: 'out_video', group: k, pins: i < 0 ? [] : [comp.inputs[i].id] })!;
      ctx.assignTo(pn, rhs);
    };
    outPort('rst', 1, ctrl('rst'));
    outPort('clk', 1, ctrl('clk'));
    outPort('we', 1, ctrl('we'));
    // the frame latch's FR goes out like CLK: the outside driver swaps its frame buffers on its rising edge
    if (cfg.frame) outPort('fr', 1, ctrl('fr'));
    for (const k of ['x', 'y', 'data']) {
      const { w, rhs } = word(k);
      outPort(k, w, rhs);
    }
    const model = VIDEO_COLOR_MODELS.find((m) => m.id === cfg.color)!;
    ctx.comment(t('hdl.comment', { label, width: cfg.width, height: cfg.height, model: model.circ, reset: t(cfg.reset === 'sync' ? 'hdl.resetSync' : 'hdl.resetAsync') }));
    if (cfg.frame) ctx.comment(t('hdl.frameComment', { label }));
    ctx.warn(t('hdl.warning', { label }), true);
  },
  chrono: {
    // the data and strobe lines the circuit gives it, read like an LED bar
    rows: (comp, name) =>
      (getVideoConfig(comp).frame ? ['x', 'y', 'data', 'we', 'rst', 'fr'] : ['x', 'y', 'data', 'we', 'rst']).map((k) => {
        const p = comp.inputs.find((q) => videoPinKey(comp, q) === k);
        const w = p?.width ?? 1;
        const value = w > 1 ? (p?.bits ? [...p.bits] : Array<SignalValue>(w).fill('X')) : p?.value ?? 'Z';
        return { key: `${comp.id}_${k}`, name: `${name} ${k.toUpperCase()}${w > 1 ? `[${w}]` : ''}`, kind: 'output' as const, width: w, value };
      }),
  },
  // A display: no logic (the screen is the outside world's in the HDL, like the terminal)
  analysis: { role: 'output', noDelay: true },
  fpga: { noResource: true },
});
