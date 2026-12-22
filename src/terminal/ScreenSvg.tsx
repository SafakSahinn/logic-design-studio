// A terminal screen as SVG: background runs as rectangles, text runs as monospaced text stretched to the cell grid,
// the cursor as a block that blinks (its own timer, so the canvas does not draw the circuit again for it). Used by
// the terminal part's body; the terminal window draws its screen in HTML.
import { memo, useEffect, useState, type ReactNode } from 'react';
import { termColors, termRuns, type TermLine, type TermScreen } from './screen';

export interface ScreenSvgProps {
  screen: TermScreen;
  x: number;
  y: number;
  cellW: number;
  cellH: number;
  fg: string;
  bg: string;
  /** The cursor blinks (the part is focused or the circuit shows it); false draws it steady */
  blink: boolean;
}

const BLINK_MS = 530;

const Line = memo(function Line({ line, y, cellW, cellH, fg, bg }: { line: TermLine; y: number; cellW: number; cellH: number; fg: string; bg: string }) {
  const runs = termRuns(line);
  const rects: ReactNode[] = [];
  const texts: ReactNode[] = [];
  for (const r of runs) {
    const c = termColors(r.attr, fg, bg);
    if (c.bg) rects.push(<rect key={`b${r.col}`} x={r.col * cellW} y={y} width={r.text.length * cellW} height={cellH} fill={c.bg} />);
    if (r.text.trim() === '' && !c.underline) continue;
    texts.push(
      <text
        key={`t${r.col}`}
        x={r.col * cellW}
        y={y + cellH * 0.8}
        fill={c.fg}
        textLength={r.text.length * cellW}
        lengthAdjust="spacingAndGlyphs"
        textDecoration={c.underline ? 'underline' : undefined}
        style={{ fontSize: cellH * 0.86, fontFamily: 'Consolas, "DejaVu Sans Mono", monospace', fontWeight: c.bold ? 'bold' : 'normal', whiteSpace: 'pre' }}
      >
        {r.text}
      </text>,
    );
  }
  return (
    <g>
      {rects}
      {texts}
    </g>
  );
});

export function ScreenSvg({ screen, x, y, cellW, cellH, fg, bg, blink }: ScreenSvgProps) {
  const [on, setOn] = useState(true);
  useEffect(() => {
    if (!blink) return;
    const id = window.setInterval(() => setOn((v) => !v), BLINK_MS);
    return () => window.clearInterval(id);
  }, [blink]);
  const cx = screen.cx * cellW;
  const cy = screen.cy * cellH;
  return (
    <g transform={`translate(${x}, ${y})`} className="select-none">
      <rect x={0} y={0} width={screen.cols * cellW} height={screen.rows * cellH} fill={bg} />
      {screen.lines.map((l, i) => (
        <Line key={i} line={l} y={i * cellH} cellW={cellW} cellH={cellH} fg={fg} bg={bg} />
      ))}
      {!screen.hide && (on || !blink) && <rect x={cx} y={cy + cellH * 0.1} width={cellW} height={cellH * 0.85} fill={fg} opacity={0.7} />}
    </g>
  );
}
