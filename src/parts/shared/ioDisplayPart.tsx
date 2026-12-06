// What the four I/O displays (7-segment display, hex digit, LED bar, dot matrix) share as registry parts (Aşama
// 7e-9b): their texts, attribute rows, bodies and output ports. Settings, pins and what they show: ioDisplay.ts.
import type { ReactNode } from 'react';
import { registerNamespace } from '../../i18n';
import type { CircuitComponentInstance } from '../../types/circuit';
import type { PartId } from '../ids';
import type { DrawContext, HdlPortContext, PartAttribute } from '../registry';
import { partNamespace } from '../registry';
import { IO_MAX_SIZE, type IoConfig, getIoConfig, matrixDots, reconfigureDisplay, segmentsLit } from './ioDisplay';
import en from './locales/display.en.json';
import tr from './locales/display.tr.json';

/** Registers a display's texts: its own (meta) on top of the texts the displays share */
export function registerDisplayTexts(id: PartId, own: { en: Record<string, unknown>; tr: Record<string, unknown> }): void {
  registerNamespace(partNamespace(id), { en, tr });
  registerNamespace(partNamespace(id), own);
}

// ---- Attribute rows ----------------------------------------------------------------------------------------

const SIZE_OPTIONS = Array.from({ length: IO_MAX_SIZE }, (_, i) => ({ value: i + 1, label: String(i + 1) }));

const sizeRow = (key: string, get: (cfg: IoConfig) => number, patch: (n: number) => Partial<IoConfig>): PartAttribute => ({
  key,
  kind: 'select',
  options: SIZE_OPTIONS,
  get: (c) => get(getIoConfig(c)),
  set: (c, v) => reconfigureDisplay(c, patch(Number(v))),
});

const buttonsRow = <K extends keyof IoConfig>(key: string, field: K, values: readonly string[]): PartAttribute => ({
  key,
  kind: 'buttons',
  options: values.map((value) => ({ value, labelKey: `attributes.${key}.options.${value}` })),
  get: (c) => String(getIoConfig(c)[field]),
  set: (c, v) => reconfigureDisplay(c, { [field]: v } as Partial<IoConfig>),
});

export const ledBarSizeRow = sizeRow('ledBarSize', (cfg) => cfg.size, (size) => ({ size }));
export const ledBarModeRow = buttonsRow('ledBarMode', 'ledBarMode', ['separated', 'oneWire']);
export const matrixColsRow = sizeRow('matrixCols', (cfg) => cfg.cols, (cols) => ({ cols }));
export const matrixRowsRow = sizeRow('matrixRows', (cfg) => cfg.rows, (rows) => ({ rows }));
export const matrixInputRow = buttonsRow('matrixInput', 'matrixInput', ['column', 'row', 'select']);

export const selectLocRow: PartAttribute = {
  ...buttonsRow('ioSelectLoc', 'selectLoc', ['bl', 'tr']),
  // the one-row select matrix has its pins on both sides either way
  visible: (c) => !(c.type === 'dotMatrix' && getIoConfig(c).matrixInput === 'select' && getIoConfig(c).rows === 1),
};

export const dotShapeRow: PartAttribute = {
  key: 'dotShape',
  kind: 'buttons',
  options: ['square', 'circle', 'padded'].map((value) => ({ value, labelKey: `attributes.dotShape.options.${value}` })),
  get: (c) => c.state.dotShape ?? 'square',
  set: (c, v) =>
    (c.state.dotShape ?? 'square') === v ? null : { comp: { ...c, state: { ...c.state, dotShape: v as 'square' | 'circle' | 'padded' } }, stateOnly: true },
};

export const dpRow: PartAttribute = {
  key: 'ioDp',
  kind: 'buttons',
  options: ['on', 'off'].map((value) => ({ value, labelKey: `attributes.ioDp.options.${value}` })),
  get: (c) => (getIoConfig(c).dp ? 'on' : 'off'),
  set: (c, v) => reconfigureDisplay(c, { dp: v === 'on' }),
};

export const activeRow: PartAttribute = {
  key: 'ioActive',
  kind: 'buttons',
  options: ['high', 'low'].map((value) => ({ value, labelKey: `attributes.ioActive.options.${value}` })),
  get: (c) => (c.state.ioActiveLow ? 'low' : 'high'),
  set: (c, v) => ((c.state.ioActiveLow ? 'low' : 'high') === v ? null : { comp: { ...c, state: { ...c.state, ioActiveLow: v === 'low' } }, stateOnly: true }),
};

/** Colours offered for a lit segment / dot (Logisim lets any colour; a colour from a .circ file is kept and listed) */
const ON_COLORS = [
  ['#f00000', 'red'],
  ['#00ff00', 'green'],
  ['#3b82f6', 'blue'],
  ['#fbbf24', 'yellow'],
  ['#f97316', 'orange'],
  ['#f8fafc', 'white'],
] as const;

/** Default lit colour (Logisim: 7-segment / hex digit red 240,0,0; dot matrix / LED bar Color.GREEN) */
export const SEGMENT_ON_COLOR = '#f00000';
export const DOT_ON_COLOR = '#00ff00';

/** The lit colour row; `def` is the part's default colour */
export function colorRow(def: string): PartAttribute {
  return {
    key: 'ioOnColor',
    kind: 'buttons',
    options: (c) => {
      const cur = c.state.ioOnColor;
      const list = ON_COLORS.map(([value, name]) => ({ value, labelKey: `attributes.ioOnColor.options.${name}`, swatch: value as string }));
      return cur && !list.some((o) => o.value === cur) ? [...list, { value: cur, label: cur, swatch: cur }] : list;
    },
    get: (c) => c.state.ioOnColor ?? def,
    set: (c, v) => ((c.state.ioOnColor ?? def) === v ? null : { comp: { ...c, state: { ...c.state, ioOnColor: String(v) } }, stateOnly: true }),
  };
}

// ---- Output ports ------------------------------------------------------------------------------------------

/**
 * One output port per group of inputs, named `<prefix>_<label>[_<suffix>]`. A multi-bit input has its own width; a
 * group of 1-bit inputs (7-segment, separated LED bar) is one vector, bit i = input i.
 */
export function displayPorts(comp: CircuitComponentInstance, ctx: HdlPortContext, prefix: string, groups: { suffix: string; pins: CircuitComponentInstance['inputs'] }[]): void {
  const label = comp.label || comp.type;
  for (const g of groups) {
    if (g.pins.length === 0) continue;
    const pn = ctx.name(`${prefix}_${label}${g.suffix ? `_${g.suffix}` : ''}`, 'out_sig');
    const wide = g.pins.length === 1 && (g.pins[0].width ?? 1) > 1;
    const busWidth = wide ? (g.pins[0].width ?? 1) : 0;
    const width = wide ? busWidth : g.pins.length;
    const pins = (busWidth > 1 ? g.pins.slice(0, 1) : g.pins.slice(0, width)).map((p) => p.id);
    ctx.port(pn, 'out', width, { group: g.suffix || undefined, pins });
    if (busWidth > 1) ctx.assign(pn, ctx.readBits(g.pins[0].id, busWidth));
    else g.pins.slice(0, width).forEach((pin, i) => ctx.assign(width === 1 ? pn : ctx.bit(pn, i), ctx.read(pin.id)));
  }
}

// ---- Bodies ------------------------------------------------------------------------------------------------

/** Logisim SevenSegment.drawBase: segment a..g + DP, lit colour per settings (7-segment display and hex digit) */
export function drawSegments(comp: CircuitComponentInstance, { isSelected }: DrawContext): ReactNode {
  const lit = segmentsLit(comp);
  const hex = comp.type === 'hexDigit';
  const hasDp = comp.state.ioDp ?? true;
  const onColor = comp.state.ioOnColor ?? SEGMENT_ON_COLOR;
  const offColor = '#2a1518';
  const W = hex ? 60 : 72;
  const H = hex ? 100 : 96;
  // segments as the 7-segment part always drew them (hex digit: the same, 3px left and 3px down)
  const dx = hex ? -3 : 0;
  const dy = hex ? 3 : 0;
  const segs: Array<[number, number, number, number]> = [
    [28, 14, 26, 5], // a
    [50, 19, 5, 22], // b
    [50, 47, 5, 22], // c
    [28, 69, 26, 5], // d
    [27, 47, 5, 22], // e
    [27, 19, 5, 22], // f
    [28, 42, 26, 5], // g
  ].map(([x, y, w, h]) => [x + dx, y + dy, w, h] as [number, number, number, number]);
  const labels = hex ? (hasDp ? ['D', 'DP'] : ['D']) : ['A', 'B', 'C', 'D', 'E', 'F', 'G', ...(hasDp ? ['.'] : [])];
  const labelY = (i: number) => (hex ? 30 + 30 * i : 10 + 10 * i);
  return (
    <g filter="url(#gateShadow)">
      <rect x={hex ? 0 : 14} y={2} width={hex ? W : 56} height={H - 4} rx={6} fill="#090d16" stroke={isSelected ? '#3b82f6' : '#1e293b'} strokeWidth={isSelected ? 2 : 1.5} />
      {labels.map((lbl, i) => (
        <text key={lbl} x={hex ? 6 : 8} y={labelY(i) + 3} textAnchor={hex ? 'start' : 'middle'} className="text-[7.5px] font-mono font-bold fill-slate-400 select-none">
          {lbl}
        </text>
      ))}
      {segs.map(([x, y, w, h], i) => (
        <rect key={i} x={x} y={y} width={w} height={h} rx={1.5} fill={lit[i] ? onColor : offColor} filter={lit[i] ? `drop-shadow(0 0 4px ${onColor})` : undefined} />
      ))}
      {hasDp && <circle cx={59 + dx} cy={71 + dy} r={3} fill={lit[7] ? onColor : offColor} filter={lit[7] ? `drop-shadow(0 0 4px ${onColor})` : undefined} />}
      <text x={hex ? W / 2 + 6 : 42} y={H - 8} textAnchor="middle" className="text-[7px] font-mono font-bold fill-slate-500 select-none">
        {hex ? 'HEX' : comp.state.ioActiveLow ? '7-SEG CA' : '7-SEG'}
      </text>
    </g>
  );
}

/** Logisim DotMatrixBase.paintInstance: dark field, one dot per cell (LED bar: 1 row of padded segments 3 dots tall) */
export function drawDots(comp: CircuitComponentInstance, { isSelected }: DrawContext): ReactNode {
  const cfg = getIoConfig(comp);
  const bar = comp.type === 'ledBar';
  const cols = bar ? cfg.size : cfg.cols;
  const rows = bar ? 1 : cfg.rows;
  const cellH = bar ? 60 : 20;
  const dots = matrixDots(comp);
  const onColor = comp.state.ioOnColor ?? DOT_ON_COLOR;
  const offColor = '#4b5563';
  const errColor = '#c00000';
  const shape = bar ? 'padded' : comp.state.dotShape ?? 'square';
  const cells: ReactNode[] = [];
  for (let r = 0; r < rows; r++) {
    for (let c = 0; c < cols; c++) {
      const v = dots[r * cols + c];
      const fill = v === 1 ? onColor : v === 0 ? offColor : errColor;
      const x = 20 * c;
      const y = cellH * r;
      const key = r * cols + c;
      if (shape === 'circle') cells.push(<circle key={key} cx={x + 10} cy={y + 10} r={8} fill={fill} />);
      else if (shape === 'padded') cells.push(<rect key={key} x={x + 4} y={y + cellH / 5} width={12} height={(cellH * 3) / 5} fill={fill} />);
      else cells.push(<rect key={key} x={x} y={y} width={20} height={20} fill={fill} />);
    }
  }
  return (
    <g>
      <rect x={0} y={0} width={20 * cols} height={cellH * rows} fill="#262b33" />
      {cells}
      <rect x={0} y={0} width={20 * cols} height={cellH * rows} fill="none" stroke={isSelected ? '#3b82f6' : bar ? 'none' : '#3f3f46'} strokeWidth={isSelected ? 2.5 : 2} />
    </g>
  );
}
