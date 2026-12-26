// GDB remote serial protocol framing (v4 phase C, track C3): `$data#cs` packets with a modulo-256 checksum, the
// `+` / `-` acknowledgements, the out-of-band interrupt byte (0x03) and the binary escape (`}` then the byte xor 0x20)
// used by X packets and qXfer replies. Packet payloads are "byte strings": one char per byte (char codes 0..255), so
// binary data passes unchanged. Pure TypeScript, no DOM or Node APIs.

/** Ctrl-C sent by the debugger while the target runs */
export const INTERRUPT = 0x03;
/** Longest packet payload accepted (bytes after unescaping); longer ones are dropped */
export const MAX_PACKET = 0x10000;

export type RspEvent =
  | { kind: 'packet'; data: string }
  | { kind: 'ack' }
  | { kind: 'nack' }
  /** A packet whose checksum did not match (the peer gets a `-`) */
  | { kind: 'bad' }
  | { kind: 'interrupt' };

const HEX = '0123456789abcdef';

export const hex2 = (b: number): string => HEX[(b >>> 4) & 15] + HEX[b & 15];

export function checksum(data: string): number {
  let s = 0;
  for (let i = 0; i < data.length; i++) s = (s + data.charCodeAt(i)) & 0xff;
  return s;
}

/** Escapes the bytes the protocol reserves (`#`, `$`, `}`, `*`) */
export function escapeBinary(data: string): string {
  let out = '';
  for (let i = 0; i < data.length; i++) {
    const c = data.charCodeAt(i);
    out += c === 0x23 || c === 0x24 || c === 0x7d || c === 0x2a ? '}' + String.fromCharCode(c ^ 0x20) : data[i];
  }
  return out;
}

/** Undoes escapeBinary */
export function unescapeBinary(data: string): string {
  let out = '';
  for (let i = 0; i < data.length; i++) {
    if (data.charCodeAt(i) === 0x7d && i + 1 < data.length) out += String.fromCharCode(data.charCodeAt(++i) ^ 0x20);
    else out += data[i];
  }
  return out;
}

/** A whole packet as sent on the wire: the payload must already be escaped where it holds binary data */
export function framePacket(data: string): string {
  return '$' + data + '#' + hex2(checksum(data));
}

export function toBytes(s: string): Uint8Array {
  const out = new Uint8Array(s.length);
  for (let i = 0; i < s.length; i++) out[i] = s.charCodeAt(i) & 0xff;
  return out;
}

export function fromBytes(bytes: ArrayLike<number>): string {
  let s = '';
  for (let i = 0; i < bytes.length; i++) s += String.fromCharCode(bytes[i] & 0xff);
  return s;
}

/** Bytes as lower-case hex */
export function hexOf(bytes: ArrayLike<number>): string {
  let s = '';
  for (let i = 0; i < bytes.length; i++) s += hex2(bytes[i]);
  return s;
}

/** Hex pairs to bytes; null when the text is not whole hex pairs */
export function bytesOfHex(text: string): Uint8Array | null {
  if (text.length % 2 !== 0 || !/^[0-9a-fA-F]*$/.test(text)) return null;
  const out = new Uint8Array(text.length / 2);
  for (let i = 0; i < out.length; i++) out[i] = parseInt(text.substr(2 * i, 2), 16);
  return out;
}

/** A 32-bit register value as the 8 hex digits of its little-endian bytes */
export function hexLe32(v: number): string {
  const u = v >>> 0;
  return hex2(u & 0xff) + hex2((u >>> 8) & 0xff) + hex2((u >>> 16) & 0xff) + hex2(u >>> 24);
}

/** Undoes hexLe32; null when not 8 hex digits */
export function le32OfHex(text: string): number | null {
  const b = bytesOfHex(text);
  if (!b || b.length !== 4) return null;
  return (b[0] | (b[1] << 8) | (b[2] << 16) | (b[3] << 24)) >>> 0;
}

/** A hex number (an address, a length); null when empty, not hex or above 32 bits */
export function parseHex(text: string): number | null {
  if (!/^[0-9a-fA-F]{1,8}$/.test(text)) return null;
  return parseInt(text, 16) >>> 0;
}

/**
 * Splits the received byte stream into events. Bytes outside a packet other than `+`, `-` and 0x03 are ignored (a
 * stray newline, line noise). A packet with a bad checksum gives a `bad` event.
 */
export class RspFramer {
  private state: 'idle' | 'data' | 'cs1' | 'cs2' = 'idle';
  private data: string[] = [];
  private size = 0;
  private cs = '';
  private overflow = false;

  feed(bytes: ArrayLike<number>): RspEvent[] {
    const out: RspEvent[] = [];
    for (let i = 0; i < bytes.length; i++) {
      const b = bytes[i] & 0xff;
      switch (this.state) {
        case 'idle':
          if (b === 0x24) {
            this.state = 'data';
            this.data = [];
            this.size = 0;
            this.overflow = false;
          } else if (b === 0x2b) out.push({ kind: 'ack' });
          else if (b === 0x2d) out.push({ kind: 'nack' });
          else if (b === INTERRUPT) out.push({ kind: 'interrupt' });
          break;
        case 'data':
          if (b === 0x23) {
            this.state = 'cs1';
            this.cs = '';
          } else if (this.size < MAX_PACKET) {
            this.data.push(String.fromCharCode(b));
            this.size++;
          } else this.overflow = true;
          break;
        case 'cs1':
          this.cs = String.fromCharCode(b);
          this.state = 'cs2';
          break;
        case 'cs2': {
          this.cs += String.fromCharCode(b);
          this.state = 'idle';
          const data = this.data.join('');
          this.data = [];
          const want = parseInt(this.cs, 16);
          if (this.overflow || !/^[0-9a-fA-F]{2}$/.test(this.cs) || want !== checksum(data)) out.push({ kind: 'bad' });
          else out.push({ kind: 'packet', data });
          break;
        }
      }
    }
    return out;
  }
}
