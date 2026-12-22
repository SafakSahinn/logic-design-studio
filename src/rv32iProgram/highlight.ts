// Syntax highlighting of the C / C++ program window's editor: a small line tokenizer for C, C++ and RISC-V assembly
// (.S / .s), no dependency. Each line is tokenized from the state the line before left (inside a block comment, or
// on a preprocessor line continued with a backslash), and the result of a line is memoized by its language, start
// state and text, so a keystroke in a file of a few thousand lines tokenizes one line again and looks the rest up.
// The tokens of a line put back together are exactly the line, so a layer drawn from them lines up with the text.

export type SourceLanguage = 'c' | 'cpp' | 'asm';

export type TokenKind = 'comment' | 'string' | 'number' | 'keyword' | 'type' | 'preproc' | 'directive' | 'label' | 'register' | 'mnemonic';

export interface SourceToken {
  /** null: plain text (names, operators, spaces) */
  kind: TokenKind | null;
  text: string;
}

/** Where a line starts: plain, inside a block comment, or on the continuation of a preprocessor line */
export type LineState = 0 | 1 | 2;
const PLAIN: LineState = 0;
const IN_COMMENT: LineState = 1;
const IN_PREPROC: LineState = 2;

/** The language of a program file by its extension; headers and .inc are taken as C */
export function sourceLanguage(name: string): SourceLanguage {
  const dot = name.lastIndexOf('.');
  const ext = dot < 0 ? '' : name.slice(dot + 1);
  if (ext === 'S' || ext === 's') return 'asm';
  const e = ext.toLowerCase();
  if (e === 'cpp' || e === 'cc' || e === 'cxx' || e === 'hpp' || e === 'hh' || e === 'hxx') return 'cpp';
  return 'c';
}

const words = (s: string) => new Set(s.split(/\s+/).filter(Boolean));

const C_KEYWORDS = words(`
  auto break case const continue default do else enum extern for goto if inline register restrict return sizeof static
  struct switch typedef union volatile while _Alignas _Alignof _Atomic _Generic _Noreturn _Static_assert _Thread_local
  asm __asm__ __attribute__ __volatile__ __inline__ __restrict__ typeof __typeof__ alignas alignof static_assert
  thread_local NULL true false nullptr`);
const CPP_KEYWORDS = words(`
  catch class constexpr consteval constinit const_cast co_await co_return co_yield decltype delete dynamic_cast explicit
  export friend mutable namespace new noexcept operator private protected public reinterpret_cast requires static_cast
  template this throw try typeid typename using virtual final override concept`);
const C_TYPES = words(`
  void char short int long float double signed unsigned _Bool bool _Complex wchar_t char8_t char16_t char32_t
  size_t ssize_t ptrdiff_t intptr_t uintptr_t FILE va_list`);

// RISC-V register names: x0..x31, f0..f31 and the ABI names
const REGISTERS = new Set<string>([
  ...Array.from({ length: 32 }, (_, i) => `x${i}`),
  ...Array.from({ length: 32 }, (_, i) => `f${i}`),
  ...words(`zero ra sp gp tp fp pc t0 t1 t2 t3 t4 t5 t6 s0 s1 s2 s3 s4 s5 s6 s7 s8 s9 s10 s11 a0 a1 a2 a3 a4 a5 a6 a7
    ft0 ft1 ft2 ft3 ft4 ft5 ft6 ft7 ft8 ft9 ft10 ft11 fs0 fs1 fs2 fs3 fs4 fs5 fs6 fs7 fs8 fs9 fs10 fs11
    fa0 fa1 fa2 fa3 fa4 fa5 fa6 fa7`),
]);

const isIdStart = (ch: string) => /[A-Za-z_$]/.test(ch);
const isId = (ch: string) => /[A-Za-z0-9_$]/.test(ch);
const isDigit = (ch: string) => ch >= '0' && ch <= '9';

/** A number from i: decimal, hex, binary, octal, floats with exponents, and suffixes (u, l, f…) */
function numberEnd(line: string, i: number): number {
  const hex = line[i] === '0' && (line[i + 1] === 'x' || line[i + 1] === 'X');
  // the sign of an exponent: after e / E in a decimal, after p / P in a hex float
  const exponent = hex ? /[pP]/ : /[eE]/;
  let j = i;
  while (j < line.length) {
    const ch = line[j];
    if (/[0-9A-Za-z_.']/.test(ch)) j++;
    else if ((ch === '+' || ch === '-') && exponent.test(line[j - 1])) j++;
    else break;
  }
  return j;
}

/** The end of a quoted string or character from i (the quote), or the line's end when it is not closed */
function quoteEnd(line: string, i: number): number {
  const q = line[i];
  let j = i + 1;
  while (j < line.length) {
    if (line[j] === '\\') j += 2;
    else if (line[j] === q) return j + 1;
    else j++;
  }
  return line.length;
}

class Out {
  tokens: SourceToken[] = [];
  push(kind: TokenKind | null, text: string) {
    if (!text) return;
    const last = this.tokens[this.tokens.length - 1];
    if (last && last.kind === kind) last.text += text;
    else this.tokens.push({ kind, text });
  }
}

/** A block comment from i to its end (or the line's end); returns where it stopped and whether it closed */
function blockComment(line: string, i: number, out: Out): { at: number; closed: boolean } {
  const end = line.indexOf('*/', i);
  if (end < 0) {
    out.push('comment', line.slice(i));
    return { at: line.length, closed: false };
  }
  out.push('comment', line.slice(i, end + 2));
  return { at: end + 2, closed: true };
}

function tokenizeC(line: string, state: LineState, cpp: boolean, out: Out): LineState {
  let i = 0;
  let preproc = state === IN_PREPROC;
  if (state === IN_COMMENT) {
    const r = blockComment(line, 0, out);
    if (!r.closed) return IN_COMMENT;
    i = r.at;
  }
  // A preprocessor line: "#" and its word are marked; "#include <x>" marks <x> as a string
  let include = false;
  if (state !== IN_PREPROC) {
    const m = /^(\s*)(#\s*[A-Za-z_]*)/.exec(line.slice(i));
    if (m && line.slice(0, i).trim() === '') {
      out.push(null, line.slice(i, i + m[1].length));
      out.push('preproc', m[2]);
      include = /include|import/.test(m[2]);
      i += m[0].length;
      preproc = true;
    }
  }
  while (i < line.length) {
    const ch = line[i];
    const next = line[i + 1];
    if (ch === '/' && next === '/') {
      out.push('comment', line.slice(i));
      return PLAIN;
    }
    if (ch === '/' && next === '*') {
      const r = blockComment(line, i, out);
      if (!r.closed) return IN_COMMENT;
      i = r.at;
      continue;
    }
    if (ch === '"' || ch === "'") {
      const j = quoteEnd(line, i);
      out.push('string', line.slice(i, j));
      i = j;
      continue;
    }
    if (include && ch === '<') {
      const close = line.indexOf('>', i);
      const j = close < 0 ? line.length : close + 1;
      out.push('string', line.slice(i, j));
      i = j;
      continue;
    }
    if (isDigit(ch) || (ch === '.' && next !== undefined && isDigit(next))) {
      const j = numberEnd(line, i);
      out.push('number', line.slice(i, j));
      i = j;
      continue;
    }
    if (isIdStart(ch)) {
      let j = i + 1;
      while (j < line.length && isId(line[j])) j++;
      const w = line.slice(i, j);
      const kind: TokenKind | null =
        C_KEYWORDS.has(w) || (cpp && CPP_KEYWORDS.has(w)) ? 'keyword' : C_TYPES.has(w) || /^[a-z_][a-z0-9_]*_t$/.test(w) ? 'type' : null;
      out.push(kind, w);
      i = j;
      continue;
    }
    out.push(null, ch);
    i++;
  }
  return preproc && line.endsWith('\\') ? IN_PREPROC : PLAIN;
}

// Preprocessor words of a .S file: "#" followed by one of them is a preprocessor line, any other "#" a comment
const ASM_PREPROC = /^#\s*(include|define|undef|if|ifdef|ifndef|elif|else|endif|error|warning|pragma|line)\b/;

function tokenizeAsm(line: string, state: LineState, out: Out): LineState {
  let i = 0;
  if (state === IN_COMMENT) {
    const r = blockComment(line, 0, out);
    if (!r.closed) return IN_COMMENT;
    i = r.at;
  }
  if (state === IN_PREPROC || (state === PLAIN && ASM_PREPROC.test(line.trimStart()))) {
    // A preprocessor line: as C, which marks the directive, strings, numbers and comments
    return tokenizeC(line, state, false, out);
  }
  // The first word of a statement is its mnemonic or directive; "name:" before it is a label
  let first = true;
  while (i < line.length) {
    const ch = line[i];
    const next = line[i + 1];
    if (ch === '#' || (ch === '/' && next === '/')) {
      out.push('comment', line.slice(i));
      return PLAIN;
    }
    if (ch === '/' && next === '*') {
      const r = blockComment(line, i, out);
      if (!r.closed) return IN_COMMENT;
      i = r.at;
      continue;
    }
    if (ch === ';') {
      // a statement separator: a new statement starts
      out.push(null, ch);
      first = true;
      i++;
      continue;
    }
    if (ch === '"' || ch === "'") {
      const j = quoteEnd(line, i);
      out.push('string', line.slice(i, j));
      i = j;
      continue;
    }
    if (isIdStart(ch) || ch === '.' || (first && isDigit(ch))) {
      let j = i + 1;
      while (j < line.length && (isId(line[j]) || line[j] === '.')) j++;
      const w = line.slice(i, j);
      let k = j;
      while (k < line.length && (line[k] === ' ' || line[k] === '\t')) k++;
      if (first && line[k] === ':' && !/^\d+[a-z]/i.test(w)) {
        out.push('label', line.slice(i, j) + line.slice(j, k + 1));
        i = k + 1;
        continue;
      }
      if (isDigit(ch)) {
        const e = numberEnd(line, i);
        out.push('number', line.slice(i, e));
        i = e;
        first = false;
        continue;
      }
      out.push(first ? (ch === '.' ? 'directive' : 'mnemonic') : REGISTERS.has(w) ? 'register' : null, w);
      first = false;
      i = j;
      continue;
    }
    if (ch === '%' && next !== undefined && isIdStart(next)) {
      // relocation operators: %hi(sym), %lo(sym), %pcrel_hi(sym)…
      let j = i + 1;
      while (j < line.length && isId(line[j])) j++;
      out.push('keyword', line.slice(i, j));
      i = j;
      continue;
    }
    if (isDigit(ch) || ((ch === '-' || ch === '+') && next !== undefined && isDigit(next) && !/[A-Za-z0-9_)\]]\s*$/.test(line.slice(0, i)))) {
      const j = numberEnd(line, isDigit(ch) ? i : i + 1);
      out.push('number', line.slice(i, j));
      i = j;
      continue;
    }
    out.push(null, ch);
    i++;
  }
  return PLAIN;
}

/** The tokens of one line, and the state the next line starts in */
export function tokenizeLine(language: SourceLanguage, line: string, state: LineState = PLAIN): { tokens: SourceToken[]; end: LineState } {
  const out = new Out();
  const end = language === 'asm' ? tokenizeAsm(line, state, out) : tokenizeC(line, state, language === 'cpp', out);
  return { tokens: out.tokens, end };
}

// The memo of tokenized lines: language, start state and text to the result; cleared when it grows past the bound
const MEMO_LIMIT = 50_000;
const memo = new Map<string, { tokens: SourceToken[]; end: LineState }>();

/** The tokens of every line of a source (split on "\n"), memoized line by line */
export function highlightSource(language: SourceLanguage, text: string): SourceToken[][] {
  const lines = text.split('\n');
  const out: SourceToken[][] = new Array(lines.length);
  let state: LineState = PLAIN;
  for (let n = 0; n < lines.length; n++) {
    const key = `${language}${state}:${lines[n]}`;
    let r = memo.get(key);
    if (!r) {
      if (memo.size >= MEMO_LIMIT) memo.clear();
      r = tokenizeLine(language, lines[n], state);
      memo.set(key, r);
    }
    out[n] = r.tokens;
    state = r.end;
  }
  return out;
}
