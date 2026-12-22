// The converted words as files and as memory contents: "v2.0 raw" (the hex editor's Open / Save format), plain hex
// (one word a line, for $readmemh-style loaders and the hex editor's Open), and C arrays for the RV32I C programs.
import { MEM_PAGE_SIZE } from '../parts/shared/ram';
import { memToRawText } from '../utils/memImage';
import type { NoteEvent } from './audio';

const maskOf = (dataWidth: number) => (dataWidth >= 32 ? 0xffffffff : 2 ** dataWidth - 1);

/**
 * Memory pages with `words` written from address `start` over `base` (which is not changed). Words at or past
 * `capacity` are dropped, values keep the low dataWidth bits, all-zero pages are left out.
 */
export function wordsToPages(
  words: ArrayLike<number>,
  start: number,
  dataWidth: number,
  capacity = Infinity,
  base: Record<string, number[]> = {},
): Record<string, number[]> {
  const pages: Record<string, number[]> = { ...base };
  const copied = new Set<string>();
  const mask = maskOf(dataWidth);
  for (let i = 0; i < words.length; i++) {
    const a = start + i;
    if (a >= capacity) break;
    const k = String(Math.floor(a / MEM_PAGE_SIZE));
    if (!copied.has(k)) {
      pages[k] = pages[k] ? pages[k].slice() : new Array<number>(MEM_PAGE_SIZE).fill(0);
      copied.add(k);
    }
    pages[k][a % MEM_PAGE_SIZE] = (words[i] & mask) >>> 0;
  }
  for (const k of copied) if (!pages[k].some((v) => v !== 0)) delete pages[k];
  return pages;
}

/** "v2.0 raw" text of the words placed at `start` (the addresses before it read 0) */
export function rawTextOf(words: ArrayLike<number>, start: number, dataWidth: number): string {
  return memToRawText(wordsToPages(words, start, dataWidth), start + words.length);
}

/** Plain hex: one word a line, as many digits as the data width needs (the start address is not in the file) */
export function plainHexOf(words: ArrayLike<number>, dataWidth: number): string {
  const digits = Math.max(1, Math.ceil(dataWidth / 4));
  const mask = maskOf(dataWidth);
  const lines: string[] = [];
  for (let i = 0; i < words.length; i++) lines.push(((words[i] & mask) >>> 0).toString(16).padStart(digits, '0'));
  return lines.join('\n') + '\n';
}

/** A C identifier made of a name ("my image.png" -> "my_image"); "data" when nothing is left */
export function cIdentifier(text: string): string {
  const base = text.replace(/\.[^.]*$/, '');
  let id = base.replace(/[^A-Za-z0-9_]/g, '_').replace(/_+/g, '_').replace(/^_|_$/g, '');
  if (!id) id = 'data';
  if (/^[0-9]/.test(id)) id = `_${id}`;
  return id;
}

/** The C type of a word of the data width */
export const cTypeOf = (dataWidth: number): string =>
  dataWidth <= 8 ? 'unsigned char' : dataWidth <= 16 ? 'unsigned short' : 'unsigned int';

/**
 * A C array of the words (`static const <type> name[] = {...};`), after `#define NAME_<KEY> value` lines for the
 * defines (e.g. WIDTH, HEIGHT, RATE) and NAME_LENGTH, the number of words.
 */
export function cArrayOf(name: string, words: ArrayLike<number>, dataWidth: number, defines: Record<string, number> = {}): string {
  const id = cIdentifier(name);
  const upper = id.toUpperCase();
  const digits = Math.max(1, Math.ceil(dataWidth / 4));
  const mask = maskOf(dataWidth);
  const perLine = digits <= 2 ? 16 : digits <= 4 ? 12 : 8;
  const out: string[] = [];
  for (const [k, v] of Object.entries(defines)) out.push(`#define ${upper}_${k} ${v}`);
  out.push(`#define ${upper}_LENGTH ${words.length}`, '');
  out.push(`static const ${cTypeOf(dataWidth)} ${id}[${upper}_LENGTH] = {`);
  for (let i = 0; i < words.length; i += perLine) {
    const row: string[] = [];
    for (let j = i; j < Math.min(words.length, i + perLine); j++) row.push(`0x${((words[j] & mask) >>> 0).toString(16).padStart(digits, '0')}`);
    out.push(`  ${row.join(', ')},`);
  }
  out.push('};', '');
  return out.join('\n');
}

/**
 * The note events as a C array of {note, frames} pairs for the game console: note 0..14 is play_tone(note), 15 is a
 * rest (stop_tone()), and each pair lasts `frames` frames of `fps` (NAME_FPS).
 */
export function cNoteArrayOf(name: string, events: NoteEvent[], fps: number): string {
  const id = cIdentifier(name);
  const upper = id.toUpperCase();
  const out: string[] = [
    `/* {note, frames}: note 0..14 = play_tone(note) (0 C4 ... 14 C6), ${15} = rest (stop_tone()) */`,
    `#define ${upper}_FPS ${fps}`,
    `#define ${upper}_LENGTH ${events.length}`,
    '',
    `static const unsigned short ${id}[${upper}_LENGTH][2] = {`,
  ];
  for (let i = 0; i < events.length; i += 8) {
    out.push(`  ${events.slice(i, i + 8).map((e) => `{${e.note}, ${e.frames}}`).join(', ')},`);
  }
  out.push('};', '');
  return out.join('\n');
}
