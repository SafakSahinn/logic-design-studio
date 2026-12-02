// Body of the PLA ROM (Logisim-evolution PlaRom.paintInstance): a white rounded 60 x 60 box with "PLA ROM" in its upper
// third, the sizes (inputs x AND gates x outputs) below and "sel" over the chip select, the texts upright whatever the
// facing. Double-click edits the matrix.
import type { ReactNode } from 'react';
import type { CircuitComponentInstance } from '../../types/circuit';
import type { DrawContext } from '../registry';
import { getPlaRomConfig, plaRomSelected } from './model';
import { t } from './text';

export function drawPlaRom(comp: CircuitComponentInstance, ctx: DrawContext): ReactNode {
  const cfg = getPlaRomConfig(comp);
  const rot = comp.rotation || 0;
  const cs = comp.inputs[1]?.value;
  const on = plaRomSelected(cfg.csHigh, cs === 0 || cs === 1 ? cs : 'X');
  const dots = cfg.and.join('').replace(/-/g, '').length + cfg.or.join('').replace(/0/g, '').length;
  const dark = ctx.cadTheme === 'dark';
  return (
    <g>
      <title>{t(on ? 'draw.title' : 'draw.titleOff', { inputs: cfg.inputs, terms: cfg.terms, outputs: cfg.outputs, dots, level: cfg.csHigh ? '1' : '0' })}</title>
      <rect x={0} y={0} width={60} height={60} rx={6} fill={dark ? ctx.fillColor : '#ffffff'} stroke={ctx.strokeColor} strokeWidth={2} />
      <g transform={rot ? `rotate(${-rot}, 30, 30)` : undefined}>
        <text x={30} y={20} textAnchor="middle" dominantBaseline="central" fontSize={11} fontWeight="bold" className={`${ctx.gateTextClass} select-none`}>
          PLA ROM
        </text>
        <text x={30} y={36} textAnchor="middle" dominantBaseline="central" fontSize={10} fontWeight="bold" className={`${ctx.gateTextClass} select-none`}>
          {`${cfg.inputs}x${cfg.terms}x${cfg.outputs}`}
        </text>
      </g>
      <text
        x={30}
        y={52}
        textAnchor="middle"
        dominantBaseline="central"
        fontSize={8}
        transform={rot ? `rotate(${-rot}, 30, 52)` : undefined}
        fill={dark ? '#94a3b8' : '#475569'}
        className="select-none"
      >
        sel
      </text>
    </g>
  );
}
