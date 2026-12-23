// VGA text controller: character memory + font ROM + 16-colour attributes, written through a simple bus. It shows
// its screen on its body and, from the pixel coordinates of a VGA timing generator (PX / PY), gives the colour of each
// pixel on R / G / B for a VGA monitor: the pixel pipeline of a real text mode (model.ts), on the engine and the
// compiled kernel (kernel.ts).
import { registerNamespace } from '../../i18n';
import type { CircuitComponentInstance } from '../../types/circuit';
import { bitsToNumber, numberToBits, type SignalValue } from '../../types/logic';
import { partNamespace, registerPart, type PartAttrEdit } from '../registry';
import { MEM_PAGE_SIZE } from '../shared/ram';
import { writablePage } from '../shared/pages';
import { PixelScreen } from '../pixelScreen';
import { paintText } from './draw';
import { PART_ID } from './id';
import { compileText } from './kernel';
import en from './locales/en.json';
import tr from './locales/tr.json';
import {
  STYLE_BLINK,
  STYLE_BLOCK,
  STYLE_SHOWN,
  TEXT_BITS,
  TEXT_LAYOUTS,
  TEXT_PALETTE,
  TEXT_SCALES,
  cellOf,
  configureText,
  defaultText,
  getTextConfig,
  textCells,
  textChannels,
  textEdge,
  textGeometry,
  textLayout,
  textPartState,
  textPinKey,
  textPinPoints,
  textPixel,
  textRegsOf,
  textSize,
  type TextConfig,
} from './model';
import { t } from './text';
import { edgeByKey } from '../shared/edgeRoles';

registerNamespace(partNamespace(PART_ID), { en, tr });

const def = defaultText();

function reconfigure(c: CircuitComponentInstance, patch: Partial<TextConfig>): PartAttrEdit | null {
  const cur = getTextConfig(c);
  if ((Object.keys(patch) as (keyof TextConfig)[]).every((k) => cur[k] === patch[k])) return null;
  return { comp: configureText(c, patch) };
}

const hex = (rgb: number) => `#${rgb.toString(16).padStart(6, '0')}`;

registerPart({
  id: PART_ID,
  category: 'outputs',
  group: 'displays',
  width: def.width,
  height: def.height,
  inputs: def.inputs,
  outputs: def.outputs,
  create: (comp) => configureText(comp, {}),
  size: textSize,
  pinPoints: textPinPoints,
  // Body: the screen 14 in (the cells through the pixel pipeline, scale units per pixel), the cursor blinking on top
  // (1 s on, 1 s off on the canvas), the clock triangle and the pin names along the bottom edge
  draw(comp, { cadTheme, isSelected }) {
    const stroke = cadTheme === 'dark' ? '#94a3b8' : '#1e293b';
    const cfg = getTextConfig(comp);
    const l = textLayout(cfg);
    const regs = textRegsOf(comp);
    const { width: W, height: H, screen: S, pins } = textGeometry(cfg);
    const pages = comp.state.memPages;
    const n = textCells(l);
    // the cursor's place on the screen (the start address moves the cells)
    const shown = (((regs.cursor % n) - regs.start) % n + n) % n;
    const cRow = Math.floor(shown / l.cols);
    const cCol = shown % l.cols;
    const word = cellOf(comp.state.memPages, regs.cursor % n);
    const px = cfg.scale;
    const cy = regs.style & STYLE_BLOCK ? 0 : l.fontH - 2;
    const label = (key: string, text: string) => (
      <text key={key} x={pins[key].x} y={H - 4} textAnchor="middle" fill={stroke} style={{ fontSize: 8, fontFamily: 'sans-serif' }} className="select-none">
        {text}
      </text>
    );
    return (
      <g>
        <rect x={0} y={0} width={W} height={H} rx={6} fill={cadTheme === 'dark' ? '#0f172a' : '#ffffff'} stroke={isSelected ? '#3b82f6' : stroke} strokeWidth={isSelected ? 3 : 2.5} />
        <rect x={S.x - 2} y={S.y - 2} width={S.width + 4} height={S.height + 4} fill="#000000" stroke={stroke} strokeWidth={2} />
        <PixelScreen
          source={pages}
          look={`${l.id}|${regs.start}`}
          pw={l.cols * 8}
          ph={l.rows * l.fontH}
          paint={(pixels, w, h) => pages && paintText(pages, l, regs, pixels, w, h)}
          x={S.x}
          y={S.y}
          width={S.width}
          height={S.height}
        />
        {regs.style & STYLE_SHOWN ? (
          <rect x={S.x + cCol * 8 * px} y={S.y + (cRow * l.fontH + cy) * px} width={8 * px} height={(l.fontH - cy) * px} fill={hex(TEXT_PALETTE[(word >> 8) & 15])} style={{ mixBlendMode: 'difference' }}>
            {regs.style & STYLE_BLINK ? <animate attributeName="opacity" values="1;0" dur="1s" calcMode="discrete" repeatCount="indefinite" /> : null}
          </rect>
        ) : null}
        <path d={`M${pins.clk.x - 6} ${H}L${pins.clk.x} ${H - 8}L${pins.clk.x + 6} ${H}`} fill="none" stroke={stroke} strokeWidth={2} />
        {label('we', 'WE')}
        {label('rs', 'RS')}
        {label('addr', 'ADDR')}
        {label('data', 'DATA')}
        {label('px', 'PX')}
        {label('py', 'PY')}
        {label('r', 'R')}
        {label('g', 'G')}
        {label('b', 'B')}
        <title>{`${t('body.title', { cols: l.cols, rows: l.rows, fontH: l.fontH, mode: l.mode, cursor: regs.cursor, start: regs.start })}\n${t('body.pins', { cells: n, last: n - 1, mode: l.mode, bits: cfg.bits })}`}</title>
      </g>
    );
  },
  attributes: [
    {
      key: 'vgaTextLayout',
      kind: 'select',
      options: TEXT_LAYOUTS.map((l) => ({ value: l.id, label: `${l.cols} × ${l.rows} (8×${l.fontH}, ${l.mode})` })),
      get: (c) => getTextConfig(c).layout,
      set: (c, v) => reconfigure(c, { layout: String(v) }),
    },
    {
      key: 'vgaTextBits',
      kind: 'select',
      options: TEXT_BITS.map((b) => ({ value: b, label: `${b}` })),
      get: (c) => getTextConfig(c).bits,
      set: (c, v) => reconfigure(c, { bits: Number(v) }),
    },
    {
      key: 'vgaTextScale',
      kind: 'select',
      options: TEXT_SCALES.map((s) => ({ value: s, label: `${s}` })),
      get: (c) => getTextConfig(c).scale,
      set: (c, v) => reconfigure(c, { scale: Number(v) }),
    },
  ],
  edge: edgeByKey({ clk: 'clock', we: 'level', rs: 'level', addr: 'level', data: 'level', px: 'level', py: 'level' }),
  // A run is a rising edge only when the clock went 0 -> 1 (the first evaluation is no edge): on it the frame count
  // follows PY and a bus write runs (WE = 1; an unwired WE or RS reads 0, an unwired ADDR / DATA 0, an undefined one
  // writes nothing). The colour outputs follow PX / PY on every run (undefined: black)
  simulate(comp, ctx) {
    const at = (k: string) => comp.inputs.findIndex((p) => textPinKey(comp, p) === k);
    const cfg = getTextConfig(comp);
    const l = textLayout(cfg);
    const value = (k: string) => {
      const i = at(k);
      const p = comp.inputs[i];
      if (!p || !ctx.isConnected(p.id)) return 0;
      return bitsToNumber(ctx.readBits(i, p.width ?? 1)) ?? -1;
    };
    const isOne = (k: string) => {
      const i = at(k);
      const p = comp.inputs[i];
      return !!p && ctx.isConnected(p.id) && ctx.readBits(i, 1)[0] === 1;
    };
    const clk = ctx.readBits(at('clk'), 1)[0];
    const prev = comp.state.lastClk;
    comp.state.lastClk = clk;
    const px = value('px');
    const py = value('py');
    const read = (i: number) => cellOf(comp.state.memPages, i);
    let regs = textRegsOf(comp);
    if (prev === 0 && clk === 1) {
      const next = textEdge(l, regs, isOne('we'), isOne('rs'), value('addr'), value('data'), py, {
        read,
        write(i, w) {
          const key = String(Math.floor(i / MEM_PAGE_SIZE));
          if ((comp.state.memPages?.[key]?.[i % MEM_PAGE_SIZE] ?? 0) === w) return;
          writablePage(comp.state, 'memPages', key, MEM_PAGE_SIZE)[i % MEM_PAGE_SIZE] = w;
        },
      });
      if (next !== regs) {
        regs = next;
        comp.state.part = textPartState(cfg, regs);
      }
    }
    const ch = textChannels(textPixel(l, regs, read, px, py), cfg.bits);
    comp.outputs.forEach((p, i) => {
      const k = textPinKey(comp, p);
      ctx.setBitsOut(i, numberToBits(k === 'r' ? ch[0] : k === 'g' ? ch[1] : k === 'b' ? ch[2] : 0, p.width ?? 1));
    });
  },
  kernel: { compile: compileText },
  chrono: {
    rows: (comp, name) =>
      (['addr', 'data', 'we', 'rs'] as const).map((k) => {
        const p = comp.inputs.find((q) => textPinKey(comp, q) === k);
        const w = p?.width ?? 1;
        const value = w > 1 ? (p?.bits ? [...p.bits] : Array<SignalValue>(w).fill('X')) : p?.value ?? 'Z';
        return { key: `${comp.id}_${k}`, name: `${name} ${k.toUpperCase()}${w > 1 ? `[${w}]` : ''}`, kind: 'output' as const, width: w, value };
      }),
  },
  analysis: { role: 'sequential' },
});
