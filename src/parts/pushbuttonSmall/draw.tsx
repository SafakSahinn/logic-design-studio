// Small push button body (Neon concept 2, the small switch's family): a capsule key in a recess on a compact plate;
// held down it sinks 1 px and turns green (1 on the output), let go it is grey. Pressed with the pointer, let go when
// it comes up or leaves the body, like the push button.
import type { ReactNode } from 'react';
import type { CircuitComponentInstance } from '../../types/circuit';
import type { DrawContext } from '../registry';
import { SMALL_BUTTON_HEIGHT, SMALL_BUTTON_PIN_Y, SMALL_BUTTON_PLATE } from './model';

export function drawPushbuttonSmall(comp: CircuitComponentInstance, ctx: DrawContext): ReactNode {
  const down = !!comp.state.on;
  const cy = SMALL_BUTTON_PIN_Y;
  return (
    <g
      onMouseDown={(e) => ctx.actions.button(e, comp.id, true)}
      onMouseUp={(e) => ctx.actions.button(e, comp.id, false)}
      onMouseLeave={(e) => ctx.actions.button(e, comp.id, false)}
      className="cursor-pointer group"
      filter="url(#gateShadow)"
    >
      {/* Lead to the pin on the 10 px grid */}
      <line x1={SMALL_BUTTON_PLATE} y1={cy} x2={SMALL_BUTTON_PLATE + 10} y2={cy} stroke="#64748b" strokeWidth={2} />
      {/* Plate in the canvas's part colours (selection included) */}
      <rect x={1} y={1} width={SMALL_BUTTON_PLATE - 1} height={SMALL_BUTTON_HEIGHT - 2} rx={4} fill={ctx.fillColor} stroke={ctx.strokeColor} strokeWidth={ctx.strokeWidth} />
      {/* Recess */}
      <rect x={5} y={5} width={21} height={10} rx={5} fill="#94a3b8" fillOpacity={0.22} />
      {/* Key */}
      <rect x={7} y={down ? 6 : 5} width={17} height={9} rx={4.5} fill={down ? '#10b981' : '#94a3b8'} filter={down ? 'drop-shadow(0 0 2px #10b981)' : undefined} />
      <circle cx={15.5} cy={down ? 10.5 : 9.5} r={1.4} fill="#ffffff" />
    </g>
  );
}
