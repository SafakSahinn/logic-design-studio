// Pull resistor body: a resistor zigzag under its pin and the value it pulls to, coloured by its net's level.
import type { ReactNode } from 'react';
import type { CircuitComponentInstance } from '../../types/circuit';
import type { DrawContext } from '../registry';
import { pullValue } from './model';

export function drawPullResistor(comp: CircuitComponentInstance, ctx: DrawContext): ReactNode {
  const net = comp.inputs[0]?.value;
  return (
    <g>
      <line x1={15} y1={0} x2={15} y2={8} stroke="#64748b" strokeWidth={2} />
      <polyline
        points="15,8 22,12 8,18 22,24 8,30 22,36 15,40"
        fill="none"
        stroke={ctx.isSelected ? '#2563eb' : '#64748b'}
        strokeWidth={ctx.isSelected ? 2.5 : 2}
        strokeLinejoin="round"
      />
      <line x1={15} y1={40} x2={15} y2={44} stroke="#64748b" strokeWidth={2} />
      <text
        x={15}
        y={54}
        textAnchor="middle"
        className={`text-[11px] font-mono font-black select-none ${
          net === 1 ? 'fill-emerald-600' : net === 'E' ? 'fill-red-600' : 'fill-slate-700'
        }`}
      >
        {pullValue(comp)}
      </text>
    </g>
  );
}
