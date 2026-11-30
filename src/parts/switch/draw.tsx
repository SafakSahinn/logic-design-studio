// Switch body: a toggle lever on a brushed plate with a status LED and plaque (a click flips it; a three-state pin
// left floating has the lever in the middle, indigo like Logisim's x), or one cell per bit when wide.
import type { ReactNode } from 'react';
import type { CircuitComponentInstance } from '../../types/circuit';
import type { DrawContext } from '../registry';
import { drawWidePin } from '../shared/widePinDraw';
import { switchBits, switchSize, switchWidth } from './model';
import { t } from './text';

export function drawSwitch(comp: CircuitComponentInstance, ctx: DrawContext): ReactNode {
  const w = switchWidth(comp);
  if (w > 1)
    return drawWidePin({
      dark: ctx.cadTheme === 'dark',
      isSelected: ctx.isSelected,
      width: w,
      bits: switchBits(comp),
      size: switchSize(comp),
      onBit: (e, bit) => ctx.actions.toggleBit(e, comp.id, bit),
    });
  const cur = switchBits(comp)[0];
  const isOn = cur === 1;
  const isFloat = cur !== 0 && cur !== 1;
  return (
    <g onClick={(e) => ctx.actions.toggle(e, comp.id)} className="cursor-pointer group" filter="url(#gateShadow)">
      {/* Brushed Aluminum Faceplate */}
      <rect x={0} y={0} width={66} height={56} rx={8} fill="url(#metalPlate)" stroke="#94a3b8" strokeWidth={1.5} />
      {/* 4 Corner Screws */}
      <circle cx={5.5} cy={5.5} r={1.5} fill="#64748b" />
      <circle cx={60.5} cy={5.5} r={1.5} fill="#64748b" />
      <circle cx={5.5} cy={50.5} r={1.5} fill="#64748b" />
      <circle cx={60.5} cy={50.5} r={1.5} fill="#64748b" />
      {/* Terminal Lead to 10px grid pin */}
      <line x1={66} y1={30} x2={70} y2={30} stroke="#64748b" strokeWidth={2} />

      {/* Recessed Bezel Plate */}
      <rect x={14} y={6} width={38} height={28} rx={5} fill="#1e293b" stroke="#0f172a" strokeWidth={1.2} />
      <rect x={17} y={9} width={32} height={22} rx={3} fill="#090d16" />

      {/* Status Indicator Jewelled LED */}
      <circle
        cx={isFloat ? 33 : isOn ? 23 : 43}
        cy={isFloat ? 29 : 20}
        r={3}
        fill={isFloat ? '#6366f1' : isOn ? '#22c55e' : '#ef4444'}
        filter={isOn ? 'drop-shadow(0 0 5px #22c55e)' : undefined}
      />

      {/* Realistic Chrome Bat Lever */}
      {isFloat ? (
        <g>
          <line x1={33} y1={20} x2={33} y2={10} stroke="url(#metalLever)" strokeWidth={6} strokeLinecap="round" />
          <circle cx={33} cy={10} r={5.5} fill="url(#metalPlate)" stroke="#475569" strokeWidth={1} filter="drop-shadow(0 2px 3px rgba(0,0,0,0.35))" />
          <circle cx={31.5} cy={8.5} r={1.5} fill="#ffffff" opacity={0.8} />
        </g>
      ) : isOn ? (
        <g>
          <line x1={33} y1={20} x2={47} y2={12} stroke="url(#metalLever)" strokeWidth={6} strokeLinecap="round" />
          <circle cx={47} cy={12} r={5.5} fill="url(#metalPlate)" stroke="#475569" strokeWidth={1} filter="drop-shadow(0 2px 3px rgba(0,0,0,0.35))" />
          <circle cx={45.5} cy={10.5} r={1.5} fill="#ffffff" opacity={0.8} />
        </g>
      ) : (
        <g>
          <line x1={33} y1={20} x2={19} y2={12} stroke="url(#metalLever)" strokeWidth={6} strokeLinecap="round" />
          <circle cx={19} cy={12} r={5.5} fill="url(#metalPlate)" stroke="#475569" strokeWidth={1} filter="drop-shadow(0 2px 3px rgba(0,0,0,0.35))" />
          <circle cx={17.5} cy={10.5} r={1.5} fill="#ffffff" opacity={0.8} />
        </g>
      )}

      {/* Spacious Dedicated Recessed Status Plaque */}
      <rect x={11} y={37} width={44} height={14} rx={3} fill="#090d16" stroke="#1e293b" strokeWidth={1} />
      <text
        x={33}
        y={48}
        textAnchor="middle"
        className={`text-[9.5px] font-mono font-black tracking-wider select-none ${
          isFloat ? 'fill-indigo-400' : isOn ? 'fill-emerald-400' : 'fill-slate-400'
        }`}
      >
        {t(isFloat ? 'body.floating' : isOn ? 'body.on' : 'body.off')}
      </text>
    </g>
  );
}
