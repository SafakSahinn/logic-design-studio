// Body of the PLA (Logisim-evolution Pla.paintInstance): a 50 x 50 box with "PLA" in its upper third and, below it,
// the comment of the row the input selects ("n/a" for none), both upright whatever the facing. The box is drawn inside
// the 60 x 60 part, its ports on the middle line. Double-click edits the program.
import type { ReactNode } from 'react';
import type { CircuitComponentInstance } from '../../types/circuit';
import type { DrawContext } from '../registry';
import { getPlaConfig, plaRowComment } from './model';
import { t } from './text';

export function drawPla(comp: CircuitComponentInstance, ctx: DrawContext): ReactNode {
  const cfg = getPlaConfig(comp);
  const rot = comp.rotation || 0;
  const row = cfg.rows[comp.state.plaHit ?? -1];
  const full = plaRowComment(row);
  const shown = full.length > 10 ? `${full.slice(0, 9)}…` : full;
  const state = row ? t(full ? 'draw.hitComment' : 'draw.hit', { row: (comp.state.plaHit ?? 0) + 1, comment: full }) : t('draw.noHit');
  return (
    <g>
      <title>{t('draw.title', { inW: cfg.inWidth, outW: cfg.outWidth, rows: cfg.rows.length, state })}</title>
      <rect x={0} y={5} width={50} height={50} fill={ctx.fillColor} stroke={ctx.strokeColor} strokeWidth={2} />
      <g transform={rot ? `rotate(${-rot}, 25, 30)` : undefined}>
        <text x={25} y={21.7} textAnchor="middle" dominantBaseline="central" fontSize={12} fontWeight="bold" className={`${ctx.gateTextClass} select-none`}>
          PLA
        </text>
        <text x={25} y={38.3} textAnchor="middle" dominantBaseline="central" fontSize={8} fontFamily="monospace" fill={ctx.cadTheme === 'dark' ? '#94a3b8' : '#475569'} className="select-none">
          {shown}
        </text>
      </g>
    </g>
  );
}
