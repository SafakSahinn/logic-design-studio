// The small, safe markup of lesson texts (design section 5.2), rendered without HTML: **bold**, `code`, [part:id]
// (a chip with the part's name; a click adds that part), [role:C] (hovering outlines the bound part) and
// [doc:guide#3] (a reference to the user guide's chapter).
import { Fragment, type ReactNode } from 'react';
import { partName, type PartId } from '../../parts';
import { tl } from '../text';

export interface MarkupHandlers {
  dark: boolean;
  onPart?: (part: PartId) => void;
  onRoleHover?: (role: string | null) => void;
}

const TOKEN = /\*\*(.+?)\*\*|`([^`]+)`|\[part:([A-Za-z0-9]+)\]|\[role:([^\]]+)\]|\[doc:([a-z-]+)#(\d+)\]/g;

/** Parses one text into React nodes */
export function renderMarkup(text: string, h: MarkupHandlers): ReactNode[] {
  const out: ReactNode[] = [];
  let last = 0;
  let k = 0;
  for (const m of text.matchAll(TOKEN)) {
    const at = m.index ?? 0;
    if (at > last) out.push(<Fragment key={k++}>{text.slice(last, at)}</Fragment>);
    last = at + m[0].length;
    if (m[1] !== undefined) out.push(<strong key={k++}>{m[1]}</strong>);
    else if (m[2] !== undefined)
      out.push(
        <code key={k++} className={`px-1 rounded font-mono text-[11px] ${h.dark ? 'bg-slate-800 text-slate-200' : 'bg-slate-100 text-slate-800'}`}>
          {m[2]}
        </code>,
      );
    else if (m[3] !== undefined) {
      const part = m[3] as PartId;
      let name: string = part;
      try {
        name = partName(part);
      } catch {
        // an unknown part id shows as written
      }
      out.push(
        <button
          key={k++}
          type="button"
          data-lesson-part-chip={part}
          onClick={() => h.onPart?.(part)}
          className={`inline-flex items-center px-1.5 py-0 mx-0.5 rounded-md border text-[11px] font-semibold align-baseline cursor-pointer transition-colors ${
            h.dark ? 'border-blue-500/50 bg-blue-900/40 text-blue-200 hover:bg-blue-800/60' : 'border-blue-300 bg-blue-50 text-blue-800 hover:bg-blue-100'
          }`}
        >
          {name}
        </button>,
      );
    } else if (m[4] !== undefined) {
      const role = m[4];
      out.push(
        <span
          key={k++}
          onMouseEnter={() => h.onRoleHover?.(role)}
          onMouseLeave={() => h.onRoleHover?.(null)}
          className={`font-mono font-bold underline decoration-dotted cursor-help ${h.dark ? 'text-amber-300' : 'text-amber-700'}`}
        >
          {role}
        </span>,
      );
    } else if (m[5] !== undefined) {
      out.push(
        <em key={k++} className="not-italic font-semibold">
          {tl('ui.docGuide', { chapter: m[6] })}
        </em>,
      );
    }
  }
  if (last < text.length) out.push(<Fragment key={k++}>{text.slice(last)}</Fragment>);
  return out;
}
