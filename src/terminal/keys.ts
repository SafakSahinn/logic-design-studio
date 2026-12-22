// Keys and pasted text as the bytes a terminal sends (ASCII, VT100 cursor keys).

/** What a key press sends, or null for a key that sends nothing (Shift alone, F1 ...) */
export function keyToBytes(e: { key: string; ctrlKey: boolean; altKey: boolean; metaKey: boolean }, enter: 'cr' | 'lf' | 'crlf' = 'cr'): number[] | null {
  if (e.metaKey || e.altKey) return null;
  const k = e.key;
  if (e.ctrlKey) {
    // Ctrl+A .. Ctrl+Z, Ctrl+[ \ ] ^ _ : the control codes 1-31
    if (k.length === 1) {
      const c = k.toUpperCase().charCodeAt(0);
      if (c >= 0x40 && c <= 0x5f) return [c - 0x40];
    }
    return null;
  }
  switch (k) {
    case 'Enter':
      return enter === 'lf' ? [10] : enter === 'crlf' ? [13, 10] : [13];
    case 'Backspace':
      return [8];
    case 'Tab':
      return [9];
    case 'Delete':
      return [127];
    case 'ArrowUp':
      return [27, 91, 65];
    case 'ArrowDown':
      return [27, 91, 66];
    case 'ArrowRight':
      return [27, 91, 67];
    case 'ArrowLeft':
      return [27, 91, 68];
    case 'Home':
      return [27, 91, 72];
    case 'End':
      return [27, 91, 70];
    default:
  }
  if (k.length === 1) {
    const c = k.charCodeAt(0);
    return c < 256 ? [c] : [63];
  }
  return null;
}

/** Pasted text as bytes: line breaks as `enter` sends them, characters past 255 as '?' */
export function textToBytes(text: string, enter: 'cr' | 'lf' | 'crlf' = 'cr'): number[] {
  const out: number[] = [];
  const nl = enter === 'lf' ? [10] : enter === 'crlf' ? [13, 10] : [13];
  const norm = text.replace(/\r\n?/g, '\n');
  for (const ch of norm) {
    if (ch === '\n') out.push(...nl);
    else {
      const c = ch.codePointAt(0) ?? 63;
      out.push(c < 256 ? c : 63);
    }
  }
  return out;
}
