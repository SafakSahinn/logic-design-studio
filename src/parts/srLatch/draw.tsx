// The S-R latch's body: S / R on the left, Q / Q' on the right, a lamp that lights while Q is 1
import type { CircuitComponentInstance } from '../../types/circuit';
import type { DrawContext } from '../registry';

export function draw(comp: CircuitComponentInstance, { strokeColor, strokeWidth }: DrawContext) {
  const qVal = comp.outputs[0]?.value === 1;
  return (
    <g filter="url(#gateShadow)">
      <rect x={0} y={0} width={84} height={74} rx={6} fill="url(#gateGrad)" stroke={strokeColor} strokeWidth={strokeWidth} />
      <circle cx={81} cy={52} r={3.5} fill="#ffffff" stroke={strokeColor} strokeWidth={1.5} />

      <text x={12} y={26} className="text-xs font-mono font-bold fill-slate-700 select-none">
        S
      </text>
      <text x={12} y={56} className="text-xs font-mono font-bold fill-slate-700 select-none">
        R
      </text>
      <text x={68} y={26} className="text-xs font-mono font-bold fill-slate-700 select-none">
        Q
      </text>
      <text x={64} y={56} className="text-[11px] font-mono font-bold fill-slate-700 select-none">
        Q'
      </text>

      <circle
        cx={52}
        cy={22}
        r={4}
        fill={qVal ? '#22c55e' : '#cbd5e1'}
        stroke="#64748b"
        strokeWidth={1}
        filter={qVal ? 'drop-shadow(0 0 5px #22c55e)' : undefined}
      />

      <text x={42} y={45} textAnchor="middle" className="text-[10px] font-mono font-extrabold fill-amber-700 select-none">
        SR LATCH
      </text>
    </g>
  );
}
