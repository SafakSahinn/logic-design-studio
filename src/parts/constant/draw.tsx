// Constant body: its value in hex on a small box.
import type { ReactNode } from 'react';
import type { CircuitComponentInstance } from '../../types/circuit';
import { formatBits, numberToBits } from '../../types/logic';
import type { DrawContext } from '../registry';
import { constantSize, constantValue, constantWidth } from './model';

export function drawConstant(comp: CircuitComponentInstance, ctx: DrawContext): ReactNode {
  const size = constantSize(comp);
  const text = formatBits(numberToBits(constantValue(comp), constantWidth(comp)), '16');
  const dark = ctx.cadTheme === 'dark';
  return (
    <g filter="url(#gateShadow)">
      <rect x={0} y={0} width={size.width} height={size.height} rx={3} fill={dark ? '#1e293b' : '#f1f5f9'} stroke={ctx.strokeColor} strokeWidth={ctx.strokeWidth} />
      <text x={size.width / 2} y={14} textAnchor="middle" className={`text-[12px] font-mono font-bold select-none ${dark ? 'fill-amber-300' : 'fill-amber-700'}`}>
        {text}
      </text>
    </g>
  );
}
