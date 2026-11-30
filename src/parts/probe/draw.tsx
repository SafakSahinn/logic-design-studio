// Probe body: a dark bezel with a window showing the value on its pin. A bus shows its bits in the chosen base with the
// width and base below (the box grows with the text); a single bit shows 0 / 1 / x / E with its level name. Error is
// red, floating or unknown indigo, 1 green.
import type { ReactNode } from 'react';
import type { CircuitComponentInstance } from '../../types/circuit';
import { formatBits, type Radix } from '../../types/logic';
import { radixOf } from '../shared/radix';

const RADIX_LABEL: Record<Radix, string> = { '2': 'BIN', '8': 'OCT', '10u': 'DEC', '10s': '±DEC', '16': 'HEX' };

export function drawProbe(comp: CircuitComponentInstance): ReactNode {
  const probeBits = comp.inputs[0]?.bits;
  if (probeBits) {
    const text = formatBits(probeBits, radixOf(comp));
    const boxW = Math.max(54, text.length * 8 + 16);
    const hasE = probeBits.includes('E');
    const undef = probeBits.some((b) => b === 'X' || b === 'Z');
    return (
      <g filter="url(#gateShadow)">
        <rect x={0} y={0} width={boxW} height={42} rx={8} fill="#1e293b" stroke="#0f172a" strokeWidth={2} />
        <rect x={6} y={6} width={boxW - 12} height={30} rx={4} fill={hasE ? '#fef2f2' : undef ? '#eef2ff' : '#f8fafc'} stroke="#334155" strokeWidth={1} />
        <text x={boxW / 2} y={25} textAnchor="middle" className={`text-[13px] font-mono font-extrabold select-none ${hasE ? 'fill-red-600' : undef ? 'fill-indigo-600' : 'fill-slate-700'}`}>
          {text}
        </text>
        <text x={boxW / 2} y={34} textAnchor="middle" className="text-[7px] font-mono font-bold fill-slate-400 select-none">
          {`${probeBits.length} BIT · ${RADIX_LABEL[radixOf(comp)]}`}
        </text>
      </g>
    );
  }
  const probeVal = comp.inputs[0]?.value ?? 0;
  const inVal = probeVal === 1 ? '1' : probeVal === 0 ? '0' : probeVal === 'Z' ? 'x' : probeVal;
  const probeFloat = probeVal === 'Z' || probeVal === 'X';
  return (
    <g filter="url(#gateShadow)">
      <rect x={0} y={0} width={54} height={42} rx={8} fill="#1e293b" stroke="#0f172a" strokeWidth={2} />
      <rect
        x={6}
        y={6}
        width={42}
        height={30}
        rx={4}
        fill={inVal === '1' ? '#ecfdf5' : probeVal === 'E' ? '#fef2f2' : probeFloat ? '#eef2ff' : '#f8fafc'}
        stroke="#334155"
        strokeWidth={1}
      />
      <text
        x={27}
        y={27}
        textAnchor="middle"
        className={`text-xl font-mono font-extrabold select-none ${
          inVal === '1' ? 'fill-emerald-600' : probeVal === 'E' ? 'fill-red-600' : probeFloat ? 'fill-indigo-600' : 'fill-slate-600'
        }`}
      >
        {inVal}
      </text>
      <text x={27} y={34} textAnchor="middle" className="text-[7px] font-mono font-bold fill-slate-400 select-none">
        {inVal === '1' ? 'HIGH' : inVal === '0' ? 'LOW' : probeVal === 'E' ? 'ERROR' : probeVal === 'Z' ? 'HI-Z' : 'UNKNOWN'}
      </text>
    </g>
  );
}
