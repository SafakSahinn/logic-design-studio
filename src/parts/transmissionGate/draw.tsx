// Transmission gate body (Logisim-evolution TransmissionGate.drawInstance) in the unrotated box: source on the left,
// drain on the right, the P gate (with the bubble) on side s and the N gate opposite it. The channel takes the colour
// of the value the part puts out, like Logisim's.
import type { ReactNode } from 'react';
import type { CircuitComponentInstance } from '../../types/circuit';
import type { DrawContext } from '../registry';
import { channelColor, transistorGateOnTop, transistorWidth } from '../shared/transistor';

export function drawTransmissionGate(comp: CircuitComponentInstance, ctx: DrawContext): ReactNode {
  const s = transistorGateOnTop(comp) ? -1 : 1;
  const lead = transistorWidth(comp) > 1 ? 4 : 2;
  const channel = ctx.isSelected ? '#2563eb' : channelColor(comp.outputs[0]?.value ?? 'X');
  return (
    <g fill="none" strokeLinecap="round">
      <rect x={0} y={0} width={40} height={40} fill="transparent" stroke="none" />
      <path d="M0,20 H13 M13,14 V26 M40,20 H27 M27,14 V26" stroke="#64748b" strokeWidth={lead} />
      <line x1={20} y1={20 + 20 * s} x2={20} y2={20 + 18 * s} stroke="#64748b" strokeWidth={2} />
      <line x1={11} y1={20 + 11 * s} x2={29} y2={20 + 11 * s} stroke={ctx.strokeColor} strokeWidth={2} />
      <circle cx={20} cy={20 + 14.8 * s} r={2.6} fill="#ffffff" stroke={ctx.strokeColor} strokeWidth={1.5} />
      <line x1={20} y1={20 - 20 * s} x2={20} y2={20 - 13 * s} stroke="#64748b" strokeWidth={2} />
      <line x1={11} y1={20 - 11 * s} x2={29} y2={20 - 11 * s} stroke={ctx.strokeColor} strokeWidth={2} />
      <path d="M9,13 H31 M9,27 H31" stroke={channel} strokeWidth={2} />
      <path d="M19,18 L21,20 L19,22" stroke={channel} strokeWidth={1} />
    </g>
  );
}
