// Transistor body (Logisim-evolution Transistor.drawInstance) in the unrotated box: source on the left, drain on the
// right, the gate (with the bubble on a P type) on side s. The channel takes the colour of the value the part puts
// out, like Logisim's.
import type { ReactNode } from 'react';
import type { CircuitComponentInstance } from '../../types/circuit';
import type { DrawContext } from '../registry';
import { channelColor, transistorGateOnTop, transistorWidth } from '../shared/transistor';

export function drawTransistor(comp: CircuitComponentInstance, ctx: DrawContext): ReactNode {
  const s = transistorGateOnTop(comp) ? -1 : 1;
  const isP = comp.state.transistorType !== 'n';
  const lead = transistorWidth(comp) > 1 ? 4 : 2;
  const channel = ctx.isSelected ? '#2563eb' : channelColor(comp.outputs[0]?.value ?? 'X');
  return (
    <g fill="none" strokeLinecap="round">
      <rect x={0} y={0} width={40} height={40} fill="transparent" stroke="none" />
      <path d={`M0,20 H13 V${20 + 6 * s} M40,20 H27 V${20 + 6 * s}`} stroke="#64748b" strokeWidth={lead} />
      <line x1={20} y1={20 + 20 * s} x2={20} y2={20 + (isP ? 18 : 13) * s} stroke="#64748b" strokeWidth={2} />
      <line x1={12} y1={20 + 12 * s} x2={28} y2={20 + 12 * s} stroke={ctx.strokeColor} strokeWidth={2} />
      {isP && <circle cx={20} cy={20 + 15.5 * s} r={2.6} fill="#ffffff" stroke={ctx.strokeColor} strokeWidth={1.5} />}
      <line x1={9} y1={20 + 7 * s} x2={31} y2={20 + 7 * s} stroke={channel} strokeWidth={2} />
      <path d={`M19,${20 + 4 * s} L21,${20 + 2 * s} L19,20`} stroke={channel} strokeWidth={1} />
    </g>
  );
}
