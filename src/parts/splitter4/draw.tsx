// 4-bit parallel pass body: a dark box with a bus spine, the four bit lines lit while high and the bus value in hex.
import type { ReactNode } from 'react';
import type { CircuitComponentInstance } from '../../types/circuit';
import type { DrawContext } from '../registry';

export function drawSplitter4(comp: CircuitComponentInstance, ctx: DrawContext): ReactNode {
  const { strokeColor, strokeWidth } = ctx;
  const in0 = comp.inputs[0]?.value === 1;
  const in1 = comp.inputs[1]?.value === 1;
  const in2 = comp.inputs[2]?.value === 1;
  const in3 = comp.inputs[3]?.value === 1;
  const busVal = (in0 ? 1 : 0) + (in1 ? 2 : 0) + (in2 ? 4 : 0) + (in3 ? 8 : 0);

  return (
    <g filter="url(#gateShadow)">
      <rect
        x={0}
        y={2}
        width={84}
        height={68}
        rx={6}
        fill="#0f172a"
        stroke={strokeColor}
        strokeWidth={strokeWidth}
      />
      {/* Bus trunk spine */}
      <line
        x1={42}
        y1={12}
        x2={42}
        y2={60}
        stroke="#0284c7"
        strokeWidth={5}
        strokeLinecap="round"
      />
      {[15, 30, 45, 60].map((y, idx) => {
        const bitHigh = (busVal & (1 << idx)) !== 0;
        const branchColor = bitHigh ? '#22c55e' : '#475569';
        return (
          <g key={idx}>
            <line
              x1={0}
              y1={y}
              x2={39}
              y2={y}
              stroke={branchColor}
              strokeWidth={bitHigh ? 2.5 : 1.5}
            />
            <line
              x1={45}
              y1={y}
              x2={84}
              y2={y}
              stroke={branchColor}
              strokeWidth={bitHigh ? 2.5 : 1.5}
            />
            <text
              x={8}
              y={y - 3}
              className="text-[7.5px] font-mono font-bold fill-slate-400 select-none"
            >
              D{idx}
            </text>
            <text
              x={76}
              y={y - 3}
              textAnchor="end"
              className="text-[7.5px] font-mono font-bold fill-emerald-400 select-none"
            >
              Y{idx}
            </text>
          </g>
        );
      })}
      <rect
        x={22}
        y={25}
        width={40}
        height={22}
        rx={4}
        fill="#020617"
        stroke="#0284c7"
        strokeWidth={1.5}
      />
      <text
        x={42}
        y={35}
        textAnchor="middle"
        className="text-[7px] font-mono font-black fill-cyan-400 select-none tracking-wider"
      >
        BUS [3:0]
      </text>
      <text
        x={42}
        y={44}
        textAnchor="middle"
        className="text-[8px] font-mono font-extrabold fill-emerald-400 select-none"
      >
        0x{busVal.toString(16).toUpperCase()}
      </text>
    </g>
  );
}
