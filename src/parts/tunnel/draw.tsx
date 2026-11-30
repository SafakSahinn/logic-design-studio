// Tunnel body: a flag with the tunnel's name, green while its net is 1 (the same in both canvas themes).
import type { ReactNode } from 'react';
import type { CircuitComponentInstance } from '../../types/circuit';
import type { DrawContext } from '../registry';
import { tunnelName } from './model';

export function drawTunnel(comp: CircuitComponentInstance, ctx: DrawContext): ReactNode {
  const isHigh = comp.inputs[0]?.value === 1 || comp.outputs[0]?.value === 1;
  return (
    <g filter="url(#gateShadow)">
      <polygon
        points="0,4 48,4 64,16 48,28 0,28"
        fill={isHigh ? '#dcfce7' : '#f8fafc'}
        stroke={ctx.isSelected ? '#2563eb' : isHigh ? '#16a34a' : '#64748b'}
        strokeWidth={ctx.isSelected ? 2.5 : 1.5}
      />
      <text
        x={24}
        y={20}
        textAnchor="middle"
        className={`text-[10px] font-mono font-black select-none ${isHigh ? 'fill-emerald-800' : 'fill-slate-700'}`}
      >
        {tunnelName(comp)}
      </text>
    </g>
  );
}
