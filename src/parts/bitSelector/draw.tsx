// Body of the bit selector, facing east (was the canvas's bit selector case).
import type { CircuitComponentInstance } from '../../types/circuit';
import type { DrawContext } from '../registry';

/** Logisim BitSelector painter: a trapezoid narrowing towards the output, "Sel" inside; the select input meets the slanted bottom edge */
export function drawBitSelector(_comp: CircuitComponentInstance, { strokeColor, strokeWidth, fillColor, gateTextClass }: DrawContext) {
  return (
    <g>
      <polygon points="0,0 40,10 40,30 0,40" fill={fillColor} stroke={strokeColor} strokeWidth={strokeWidth} strokeLinejoin="round" />
      <line x1={30} y1={32.5} x2={30} y2={40} stroke={strokeColor} strokeWidth={1.8} />
      <text x={18} y={23} textAnchor="middle" fontSize={8} fontWeight="bold" fontFamily="monospace" className={`${gateTextClass} select-none`}>
        Sel
      </text>
    </g>
  );
}
