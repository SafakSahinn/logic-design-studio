// Bit extender body (Logisim BitExtender painter): a box with the fill type above "extend", the port widths at the ports.
import type { ReactNode } from 'react';
import type { CircuitComponentInstance } from '../../types/circuit';
import type { DrawContext } from '../registry';
import { t } from './text';

export function drawBitExtender(comp: CircuitComponentInstance, ctx: DrawContext): ReactNode {
  const type = comp.state.extendType ?? 'zero';
  const typeText = type === 'zero' ? '0' : type === 'one' ? '1' : t(type === 'sign' ? 'draw.sign' : 'draw.input');
  const small = ctx.cadTheme === 'dark' ? '#94a3b8' : '#475569';
  return (
    <g>
      <rect x={0} y={0} width={40} height={40} rx={2} fill={ctx.fillColor} stroke={ctx.strokeColor} strokeWidth={ctx.strokeWidth} />
      <text x={20} y={14} textAnchor="middle" fontSize={type === 'zero' || type === 'one' ? 10 : 8} fontWeight="bold" fontFamily="monospace" className={`${ctx.gateTextClass} select-none`}>
        {typeText}
      </text>
      <text x={20} y={36} textAnchor="middle" fontSize={6} fontWeight="bold" fontFamily="monospace" className={`${ctx.gateTextClass} select-none`}>
        {t('draw.extend')}
      </text>
      <text x={3} y={27} fontSize={6} fontFamily="monospace" fill={small} className="select-none">
        {comp.inputs[0]?.width ?? 1}
      </text>
      <text x={37} y={27} textAnchor="end" fontSize={6} fontFamily="monospace" fill={small} className="select-none">
        {comp.outputs[0]?.width ?? 1}
      </text>
    </g>
  );
}
