// Small 7-segment body (Neon concept 2): a recessed window on a compact plate with capsule segments, lit in the
// display's colour (dim grey when dark) as the 7-segment display lights them (active high / low, decimal point on or
// off: segmentsLit).
import type { ReactNode } from 'react';
import type { CircuitComponentInstance } from '../../types/circuit';
import type { DrawContext } from '../registry';
import { displayPinKey, segmentsLit } from '../shared/ioDisplay';
import { SEGMENT_ON_COLOR } from '../shared/ioDisplayPart';

// Segments a..g as capsule lines (x1, y1, x2, y2)
const SEGS: [number, number, number, number][] = [
  [20, 18, 33, 18],
  [36.5, 22.5, 36.5, 40.5],
  [36.5, 49.5, 36.5, 67.5],
  [20, 72, 33, 72],
  [16.5, 49.5, 16.5, 67.5],
  [16.5, 22.5, 16.5, 40.5],
  [20, 45, 33, 45],
];
// Dark segments: clearly visible on either window yet well apart from lit ones (a light slate on the dark window, a
// darker one on the light window, where a light slate fades into the plate)
const OFF_DARK = { color: '#94a3b8', opacity: 0.32 };
const OFF_LIGHT = { color: '#64748b', opacity: 0.42 };

export function drawSevenSegmentSmall(comp: CircuitComponentInstance, ctx: DrawContext): ReactNode {
  const lit = segmentsLit(comp);
  const on = comp.state.ioOnColor ?? SEGMENT_ON_COLOR;
  const hasDp = comp.state.ioDp ?? true;
  const glow = `drop-shadow(0 0 2px ${on})`;
  const off = ctx.cadTheme === 'dark' ? OFF_DARK : OFF_LIGHT;
  return (
    <g filter="url(#gateShadow)">
      {comp.inputs.map((p) => {
        const y = 10 * (['inA', 'inB', 'inC', 'inD', 'inE', 'inF', 'inG', 'inDP'].indexOf(displayPinKey(comp, p)) + 1);
        return y > 0 ? <line key={p.id} x1={0} y1={y} x2={8} y2={y} stroke="#64748b" strokeWidth={2} /> : null;
      })}
      {/* Plate in the canvas's part colours (selection included) and the window */}
      <rect x={8} y={2} width={41} height={86} rx={4} fill={ctx.fillColor} stroke={ctx.strokeColor} strokeWidth={ctx.strokeWidth} />
      <rect x={12} y={8} width={33} height={74} rx={3} fill="#0f172a" fillOpacity={ctx.cadTheme === 'dark' ? 0.35 : 0.08} />
      {SEGS.map(([x1, y1, x2, y2], i) => (
        <line
          key={i}
          x1={x1}
          y1={y1}
          x2={x2}
          y2={y2}
          stroke={lit[i] ? on : off.color}
          strokeOpacity={lit[i] ? 1 : off.opacity}
          strokeWidth={4}
          strokeLinecap="round"
          filter={lit[i] ? glow : undefined}
        />
      ))}
      {hasDp && <circle cx={42} cy={72} r={2.2} fill={lit[7] ? on : off.color} fillOpacity={lit[7] ? 1 : off.opacity} filter={lit[7] ? glow : undefined} />}
    </g>
  );
}
