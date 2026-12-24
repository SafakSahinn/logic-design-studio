// VGA monitor: rebuilds the picture from HS, VS and R / G / B as a real monitor does (sync processor in model.ts),
// shows the mode it locked on, "no signal" or "out of range", and rolls when it is not locked. The raster lives in
// comp.state.videoPages (drawn through draw.ts), on the engine and the compiled kernel (kernel.ts).
import type { ReactNode } from 'react';
import { registerNamespace } from '../../i18n';
import type { CircuitComponentInstance } from '../../types/circuit';
import { bitsToNumber, type SignalValue } from '../../types/logic';
import { partNamespace, registerPart, type PartAttrEdit } from '../registry';
import { writablePage } from '../shared/pages';
import { VIDEO_PAGE_SIZE } from '../rgbVideo/model';
import { timingOfMode, vgaMode, vTotalOf } from '../vgaTiming/modes';
import { PixelScreen } from '../pixelScreen';
import { paintMonitor } from './draw';
import { PART_ID } from './id';
import { compileMon } from './kernel';
import en from './locales/en.json';
import tr from './locales/tr.json';
import {
  MON_BITS,
  MON_LOCKED,
  MON_NO_SIGNAL,
  MON_OUT_OF_RANGE,
  MON_SEARCHING,
  MON_SIZES,
  MON_VIEWS,
  activeLevel,
  channel8,
  configureMon,
  defaultMon,
  getMonConfig,
  monGeometry,
  monGuess,
  monPartState,
  monPinKey,
  monPinPoints,
  monRunOf,
  monSample,
  monSize,
  monWindow,
  modeWindow,
  type MonConfig,
  type MonRun,
} from './model';
import { t } from './text';
import { edgeByKey } from '../shared/edgeRoles';

registerNamespace(partNamespace(PART_ID), { en, tr });

const def = defaultMon();

/** A new size moves the pins; a new channel width changes R / G / B's width; the view changes nothing outside */
function reconfigure(c: CircuitComponentInstance, patch: Partial<MonConfig>): PartAttrEdit | null {
  const cur = getMonConfig(c);
  if ((Object.keys(patch) as (keyof MonConfig)[]).every((k) => cur[k] === patch[k])) return null;
  const next = configureMon(c, patch);
  return 'view' in patch ? { comp: next, stateOnly: true } : { comp: next };
}

const pol = (p: number) => (p ? '+' : '−');

/** The status line: the mode and polarities, or what the monitor is doing */
function statusText(run: MonRun | undefined): string {
  const st = run?.status ?? MON_NO_SIGNAL;
  if (st === MON_NO_SIGNAL) return t('osd.noSignal');
  const m = run?.mode ? vgaMode(run.mode) : undefined;
  if (st === MON_LOCKED && m) return t('osd.locked', { width: m.width, height: m.height, refresh: Math.round(m.refresh), h: pol(run!.hPol), v: pol(run!.vPol) });
  if (st === MON_OUT_OF_RANGE) return t('osd.outOfRangeLine', { line: run!.lockL, lines: run!.lockF });
  const line = run!.lastLine || '?';
  const lines = run!.lastFrame || '?';
  return run!.lockL > 0 ? t('osd.unlocked', { line, lines }) : t('osd.searching', { line, lines });
}

registerPart({
  id: PART_ID,
  category: 'outputs',
  group: 'displays',
  width: def.width,
  height: def.height,
  inputs: def.inputs,
  outputs: [],
  create: (comp) => configureMon(comp, {}),
  size: monSize,
  pinPoints: monPinPoints,
  // Body: the monitor case, the panel 14 in (black), the picture scaled to fill it, big OSD messages on the panel
  // when there is no picture, the status line under the panel and the pin names along the bottom edge
  draw(comp, { cadTheme, isSelected }) {
    const stroke = cadTheme === 'dark' ? '#94a3b8' : '#1e293b';
    const cfg = getMonConfig(comp);
    const { width: W, height: H, panel: P, pins } = monGeometry(cfg);
    const run = monRunOf(comp);
    const status = run?.status ?? MON_NO_SIGNAL;
    const signal = cfg.view === 'signal';
    // detecting (never locked yet): the frame being measured, with the mode the measurements point to, dimmed
    const detecting = status === MON_SEARCHING && (run?.lockL ?? 0) === 0 && (run?.pvL ?? 0) > 0;
    const guess = detecting ? monGuess(run) : undefined;
    const L = detecting ? run!.pvL : run?.lockL ?? 0;
    const F = detecting ? run!.lastFrame || (guess ? vTotalOf(timingOfMode(guess)) : 0) : run?.lockF ?? 0;
    const win = detecting ? (guess ? modeWindow(guess) : null) : monWindow(run);
    const showPicture = L > 0 && F > 0 && status !== MON_NO_SIGNAL && (signal || win !== null);
    const pages = showPicture ? comp.state.videoPages : undefined;
    const box = signal || !win ? { x: 0, y: 0, width: L, height: F } : win;
    const label = (key: string, text: string) => (
      <text key={key} x={pins[key].x} y={H - 4} textAnchor="middle" fill={stroke} style={{ fontSize: 8, fontFamily: 'sans-serif' }} className="select-none">
        {text}
      </text>
    );
    const osd = (lines: string[], color: string) => (
      <g>
        {lines.map((line, i) => (
          <text
            key={i}
            x={P.x + P.width / 2}
            y={P.y + P.height / 2 + (i - (lines.length - 1) / 2) * 14 + 4}
            textAnchor="middle"
            fill={color}
            style={{ fontSize: i === 0 ? 12 : 9, fontFamily: 'monospace', fontWeight: i === 0 ? 'bold' : 'normal' }}
            className="select-none"
          >
            {line}
          </text>
        ))}
      </g>
    );
    let message: ReactNode = null;
    if (status === MON_NO_SIGNAL) message = osd([t('osd.noSignal'), t('osd.noSignalHint')], '#e2e8f0');
    else if (status === MON_OUT_OF_RANGE && !signal) message = osd([t('osd.outOfRange'), t('osd.outOfRangeLine', { line: L, lines: F }), t('osd.outOfRangeHint')], '#fbbf24');
    else if (status === MON_SEARCHING && (run?.lockL ?? 0) === 0) message = osd([t('osd.detecting'), t('osd.measured', { line: run?.lastLine || '?', lines: run?.lastFrame || '?' })], '#e2e8f0');
    else if (status === MON_SEARCHING && !win && !signal) message = osd([t('osd.notLocked')], '#fbbf24');
    const notLockedBadge = !detecting && status === MON_SEARCHING && L > 0 && (win || signal);
    return (
      <g>
        <rect x={0} y={0} width={W} height={H} rx={8} fill={cadTheme === 'dark' ? '#1e293b' : '#e2e8f0'} stroke={isSelected ? '#3b82f6' : stroke} strokeWidth={isSelected ? 3 : 2.5} />
        <rect x={P.x - 2} y={P.y - 2} width={P.width + 4} height={P.height + 4} fill="#000000" stroke={stroke} strokeWidth={2} />
        {showPicture && (
          <PixelScreen
            source={pages}
            look={`${signal}|${L}|${F}|${box.x}|${box.y}|${box.width}|${box.height}`}
            pw={box.width}
            ph={box.height}
            paint={(pixels, w, h) => pages && paintMonitor(pages, L, box.x, box.y, signal, pixels, w, h)}
            x={P.x}
            y={P.y}
            width={P.width}
            height={P.height}
          />
        )}
        {showPicture && signal && win && (
          <rect
            x={P.x + (win.x * P.width) / L}
            y={P.y + (win.y * P.height) / F}
            width={(win.width * P.width) / L}
            height={(win.height * P.height) / F}
            fill="none"
            stroke="#22c55e"
            strokeWidth={1}
            strokeDasharray="3 2"
          />
        )}
        {showPicture && detecting && <rect x={P.x} y={P.y} width={P.width} height={P.height} fill="#000000" opacity={0.5} />}
        {message}
        {notLockedBadge && (
          <text x={P.x + 6} y={P.y + 14} fill="#fbbf24" style={{ fontSize: 10, fontFamily: 'monospace', fontWeight: 'bold' }} className="select-none">
            {t('osd.notLocked')}
          </text>
        )}
        <circle cx={P.x + P.width - 4} cy={P.y + P.height + 12} r={3} fill={status === MON_LOCKED ? '#22c55e' : status === MON_NO_SIGNAL ? '#64748b' : '#f59e0b'} />
        <text x={P.x} y={P.y + P.height + 15} fill={stroke} style={{ fontSize: 8, fontFamily: 'monospace' }} className="select-none">
          {statusText(run)}
        </text>
        <path d={`M${pins.clk.x - 6} ${H}L${pins.clk.x} ${H - 8}L${pins.clk.x + 6} ${H}`} fill="none" stroke={stroke} strokeWidth={2} />
        {label('hs', 'HS')}
        {label('vs', 'VS')}
        {label('r', 'R')}
        {label('g', 'G')}
        {label('b', 'B')}
        <title>{`${t('body.title', { status: statusText(run), line: run?.lastLine || '?', lines: run?.lastFrame || '?', hPol: run && activeLevel(run.hHi, run.hLo) >= 0 ? pol(activeLevel(run.hHi, run.hLo)) : '?', vPol: run && activeLevel(run.vHi, run.vLo) >= 0 ? pol(activeLevel(run.vHi, run.vLo)) : '?' })}\n${t('body.pins', { bits: cfg.bits })}`}</title>
      </g>
    );
  },
  attributes: [
    {
      key: 'vgaMonView',
      kind: 'buttons',
      options: MON_VIEWS.map((value) => ({ value, labelKey: `attributes.vgaMonView.options.${value}` })),
      get: (c) => getMonConfig(c).view,
      set: (c, v) => reconfigure(c, { view: v as MonConfig['view'] }),
    },
    {
      key: 'vgaMonBits',
      kind: 'select',
      options: MON_BITS.map((b) => ({ value: b, label: `${b}` })),
      get: (c) => getMonConfig(c).bits,
      set: (c, v) => reconfigure(c, { bits: Number(v) }),
    },
    {
      key: 'vgaMonSize',
      kind: 'select',
      options: MON_SIZES.map((value) => ({ value, labelKey: `attributes.vgaMonSize.options.${value}` })),
      get: (c) => getMonConfig(c).size,
      set: (c, v) => reconfigure(c, { size: v as MonConfig['size'] }),
    },
  ],
  edge: edgeByKey({ clk: 'clock', hs: 'level', vs: 'level', r: 'level', g: 'level', b: 'level' }),
  // A run is a sample when the clock went 0 -> 1 (the first evaluation is no edge): HS / VS as levels (an unwired or
  // undefined one reads 0), R / G / B at the channel width (unwired or undefined: 0), into the sync processor
  simulate(comp, ctx) {
    const at = (k: string) => comp.inputs.findIndex((p) => monPinKey(comp, p) === k);
    const clk = ctx.readBits(at('clk'), 1)[0];
    const prev = comp.state.lastClk;
    comp.state.lastClk = clk;
    if (!(prev === 0 && clk === 1)) return;
    const cfg = getMonConfig(comp);
    const level = (k: string) => {
      const i = at(k);
      const p = comp.inputs[i];
      return p && ctx.isConnected(p.id) && ctx.readBits(i, 1)[0] === 1 ? 1 : 0;
    };
    const chan = (k: string) => {
      const i = at(k);
      const p = comp.inputs[i];
      if (!p || !ctx.isConnected(p.id)) return 0;
      return channel8(bitsToNumber(ctx.readBits(i, p.width ?? 1)) ?? -1, cfg.bits);
    };
    const rgb = (chan('r') << 16) | (chan('g') << 8) | chan('b');
    const run = monRunOf(comp);
    const next = monSample(run, level('hs'), level('vs'), rgb, {
      write(i, value) {
        const key = String(Math.floor(i / VIDEO_PAGE_SIZE));
        if ((comp.state.videoPages?.[key]?.[i % VIDEO_PAGE_SIZE] ?? 0) === value) return;
        writablePage(comp.state, 'videoPages', key, VIDEO_PAGE_SIZE)[i % VIDEO_PAGE_SIZE] = value;
      },
      clear() {
        if (comp.state.videoPages) comp.state.videoPages = undefined;
      },
    });
    if (next !== run) comp.state.part = monPartState(cfg, next);
  },
  kernel: { compile: compileMon },
  // No HDL of its own: the monitor is the outside world. At the top level its HS / VS / R / G / B become output ports,
  // the pins of a VGA connector on an FPGA board; inside an IC it reads nothing.
  hdl(comp, ctx) {
    const label = comp.label || comp.type;
    if (ctx.inIc) {
      ctx.comment(t('hdl.icComment', { label }));
      return;
    }
    const inIdx = (k: string) => comp.inputs.findIndex((p) => monPinKey(comp, p) === k);
    for (const k of ['hs', 'vs', 'r', 'g', 'b']) {
      const i = inIdx(k);
      const pin = i < 0 ? undefined : comp.inputs[i];
      const w = pin?.width ?? 1;
      const rhs = !pin || !ctx.attached(i) ? (w === 1 ? ctx.zero : ctx.concat(Array.from({ length: w }, () => ctx.bit(ctx.zero)))) : w === 1 ? ctx.input(i, true, ctx.zero) : ctx.concat(ctx.inputBits(i, true));
      const pn = ctx.topPort(`vga_${label}_${k}`, 'out', w, { fallback: `vga_${k}`, group: k, pins: pin ? [pin.id] : [] })!;
      ctx.assignTo(pn, rhs);
    }
    ctx.comment(t('hdl.comment', { label }));
    ctx.warn(t('hdl.warning', { label }), true);
  },
  chrono: {
    rows: (comp, name) =>
      (['hs', 'vs', 'r', 'g', 'b'] as const).map((k) => {
        const p = comp.inputs.find((q) => monPinKey(comp, q) === k);
        const w = p?.width ?? 1;
        const value = w > 1 ? (p?.bits ? [...p.bits] : Array<SignalValue>(w).fill('X')) : p?.value ?? 'Z';
        return { key: `${comp.id}_${k}`, name: `${name} ${k.toUpperCase()}${w > 1 ? `[${w}]` : ''}`, kind: 'output' as const, width: w, value };
      }),
  },
  analysis: { role: 'output', noDelay: true },
  fpga: { kinds: ['portIo', 'pin'] },
});
