// The painter frame of the classic memory parts (Logisim std/memory classic painters, Aşama 7e-8): a plain box, the
// clock as a triangle on its pin (Logisim draws it for every trigger; here edges get the triangle, levels none,
// falling / low a bubble too), port labels just inside the pins and the stored value in the box. The body turns as a
// whole; text is turned back around its own point and stays upright.
import type React from 'react';
import type { CircuitComponentInstance } from '../../types/circuit';
import type { SignalValue } from '../../types/logic';
import type { DrawContext } from '../registry';
import { memPinKey, type TriggerMode } from './memory';

type Point = { x: number; y: number };

/** What a memory part's decoration gets from the frame */
export interface MemDrawKit {
  W: number;
  H: number;
  /** Body rotation, 0 / 90 / 180 / 270 */
  rot: number;
  grey: string;
  /** The transform that keeps text drawn at (x, y) upright */
  upright(x: number, y: number): string | undefined;
  /** Port label just inside its pin; grey and small when secondary; `slide` moves it along its side. null for a missing pin */
  portLabel(key: string, text: string, secondary: boolean, extra?: number, slide?: number): React.ReactNode;
  /** Text at (x, y) of the body frame, kept upright */
  textAt(x: number, y: number, t: string, size: number, k: string, bold?: boolean): React.ReactNode;
  /** Stored bits as Logisim shows them: hex digits; an undefined nibble shows x (E if it has an E bit) */
  hexOf(bits: SignalValue[] | undefined, width: number): string;
  /** The part has the pin with this key now */
  has(key: string): boolean;
}

export interface MemDrawSpec {
  /** Body layout: size and pin places in the unrotated body */
  layout: { width: number; height: number; pins: Record<string, Point> };
  /** Clock pins that get the clock mark */
  clockKeys: string[];
  trigger: TriggerMode;
  /** The value, port labels and anything else drawn over the box */
  decorate(kit: MemDrawKit): { inside?: React.ReactNode; labels?: React.ReactNode[] };
}

export function drawMemory(
  comp: CircuitComponentInstance,
  ctx: Pick<DrawContext, 'cadTheme' | 'strokeColor' | 'strokeWidth' | 'fillColor' | 'gateTextClass'>,
  spec: MemDrawSpec,
): React.ReactElement {
  const { cadTheme, strokeColor, strokeWidth, fillColor, gateTextClass } = ctx;
  const l = spec.layout;
  const W = l.width;
  const H = l.height;
  const grey = cadTheme === 'dark' ? '#94a3b8' : '#64748b';
  const rot = (((comp.rotation ?? 0) % 360) + 360) % 360;
  const rad = (rot * Math.PI) / 180;
  const cos = Math.round(Math.cos(rad));
  const sin = Math.round(Math.sin(rad));
  const upright = (x: number, y: number) => (rot ? `rotate(${-rot}, ${x}, ${y})` : undefined);
  const toScreen = (x: number, y: number) => ({ x: W / 2 + (x - W / 2) * cos - (y - H / 2) * sin, y: H / 2 + (x - W / 2) * sin + (y - H / 2) * cos });
  const toBody = (x: number, y: number) => ({ x: W / 2 + (x - W / 2) * cos + (y - H / 2) * sin, y: H / 2 - (x - W / 2) * sin + (y - H / 2) * cos });
  const has = (key: string) => [...comp.inputs, ...comp.outputs].some((p) => memPinKey(comp, p) === key);
  const inwardOf = (at: Point) => (at.x <= 0 ? { x: 1, y: 0 } : at.x >= W ? { x: -1, y: 0 } : at.y <= 0 ? { x: 0, y: 1 } : { x: 0, y: -1 });
  const portLabel = (key: string, text: string, secondary: boolean, extra = 0, slide = 0) => {
    const at = l.pins[key];
    if (!at || !has(key)) return null;
    const inward = inwardOf(at);
    const p = toScreen(at.x + (inward.x === 0 ? slide : 0), at.y + (inward.y === 0 ? slide : 0));
    const d = { x: inward.x * cos - inward.y * sin, y: inward.x * sin + inward.y * cos };
    const alongSide = inward.y !== 0 && d.x !== 0;
    const off = (d.x !== 0 && !alongSide ? 6 : secondary ? 8.5 : 7) + extra;
    const q = toBody(p.x + d.x * off, p.y + d.y * off);
    return (
      <text
        key={`lbl-${key}`}
        x={q.x}
        y={q.y}
        transform={alongSide ? `rotate(${-90 - rot}, ${q.x}, ${q.y})` : upright(q.x, q.y)}
        textAnchor={alongSide ? 'middle' : d.x > 0 ? 'start' : d.x < 0 ? 'end' : 'middle'}
        dominantBaseline="central"
        fontSize={secondary ? 5.5 : 7}
        fontFamily="monospace"
        fill={secondary ? grey : undefined}
        className={`${secondary ? '' : gateTextClass} select-none`}
      >
        {text}
      </text>
    );
  };
  const trig = spec.trigger;
  const edge = trig === 'rising' || trig === 'falling';
  const negated = trig === 'falling' || trig === 'low';
  const clockMark = spec.clockKeys.map((clkKey) => {
    if (!has(clkKey)) return null;
    const clk = l.pins[clkKey] ?? { x: 0, y: 0 };
    const ci = inwardOf(clk);
    const along = { x: -ci.y, y: ci.x };
    return (
      <g key={clkKey}>
        {edge && (
          <polyline
            points={`${clk.x + along.x * 4},${clk.y + along.y * 4} ${clk.x + ci.x * 8},${clk.y + ci.y * 8} ${clk.x - along.x * 4},${clk.y - along.y * 4}`}
            fill="none"
            stroke={strokeColor}
            strokeWidth={1.2}
          />
        )}
        {negated && <circle cx={clk.x + ci.x * (edge ? 10.5 : 7)} cy={clk.y + ci.y * (edge ? 10.5 : 7)} r={2.2} fill="none" stroke={strokeColor} strokeWidth={1.2} />}
        {!edge && portLabel(clkKey, 'C', false, negated ? 5 : 0)}
      </g>
    );
  });
  const hexOf = (bits: SignalValue[] | undefined, width: number) => {
    const b = Array.from({ length: width }, (_, i) => bits?.[i] ?? 0);
    let s = '';
    for (let i = 0; i < width; i += 4) {
      const nib = b.slice(i, i + 4);
      s = (nib.includes('E') ? 'E' : nib.some((v) => v !== 0 && v !== 1) ? 'x' : nib.reduce<number>((a, v, k) => a + (v === 1 ? 1 << k : 0), 0).toString(16).toUpperCase()) + s;
    }
    return s;
  };
  const textAt = (x: number, y: number, t: string, size: number, k: string, bold = false) => (
    <text key={k} x={x} y={y} transform={upright(x, y)} textAnchor="middle" dominantBaseline="central" fontSize={size} fontWeight={bold ? 'bold' : undefined} fontFamily="monospace" className={`${gateTextClass} select-none`}>
      {t}
    </text>
  );
  const { inside = null, labels = [] } = spec.decorate({ W, H, rot, grey, upright, portLabel, textAt, hexOf, has });
  return (
    <g>
      <rect x={0} y={0} width={W} height={H} fill={fillColor} stroke={strokeColor} strokeWidth={strokeWidth} />
      {clockMark}
      {inside}
      {labels}
    </g>
  );
}
