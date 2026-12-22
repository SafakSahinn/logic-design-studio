// Values (pixels, samples) -> memory words of a data width. A value narrower than the word shares it with the next
// ones (`perWord` values a word, first value in the low or the high bits); a value wider than the word is split over
// several words (low part first or high part first). Rows may start on a fresh word.

export type PackOrder = 'lsb' | 'msb';
export const PACK_ORDERS: PackOrder[] = ['lsb', 'msb'];

export interface PackOptions {
  /** Bits of one value (1..32) */
  bits: number;
  /** Bits of one memory word (1..32) */
  dataWidth: number;
  /** Values a word when they fit (1..maxPerWord); ignored for values wider than the word */
  perWord: number;
  /** lsb: the first value (or the low part of a split value) in the low bits / the first word; msb: the other way */
  order: PackOrder;
  /** Values a row: with rowPad set, each row starts on a fresh word */
  rowLength?: number;
  rowPad?: boolean;
}

const pow2 = (n: number) => 2 ** n;
/** Bits shift..shift+width-1 of a non-negative value up to 2^32 */
const bitsOf = (v: number, shift: number, width: number) => Math.floor(v / pow2(shift)) % pow2(width);

/** How many values of `bits` bits fit in a word (0 when one does not) */
export const maxPerWord = (bits: number, dataWidth: number): number => Math.floor(dataWidth / bits);

/** Words one value takes when it is wider than the word */
export const wordsPerValue = (bits: number, dataWidth: number): number => Math.ceil(bits / dataWidth);

/** The words of the values, packed as the options say */
export function packValues(values: ArrayLike<number>, opts: PackOptions): number[] {
  const { bits, dataWidth, order } = opts;
  const out: number[] = [];
  const rowLen = opts.rowPad && opts.rowLength ? opts.rowLength : values.length || 1;
  if (bits > dataWidth) {
    const n = wordsPerValue(bits, dataWidth);
    for (let i = 0; i < values.length; i++) {
      const v = bitsOf(Math.max(0, values[i]), 0, bits);
      for (let k = 0; k < n; k++) {
        const part = order === 'lsb' ? k : n - 1 - k;
        out.push(bitsOf(v, part * dataWidth, dataWidth));
      }
    }
    return out;
  }
  const per = Math.max(1, Math.min(maxPerWord(bits, dataWidth), Math.floor(opts.perWord) || 1));
  let word = 0;
  let used = 0;
  const flush = () => {
    if (used) out.push(word);
    word = 0;
    used = 0;
  };
  for (let i = 0; i < values.length; i++) {
    if (i && i % rowLen === 0) flush();
    const v = bitsOf(Math.max(0, values[i]), 0, bits);
    const slot = order === 'lsb' ? used : per - 1 - used;
    word += v * pow2(slot * bits);
    used++;
    if (used === per) flush();
  }
  flush();
  return out;
}

/** The values back from packed words (the inverse of packValues for `count` values) */
export function unpackWords(words: ArrayLike<number>, count: number, opts: PackOptions): number[] {
  const { bits, dataWidth, order } = opts;
  const out: number[] = [];
  if (bits > dataWidth) {
    const n = wordsPerValue(bits, dataWidth);
    for (let i = 0; i < count; i++) {
      let v = 0;
      for (let k = 0; k < n; k++) {
        const part = order === 'lsb' ? k : n - 1 - k;
        v += bitsOf(words[i * n + k] ?? 0, 0, dataWidth) * pow2(part * dataWidth);
      }
      out.push(bitsOf(v, 0, bits));
    }
    return out;
  }
  const per = Math.max(1, Math.min(maxPerWord(bits, dataWidth), Math.floor(opts.perWord) || 1));
  const rowLen = opts.rowPad && opts.rowLength ? opts.rowLength : count || 1;
  const wordsPerRow = Math.ceil(rowLen / per);
  for (let i = 0; i < count; i++) {
    const row = Math.floor(i / rowLen);
    const inRow = i % rowLen;
    const w = words[row * wordsPerRow + Math.floor(inRow / per)] ?? 0;
    const used = inRow % per;
    const slot = order === 'lsb' ? used : per - 1 - used;
    out.push(bitsOf(w, slot * bits, bits));
  }
  return out;
}
