// The GDB remote stub (v4 phase C, track C3): the remote serial protocol over a byte stream, against a GdbTarget.
// One connection, one thread (thread id 1, the hart), all-stop mode.
//
// Packets: qSupported, QStartNoAckMode, ?, g / G, p / P (x0..x31, pc = 32, CSR n = 65 + n), m / M / X, c / C, s / S,
// vCont (c, C, s, S, t), Z0-Z4 / z0-z4, k, vKill, D, qAttached, qC, qfThreadInfo / qsThreadInfo, H, T,
// qXfer:features:read (target.xml), qSymbol, qHostInfo / qProcessInfo (lldb). Anything else gets the empty reply
// ("not supported").
//
// Breakpoints and watchpoints are the stub's: before each instruction of a continue it checks the pc against the
// breakpoints and the instruction's data access (GdbTarget.nextAccess) against the watchpoints, so a hit stops before
// the instruction runs, as RISC-V debug triggers do (gdb's riscv port treats watchpoints as non-steppable: it steps
// over the instruction itself). The first instruction of a continue or a step is not checked, so resuming at a
// breakpoint or a watched access goes on. A continue runs in time slices (`schedule`), so the event loop, and with
// it a Ctrl-C, stays responsive; a target with a free run of its own is polled instead.
import { RspFramer, escapeBinary, framePacket, fromBytes, hex2, hexLe32, hexOf, le32OfHex, parseHex, bytesOfHex, toBytes, unescapeBinary } from './packet';
import { GDB_FIRST_CSR, GDB_LAST_CSR, GDB_PC, SIGINT, SIGTRAP, type GdbStopReason, type GdbTarget, type GdbWatchType } from './target';
import { targetXml } from './targetXml';

/** Advertised in qSupported (hex): the largest packet gdb may send */
export const PACKET_SIZE = 0x4000;

export interface GdbStubOptions {
  /** Bytes to the debugger */
  send(bytes: Uint8Array): void;
  /** Runs `fn` later (the next time slice); returns a cancel. Default: setTimeout(fn, 0) */
  schedule?: (fn: () => void, ms: number) => () => void;
  /** Instructions per time slice of a continue (default 20000) */
  sliceInstructions?: number;
  /** Longest time slice in ms (default 15); checked every 256 instructions */
  sliceMs?: number;
  /** How often a free-running target is polled, in ms (default 10) */
  pollMs?: number;
  /** The session ended: gdb detached (D) or killed (k / vKill) */
  onEnd?: (how: 'detach' | 'kill') => void;
  /** The target started or stopped running (the UI's status) */
  onRunChange?: (running: boolean) => void;
  /** Clock for the time slices (tests); default performance.now / Date.now */
  now?: () => number;
}

interface Watchpoint {
  type: GdbWatchType;
  address: number;
  length: number;
}

const WATCH_TYPES: Record<number, GdbWatchType> = { 2: 'watch', 3: 'rwatch', 4: 'awatch' };

const defaultSchedule = (fn: () => void, ms: number) => {
  const id = setTimeout(fn, ms);
  return () => clearTimeout(id);
};
const defaultNow = () => (typeof performance !== 'undefined' ? performance.now() : Date.now());

/** hex text of a byte string (qHostInfo's triple) */
const hexText = (s: string) => hexOf(toBytes(s));

export class GdbStub {
  private readonly target: GdbTarget;
  private readonly opts: GdbStubOptions;
  private readonly framer = new RspFramer();
  private readonly schedule: (fn: () => void, ms: number) => () => void;
  private readonly now: () => number;
  private noAck = false;
  /** The last packet sent, until acknowledged (resent on `-`) */
  private unacked: string | null = null;
  private lastStop: GdbStopReason = { kind: 'signal', signal: SIGTRAP };
  private readonly swBreaks = new Set<number>();
  private readonly hwBreaks = new Set<number>();
  private readonly watches: Watchpoint[] = [];
  private run: { cancel: (() => void) | null; free: boolean } | null = null;
  private ended = false;
  private xml: string | null = null;

  constructor(target: GdbTarget, opts: GdbStubOptions) {
    this.target = target;
    this.opts = opts;
    this.schedule = opts.schedule ?? defaultSchedule;
    this.now = opts.now ?? defaultNow;
    // gdb expects a halted target on connect
    target.halt();
  }

  /** The target runs under a continue */
  get running(): boolean {
    return this.run !== null;
  }

  /** Breakpoints (software and hardware) the debugger has set */
  get breakpoints(): ReadonlySet<number> {
    return new Set([...this.swBreaks, ...this.hwBreaks]);
  }

  get watchpointCount(): number {
    return this.watches.length;
  }

  /** Bytes from the debugger */
  receive(bytes: ArrayLike<number>): void {
    if (this.ended) return;
    for (const e of this.framer.feed(bytes)) {
      if (this.ended) return;
      switch (e.kind) {
        case 'ack':
          this.unacked = null;
          break;
        case 'nack':
          if (this.unacked !== null) this.opts.send(toBytes(this.unacked));
          break;
        case 'bad':
          if (!this.noAck) this.opts.send(toBytes('-'));
          break;
        case 'interrupt':
          if (this.run) this.finish({ kind: 'interrupt' });
          break;
        case 'packet':
          if (!this.noAck) this.opts.send(toBytes('+'));
          this.handle(e.data);
          break;
      }
    }
  }

  /** The connection closed: stops a continue (the target keeps its state) */
  close(): void {
    this.stopRun();
    this.ended = true;
  }

  private reply(data: string): void {
    const p = framePacket(data);
    if (!this.noAck) this.unacked = p;
    this.opts.send(toBytes(p));
  }

  private handle(p: string): void {
    const t = this.target;
    const c = p[0];
    switch (c) {
      case '?':
        return this.reply(this.stopReply(this.lastStop));
      case 'g': {
        let s = '';
        for (let n = 0; n <= GDB_PC; n++) {
          const v = t.readRegister(n);
          s += v === null ? 'xxxxxxxx' : hexLe32(v);
        }
        return this.reply(s);
      }
      case 'G': {
        const body = p.slice(1);
        if (body.length % 8 !== 0) return this.reply('E01');
        for (let n = 0; n * 8 < body.length && n <= GDB_PC; n++) {
          const part = body.substr(n * 8, 8);
          if (part === 'xxxxxxxx') continue;
          const v = le32OfHex(part);
          if (v === null) return this.reply('E01');
          if (n !== 0) t.writeRegister(n, v);
        }
        return this.reply('OK');
      }
      case 'p': {
        const n = parseHex(p.slice(1));
        if (n === null) return this.reply('E01');
        const v = this.readReg(n);
        return this.reply(v === null ? 'E01' : hexLe32(v));
      }
      case 'P': {
        const m = /^P([0-9a-fA-F]+)=([0-9a-fA-F]{8})$/.exec(p);
        const n = m ? parseHex(m[1]) : null;
        const v = m ? le32OfHex(m[2]) : null;
        if (n === null || v === null) return this.reply('E01');
        return this.reply(this.writeReg(n, v) ? 'OK' : 'E01');
      }
      case 'm': {
        const m = /^m([0-9a-fA-F]+),([0-9a-fA-F]+)$/.exec(p);
        const addr = m ? parseHex(m[1]) : null;
        const len = m ? parseHex(m[2]) : null;
        if (addr === null || len === null) return this.reply('E01');
        const bytes = t.readMemory(addr, Math.min(len, (PACKET_SIZE - 4) >> 1));
        return this.reply(bytes === null || (bytes.length === 0 && len > 0) ? 'E14' : hexOf(bytes));
      }
      case 'M': {
        const m = /^M([0-9a-fA-F]+),([0-9a-fA-F]+):([0-9a-fA-F]*)$/.exec(p);
        const addr = m ? parseHex(m[1]) : null;
        const len = m ? parseHex(m[2]) : null;
        const data = m ? bytesOfHex(m[3]) : null;
        if (addr === null || len === null || !data || data.length !== len) return this.reply('E01');
        return this.reply(len === 0 || t.writeMemory(addr, data) ? 'OK' : 'E14');
      }
      case 'X': {
        const colon = p.indexOf(':');
        const m = colon > 0 ? /^X([0-9a-fA-F]+),([0-9a-fA-F]+)$/.exec(p.slice(0, colon)) : null;
        const addr = m ? parseHex(m[1]) : null;
        const len = m ? parseHex(m[2]) : null;
        if (addr === null || len === null) return this.reply('E01');
        const data = toBytes(unescapeBinary(p.slice(colon + 1)));
        if (data.length !== len) return this.reply('E01');
        return this.reply(len === 0 || t.writeMemory(addr, data) ? 'OK' : 'E14');
      }
      case 'c':
      case 's': {
        // c [addr], s [addr]
        if (p.length > 1 && !this.resumeAt(p.slice(1))) return this.reply('E01');
        return this.resume(c === 's');
      }
      case 'C':
      case 'S': {
        // C sig [;addr]: the signal is not delivered (bare metal)
        const semi = p.indexOf(';');
        if (semi > 0 && !this.resumeAt(p.slice(semi + 1))) return this.reply('E01');
        return this.resume(c === 'S');
      }
      case 'Z':
      case 'z':
        return this.reply(this.point(c === 'Z', p.slice(1)));
      case 'k':
        return this.end('kill');
      case 'D':
        this.reply('OK');
        return this.end('detach');
      case 'H':
      case 'T':
        return this.reply('OK');
      case 'q':
      case 'Q':
        return this.query(p);
      case 'v':
        return this.vPacket(p);
      default:
        return this.reply('');
    }
  }

  private query(p: string): void {
    if (p.startsWith('qSupported')) {
      return this.reply(`PacketSize=${PACKET_SIZE.toString(16)};QStartNoAckMode+;qXfer:features:read+;swbreak+;hwbreak+;vContSupported+`);
    }
    if (p === 'QStartNoAckMode') {
      this.reply('OK');
      this.noAck = true;
      this.unacked = null;
      return;
    }
    if (p.startsWith('qXfer:features:read:')) {
      const m = /^qXfer:features:read:([^:]*):([0-9a-fA-F]+),([0-9a-fA-F]+)$/.exec(p);
      if (!m) return this.reply('E00');
      if (m[1] !== 'target.xml') return this.reply('E00');
      this.xml ??= targetXml(this.target.csrs);
      const off = parseHex(m[2]) ?? 0;
      const len = parseHex(m[3]) ?? 0;
      const part = this.xml.slice(off, off + Math.min(len, PACKET_SIZE - 16));
      return this.reply((off + part.length >= this.xml.length ? 'l' : 'm') + escapeBinary(part));
    }
    if (p === 'qAttached' || p.startsWith('qAttached:')) return this.reply('1');
    if (p === 'qC') return this.reply('QC1');
    if (p === 'qfThreadInfo') return this.reply('m1');
    if (p === 'qsThreadInfo') return this.reply('l');
    if (p.startsWith('qSymbol')) return this.reply('OK');
    if (p === 'qHostInfo') return this.reply(`triple:${hexText('riscv32-unknown-unknown-elf')};endian:little;ptrsize:4;`);
    if (p === 'qProcessInfo') return this.reply(`pid:1;triple:${hexText('riscv32-unknown-unknown-elf')};endian:little;ptrsize:4;`);
    return this.reply('');
  }

  private vPacket(p: string): void {
    if (p === 'vCont?') return this.reply('vCont;c;C;s;S;t');
    if (p.startsWith('vCont;')) {
      // the first action for our thread (or for all threads) decides
      for (const part of p.slice(6).split(';')) {
        const [action, thread] = part.split(':');
        if (thread !== undefined && thread !== '-1' && thread !== '1' && thread !== 'p1.1' && thread !== 'p1.-1') continue;
        const a = action[0];
        if (a === 'c' || a === 'C') return this.resume(false);
        if (a === 's' || a === 'S') return this.resume(true);
        if (a === 't') {
          if (this.run) return this.finish({ kind: 'interrupt' });
          return this.reply(this.stopReply({ kind: 'interrupt' }));
        }
      }
      return this.reply('E01');
    }
    if (p === 'vKill' || p.startsWith('vKill;')) {
      this.reply('OK');
      return this.end('kill');
    }
    return this.reply('');
  }

  private readReg(n: number): number | null {
    if (n <= GDB_PC) return this.target.readRegister(n);
    if (n >= GDB_FIRST_CSR && n <= GDB_LAST_CSR) return this.target.readCsr(n - GDB_FIRST_CSR);
    return null;
  }

  private writeReg(n: number, v: number): boolean {
    if (n === 0) return true; // x0 ignores writes
    if (n <= GDB_PC) return this.target.writeRegister(n, v);
    if (n >= GDB_FIRST_CSR && n <= GDB_LAST_CSR) return this.target.writeCsr(n - GDB_FIRST_CSR, v);
    return false;
  }

  private resumeAt(text: string): boolean {
    const a = parseHex(text);
    return a !== null && this.target.writeRegister(GDB_PC, a);
  }

  /** Z / z type,addr,kind */
  private point(insert: boolean, args: string): string {
    const m = /^([0-4]),([0-9a-fA-F]+),([0-9a-fA-F]+)/.exec(args);
    if (!m) return 'E01';
    const type = Number(m[1]);
    const addr = parseHex(m[2]);
    const kind = parseHex(m[3]);
    if (addr === null || kind === null) return 'E01';
    if (type === 0 || type === 1) {
      const set = type === 0 ? this.swBreaks : this.hwBreaks;
      if (insert) set.add(addr);
      else set.delete(addr);
      return 'OK';
    }
    const wt = WATCH_TYPES[type];
    if (kind === 0) return 'E01';
    const i = this.watches.findIndex((w) => w.type === wt && w.address === addr && w.length === kind);
    if (insert) {
      if (i < 0) this.watches.push({ type: wt, address: addr, length: kind });
    } else if (i >= 0) this.watches.splice(i, 1);
    return 'OK';
  }

  /** The breakpoint or watchpoint the instruction at the pc hits; null if none */
  private check(): GdbStopReason | null {
    const t = this.target;
    if (this.swBreaks.size !== 0 || this.hwBreaks.size !== 0) {
      const pc = t.readRegister(GDB_PC);
      if (pc !== null) {
        if (this.swBreaks.has(pc)) return { kind: 'breakpoint', hardware: false };
        if (this.hwBreaks.has(pc)) return { kind: 'breakpoint', hardware: true };
      }
    }
    if (this.watches.length !== 0) {
      const a = t.nextAccess();
      if (a) {
        for (const w of this.watches) {
          if (w.type === 'watch' && !a.write) continue;
          if (w.type === 'rwatch' && a.write) continue;
          const lo = a.address >>> 0;
          const hi = lo + a.size;
          const wlo = w.address >>> 0;
          const whi = wlo + w.length;
          if (lo < whi && wlo < hi) return { kind: 'watch', type: w.type, address: Math.max(lo, wlo) >>> 0 };
        }
      }
    }
    return null;
  }

  private resume(step: boolean): void {
    if (this.run) return;
    const t = this.target;
    if (step) {
      const s = t.step();
      this.lastStop = s ?? { kind: 'step' };
      return this.reply(this.stopReply(this.lastStop));
    }
    const free = t.freeRun;
    this.run = { cancel: null, free: !!free };
    this.opts.onRunChange?.(true);
    if (free) {
      let first = true;
      free.start(() => {
        if (first) {
          first = false;
          return null;
        }
        return this.check();
      });
      const poll = () => {
        if (!this.run) return;
        const r = free.poll();
        if (r) return this.finish(r);
        this.run.cancel = this.schedule(poll, this.opts.pollMs ?? 10);
      };
      this.run.cancel = this.schedule(poll, 0);
      return;
    }
    let first = true;
    const slice = () => {
      if (!this.run) return;
      this.run.cancel = null;
      const max = this.opts.sliceInstructions ?? 20000;
      const until = this.now() + (this.opts.sliceMs ?? 15);
      for (let i = 0; i < max; i++) {
        if (!first) {
          const hit = this.check();
          if (hit) return this.finish(hit);
        }
        first = false;
        const s = t.step();
        if (s) return this.finish(s);
        if ((i & 255) === 255 && this.now() >= until) break;
      }
      this.run.cancel = this.schedule(slice, 0);
    };
    this.run.cancel = this.schedule(slice, 0);
  }

  private stopRun(): void {
    const r = this.run;
    if (!r) return;
    this.run = null;
    r.cancel?.();
    if (r.free) this.target.freeRun?.stop();
    this.opts.onRunChange?.(false);
  }

  private finish(reason: GdbStopReason): void {
    this.stopRun();
    this.lastStop = reason;
    this.reply(this.stopReply(reason));
  }

  private end(how: 'detach' | 'kill'): void {
    this.stopRun();
    this.swBreaks.clear();
    this.hwBreaks.clear();
    this.watches.length = 0;
    this.ended = true;
    this.opts.onEnd?.(how);
  }

  private stopReply(r: GdbStopReason): string {
    if (r.kind === 'exited') return 'W' + hex2(r.code & 0xff);
    const signal = r.kind === 'signal' ? r.signal : r.kind === 'interrupt' ? SIGINT : SIGTRAP;
    let s = 'T' + hex2(signal);
    const pc = this.target.readRegister(GDB_PC);
    if (pc !== null) s += `${hex2(GDB_PC)}:${hexLe32(pc)};`;
    s += 'thread:1;';
    if (r.kind === 'breakpoint') s += r.hardware ? 'hwbreak:;' : 'swbreak:;';
    if (r.kind === 'watch') s += `${r.type}:${(r.address >>> 0).toString(16)};`;
    return s;
  }
}

/** Bytes to text, for logs and tests */
export const rspText = (bytes: ArrayLike<number>): string => fromBytes(bytes);
