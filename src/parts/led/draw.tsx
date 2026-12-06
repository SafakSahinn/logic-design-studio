// Body of the LED: a 5 mm LED in its colour, lit while its input is 1; a wide LED is drawn like an output pin, one
// cell per bit (shared/widePinDraw).
import type { ReactNode } from 'react';
import type { CircuitComponentInstance } from '../../types/circuit';
import type { SignalValue } from '../../types/logic';
import type { DrawContext } from '../registry';
import { drawWidePin } from '../shared/widePinDraw';
import { ledSize, ledWidth } from './model';

export function drawLed(comp: CircuitComponentInstance, { cadTheme, isSelected }: DrawContext): ReactNode {
  if (ledWidth(comp) > 1)
    return drawWidePin({
      dark: cadTheme === 'dark',
      isSelected,
      width: ledWidth(comp),
      bits: comp.inputs[0]?.bits ?? new Array<SignalValue>(ledWidth(comp)).fill(comp.inputs[0]?.value ?? 'Z'),
      size: ledSize(comp),
    });
  const inVal = comp.inputs[0]?.value === 1;
  const color = comp.state.ledColor || 'green';

  const colorMap = {
    green: { grad: 'url(#ledGradOnGreen)', glow: '#22c55e', border: '#15803d', filter: 'url(#ledGlowGreen)' },
    red: { grad: 'url(#ledGradOnRed)', glow: '#ef4444', border: '#991b1b', filter: 'url(#ledGlowRed)' },
    blue: { grad: 'url(#ledGradOnBlue)', glow: '#3b82f6', border: '#1d4ed8', filter: 'url(#ledGlowBlue)' },
    yellow: { grad: 'url(#ledGradOnYellow)', glow: '#eab308', border: '#a16207', filter: 'url(#ledGlowYellow)' },
  };
  const activeColor = colorMap[color];

  return (
    <g className="cursor-pointer group">
      {/* Input Lead entering LED base from left */}
      <path
        d="M 0,30 L 14,30 L 14,38"
        fill="none"
        stroke={inVal ? activeColor.glow : '#94a3b8'}
        strokeWidth={2.5}
        strokeLinecap="round"
      />

      {/* Right Cathode Stub extending to ground */}
      <line
        x1={30}
        y1={38}
        x2={30}
        y2={46}
        stroke="#94a3b8"
        strokeWidth={2}
        strokeLinecap="round"
      />

      {/* Atmospheric Diffuse Glow Halo when ON */}
      {inVal && (
        <circle
          cx={24}
          cy={20}
          r={26}
          fill={activeColor.glow}
          opacity={0.45}
          filter="blur(8px)"
        />
      )}

      {/* Upright 5mm Bullet Epoxy Dome & Collar Envelope */}
      <path
        d="M 10,20 A 14,14 0 0,1 38,20 L 38,34 L 41,34 L 41,38 L 7,38 L 7,34 L 10,34 Z"
        fill={inVal ? activeColor.grad : 'url(#ledGradOff)'}
        stroke={inVal ? activeColor.border : '#94a3b8'}
        strokeWidth={1.5}
        filter={inVal ? activeColor.filter : 'url(#gateShadow)'}
      />

      {/* Metallic Leadframe: Anode Post (left) & Cathode Anvil with die (right) */}
      <line
        x1={18}
        y1={38}
        x2={18}
        y2={24}
        stroke={inVal ? '#fef08a' : '#94a3b8'}
        strokeWidth={1.5}
        opacity={inVal ? 0.9 : 0.6}
      />
      <polygon
        points="23,28 30,22 23,20"
        fill={inVal ? '#fef08a' : '#94a3b8'}
        opacity={inVal ? 0.9 : 0.6}
      />
      <line
        x1={24}
        y1={38}
        x2={24}
        y2={28}
        stroke={inVal ? '#fef08a' : '#94a3b8'}
        strokeWidth={1.5}
        opacity={inVal ? 0.9 : 0.6}
      />

      {/* Semiconductor Micro-Die on Anvil */}
      <rect
        x={22.5}
        y={22}
        width={3}
        height={3}
        rx={0.5}
        fill={inVal ? '#ffffff' : '#64748b'}
      />

      {/* Micro Gold Bond Wire */}
      <path
        d="M 23,23.5 Q 20.5,21.5 18,24"
        fill="none"
        stroke={inVal ? '#ffffff' : '#cbd5e1'}
        strokeWidth={0.8}
      />

      {/* Glossy Specular Reflection Curve on Dome */}
      <path
        d="M 14,20 Q 15,11 24,9"
        fill="none"
        stroke="#ffffff"
        strokeWidth={2}
        strokeLinecap="round"
        opacity={inVal ? 0.95 : 0.6}
      />

      {/* Bottom PCB Socket Base */}
      <rect
        x={10}
        y={40}
        width={28}
        height={7}
        rx={2}
        fill="#1e293b"
        stroke="#0f172a"
        strokeWidth={1}
      />

      {/* Status text */}
      <text
        x={24}
        y={57}
        textAnchor="middle"
        className={`text-[8.5px] font-mono font-bold select-none ${
          inVal ? 'fill-emerald-700' : 'fill-slate-500'
        }`}
      >
        {`LED (${comp.inputs[0]?.value === 1 ? 1 : comp.inputs[0]?.value === 0 ? 0 : comp.inputs[0]?.value === 'E' ? 'E' : 'x'})`}
      </text>
    </g>
  );
}
