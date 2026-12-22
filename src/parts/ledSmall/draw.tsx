// Small LED body (Neon concept 2): a lens sunk in a rounded square plate, lit in the LED's colour while its input is
// 1, grey at 0; an undefined input (x / Z) shows indigo, an error (E) red, as the canvas marks those levels. A wide LED
// is the LED's body.
import type { ReactNode } from 'react';
import type { CircuitComponentInstance } from '../../types/circuit';
import type { DrawContext } from '../registry';
import { drawLed } from '../led/draw';
import { ledWidth } from '../led/model';
import { SMALL_LED_PIN_Y } from './model';

const LIT: Record<string, string> = { green: '#10b981', red: '#f43f5e', blue: '#3b82f6', yellow: '#fbbf24' };

export function drawLedSmall(comp: CircuitComponentInstance, ctx: DrawContext): ReactNode {
  if (ledWidth(comp) > 1) return drawLed(comp, ctx);
  const v = comp.inputs[0]?.value;
  const on = v === 1;
  const lit = LIT[comp.state.ledColor || 'green'] ?? LIT.green;
  const core = on ? lit : v === 'E' ? '#ef4444' : v === 'X' || v === 'Z' ? '#4f46e5' : '#94a3b8';
  const cy = SMALL_LED_PIN_Y;
  return (
    <g className="cursor-pointer group" filter="url(#gateShadow)">
      {/* Lead to the pin */}
      <line x1={0} y1={cy} x2={4} y2={cy} stroke="#64748b" strokeWidth={2} />
      {/* Plate in the canvas's part colours (selection included) */}
      <rect x={4} y={2} width={15} height={16} rx={4} fill={ctx.fillColor} stroke={ctx.strokeColor} strokeWidth={ctx.strokeWidth} />
      {on && <circle cx={11.5} cy={cy} r={8} fill={lit} opacity={0.4} filter="blur(2.5px)" />}
      {/* Lens */}
      <circle cx={11.5} cy={cy} r={4.5} fill={core} filter={on ? `drop-shadow(0 0 2px ${lit})` : undefined} />
      <circle cx={11.5} cy={cy} r={4.5} fill="none" stroke={ctx.strokeColor} strokeOpacity={0.3} strokeWidth={1} />
      {on && <path d={`M 9.6,${cy - 1.6} A 2.6,2.6 0 0 1 11.8,${cy - 3.2}`} fill="none" stroke="#ffffff" strokeOpacity={0.7} strokeWidth={1} strokeLinecap="round" />}
    </g>
  );
}
