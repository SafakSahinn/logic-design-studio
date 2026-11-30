// Push button body: a red tactile cap in a bezel well that sinks and glows while held down (pressed with the
// pointer, let go when it comes up or leaves the body).
import type { ReactNode } from 'react';
import type { CircuitComponentInstance } from '../../types/circuit';
import type { DrawContext } from '../registry';
import { t } from './text';

export function drawPushbutton(comp: CircuitComponentInstance, ctx: DrawContext): ReactNode {
  const isDown = !!comp.state.on;
  return (
    <g
      onMouseDown={(e) => ctx.actions.button(e, comp.id, true)}
      onMouseUp={(e) => ctx.actions.button(e, comp.id, false)}
      onMouseLeave={(e) => ctx.actions.button(e, comp.id, false)}
      className="cursor-pointer group"
      filter="url(#gateShadow)"
    >
      {/* Metallic Mounting Faceplate */}
      <rect x={0} y={0} width={60} height={52} rx={10} fill="url(#metalPlate)" stroke="#94a3b8" strokeWidth={1.5} />
      {/* Corner Screws */}
      <circle cx={6} cy={6} r={1.3} fill="#64748b" />
      <circle cx={54} cy={6} r={1.3} fill="#64748b" />
      <circle cx={6} cy={46} r={1.3} fill="#64748b" />
      <circle cx={54} cy={46} r={1.3} fill="#64748b" />

      {/* Recessed Bezel Well */}
      <circle cx={30} cy={26} r={18} fill="#0f172a" stroke="#1e293b" strokeWidth={1.5} />

      {/* Tactile Red Cap */}
      <circle
        cx={30}
        cy={isDown ? 27 : 25}
        r={isDown ? 13 : 14}
        fill={isDown ? '#dc2626' : '#ef4444'}
        stroke="#b91c1c"
        strokeWidth={1.5}
        filter={isDown ? 'drop-shadow(0 0 6px #ef4444)' : 'drop-shadow(0 3px 2px rgba(0,0,0,0.4))'}
      />
      {/* Gloss arc */}
      <path d="M 23,20 A 10,10 0 0,1 37,20" stroke="#fca5a5" strokeWidth={2} strokeLinecap="round" fill="none" opacity={isDown ? 0.3 : 0.8} />
      <text x={30} y={isDown ? 30 : 28} textAnchor="middle" className="text-[7.5px] font-sans font-black fill-white select-none pointer-events-none">
        {isDown ? '1' : t('body.push')}
      </text>
    </g>
  );
}
