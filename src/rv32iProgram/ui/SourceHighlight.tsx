// The highlighted copy of the program window's source, drawn under its textarea (whose text is transparent): the
// textarea keeps all of the editing (caret, selection, undo, Tab), this layer only paints the same text in colours
// (../highlight.ts). Both have the same font, padding, line height and tab size and never wrap, so every glyph sits
// under its own. Only the lines in view (and some around them) are drawn; the textarea's scroll moves the layer
// straight in its scroll event, and the drawn range follows in steps.
import { memo, useEffect, useLayoutEffect, useMemo, useRef, useState, type RefObject } from 'react';
import { highlightSource, type SourceLanguage, type TokenKind } from '../highlight';

/** Lines drawn above and below the view, and the step (in lines) the drawn range moves by */
const OVERSCAN = 24;
const STEP = 8;

const PALETTE: Record<'dark' | 'light', Record<TokenKind, string>> = {
  dark: {
    comment: 'text-slate-500',
    string: 'text-amber-300',
    number: 'text-orange-300',
    keyword: 'text-violet-300',
    type: 'text-sky-300',
    preproc: 'text-pink-300',
    directive: 'text-pink-300',
    label: 'text-emerald-300',
    register: 'text-sky-300',
    mnemonic: 'text-violet-300',
  },
  light: {
    comment: 'text-slate-400',
    string: 'text-amber-700',
    number: 'text-orange-700',
    keyword: 'text-violet-700',
    type: 'text-sky-700',
    preproc: 'text-pink-700',
    directive: 'text-pink-700',
    label: 'text-emerald-700',
    register: 'text-sky-700',
    mnemonic: 'text-violet-700',
  },
};

interface Props {
  text: string;
  language: SourceLanguage;
  dark: boolean;
  /** The textarea this layer lies under */
  area: RefObject<HTMLTextAreaElement | null>;
  lineHeight: number;
  /** The textarea's padding, in pixels */
  padding: number;
  /** The text colour of plain tokens */
  className: string;
}

export const SourceHighlight = memo(function SourceHighlight({ text, language, dark, area, lineHeight, padding, className }: Props) {
  const lines = useMemo(() => highlightSource(language, text), [language, text]);
  const box = useRef<HTMLDivElement>(null);
  // The view, its top rounded down to a step, so scrolling within a step draws nothing
  const [view, setView] = useState({ top: 0, height: 0 });
  const first = Math.max(0, Math.floor(view.top / lineHeight) - OVERSCAN);
  const last = Math.min(lines.length, Math.ceil((view.top + view.height) / lineHeight) + STEP + OVERSCAN);
  const firstRef = useRef(first);
  firstRef.current = first;

  /** Moves the layer to the textarea's scroll */
  const place = () => {
    const el = area.current;
    if (el && box.current) box.current.style.transform = `translate(${-el.scrollLeft}px, ${firstRef.current * lineHeight - el.scrollTop}px)`;
  };
  useLayoutEffect(place);

  useEffect(() => {
    const el = area.current;
    if (!el) return;
    const step = STEP * lineHeight;
    const sync = () => {
      place();
      const top = Math.floor(el.scrollTop / step) * step;
      const height = el.clientHeight;
      setView((v) => (v.top === top && v.height === height ? v : { top, height }));
    };
    sync();
    el.addEventListener('scroll', sync, { passive: true });
    const resize = new ResizeObserver(sync);
    resize.observe(el);
    return () => {
      el.removeEventListener('scroll', sync);
      resize.disconnect();
    };
    // place() reads refs only
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [area, lineHeight]);

  const palette = PALETTE[dark ? 'dark' : 'light'];
  return (
    <div aria-hidden className={`absolute inset-0 overflow-hidden pointer-events-none select-none ${className}`}>
      <div ref={box} data-rv32i-program="highlight" className="absolute left-0 top-0 whitespace-pre" style={{ padding, lineHeight: `${lineHeight}px`, width: 'max-content', tabSize: 8 }}>
        {lines.slice(first, last).map((tokens, i) => (
          <div key={first + i} style={{ height: lineHeight }}>
            {tokens.map((tk, j) => (tk.kind ? <span key={j} className={palette[tk.kind]}>{tk.text}</span> : tk.text))}
          </div>
        ))}
      </div>
    </div>
  );
});
