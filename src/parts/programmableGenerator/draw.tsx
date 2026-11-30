// Logisim-evolution ProgrammableGenerator.paintInstance: Probe's 20 x 20 box with round corners filled in the output
// level's colour (evolution's 1 / 0 colours), a small white wave (up while the output is 1) and a white 'P'-like mark.
// The marks stay upright when the part turns, as evolution draws them. A click (while selected) is one tick.
import type { ReactNode } from 'react';
import type { CircuitComponentInstance } from '../../types/circuit';
import type { DrawContext } from '../registry';
import { pgDecode, pgStateCount } from './model';
import { t } from './text';

export function drawProgrammableGenerator(comp: CircuitComponentInstance, ctx: DrawContext): ReactNode {
  const on = !!comp.state.on;
  const line = ctx.isSelected ? '#2563eb' : '#000000';
  const n = pgStateCount(comp);
  const d = pgDecode(comp.state.pgContents, n);
  const cur = Math.min(comp.state.pgCur ?? 0, n - 1);
  const ys = on ? '15 13 13 17 17 15' : '15 17 17 13 13 15';
  const pts = [11, 11, 14, 14, 17, 17].map((x, i) => `${x},${ys.split(' ')[i]}`).join(' ');
  const tip = t('draw.tip', { n, level: on ? 1 : 0, state: cur + 1, high: d.high[cur], low: d.low[cur], ticks: comp.state.pgTicks ?? 0 });
  return (
    <g onClick={(e) => ctx.actions.toggle(e, comp.id)} className="cursor-pointer">
      <title>{tip}</title>
      <rect x={1} y={1} width={18} height={18} rx={5} fill={on ? '#00d200' : '#006400'} stroke={line} strokeWidth={2} />
      <g transform={comp.rotation ? `rotate(${-comp.rotation} 10 10)` : undefined} fill="none" stroke="#ffffff">
        <polyline points={pts} strokeWidth={1} />
        <polyline points="5,15 5,5 11,5 11,10 6,10" strokeWidth={2} />
      </g>
    </g>
  );
}
