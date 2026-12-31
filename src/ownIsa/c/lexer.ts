// The tokens of the C subset (v2.0 step B) and a small preprocessor: object-like "#define NAME tokens", "#undef",
// "#ifdef / #ifndef / #else / #endif", and "#include" lines, which are skipped (there are no headers). Comments are
// /* */ and //. Every token keeps the line and column it came from; a macro's tokens take the place of its use.

export type CTokenKind = 'ident' | 'keyword' | 'number' | 'char' | 'string' | 'punct' | 'eof';

export interface CToken {
  kind: CTokenKind;
  text: string;
  /** Number and character values; for a number also whether it had a "u" suffix or was written in hex / octal */
  value?: number;
  unsigned?: boolean;
  radix?: number;
  /** String literal contents (escapes resolved), one code per character */
  codes?: number[];
  /** 0-based line and column */
  line: number;
  col: number;
}

/** A problem in a C program: i18n key "c.error.<key>" of the ownIsa namespace, and where it is */
export class CError extends Error {
  readonly key: string;
  readonly line: number;
  readonly col: number;
  readonly args: Record<string, string | number>;
  constructor(key: string, at: { line: number; col: number }, args: Record<string, string | number> = {}) {
    super(`${at.line + 1}:${at.col + 1}: ${key} ${JSON.stringify(args)}`);
    this.key = key;
    this.line = at.line;
    this.col = at.col;
    this.args = args;
  }
}

export const KEYWORDS = new Set([
  'int', 'unsigned', 'signed', 'char', 'void', 'const', 'volatile', 'if', 'else', 'while', 'for', 'do', 'break', 'continue',
  'return', 'sizeof', 'static', 'register', 'auto', 'extern',
  // an interrupt handler (6.x): `__interrupt void f(void)`
  '__interrupt',
  // known, refused with a clear message
  'struct', 'union', 'enum', 'typedef', 'switch', 'case', 'default', 'goto', 'float', 'double', 'long', 'short',
]);

const PUNCT = [
  '<<=', '>>=', '...', '->', '++', '--', '<<', '>>', '<=', '>=', '==', '!=', '&&', '||', '+=', '-=', '*=', '/=', '%=', '&=', '|=', '^=',
  '+', '-', '*', '/', '%', '<', '>', '=', '!', '~', '&', '|', '^', '?', ':', ';', ',', '(', ')', '[', ']', '{', '}', '.',
];

const SIMPLE_ESCAPES: Record<string, number> = { n: 10, t: 9, r: 13, '0': 0, '\\': 92, "'": 39, '"': 34, a: 7, b: 8, f: 12, v: 11, '?': 63 };

/** Reads one escape after "\" at s[i]; returns its code and the index after it */
function readEscape(s: string, i: number, at: { line: number; col: number }): { code: number; next: number } {
  const c = s[i];
  if (c === 'x') {
    let j = i + 1;
    while (j < s.length && /[0-9a-fA-F]/.test(s[j])) j++;
    if (j === i + 1) throw new CError('badEscape', at);
    return { code: parseInt(s.slice(i + 1, j), 16), next: j };
  }
  if (/[0-7]/.test(c)) {
    let j = i;
    while (j < s.length && j < i + 3 && /[0-7]/.test(s[j])) j++;
    return { code: parseInt(s.slice(i, j), 8), next: j };
  }
  if (c in SIMPLE_ESCAPES) return { code: SIMPLE_ESCAPES[c], next: i + 1 };
  throw new CError('badEscape', at);
}

/** Tokens of one source line (comments already removed) */
function lexLine(text: string, line: number, out: CToken[]): void {
  let i = 0;
  while (i < text.length) {
    const c = text[i];
    if (c === ' ' || c === '\t' || c === '\r' || c === '\f' || c === '\v') {
      i++;
      continue;
    }
    const at = { line, col: i };
    if (/[A-Za-z_]/.test(c)) {
      let j = i + 1;
      while (j < text.length && /[A-Za-z0-9_]/.test(text[j])) j++;
      const word = text.slice(i, j);
      out.push({ kind: KEYWORDS.has(word) ? 'keyword' : 'ident', text: word, ...at });
      i = j;
      continue;
    }
    if (/[0-9]/.test(c)) {
      let j = i;
      while (j < text.length && /[0-9A-Za-z_]/.test(text[j])) j++;
      const word = text.slice(i, j);
      const m = /^(0[xX][0-9a-fA-F]+|0[bB][01]+|0[0-7]*|[1-9][0-9]*)([uUlL]*)$/.exec(word);
      if (!m || /[lL].*[lL].*[lL]/.test(m[2])) throw new CError('badNumber', at, { text: word });
      const body = m[1];
      const radix = /^0[xX]/.test(body) ? 16 : /^0[bB]/.test(body) ? 2 : body.length > 1 && body[0] === '0' ? 8 : 10;
      const digits = radix === 16 || radix === 2 ? body.slice(2) : body;
      const value = Number.parseInt(digits || '0', radix);
      if (!Number.isSafeInteger(value) || value > 0xffffffff) throw new CError('numberTooLarge', at, { text: word });
      out.push({ kind: 'number', text: word, value, unsigned: /[uU]/.test(m[2]), radix, ...at });
      i = j;
      continue;
    }
    if (c === "'") {
      let j = i + 1;
      let code: number;
      if (text[j] === '\\') {
        const e = readEscape(text, j + 1, at);
        code = e.code;
        j = e.next;
      } else if (j < text.length && text[j] !== "'") {
        code = text.codePointAt(j)!;
        j += String.fromCodePoint(code).length;
      } else throw new CError('badCharacter', at);
      if (text[j] !== "'") throw new CError('badCharacter', at);
      out.push({ kind: 'char', text: text.slice(i, j + 1), value: code, ...at });
      i = j + 1;
      continue;
    }
    if (c === '"') {
      const codes: number[] = [];
      let j = i + 1;
      for (;;) {
        if (j >= text.length) throw new CError('unterminatedString', at);
        const d = text[j];
        if (d === '"') break;
        if (d === '\\') {
          const e = readEscape(text, j + 1, { line, col: j });
          codes.push(e.code);
          j = e.next;
          continue;
        }
        const cp = text.codePointAt(j)!;
        codes.push(cp);
        j += String.fromCodePoint(cp).length;
      }
      out.push({ kind: 'string', text: text.slice(i, j + 1), codes, ...at });
      i = j + 1;
      continue;
    }
    const p = PUNCT.find((q) => text.startsWith(q, i));
    if (!p) throw new CError('unknownCharacter', at, { char: c });
    out.push({ kind: 'punct', text: p, ...at });
    i += p.length;
  }
}

/** The source with comments replaced by spaces (newlines kept, so lines and columns stay) */
function stripComments(source: string): string {
  let out = '';
  let i = 0;
  let quote: string | null = null;
  while (i < source.length) {
    const c = source[i];
    if (quote) {
      out += c;
      if (c === '\\' && i + 1 < source.length && source[i + 1] !== '\n') {
        out += source[i + 1];
        i += 2;
        continue;
      }
      if (c === quote || c === '\n') quote = null;
      i++;
      continue;
    }
    if (c === '"' || c === "'") {
      quote = c;
      out += c;
      i++;
      continue;
    }
    if (c === '/' && source[i + 1] === '/') {
      while (i < source.length && source[i] !== '\n') {
        out += ' ';
        i++;
      }
      continue;
    }
    if (c === '/' && source[i + 1] === '*') {
      const end = source.indexOf('*/', i + 2);
      const stop = end < 0 ? source.length : end + 2;
      for (; i < stop; i++) out += source[i] === '\n' ? '\n' : ' ';
      continue;
    }
    out += c;
    i++;
  }
  return out;
}

const MAX_EXPANSION = 1_000_000;

/**
 * Tokens of a whole program after preprocessing. `defines` are macros set before the first line (e.g. the target's
 * TTY address); their tokens point at the first use.
 */
export function tokenize(source: string, defines: Record<string, string> = {}): CToken[] {
  const macros = new Map<string, CToken[]>();
  for (const [name, text] of Object.entries(defines)) {
    const ts: CToken[] = [];
    lexLine(text, 0, ts);
    macros.set(name, ts);
  }
  const out: CToken[] = [];
  /** #if nesting: whether each level is taking lines, and whether its #else was seen */
  const conds: { taking: boolean; outer: boolean; sawElse: boolean; line: number }[] = [];
  const taking = () => conds.every((c) => c.taking);
  const lines = stripComments(source).split('\n');
  let expanded = 0;

  const expand = (ts: CToken[], at: CToken, depth: string[], into: CToken[]) => {
    for (const t of ts) {
      const body = t.kind === 'ident' ? macros.get(t.text) : undefined;
      if (body && !depth.includes(t.text)) {
        expand(body, at, [...depth, t.text], into);
        continue;
      }
      if (++expanded > MAX_EXPANSION) throw new CError('macroTooLarge', at);
      into.push({ ...t, line: at.line, col: at.col });
    }
  };

  for (let next = 0; next < lines.length; ) {
    const ln = next;
    let text = lines[next++];
    // line continuations: the joined lines count as the first one
    while (text.endsWith('\\') && next < lines.length) text = text.slice(0, -1) + ' ' + lines[next++];
    const trimmed = text.trimStart();
    if (trimmed.startsWith('#')) {
      const col = text.length - trimmed.length;
      const m = /^#\s*([A-Za-z]*)\s*(.*)$/.exec(trimmed)!;
      const directive = m[1];
      const rest = m[2];
      const at = { line: ln, col };
      if (directive === 'ifdef' || directive === 'ifndef') {
        const name = /^[A-Za-z_][A-Za-z0-9_]*/.exec(rest)?.[0];
        if (!name) throw new CError('badDirective', at, { name: directive });
        const has = macros.has(name);
        conds.push({ taking: directive === 'ifdef' ? has : !has, outer: taking(), sawElse: false, line: ln });
        continue;
      }
      if (directive === 'else') {
        const c = conds[conds.length - 1];
        if (!c || c.sawElse) throw new CError('badDirective', at, { name: directive });
        c.taking = !c.taking;
        c.sawElse = true;
        continue;
      }
      if (directive === 'endif') {
        if (!conds.pop()) throw new CError('badDirective', at, { name: directive });
        continue;
      }
      if (!taking()) continue;
      if (directive === 'define') {
        const dm = /^([A-Za-z_][A-Za-z0-9_]*)(\(?)(.*)$/.exec(rest);
        if (!dm) throw new CError('badDirective', at, { name: directive });
        if (dm[2] === '(') throw new CError('functionMacro', at, { name: dm[1] });
        const body: CToken[] = [];
        lexLine(dm[3], ln, body);
        macros.set(dm[1], body);
        continue;
      }
      if (directive === 'undef') {
        macros.delete(rest.trim());
        continue;
      }
      if (directive === 'include' || directive === 'pragma' || directive === '') continue;
      throw new CError('badDirective', at, { name: directive });
    }
    if (!taking()) continue;
    const ts: CToken[] = [];
    lexLine(text, ln, ts);
    for (const t of ts) {
      const body = t.kind === 'ident' ? macros.get(t.text) : undefined;
      if (body) expand(body, t, [t.text], out);
      else out.push(t);
    }
  }
  if (conds.length) throw new CError('unclosedIf', { line: conds[conds.length - 1].line, col: 0 });
  out.push({ kind: 'eof', text: '', line: lines.length - 1, col: lines[lines.length - 1]?.length ?? 0 });
  return out;
}
