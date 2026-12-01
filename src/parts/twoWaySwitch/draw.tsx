// Two-way switch body (Logisim-evolution TwoWaySwitch.paint) in the 40 x 30 body 5 below the box top: a rounded
// outline (filled only with a colour other than white), a dot on each end and the lever from the common end to the
// pair's end on its side. The first of the pair is the upper end on screen, so turned by 90 / 180 degrees it is drawn
// at the bottom of the unrotated body.
import type { ReactNode } from 'react';
import type { CircuitComponentInstance } from '../../types/circuit';
import type { DrawContext } from '../registry';
import { getExtraSwitchConfig, twoWayPairSwapped } from '../shared/extraSwitch';

export function drawTwoWaySwitch(comp: CircuitComponentInstance, ctx: DrawContext): ReactNode {
  const on = !!comp.state.switchClosed;
  const color = comp.state.switchColor ?? '#ffffff';
  const line = ctx.isSelected ? '#2563eb' : '#000000';
  const oneIn = getExtraSwitchConfig(comp).mode === '1in2out';
  const cx = oneIn ? 5 : 35;
  const px = oneIn ? 35 : 5;
  const swap = twoWayPairSwapped(comp);
  const py = (i: number) => (swap ? 30 - 20 * i : 10 + 20 * i);
  return (
    <g onClick={(e) => ctx.actions.extraSwitch(e, comp.id)} className="cursor-pointer">
      <rect x={0} y={0} width={40} height={40} fill="transparent" stroke="none" />
      <rect x={0} y={5} width={40} height={30} rx={3} fill={color === '#ffffff' ? 'transparent' : color} stroke={line} strokeWidth={1} />
      <circle cx={cx} cy={20} r={2} fill={line} />
      <circle cx={px} cy={py(0)} r={2} fill={line} />
      <circle cx={px} cy={py(1)} r={2} fill={line} />
      <line x1={cx} y1={20} x2={px} y2={py(on ? 1 : 0)} stroke={line} strokeWidth={2} strokeLinecap="round" />
    </g>
  );
}
