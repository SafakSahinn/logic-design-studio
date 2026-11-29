// GND body: a dark terminal and the ground symbol (the same in both canvas themes, not changed by selection).
import type { ReactNode } from 'react';

export function drawGnd(): ReactNode {
  return (
    <g filter="url(#gateShadow)">
      <rect x={0} y={0} width={52} height={38} rx={8} fill="#f8fafc" stroke="#475569" strokeWidth={1.8} />
      <circle cx={14} cy={19} r={9} fill="#334155" stroke="#1e293b" strokeWidth={1.5} />
      <circle cx={14} cy={19} r={3.5} fill="#0f172a" />
      <line x1={29} y1={14} x2={43} y2={14} stroke="#334155" strokeWidth={2} />
      <line x1={32} y1={19} x2={40} y2={19} stroke="#334155" strokeWidth={2} />
      <line x1={35} y1={24} x2={37} y2={24} stroke="#334155" strokeWidth={2} />
    </g>
  );
}
