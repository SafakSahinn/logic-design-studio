// One line of a terminal screen in HTML: its attribute runs as styled spans, the cursor as a blinking block (the
// keyframes "lds-term-blink" / class "lds-term-cursor" come with the window that shows it). Memoised: a screen
// update keeps the objects of the lines it did not change. Used by the terminal window and the OS machine's window.
import { memo, type ReactNode } from 'react';
import { termColors, termRuns, type TermLine } from '../screen';

function LineHtmlOf({ line, fg, bg, cursorAt }: { line: TermLine; fg: string; bg: string; cursorAt: number }): ReactNode {
  const runs = termRuns(line);
  const out: ReactNode[] = [];
  for (const r of runs) {
    const c = termColors(r.attr, fg, bg);
    const style = { color: c.fg, background: c.bg ?? undefined, fontWeight: c.bold ? 700 : 400, textDecoration: c.underline ? 'underline' : undefined };
    if (cursorAt >= r.col && cursorAt < r.col + r.text.length) {
      const i = cursorAt - r.col;
      out.push(
        <span key={r.col} style={style}>
          {r.text.slice(0, i)}
          <span className="lds-term-cursor" style={{ background: fg, color: bg }}>
            {r.text[i]}
          </span>
          {r.text.slice(i + 1)}
        </span>,
      );
    } else
      out.push(
        <span key={r.col} style={style}>
          {r.text}
        </span>,
      );
  }
  return <div>{out}</div>;
}

export const LineHtml = memo(LineHtmlOf);
