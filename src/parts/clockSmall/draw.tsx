// Small clock body (Neon concept 1): one cycle of its wave (the low part first, in the proportion of the low / high
// durations) and a level dot on a compact plate, both green while the output is 1, grey at 0; the rate is the tooltip.
// A click ticks every clock.
import type { ReactNode } from 'react';
import type { CircuitComponentInstance } from '../../types/circuit';
import type { DrawContext } from '../registry';
import { formatHz, getClockConfig } from '../clock/model';
import { SMALL_CLOCK_HEIGHT, SMALL_CLOCK_PIN_Y, SMALL_CLOCK_PLATE } from './model';

export function drawClockSmall(comp: CircuitComponentInstance, ctx: DrawContext): ReactNode {
  const on = !!comp.state.on;
  const { high, low } = getClockConfig(comp);
  const cy = SMALL_CLOCK_PIN_Y;
  const color = on ? '#10b981' : '#94a3b8';
  // Low, high, low, high from x 5 to 20 (two cycles, as on the clock): each low part 2-8 px of a 10 px cycle
  const lowW = Math.min(8, Math.max(2, Math.round((10 * low) / (high + low))));
  const pts: string[] = [`5,${cy + 3}`];
  for (const x0 of [5, 15]) {
    const r = Math.min(20, x0 + lowW);
    pts.push(`${r},${cy + 3}`, `${r},${cy - 3}`, `${Math.min(20, x0 + 10)},${cy - 3}`);
    if (x0 === 5) pts.push(`15,${cy + 3}`);
  }
  return (
    <g onClick={(e) => ctx.actions.toggle(e, comp.id)} className="cursor-pointer group" filter="url(#gateShadow)">
      <title>{formatHz(comp.state.clockRateHz ?? ctx.clockHz)}</title>
      {/* Lead to the pin on the 10 px grid */}
      <line x1={SMALL_CLOCK_PLATE} y1={cy} x2={SMALL_CLOCK_PLATE + 10} y2={cy} stroke="#64748b" strokeWidth={2} />
      {/* Plate in the canvas's part colours (selection included) */}
      <rect x={1} y={1} width={SMALL_CLOCK_PLATE - 1} height={SMALL_CLOCK_HEIGHT - 2} rx={4} fill={ctx.fillColor} stroke={ctx.strokeColor} strokeWidth={ctx.strokeWidth} />
      <polyline points={pts.join(' ')} fill="none" stroke={color} strokeWidth={1.7} strokeLinecap="round" strokeLinejoin="round" />
      <circle cx={25} cy={cy} r={2.5} fill={color} filter={on ? 'drop-shadow(0 0 2px #10b981)' : undefined} />
    </g>
  );
}
