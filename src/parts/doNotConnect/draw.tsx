// Do Not Connect body: a red cross on the pin (thicker on a wide pin, the selection colour when selected).
import type { ReactNode } from 'react';
import type { CircuitComponentInstance } from '../../types/circuit';
import type { DrawContext } from '../registry';
import { widePinWidth } from '../shared/widePin';

export function drawDoNotConnect(comp: CircuitComponentInstance, ctx: DrawContext): ReactNode {
  return (
    <g fill="none">
      <rect x={0} y={0} width={20} height={20} fill="transparent" stroke="none" />
      <path
        d="M5,5 L15,15 M5,15 L15,5"
        stroke={ctx.isSelected ? ctx.strokeColor : '#ff0000'}
        strokeWidth={widePinWidth(comp, 'input') > 1 ? 2.5 : 1.5}
        strokeLinecap="round"
      />
    </g>
  );
}
