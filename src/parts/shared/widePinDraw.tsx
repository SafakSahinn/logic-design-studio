// Body of a pin wider than 1 bit (a wide switch, a wide LED), drawn like a Logisim pin: one cell per bit, MSB first,
// 8 bits a row with the last row holding bits 7..0. An input pin has square corners and every cell flips its bit,
// an output pin is rounded. Shared by the switch module and the old LED until the LED moves too.
import type { MouseEvent, ReactNode } from 'react';
import type { SignalValue } from '../../types/logic';

export interface WidePinDrawOptions {
  dark: boolean;
  isSelected: boolean;
  /** The pin's bit width (it sets the rows and columns) */
  width: number;
  /** The bits shown, LSB first */
  bits: SignalValue[];
  /** Body size (widePinBodySize) */
  size: { width: number; height: number };
  /** An input pin: square corners, and a click on a cell calls onBit with its bit */
  onBit?: (e: MouseEvent, bit: number) => void;
}

export function drawWidePin({ dark, isSelected, width: w, bits, size, onBit }: WidePinDrawOptions): ReactNode {
  const isInput = !!onBit;
  const rows = Math.ceil(w / 8);
  return (
    <g filter="url(#gateShadow)">
      <rect
        x={0}
        y={0}
        width={size.width}
        height={size.height}
        rx={isInput ? 2 : 10}
        fill={dark ? '#0f172a' : '#f8fafc'}
        stroke={isSelected ? (dark ? '#38bdf8' : '#2563eb') : dark ? '#64748b' : '#334155'}
        strokeWidth={isSelected ? 2.5 : 1.8}
      />
      {bits.map((b, i) => {
        const row = rows - 1 - Math.floor(i / 8);
        const col = Math.min(w, 8) - 1 - (i % 8);
        const cx = 10 + col * 10;
        const cy = 10 + row * 20;
        const ch = b === 1 ? '1' : b === 0 ? '0' : b === 'E' ? 'E' : 'x';
        const fill = b === 1 ? '#16a34a' : b === 0 ? (dark ? '#94a3b8' : '#475569') : b === 'E' ? '#dc2626' : '#4f46e5';
        return (
          <g key={i} onClick={onBit ? (e) => onBit(e, i) : undefined} className={isInput ? 'cursor-pointer' : undefined}>
            <rect x={cx} y={cy} width={10} height={20} fill="transparent" />
            <text x={cx + 5} y={cy + 14} textAnchor="middle" fill={fill} className="text-[12px] font-mono font-bold select-none">
              {ch}
            </text>
            <title>{`bit ${i}`}</title>
          </g>
        );
      })}
    </g>
  );
}
