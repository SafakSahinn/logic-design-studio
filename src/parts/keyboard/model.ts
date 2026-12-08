// Keyboard model (Logisim-evolution Keyboard, Aşama 5c): KeyboardData, a buffer with an editing cursor; the circuit
// takes characters from its front. Moved out of circuitEngine in Aşama 7e-10c; the canvas types into the buffer
// with these helpers while the part is selected.
import type { CircuitComponentInstance } from '../../types/circuit';
import { getIo5cConfig } from '../shared/io5c';

/** Whether evolution's keyboard takes a typed character (Keyboard.Poker.keyTyped): not a control character, except backspace, newline and form feed */
export function keyboardAccepts(code: number): boolean {
  const control = code <= 0x1f || (code >= 0x7f && code <= 0x9f);
  return !control || code === 8 || code === 10 || code === 12;
}

/** Characters inserted at the cursor (KeyboardData.insert); those that do not fit in the buffer are dropped */
export function keyboardType(comp: CircuitComponentInstance, text: string): CircuitComponentInstance {
  const cap = getIo5cConfig(comp).kbdBufLen;
  let buf = comp.state.kbdBuf ?? '';
  let pos = Math.min(comp.state.kbdCursor ?? 0, buf.length);
  for (const ch of text.split('')) {
    if (buf.length >= cap) break;
    buf = buf.slice(0, pos) + ch + buf.slice(pos);
    pos++;
  }
  return { ...comp, state: { ...comp.state, kbdBuf: buf, kbdCursor: pos } };
}

/** Editing keys of evolution's keyboard (Keyboard.Poker.keyPressed): delete at the cursor, cursor left / right / home / end */
export function keyboardKey(comp: CircuitComponentInstance, key: 'delete' | 'left' | 'right' | 'home' | 'end'): CircuitComponentInstance {
  const buf = comp.state.kbdBuf ?? '';
  const pos = Math.min(comp.state.kbdCursor ?? 0, buf.length);
  let next = { buf, pos };
  if (key === 'delete') next = pos < buf.length ? { buf: buf.slice(0, pos) + buf.slice(pos + 1), pos } : next;
  else if (key === 'left') next = pos > 0 ? { buf, pos: pos - 1 } : next;
  else if (key === 'right') next = pos < buf.length ? { buf, pos: pos + 1 } : next;
  else if (key === 'home') next = { buf, pos: 0 };
  else next = { buf, pos: buf.length };
  if (next.buf === buf && next.pos === pos) return comp;
  return { ...comp, state: { ...comp.state, kbdBuf: next.buf, kbdCursor: next.pos } };
}

/** Keyboard buffer as evolution shows it: control characters as spaces (KeyboardData.toString), and the cursor */
export function keyboardText(comp: CircuitComponentInstance): { text: string; cursor: number; specials: { at: number; code: number }[] } {
  const buf = comp.state.kbdBuf ?? '';
  const specials: { at: number; code: number }[] = [];
  let text = '';
  for (let i = 0; i < buf.length; i++) {
    const code = buf.charCodeAt(i);
    const control = code <= 0x1f || (code >= 0x7f && code <= 0x9f);
    if (control) specials.push({ at: i, code });
    text += control ? ' ' : buf[i];
  }
  return { text, cursor: Math.min(comp.state.kbdCursor ?? 0, buf.length), specials };
}

/**
 * Part of the keyboard buffer shown in a box `max` characters wide, after evolution's KeyboardData.updateDisplay: the
 * whole buffer when it fits, otherwise a window that keeps the cursor in view; a cut-off front keeps the first
 * character followed by an ellipsis (it is the next one the circuit reads), a cut-off end ends with one.
 */
export function keyboardView(text: string, cursor: number, max: number): { start: number; end: number } {
  const len = text.length;
  const room = Math.max(max, 4);
  if (len <= room) return { start: 0, end: len };
  const pos = Math.min(Math.max(cursor, 0), len);
  // front cut: first character + ellipsis, then the end of the buffer
  if (pos > len - (room - 2)) return { start: len - (room - 2), end: len };
  // end cut: the start of the buffer, then an ellipsis
  if (pos < room - 1) return { start: 0, end: room - 1 };
  // both cut: the cursor with one character after it
  const end = Math.min(len - 1, pos + 1);
  return { start: end - (room - 3), end };
}
