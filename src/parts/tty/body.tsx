// The text terminal's body (x2): background colour in a rounded box, clock triangle, the rows in a monospaced font of
// the text colour and the cursor line. The canvas under the translucent default background is white, so a white layer
// goes first and the colours look the same on the dark canvas.
//
// Scrollback: the mouse wheel over the body scrolls through the rows that left the top of the screen (state
// ttyHistory, model.ts); a thin bar on the right shows where the view is. Where it is viewed is not the circuit's: it
// is kept per part for this run of the app. While it looks back, new rows do not move the view (it keeps showing the
// same rows), and the cursor is hidden; scrolling to the bottom follows the output again. Ctrl + wheel still zooms the
// canvas.
import { useEffect, useRef, useState, type ReactNode } from 'react';
import type { CircuitComponentInstance } from '../../types/circuit';
import { TTY_DEFAULT_BG, TTY_DEFAULT_COLOR, getIo5cConfig, io5cGeometry } from '../shared/io5c';
import { ttyView } from './model';
import { t } from './text';

/** Rows one wheel notch moves */
const WHEEL_ROWS = 3;
const B = 12;
const RH = 30;
const CW = 14;

/** How far back each terminal is viewed (rows; 0: the screen), by part id */
const viewBack = new Map<string, number>();

export function TtyBody({ comp, dark, isSelected }: { comp: CircuitComponentInstance; dark: boolean; isSelected: boolean }): ReactNode {
  const stroke = dark ? '#94a3b8' : '#1e293b';
  const cfg = getIo5cConfig(comp);
  const { width: W, height: H } = io5cGeometry('tty', cfg);
  const color = comp.state.ttyColor ?? TTY_DEFAULT_COLOR;
  const bg = comp.state.ttyBg ?? TTY_DEFAULT_BG;
  const historyLength = comp.state.ttyHistory?.length ?? 0;

  const [back, setBackState] = useState(() => viewBack.get(comp.id) ?? 0);
  const setBack = (n: number) => {
    viewBack.set(comp.id, n);
    setBackState(n);
  };
  // New rows while looking back: the view moves up with them (the same rows stay in view); a cleared scrollback ends it
  const seen = useRef(historyLength);
  if (seen.current !== historyLength) {
    const grew = historyLength - seen.current;
    seen.current = historyLength;
    const next = historyLength === 0 ? 0 : back > 0 && grew > 0 ? Math.min(historyLength, back + grew) : Math.min(back, historyLength);
    if (next !== back) setBack(next);
  }

  // The wheel, natively: the canvas listens on its container (Ctrl + wheel zooms), so the body takes it first
  const ref = useRef<SVGGElement>(null);
  const state = useRef({ back, historyLength });
  state.current = { back, historyLength };
  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    const onWheel = (e: WheelEvent) => {
      if (e.ctrlKey || e.deltaY === 0) return;
      const { back: b, historyLength: n } = state.current;
      if (n === 0) return;
      const next = Math.max(0, Math.min(n, b + (e.deltaY < 0 ? WHEEL_ROWS : -WHEEL_ROWS)));
      e.preventDefault();
      e.stopPropagation();
      if (next !== b) setBack(next);
    };
    el.addEventListener('wheel', onWheel, { passive: false });
    return () => el.removeEventListener('wheel', onWheel);
    // setBack only writes the map and the state
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [comp.id]);

  const view = ttyView(comp, back);
  // The bar: the whole scrollback and screen is the track, the rows in view the thumb
  const trackTop = B;
  const trackH = H - 2 * B;
  const thumbH = Math.max(12, (trackH * view.rows.length) / view.total);
  const thumbTop = trackTop + ((trackH - thumbH) * (view.total - view.rows.length - view.back)) / Math.max(1, view.total - view.rows.length);
  const title =
    t('body.title', { rows: cfg.ttyRows, cols: cfg.ttyCols, row: (view.cursor?.row ?? 0) + 1, col: (view.cursor?.col ?? 0) + 1 }) +
    (historyLength > 0 ? '\n' + (view.back > 0 ? t('body.scrolledBack', { rows: view.back, total: historyLength }) : t('body.scrollHint', { total: historyLength })) : '');
  return (
    <g ref={ref} data-tty-back={view.back} data-tty-history={historyLength}>
      <rect x={0} y={0} width={W} height={H} rx={12} fill="#ffffff" />
      <rect x={0} y={0} width={W} height={H} rx={12} fill={bg} stroke={isSelected ? '#3b82f6' : stroke} strokeWidth={isSelected ? 3 : 2.5} />
      <path d={`M0 ${H - 28}L16 ${H - 20}L0 ${H - 12}`} fill="none" stroke={stroke} strokeWidth={2} />
      {view.rows.map((row, i) => (
        <text
          key={i}
          x={B}
          y={B + i * RH + 22}
          fill={color}
          textLength={row.length > 0 ? row.length * CW : undefined}
          lengthAdjust="spacingAndGlyphs"
          style={{ fontSize: 22, fontFamily: 'monospace', whiteSpace: 'pre' }}
          className="select-none"
        >
          {row.replace(/ /g, '\u00a0')}
        </text>
      ))}
      {view.cursor && (
        <line x1={B + view.cursor.col * CW} y1={B + view.cursor.row * RH + 5} x2={B + view.cursor.col * CW} y2={B + view.cursor.row * RH + 25} stroke={color} strokeWidth={2} />
      )}
      {historyLength > 0 && (
        <g data-tty-scrollbar className="pointer-events-none">
          <rect x={W - 7} y={trackTop} width={4} height={trackH} rx={2} fill={color} opacity={0.15} />
          <rect x={W - 7} y={thumbTop} width={4} height={thumbH} rx={2} fill={color} opacity={view.back > 0 ? 0.7 : 0.35} />
        </g>
      )}
      <title>{title}</title>
    </g>
  );
}
