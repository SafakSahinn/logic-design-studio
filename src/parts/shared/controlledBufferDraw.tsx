// Body of the controlled buffer / inverter in the unrotated 70 x 48 box: the data lead on the left, the triangle (with
// the output bubble on the inverter), the enable lead from below with a dot that turns blue while the enable is 1.
// A wide part has thick data / output leads.
import type { ReactNode } from 'react';
import type { CircuitComponentInstance } from '../../types/circuit';
import type { DrawContext } from '../registry';
import { controlledWidth } from './controlledBuffer';

export function drawControlled(comp: CircuitComponentInstance, ctx: DrawContext, inverted: boolean): ReactNode {
  const enVal = comp.inputs[1]?.value === 1;
  const lead = controlledWidth(comp) > 1 ? 4 : 2;
  return (
    <g filter="url(#gateShadow)">
      <line x1={0} y1={30} x2={16} y2={30} stroke="#64748b" strokeWidth={lead} />
      <line x1={35} y1={50} x2={35} y2={36} stroke="#64748b" strokeWidth={2} />
      <circle cx={35} cy={50} r={3} fill={enVal ? '#3b82f6' : '#64748b'} />
      <polygon points={inverted ? '16,14 52,30 16,46' : '16,14 54,30 16,46'} fill={ctx.fillColor} stroke={ctx.strokeColor} strokeWidth={ctx.strokeWidth} />
      {inverted && <circle cx={57.5} cy={30} r={5.5} fill="#ffffff" stroke={ctx.strokeColor} strokeWidth={ctx.strokeWidth} />}
      <line x1={inverted ? 63 : 54} y1={30} x2={70} y2={30} stroke="#64748b" strokeWidth={lead} />
      <text x={inverted ? 29 : 30} y={33} textAnchor="middle" className="text-[9px] font-mono font-bold fill-slate-700 select-none">
        TRI
      </text>
      <text x={44} y={48} className="text-[7.5px] font-mono font-bold fill-blue-600 select-none">
        EN
      </text>
    </g>
  );
}
