// Flattened device tree (DTB, devicetree specification v0.4 §5): fdtWrite() encodes a DtNode tree (devicetree.ts)
// as version 17 (last compatible 16) with a memory reservation block, the structure block and the strings block;
// labelled nodes that are referenced get a `phandle` (1, 2, ... in tree order) and references become those numbers.
// fdtRead() decodes a blob back into nodes with raw property values, for tests and loaders.
import type { DtNode, DtValue } from './devicetree';

export const FDT_MAGIC = 0xd00dfeed;
const FDT_BEGIN_NODE = 1;
const FDT_END_NODE = 2;
const FDT_PROP = 3;
const FDT_NOP = 4;
const FDT_END = 9;
const HEADER_BYTES = 40;

export interface FdtReservation {
  address: number;
  size: number;
}

export interface FdtWriteOptions {
  bootCpuid?: number;
  reservations?: readonly FdtReservation[];
}

const utf8 = new TextEncoder();

/** The phandle of every labelled node something references, in tree order */
export function fdtPhandles(root: DtNode): Map<string, number> {
  const used = new Set<string>();
  const scan = (n: DtNode) => {
    for (const p of n.props) if (p.value.type === 'cells') for (const c of p.value.cells) if (typeof c !== 'number') used.add(c.ref);
    n.children.forEach(scan);
  };
  scan(root);
  const out = new Map<string, number>();
  const number = (n: DtNode) => {
    if (n.label && used.has(n.label) && !out.has(n.label)) out.set(n.label, out.size + 1);
    n.children.forEach(number);
  };
  number(root);
  for (const l of used) if (!out.has(l)) throw new Error(`device tree: no node labelled ${l}`);
  return out;
}

class Bytes {
  private buf = new Uint8Array(1024);
  length = 0;
  private grow(n: number): void {
    if (this.length + n <= this.buf.length) return;
    const b = new Uint8Array(Math.max(this.buf.length * 2, this.length + n));
    b.set(this.buf.subarray(0, this.length));
    this.buf = b;
  }
  u32(v: number): void {
    this.grow(4);
    new DataView(this.buf.buffer).setUint32(this.length, v >>> 0);
    this.length += 4;
  }
  raw(b: Uint8Array): void {
    this.grow(b.length);
    this.buf.set(b, this.length);
    this.length += b.length;
  }
  align(n: number): void {
    const pad = (n - (this.length % n)) % n;
    this.grow(pad);
    this.buf.fill(0, this.length, this.length + pad);
    this.length += pad;
  }
  done(): Uint8Array {
    return this.buf.slice(0, this.length);
  }
}

/** A property value's bytes (cells big-endian, strings NUL-terminated) */
export function fdtValueBytes(v: DtValue, phandles: ReadonlyMap<string, number>): Uint8Array {
  switch (v.type) {
    case 'empty':
      return new Uint8Array(0);
    case 'bytes':
      return v.bytes.slice();
    case 'strings': {
      const parts = v.strings.map((s) => utf8.encode(s));
      const out = new Uint8Array(parts.reduce((n, p) => n + p.length + 1, 0));
      let o = 0;
      for (const p of parts) {
        out.set(p, o);
        o += p.length + 1;
      }
      return out;
    }
    case 'cells': {
      const out = new Uint8Array(4 * v.cells.length);
      const view = new DataView(out.buffer);
      v.cells.forEach((c, i) => view.setUint32(4 * i, typeof c === 'number' ? c >>> 0 : phandles.get(c.ref)!));
      return out;
    }
  }
}

/** The tree as a DTB */
export function fdtWrite(root: DtNode, options: FdtWriteOptions = {}): Uint8Array {
  const phandles = fdtPhandles(root);
  const strings = new Bytes();
  const offsets = new Map<string, number>();
  const nameOffset = (name: string) => {
    let o = offsets.get(name);
    if (o === undefined) {
      o = strings.length;
      offsets.set(name, o);
      strings.raw(utf8.encode(name));
      strings.raw(new Uint8Array(1));
    }
    return o;
  };
  const struct = new Bytes();
  const prop = (name: string, value: Uint8Array) => {
    struct.u32(FDT_PROP);
    struct.u32(value.length);
    struct.u32(nameOffset(name));
    struct.raw(value);
    struct.align(4);
  };
  const node = (n: DtNode) => {
    struct.u32(FDT_BEGIN_NODE);
    struct.raw(utf8.encode(n.name));
    struct.raw(new Uint8Array(1));
    struct.align(4);
    for (const p of n.props) prop(p.name, fdtValueBytes(p.value, phandles));
    const ph = n.label ? phandles.get(n.label) : undefined;
    if (ph !== undefined && !n.props.some((p) => p.name === 'phandle')) prop('phandle', fdtValueBytes({ type: 'cells', cells: [ph] }, phandles));
    n.children.forEach(node);
    struct.u32(FDT_END_NODE);
  };
  node(root);
  struct.u32(FDT_END);

  const rsv = new Bytes();
  for (const r of [...(options.reservations ?? []), { address: 0, size: 0 }]) {
    rsv.u32(Math.floor(r.address / 2 ** 32));
    rsv.u32(r.address >>> 0);
    rsv.u32(Math.floor(r.size / 2 ** 32));
    rsv.u32(r.size >>> 0);
  }
  const offRsv = HEADER_BYTES; // already 8-aligned
  const offStruct = offRsv + rsv.length;
  const offStrings = offStruct + struct.length;
  const total = offStrings + strings.length;
  const out = new Bytes();
  for (const v of [FDT_MAGIC, total, offStruct, offStrings, offRsv, 17, 16, options.bootCpuid ?? 0, strings.length, struct.length]) out.u32(v);
  out.raw(rsv.done());
  out.raw(struct.done());
  out.raw(strings.done());
  return out.done();
}

// ---- reader

export interface FdtProperty {
  name: string;
  value: Uint8Array;
}

export interface FdtNode {
  name: string;
  props: FdtProperty[];
  children: FdtNode[];
}

export interface FdtBlob {
  version: number;
  lastCompatibleVersion: number;
  bootCpuid: number;
  reservations: FdtReservation[];
  root: FdtNode;
}

const utf8d = new TextDecoder();

/** Decodes a DTB (throws on a malformed one) */
export function fdtRead(blob: Uint8Array): FdtBlob {
  const view = new DataView(blob.buffer, blob.byteOffset, blob.byteLength);
  const u32 = (o: number) => {
    if (o + 4 > blob.length) throw new Error(`FDT: read past the end at ${o}`);
    return view.getUint32(o);
  };
  if (u32(0) !== FDT_MAGIC) throw new Error('FDT: bad magic');
  const total = u32(4);
  if (total > blob.length) throw new Error('FDT: totalsize past the blob');
  const offStruct = u32(8);
  const offStrings = u32(12);
  const offRsv = u32(16);
  const sizeStrings = u32(32);
  const sizeStruct = u32(36);
  const cstr = (o: number, end: number) => {
    let e = o;
    while (e < end && blob[e] !== 0) e++;
    if (e >= end) throw new Error('FDT: unterminated string');
    return { s: utf8d.decode(blob.subarray(o, e)), next: e + 1 };
  };
  const reservations: FdtReservation[] = [];
  for (let o = offRsv; ; o += 16) {
    const address = u32(o) * 2 ** 32 + u32(o + 4);
    const size = u32(o + 8) * 2 ** 32 + u32(o + 12);
    if (address === 0 && size === 0) break;
    reservations.push({ address, size });
  }
  const end = offStruct + sizeStruct;
  let o = offStruct;
  const align = (x: number) => (x + 3) & ~3;
  const stack: FdtNode[] = [];
  let root: FdtNode | null = null;
  for (;;) {
    if (o >= end) throw new Error('FDT: no FDT_END');
    const token = u32(o);
    o += 4;
    if (token === FDT_BEGIN_NODE) {
      const { s, next } = cstr(o, end);
      o = align(next);
      const n: FdtNode = { name: s, props: [], children: [] };
      if (stack.length) stack[stack.length - 1].children.push(n);
      else if (root) throw new Error('FDT: two roots');
      else root = n;
      stack.push(n);
    } else if (token === FDT_PROP) {
      const len = u32(o);
      const nameOff = u32(o + 4);
      o += 8;
      if (!stack.length) throw new Error('FDT: property outside a node');
      if (nameOff >= sizeStrings) throw new Error('FDT: bad name offset');
      const name = cstr(offStrings + nameOff, offStrings + sizeStrings).s;
      if (o + len > end) throw new Error('FDT: property past the structure block');
      stack[stack.length - 1].props.push({ name, value: blob.slice(o, o + len) });
      o = align(o + len);
    } else if (token === FDT_END_NODE) {
      if (!stack.pop()) throw new Error('FDT: unbalanced FDT_END_NODE');
    } else if (token === FDT_NOP) {
      continue;
    } else if (token === FDT_END) {
      if (stack.length || !root) throw new Error('FDT: FDT_END inside a node');
      break;
    } else throw new Error(`FDT: bad token ${token}`);
  }
  return { version: u32(20), lastCompatibleVersion: u32(24), bootCpuid: u32(28), reservations, root: root! };
}

/** The node at a path ("/soc/serial@10000000") */
export function fdtFind(root: FdtNode, path: string): FdtNode | undefined {
  let n: FdtNode | undefined = root;
  for (const part of path.split('/').filter(Boolean)) n = n?.children.find((c) => c.name === part);
  return n;
}

/** A property as big-endian cells */
export function fdtCells(value: Uint8Array): number[] {
  const view = new DataView(value.buffer, value.byteOffset, value.byteLength);
  return Array.from({ length: value.length >>> 2 }, (_, i) => view.getUint32(4 * i));
}

/** A property as NUL-separated strings */
export function fdtStrings(value: Uint8Array): string[] {
  const s = utf8d.decode(value);
  return (s.endsWith('\0') ? s.slice(0, -1) : s).split('\0');
}
