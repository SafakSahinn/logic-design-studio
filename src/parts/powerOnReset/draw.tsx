// Power-on reset body (evolution PowerOnReset.paintInstance): a white box; the wide one carries the name, the medium
// and narrow ones a small graph of the pulse (blue axes, red step) that stays upright whatever the facing.
// Ours only: the part of the step that is out now is drawn stronger. A click starts the pulse again.
import type { ReactNode } from 'react';
import type { CircuitComponentInstance } from '../../types/circuit';
import type { DrawContext } from '../registry';
import { getPorConfig, porActive, porSizeOf } from './model';
import { t } from './text';

export function drawPowerOnReset(comp: CircuitComponentInstance, ctx: DrawContext): ReactNode {
  const cfg = getPorConfig(comp);
  const { width: W, height: H } = porSizeOf(cfg.size);
  const rot = comp.rotation || 0;
  const active = porActive(comp);
  const tip = t(active ? 'draw.tipRunning' : 'draw.tipDone', {
    seconds: cfg.seconds,
    start: cfg.startHigh ? 1 : 0,
    end: cfg.startHigh ? 0 : 1,
  });
  if (cfg.size === 'wide') {
    return (
      <g onClick={(e) => ctx.actions.toggle(e, comp.id)} className="cursor-pointer">
        <title>{tip}</title>
        <rect x={0} y={0} width={W} height={H} fill="#ffffff" stroke={ctx.strokeColor} strokeWidth={2} />
        <text
          x={W / 2}
          y={H / 2}
          textAnchor="middle"
          dominantBaseline="central"
          fontSize={16}
          fontWeight={700}
          fill="#000000"
          className="select-none"
          transform={rot === 180 ? `rotate(180, ${W / 2}, ${H / 2})` : undefined}
        >
          Power-On Reset
        </text>
      </g>
    );
  }
  const narrow = cfg.size === 'narrow';
  const off = narrow ? 7 : 13;
  const yStart = cfg.startHigh ? off + 2 : H - 5;
  const yEnd = cfg.startHigh ? H - 5 : off + 2;
  return (
    <g onClick={(e) => ctx.actions.toggle(e, comp.id)} className="cursor-pointer">
      <title>{tip}</title>
      <rect x={0} y={0} width={W} height={H} fill="#ffffff" stroke={ctx.strokeColor} strokeWidth={2} />
      <g fill="none" transform={rot ? `rotate(${-rot}, ${W / 2}, ${H / 2})` : undefined}>
        <path d={`M3,${H - 4} H${W - 4} M4,${off} V${H - 3}`} stroke="#0000ff" strokeWidth={1} />
        <path d={`M4,${yStart} H${W / 2} V${yEnd} H${W - 4}`} stroke="#ff0000" strokeWidth={1} />
        <path d={active ? `M4,${yStart} H${W / 2}` : `M${W / 2},${yEnd} H${W - 4}`} stroke="#ff0000" strokeWidth={narrow ? 2 : 3} />
        <text x={2} y={off - 1} fontSize={narrow ? 6 : 14} fontWeight={700} fill={ctx.isSelected ? ctx.strokeColor : '#000000'} className="select-none">
          POR
        </text>
      </g>
    </g>
  );
}
