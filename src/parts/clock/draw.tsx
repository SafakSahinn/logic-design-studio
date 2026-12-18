// Clock body: a quartz crystal can marked with the clock's rate (its own, or the global one it follows), two cycles of its wave (the low part first, in the proportion of the low /
// high durations) and a LED that lights while the output is 1. A click ticks every clock.
import type { ReactNode } from 'react';
import type { CircuitComponentInstance } from '../../types/circuit';
import type { DrawContext } from '../registry';
import { formatHz, getClockConfig } from './model';

export function drawClock(comp: CircuitComponentInstance, ctx: DrawContext): ReactNode {
  const isOn = !!comp.state.on;
  const { high: clkHigh, low: clkLow } = getClockConfig(comp);
  const clkLowW = Math.min(10, Math.max(2, Math.round((12 * clkLow) / (clkHigh + clkLow))));
  const clkWave = [12, 24].map((x0) => `L ${x0 + clkLowW},30 L ${x0 + clkLowW},22 L ${x0 + 12},22${x0 === 12 ? ' L 24,30' : ''}`).join(' ');
  return (
    <g onClick={(e) => ctx.actions.toggle(e, comp.id)} className="cursor-pointer group" filter="url(#gateShadow)">
      {/* Quartz Crystal Metallic Can Case */}
      <rect x={0} y={0} width={64} height={44} rx={12} fill="url(#crystalBody)" stroke="#94a3b8" strokeWidth={1.5} />
      <rect x={3} y={3} width={58} height={38} rx={10} fill="none" stroke="#cbd5e1" strokeWidth={1} />

      <text x={28} y={17} textAnchor="middle" className="text-[10px] font-mono font-extrabold fill-slate-800 select-none">
        {formatHz(comp.state.clockRateHz ?? ctx.clockHz)}
      </text>

      {/* Clock Square Wave Icon */}
      <path d={`M 12,30 ${clkWave}`} fill="none" stroke="#475569" strokeWidth={1.8} />

      {/* Active Pulse LED */}
      <circle
        cx={50}
        cy={22}
        r={4}
        fill={isOn ? '#3b82f6' : '#cbd5e1'}
        stroke="#64748b"
        strokeWidth={1}
        filter={isOn ? 'drop-shadow(0 0 6px #3b82f6)' : undefined}
      />
    </g>
  );
}
