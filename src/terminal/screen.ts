// Terminal screen emulator: a character grid with scrollback fed byte by byte, with a VT100 / ANSI subset.
//
// The screen is plain JSON (strings, numbers, arrays), so a part keeps it in comp.state and the engine, the compiled
// kernel, undo and the file all see the same value. It is immutable: feeding bytes gives a new screen that shares
// the lines it did not touch, so a part whose screen did not change keeps the same object.
//
// Bytes understood (8-bit, Latin-1 for the printable range 0xA0-0xFF):
//   printable 0x20-0x7E, 0xA0-0xFF  written at the cursor; at the last column the cursor waits there and the next
//                                   character starts the next line (VT100 "pending wrap")
//   BS 8      cursor one column left; with "backspace erases" the cell is blanked too
//   HT 9      next tab stop (every 8 columns)
//   LF 10     new line (see TermOptions.lineEnd); VT 11 as LF
//   FF 12     clears the screen and homes the cursor
//   CR 13     cursor to the start of the line (see TermOptions.lineEnd)
//   ESC 27    starts a sequence:
//     ESC [ n A / B / C / D     cursor up / down / right / left n (default 1)
//     ESC [ n E / F             cursor to the start of the line n down / up
//     ESC [ n G / ESC [ n d     cursor to column / row n (1-based)
//     ESC [ r ; c H  (or f)     cursor to row r, column c (1-based, default 1;1)
//     ESC [ n J                 erase: 0 cursor to end of screen, 1 start to cursor, 2 whole screen, 3 also scrollback
//     ESC [ n K                 erase in line: 0 cursor to end, 1 start to cursor, 2 whole line
//     ESC [ ... m               colours and style: 0 reset, 1 bold, 4 underline, 7 inverse, 22 / 24 / 27 off,
//                               30-37 / 90-97 text colour, 39 default, 40-47 / 100-107 background, 49 default,
//                               38;5;n / 48;5;n (n < 16) the 16 colours by number
//     ESC [ s / u, ESC 7 / 8    save / restore the cursor (and the colours)
//     ESC [ ? 25 l / h          hide / show the cursor
//     ESC c                     reset the screen (scrollback kept); ESC D / ESC M / ESC E index, reverse index, next line
//   other control bytes (BEL, 0x7F, 0x80-0x9F) and unknown sequences are ignored.

/** One line: exactly `cols` characters; `a` the attribute of each cell, left out when all are the default */
export interface TermLine {
  readonly t: string;
  readonly a?: readonly number[];
}

export type TermLineEnd = 'lf' | 'strict' | 'cr';

export interface TermOptions {
  /**
   * 'lf' (default): LF starts a new line, CR goes to the start of the line (CR LF is one new line), as a serial
   * monitor shows text. 'strict': VT100, LF only moves down. 'cr': CR also starts a new line, and the LF of a CR LF
   * pair is skipped (devices that end lines with CR alone).
   */
  lineEnd: TermLineEnd;
  /** BS blanks the cell it moves onto (default true) */
  bsErase: boolean;
  /** Lines kept above the screen (0 = none) */
  scrollback: number;
}

export const TERM_DEFAULT_OPTIONS: TermOptions = { lineEnd: 'lf', bsErase: true, scrollback: 200 };

export interface TermScreen {
  cols: number;
  rows: number;
  lines: readonly TermLine[];
  /** Lines scrolled off the top, oldest first */
  sb: readonly TermLine[];
  /** Cursor column and row (0-based) */
  cx: number;
  cy: number;
  /** The cursor is at the last column and the next printable character goes to the next line */
  wrap: boolean;
  /** Attribute of the characters written now */
  attr: number;
  /** Saved cursor and attribute (ESC 7, ESC [ s) */
  sx: number;
  sy: number;
  sattr: number;
  /** The cursor is hidden (ESC [ ? 25 l) */
  hide: boolean;
  /** Sequence being read: '' none, '\x1b' after ESC, '[...' the CSI read so far */
  esc: string;
  /** The last byte was a CR that started a new line ('cr' line ends: the LF after it is skipped) */
  cr: boolean;
  /** Bytes fed since the screen was made */
  count: number;
}

// ---- Attributes: bits 0-4 text colour (0-15, 16 = default), bits 5-9 background (0-15, 16 = default),
// bit 10 bold, bit 11 underline, bit 12 inverse

export const TERM_COLOR_DEFAULT = 16;
export const ATTR_BOLD = 1 << 10;
export const ATTR_UNDERLINE = 1 << 11;
export const ATTR_INVERSE = 1 << 12;
export const ATTR_DEFAULT = TERM_COLOR_DEFAULT | (TERM_COLOR_DEFAULT << 5);

export const attrFg = (a: number): number => a & 31;
export const attrBg = (a: number): number => (a >> 5) & 31;
const withFg = (a: number, c: number) => (a & ~31) | c;
const withBg = (a: number, c: number) => (a & ~(31 << 5)) | (c << 5);

/** The 16 colours (xterm's): black, red, green, yellow, blue, magenta, cyan, white, then the bright ones */
export const TERM_PALETTE: readonly string[] = [
  '#000000', '#cd0000', '#00cd00', '#cdcd00', '#0000ee', '#cd00cd', '#00cdcd', '#e5e5e5',
  '#7f7f7f', '#ff0000', '#00ff00', '#ffff00', '#5c5cff', '#ff00ff', '#00ffff', '#ffffff',
];

const TAB = 8;
/** Longest sequence read before it is dropped as garbage */
const ESC_MAX = 32;

const blankText = (cols: number) => ' '.repeat(cols);

/** A screen of `cols` x `rows` blank cells, the cursor home */
export function termBlank(cols: number, rows: number): TermScreen {
  const line: TermLine = { t: blankText(cols) };
  return {
    cols,
    rows,
    lines: Array.from({ length: rows }, () => line),
    sb: [],
    cx: 0,
    cy: 0,
    wrap: false,
    attr: ATTR_DEFAULT,
    sx: 0,
    sy: 0,
    sattr: ATTR_DEFAULT,
    hide: false,
    esc: '',
    cr: false,
    count: 0,
  };
}

/** A line being changed: its characters and attributes as arrays */
interface MutLine {
  c: string[];
  a: number[];
}

const isMut = (l: TermLine | MutLine): l is MutLine => 'c' in l;

function freeze(l: TermLine | MutLine): TermLine {
  if (!isMut(l)) return l;
  const t = l.c.join('');
  return l.a.every((x) => x === ATTR_DEFAULT) ? { t } : { t, a: l.a };
}

function thaw(l: TermLine, cols: number): MutLine {
  return { c: l.t.split(''), a: l.a ? [...l.a] : new Array<number>(cols).fill(ATTR_DEFAULT) };
}

/** Feeds bytes into a screen in place of a copy (the arrays are its own) */
class Draft {
  s: TermScreen;
  lines: (TermLine | MutLine)[];
  sb: TermLine[] | null = null;
  private readonly opt: TermOptions;
  constructor(from: TermScreen, opt: TermOptions) {
    this.opt = opt;
    this.s = { ...from };
    this.lines = [...from.lines];
  }

  private row(y: number): MutLine {
    const l = this.lines[y];
    if (isMut(l)) return l;
    const m = thaw(l, this.s.cols);
    this.lines[y] = m;
    return m;
  }

  private blankLine(attr: number): TermLine {
    const cols = this.s.cols;
    return attr === ATTR_DEFAULT ? { t: blankText(cols) } : { t: blankText(cols), a: new Array<number>(cols).fill(attr) };
  }

  /** Attribute of erased cells: the current background, default text colour, no style */
  private eraseAttr(): number {
    return withBg(ATTR_DEFAULT, attrBg(this.s.attr));
  }

  private erase(y: number, from: number, to: number): void {
    if (from >= to) return;
    const r = this.row(y);
    const ea = this.eraseAttr();
    for (let x = from; x < to; x++) {
      r.c[x] = ' ';
      r.a[x] = ea;
    }
  }

  private pushScrollback(l: TermLine | MutLine): void {
    const max = this.opt.scrollback;
    if (max <= 0) return;
    if (!this.sb) this.sb = [...this.s.sb];
    this.sb.push(freeze(l));
    if (this.sb.length > max) this.sb.splice(0, this.sb.length - max);
  }

  private scrollUp(): void {
    const top = this.lines.shift()!;
    this.pushScrollback(top);
    this.lines.push(this.blankLine(this.eraseAttr()));
  }

  private scrollDown(): void {
    this.lines.pop();
    this.lines.unshift(this.blankLine(this.eraseAttr()));
  }

  private down(): void {
    const s = this.s;
    s.wrap = false;
    if (s.cy >= s.rows - 1) this.scrollUp();
    else s.cy++;
  }

  private up(): void {
    const s = this.s;
    s.wrap = false;
    if (s.cy <= 0) this.scrollDown();
    else s.cy--;
  }

  private clearScreen(): void {
    const l = this.blankLine(this.eraseAttr());
    this.lines = this.lines.map(() => l);
  }

  private print(ch: string): void {
    const s = this.s;
    if (s.wrap) {
      s.cx = 0;
      this.down();
    }
    const r = this.row(s.cy);
    r.c[s.cx] = ch;
    r.a[s.cx] = s.attr;
    if (s.cx >= s.cols - 1) s.wrap = true;
    else s.cx++;
  }

  private control(b: number): void {
    const s = this.s;
    const crWas = s.cr;
    s.cr = false;
    switch (b) {
      case 8:
        if (s.wrap) s.wrap = false;
        else if (s.cx > 0) s.cx--;
        else return;
        if (this.opt.bsErase) this.erase(s.cy, s.cx, s.cx + 1);
        return;
      case 9:
        s.wrap = false;
        s.cx = Math.min(s.cols - 1, (Math.floor(s.cx / TAB) + 1) * TAB);
        return;
      case 10:
      case 11:
        if (this.opt.lineEnd === 'cr' && crWas) return;
        if (this.opt.lineEnd !== 'strict') s.cx = 0;
        this.down();
        return;
      case 12:
        this.clearScreen();
        s.cx = 0;
        s.cy = 0;
        s.wrap = false;
        return;
      case 13:
        s.cx = 0;
        s.wrap = false;
        if (this.opt.lineEnd === 'cr') {
          this.down();
          s.cr = true;
        }
        return;
      default:
    }
  }

  private csi(seq: string, final: string): void {
    const s = this.s;
    const priv = seq.startsWith('?');
    const body = priv ? seq.slice(1) : seq;
    const ps = body === '' ? [] : body.split(';').map((p) => (p === '' ? 0 : Math.min(9999, parseInt(p, 10) || 0)));
    const n = Math.max(1, ps[0] ?? 0);
    const clampX = (x: number) => Math.max(0, Math.min(s.cols - 1, x));
    const clampY = (y: number) => Math.max(0, Math.min(s.rows - 1, y));
    if (priv) {
      if ((final === 'h' || final === 'l') && ps.includes(25)) s.hide = final === 'l';
      return;
    }
    switch (final) {
      case 'A':
        s.cy = clampY(s.cy - n);
        break;
      case 'B':
        s.cy = clampY(s.cy + n);
        break;
      case 'C':
        s.cx = clampX(s.cx + n);
        break;
      case 'D':
        s.cx = clampX(s.cx - n);
        break;
      case 'E':
        s.cx = 0;
        s.cy = clampY(s.cy + n);
        break;
      case 'F':
        s.cx = 0;
        s.cy = clampY(s.cy - n);
        break;
      case 'G':
        s.cx = clampX(n - 1);
        break;
      case 'd':
        s.cy = clampY(n - 1);
        break;
      case 'H':
      case 'f':
        s.cy = clampY(Math.max(1, ps[0] ?? 1) - 1);
        s.cx = clampX(Math.max(1, ps[1] ?? 1) - 1);
        break;
      case 'J': {
        const m = ps[0] ?? 0;
        if (m === 0) {
          this.erase(s.cy, s.cx, s.cols);
          for (let y = s.cy + 1; y < s.rows; y++) this.erase(y, 0, s.cols);
        } else if (m === 1) {
          for (let y = 0; y < s.cy; y++) this.erase(y, 0, s.cols);
          this.erase(s.cy, 0, s.cx + 1);
        } else if (m === 2 || m === 3) {
          this.clearScreen();
          if (m === 3) this.sb = [];
        }
        break;
      }
      case 'K': {
        const m = ps[0] ?? 0;
        if (m === 0) this.erase(s.cy, s.cx, s.cols);
        else if (m === 1) this.erase(s.cy, 0, s.cx + 1);
        else if (m === 2) this.erase(s.cy, 0, s.cols);
        break;
      }
      case 'm':
        this.sgr(ps.length === 0 ? [0] : ps);
        break;
      case 's':
        s.sx = s.cx;
        s.sy = s.cy;
        s.sattr = s.attr;
        break;
      case 'u':
        s.cx = clampX(s.sx);
        s.cy = clampY(s.sy);
        s.attr = s.sattr;
        break;
      default:
        return;
    }
    s.wrap = false;
  }

  private sgr(ps: number[]): void {
    const s = this.s;
    let a = s.attr;
    for (let i = 0; i < ps.length; i++) {
      const p = ps[i];
      if (p === 0) a = ATTR_DEFAULT;
      else if (p === 1) a |= ATTR_BOLD;
      else if (p === 4) a |= ATTR_UNDERLINE;
      else if (p === 7) a |= ATTR_INVERSE;
      else if (p === 22) a &= ~ATTR_BOLD;
      else if (p === 24) a &= ~ATTR_UNDERLINE;
      else if (p === 27) a &= ~ATTR_INVERSE;
      else if (p >= 30 && p <= 37) a = withFg(a, p - 30);
      else if (p === 39) a = withFg(a, TERM_COLOR_DEFAULT);
      else if (p >= 40 && p <= 47) a = withBg(a, p - 40);
      else if (p === 49) a = withBg(a, TERM_COLOR_DEFAULT);
      else if (p >= 90 && p <= 97) a = withFg(a, p - 90 + 8);
      else if (p >= 100 && p <= 107) a = withBg(a, p - 100 + 8);
      else if ((p === 38 || p === 48) && ps[i + 1] === 5) {
        const c = ps[i + 2];
        if (c !== undefined && c < 16) a = p === 38 ? withFg(a, c) : withBg(a, c);
        i += 2;
      }
    }
    s.attr = a;
  }

  private escape(b: number): void {
    const s = this.s;
    const ch = String.fromCharCode(b);
    s.esc = '';
    switch (ch) {
      case '[':
        s.esc = '[';
        return;
      case '7':
        s.sx = s.cx;
        s.sy = s.cy;
        s.sattr = s.attr;
        return;
      case '8':
        s.cx = s.sx;
        s.cy = s.sy;
        s.attr = s.sattr;
        s.wrap = false;
        return;
      case 'c':
        s.attr = ATTR_DEFAULT;
        this.clearScreen();
        s.cx = 0;
        s.cy = 0;
        s.wrap = false;
        s.hide = false;
        return;
      case 'D':
        this.down();
        return;
      case 'E':
        s.cx = 0;
        this.down();
        return;
      case 'M':
        this.up();
        return;
      default:
    }
  }

  feed(b: number): void {
    const s = this.s;
    b &= 255;
    s.count++;
    if (s.esc !== '') {
      // CAN / SUB abort a sequence, ESC starts another one, other control bytes act in its middle (VT100)
      if (b === 0x18 || b === 0x1a) {
        s.esc = '';
        return;
      }
      if (b === 27) {
        s.esc = '\x1b';
        return;
      }
      if (b < 0x20) {
        this.control(b);
        return;
      }
      if (s.esc === '\x1b') {
        this.escape(b);
        return;
      }
      if (b >= 0x20 && b <= 0x3f) {
        s.esc += String.fromCharCode(b);
        if (s.esc.length > ESC_MAX) s.esc = '';
        return;
      }
      const seq = s.esc.slice(1);
      s.esc = '';
      if (b >= 0x40 && b <= 0x7e) this.csi(seq, String.fromCharCode(b));
      return;
    }
    if (b === 27) {
      s.esc = '\x1b';
      s.cr = false;
      return;
    }
    if (b < 0x20) {
      this.control(b);
      return;
    }
    s.cr = false;
    if (b === 0x7f || (b >= 0x80 && b < 0xa0)) return;
    this.print(String.fromCharCode(b));
  }

  done(): TermScreen {
    return { ...this.s, lines: this.lines.map(freeze), sb: this.sb ?? this.s.sb };
  }
}

/** The screen after `bytes` (the same object when there are none) */
export function termFeed(screen: TermScreen, bytes: readonly number[], opt: TermOptions = TERM_DEFAULT_OPTIONS): TermScreen {
  if (bytes.length === 0) return screen;
  const d = new Draft(screen, opt);
  for (const b of bytes) d.feed(b);
  return d.done();
}

/** The screen after the characters of `text` (its char codes, 0-255) */
export const termFeedText = (screen: TermScreen, text: string, opt: TermOptions = TERM_DEFAULT_OPTIONS): TermScreen =>
  termFeed(
    screen,
    [...text].map((c) => c.charCodeAt(0) & 255),
    opt,
  );

/**
 * The screen at a new size: the top-left of every line kept, rows that no longer fit go into the scrollback above
 * (the rows down to the cursor's stay on the screen), the cursor kept within the screen
 */
export function termResize(screen: TermScreen, cols: number, rows: number, opt: TermOptions = TERM_DEFAULT_OPTIONS): TermScreen {
  if (screen.cols === cols && screen.rows === rows) return screen;
  const fit = (l: TermLine): TermLine => {
    if (screen.cols === cols) return l;
    const t = l.t.length > cols ? l.t.slice(0, cols) : l.t + blankText(cols - l.t.length);
    if (!l.a) return { t };
    const a = l.a.length > cols ? l.a.slice(0, cols) : [...l.a, ...new Array<number>(cols - l.a.length).fill(ATTR_DEFAULT)];
    return a.every((x) => x === ATTR_DEFAULT) ? { t } : { t, a };
  };
  let lines = screen.lines.map(fit);
  let sb = screen.sb.map(fit);
  let cy = screen.cy;
  if (rows < lines.length) {
    // drop rows from the top while the cursor's row stays on the screen, then from the bottom
    const top = Math.min(lines.length - rows, cy);
    if (top > 0 && opt.scrollback > 0) sb = [...sb, ...lines.slice(0, top)].slice(-opt.scrollback);
    lines = lines.slice(top, top + rows);
    cy -= top;
  } else if (rows > lines.length) {
    const blank: TermLine = { t: blankText(cols) };
    lines = [...lines, ...Array.from({ length: rows - lines.length }, () => blank)];
  }
  const cx = Math.min(screen.cx, cols - 1);
  return {
    ...screen,
    cols,
    rows,
    lines,
    sb,
    cx,
    cy: Math.min(cy, rows - 1),
    wrap: screen.wrap && cx === cols - 1,
    sx: Math.min(screen.sx, cols - 1),
    sy: Math.min(screen.sy, rows - 1),
  };
}

/** One run of cells with the same attribute: its first column, its text and the attribute */
export interface TermRun {
  col: number;
  text: string;
  attr: number;
}

/** The runs of a line, left to right */
export function termRuns(line: TermLine): TermRun[] {
  if (!line.a) return [{ col: 0, text: line.t, attr: ATTR_DEFAULT }];
  const runs: TermRun[] = [];
  let start = 0;
  for (let x = 1; x <= line.t.length; x++) {
    if (x === line.t.length || line.a[x] !== line.a[start]) {
      runs.push({ col: start, text: line.t.slice(start, x), attr: line.a[start] });
      start = x;
    }
  }
  return runs;
}

/** Text and background colour of an attribute, given the default colours (inverse swaps them, bold brightens) */
export function termColors(attr: number, fg: string, bg: string): { fg: string; bg: string | null; bold: boolean; underline: boolean } {
  const f = attrFg(attr);
  const b = attrBg(attr);
  const bold = (attr & ATTR_BOLD) !== 0;
  let fc = f === TERM_COLOR_DEFAULT ? fg : TERM_PALETTE[bold && f < 8 ? f + 8 : f];
  let bc: string | null = b === TERM_COLOR_DEFAULT ? null : TERM_PALETTE[b];
  if (attr & ATTR_INVERSE) {
    const was = fc;
    fc = bc ?? bg;
    bc = was;
  }
  return { fg: fc, bg: bc, bold, underline: (attr & ATTR_UNDERLINE) !== 0 };
}

/** The screen as plain text, lines without their trailing blanks; with the scrollback above it when `all` */
export function termText(screen: TermScreen, all = false): string {
  const lines = [...(all ? screen.sb : []), ...screen.lines].map((l) => l.t.replace(/\s+$/, ''));
  while (lines.length > 0 && lines[lines.length - 1] === '') lines.pop();
  return lines.join('\n');
}
