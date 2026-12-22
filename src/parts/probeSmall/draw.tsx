// Small probe body (Neon concept 1): a reading capsule on a compact plate, filled in the colour of the value on its pin
// (0 grey, 1 green, x or Z indigo, E red) with the value in white. A bus shows its bits in the chosen base, the body
// growing with the text (red when a bit is E, indigo when one is x / Z), with the width and base as the tooltip.
import type { ReactNode } from 'react';
import type { CircuitComponentInstance } from '../../types/circuit';
import { formatBits } from '../../types/logic';
import type { DrawContext } from '../registry';
import { radixOf } from '../shared/radix';
import { SMALL_PROBE_HEIGHT, SMALL_PROBE_PIN_Y, SMALL_PROBE_WIDTH } from './model';

const RADIX_LABEL: Record<string, string> = { '2': 'BIN', '8': 'OCT', '10u': 'DEC', '10s': '±DEC', '16': 'HEX' };

export function drawProbeSmall(comp: CircuitComponentInstance, ctx: DrawContext): ReactNode {
  const bits = comp.inputs[0]?.bits;
  const v = comp.inputs[0]?.value ?? 0;
  const text = bits ? formatBits(bits, radixOf(comp)) : v === 1 ? '1' : v === 0 ? '0' : v === 'E' ? 'E' : 'x';
  const err = bits ? bits.includes('E') : v === 'E';
  const undef = bits ? bits.some((b) => b === 'X' || b === 'Z') : v === 'X' || v === 'Z';
  const bg = err ? '#ef4444' : undef ? '#4f46e5' : !bits && v === 1 ? '#10b981' : bits ? '#475569' : '#94a3b8';
  // The plate starts at x 10; a bus value widens it in whole grid steps
  const w = bits ? Math.max(SMALL_PROBE_WIDTH, Math.ceil((text.length * 6.6 + 20) / 10) * 10) : SMALL_PROBE_WIDTH;
  const cy = SMALL_PROBE_PIN_Y;
  return (
    <g filter="url(#gateShadow)">
      {bits && <title>{`${bits.length} BIT · ${RADIX_LABEL[radixOf(comp)]}`}</title>}
      {/* Lead from the pin */}
      <line x1={0} y1={cy} x2={10} y2={cy} stroke="#64748b" strokeWidth={bits ? 3.5 : 2} />
      {/* Plate in the canvas's part colours (selection included) */}
      <rect x={10} y={1} width={w - 11} height={SMALL_PROBE_HEIGHT - 2} rx={4} fill={ctx.fillColor} stroke={ctx.strokeColor} strokeWidth={ctx.strokeWidth} />
      {/* Reading capsule */}
      <rect x={13} y={3.5} width={w - 17} height={13} rx={2.5} fill={bg} />
      <text x={(w + 9) / 2} y={cy + 3.8} textAnchor="middle" className="text-[10.5px] font-mono font-bold fill-white select-none pointer-events-none">
        {text}
      </text>
    </g>
  );
}
