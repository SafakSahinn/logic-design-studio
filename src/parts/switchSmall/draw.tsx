// Small switch body: a slide toggle on a compact plate (the knob left is 0, right is 1 on a green track; a
// three-state pin left floating has the knob in the middle, indigo like x). A click flips it, like the switch.
import type { ReactNode } from 'react';
import type { CircuitComponentInstance } from '../../types/circuit';
import type { DrawContext } from '../registry';
import { switchBits } from '../switch/model';
import { SMALL_SWITCH_HEIGHT, SMALL_SWITCH_PIN_Y, SMALL_SWITCH_PLATE } from './model';

export function drawSwitchSmall(comp: CircuitComponentInstance, ctx: DrawContext): ReactNode {
  const dark = ctx.cadTheme === 'dark';
  const cur = switchBits(comp)[0];
  const isOn = cur === 1;
  const isFloat = cur !== 0 && cur !== 1;
  const cy = SMALL_SWITCH_PIN_Y;
  // Track and knob: off grey, on green, floating indigo
  const track = isFloat ? (dark ? '#312e81' : '#e0e7ff') : isOn ? '#10b981' : dark ? '#334155' : '#cbd5e1';
  const trackStroke = isFloat ? '#6366f1' : isOn ? '#059669' : dark ? '#475569' : '#94a3b8';
  const knobX = isFloat ? 15 : isOn ? 20 : 10;
  return (
    <g onClick={(e) => ctx.actions.toggle(e, comp.id)} className="cursor-pointer group" filter="url(#gateShadow)">
      {/* Plate in the canvas's part colours (selection included) */}
      <rect x={0} y={0} width={SMALL_SWITCH_PLATE} height={SMALL_SWITCH_HEIGHT} rx={4} fill={ctx.fillColor} stroke={ctx.strokeColor} strokeWidth={ctx.strokeWidth} />
      {/* Lead to the pin on the 10 px grid */}
      <line x1={SMALL_SWITCH_PLATE} y1={cy} x2={SMALL_SWITCH_PLATE + 10} y2={cy} stroke="#64748b" strokeWidth={2} />
      {/* Slide track */}
      <rect x={4} y={cy - 6} width={22} height={12} rx={6} fill={track} stroke={trackStroke} strokeWidth={1} />
      {/* The level on the free side of the track */}
      {!isFloat && (
        <text
          x={isOn ? 9.5 : 20.5}
          y={cy + 2.5}
          textAnchor="middle"
          className={`text-[7px] font-mono font-black select-none pointer-events-none ${isOn ? 'fill-white' : dark ? 'fill-slate-400' : 'fill-slate-500'}`}
        >
          {isOn ? '1' : '0'}
        </text>
      )}
      {/* Knob */}
      <circle cx={knobX} cy={cy} r={5} fill={dark ? '#f1f5f9' : '#ffffff'} stroke={isFloat ? '#6366f1' : '#64748b'} strokeWidth={1} filter="drop-shadow(0 1px 1px rgba(0,0,0,0.35))" />
      {isFloat && (
        <text x={knobX} y={cy + 2.5} textAnchor="middle" className="text-[7px] font-mono font-black fill-indigo-500 select-none pointer-events-none">
          Z
        </text>
      )}
    </g>
  );
}
