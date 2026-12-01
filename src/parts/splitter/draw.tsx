// Splitter body (Logisim SplitterPainter, facing east): the combined end's lead, a spine, one lead per end and the
// bit range of every end. An end with no bits is drawn dashed.
import type { ReactNode } from 'react';
import type { CircuitComponentInstance } from '../../types/circuit';
import type { DrawContext } from '../registry';
import { getSplitterConfig, splitterEndLabels, splitterLayout, splitterSize, splitterThreads } from './model';

export function drawSplitter(comp: CircuitComponentInstance, ctx: DrawContext): ReactNode {
  const { cadTheme, isSelected, strokeColor } = ctx;
  const { fanout, bitEnd, appear } = getSplitterConfig(comp);
  const { endWidth } = splitterThreads(bitEnd, fanout);
  const labels = splitterEndLabels(bitEnd, fanout);
  const { height } = splitterSize(comp);
  const { combinedY: cy, endY0: ey0 } = splitterLayout(fanout, appear);
  const ink = isSelected ? strokeColor : cadTheme === 'dark' ? '#e2e8f0' : '#1e293b';
  const spineTop = Math.min(cy, ey0);
  const spineBot = Math.max(cy, ey0 + 10 * (fanout - 1));
  return (
    <g>
      <rect x={0} y={Math.min(0, spineTop)} width={20} height={Math.max(height, spineBot - spineTop)} fill="transparent" />
      <line x1={0} y1={cy} x2={6} y2={cy} stroke={ink} strokeWidth={bitEnd.length > 1 ? 4.5 : 2.5} strokeLinecap="round" />
      {spineBot > spineTop && <line x1={6} y1={spineTop} x2={6} y2={spineBot} stroke={ink} strokeWidth={4} strokeLinecap="round" />}
      {Array.from({ length: fanout }, (_, i) => {
        const ey = ey0 + 10 * i;
        const w = endWidth[i];
        return (
          <g key={i}>
            <line
              x1={6}
              y1={ey}
              x2={20}
              y2={ey}
              stroke={w === 0 ? (cadTheme === 'dark' ? '#475569' : '#94a3b8') : ink}
              strokeWidth={w > 1 ? 3.5 : w === 1 ? 2 : 1}
              strokeDasharray={w === 0 ? '2,2' : undefined}
            />
            {labels[i] && (
              <text
                x={9}
                y={ey - 2.5}
                fontSize={6.5}
                fontFamily="monospace"
                fontWeight="bold"
                fill={cadTheme === 'dark' ? '#94a3b8' : '#475569'}
                className="select-none pointer-events-none"
              >
                {labels[i]}
              </text>
            )}
          </g>
        );
      })}
    </g>
  );
}
