// Pass switch body (Logisim-evolution Switch.paint, facing east: the 'vertical' rocker, DEPTH 3) in the 20 x 30 body
// 5 below the box top: a darker side and the face in the body colour, the face tilted towards the lever's side.
import type { ReactNode } from 'react';
import type { CircuitComponentInstance } from '../../types/circuit';
import type { DrawContext } from '../registry';
import { darkerColor } from '../shared/extraSwitch';

export function drawPassSwitch(comp: CircuitComponentInstance, ctx: DrawContext): ReactNode {
  const on = !!comp.state.switchClosed;
  const face = comp.state.switchColor ?? '#ffffff';
  const side = darkerColor(face);
  const line = ctx.isSelected ? '#2563eb' : '#000000';
  const pts = (xs: number[], ys: number[]) => xs.map((x, i) => `${x},${ys[i]}`).join(' ');
  return (
    <g onClick={(e) => ctx.actions.extraSwitch(e, comp.id)} className="cursor-pointer" strokeWidth={1}>
      <rect x={0} y={0} width={20} height={40} fill="transparent" stroke="none" />
      {on ? (
        <>
          <polygon points={pts([3, 20, 20, 3, 0], [5, 5, 35, 35, 8])} fill={side} stroke={line} />
          <polygon points={pts([0, 17, 20, 3], [8, 8, 35, 35])} fill={face} stroke={line} />
          <path d="M17,8 L20,5 M2,21 H18 M11,30 L10,26" stroke={line} fill="none" />
          <ellipse cx={8.5} cy={14} rx={1.5} ry={2} fill="none" stroke={line} />
        </>
      ) : (
        <>
          <polygon points={pts([3, 20, 20, 3, 0], [5, 5, 35, 35, 32])} fill={side} stroke={line} />
          <polygon points={pts([3, 20, 17, 0], [5, 5, 32, 32])} fill={face} stroke={line} />
          <path d="M2,18 H18 M17,32 L20,35 M8,27 L9,23" stroke={line} fill="none" />
          <ellipse cx={10.5} cy={11} rx={1.5} ry={2} fill="none" stroke={line} />
        </>
      )}
    </g>
  );
}
