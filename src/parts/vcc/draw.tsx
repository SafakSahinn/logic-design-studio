// VCC body: a red supply terminal and "+5V" (the same in both canvas themes, not changed by selection).
import type { ReactNode } from 'react';

export function drawVcc(): ReactNode {
  return (
    <g filter="url(#gateShadow)">
      <rect x={0} y={0} width={52} height={38} rx={8} fill="#fef2f2" stroke="#dc2626" strokeWidth={1.8} />
      <circle cx={16} cy={19} r={10} fill="#dc2626" stroke="#991b1b" strokeWidth={1.5} />
      <circle cx={16} cy={19} r={4} fill="#7f1d1d" />
      <circle cx={16} cy={19} r={2} fill="#450a0a" />
      <text x={35} y={23} textAnchor="middle" className="text-xs font-mono font-extrabold fill-red-700 select-none">
        +5V
      </text>
    </g>
  );
}
