// PLIC of the RV32IM part and of profile V (v4 phase D, docs/design/lds-m-profile.md §6): a bus slave in the SiFive
// PLIC 1.0.0 layout, as Zephyr's `sifive,plic-1.0.0` and Linux's `riscv,plic0` drivers use it. Sources 1..n
// (n <= PLIC_MAX_SOURCES) are level-triggered lines: the RV32IM part's IRQ0..IRQn-1 pins (updateIrqs, n <= MAX_IRQS),
// or devices (setSource; the OS machine's GPIO and external IRQ pins use sources up to 63). Two contexts on hart 0: context 0 = M-mode (mip.MEIP), context 1 = S-mode (mip.SEIP).
// Registers (offsets from the base; word access only):
//   0x000000 + 4 s           priority of source s (0..7; 0 = never interrupts; source 0 reads 0)
//   0x001000 + 4 w           pending bits, sources 32 w .. 32 w + 31 (read only)
//   0x002000 + 0x80 c + 4 w  enable bits of context c
//   0x200000 + 0x1000 c      priority threshold of context c (a source interrupts only above it)
//   0x200004 + 0x1000 c      claim (read: the highest-priority pending source enabled for c above its threshold, the
//                            lowest id among equals, 0 if none; it stops being pending) / complete (write: the
//                            source id; ignored unless the source is enabled for c)
// The arrays are mapped in full (1024 sources, 2 contexts): entries past the configured sources read 0 and ignore
// writes. Any other offset answers a bus error, as before phase D.
//
// Back-compatibility with the pre-phase-D PLIC (context 0 only, no priorities, "threshold non-zero masks all"):
// sources come out of reset at priority 1 (DEFAULT_PRIORITY), so a program that never writes a priority still gets
// its interrupts, a non-zero threshold still masks every source left at priority 1, and the claim order among equal
// priorities is still the lowest id first. The threshold keeps the value written (any 32 bits).
import type { SocSlave } from '../bus/bus';
import { SocBusError, WORD_ACCESS, type SocTransaction } from '../bus/transaction';

export const PLIC_DEFAULT_BASE = 0x0c000000;
export const PLIC_SIZE = 0x00400000;
/** IRQ pins of the RV32IM part at most */
export const MAX_IRQS = 32;
/** Sources a PLIC may be configured with (the OS machine's profiles use 63: its GPIO pins are sources 32..63) */
export const PLIC_MAX_SOURCES = 63;
/** Contexts: 0 = hart 0 M-mode, 1 = hart 0 S-mode */
export const PLIC_CONTEXTS = 2;
/** Highest priority (3 priority bits, as QEMU virt: Zephyr's riscv,max-priority) */
export const PLIC_MAX_PRIORITY = 7;
/** Priority of every source after reset (see the back-compatibility note above) */
export const PLIC_DEFAULT_PRIORITY = 1;

/** Register offsets of the SiFive PLIC layout */
export const PLIC_REGS = {
  PRIORITY: 0x0,
  PENDING: 0x1000,
  ENABLE: 0x2000,
  ENABLE_STRIDE: 0x80,
  CONTEXT: 0x200000,
  CONTEXT_STRIDE: 0x1000,
  THRESHOLD: 0x0,
  CLAIM: 0x4,
} as const;

/** Sources the register arrays span */
const ARRAY_SOURCES = 1024;

export class Rv32imPlic implements SocSlave {
  readonly key: string;
  private base = PLIC_DEFAULT_BASE;
  private sources = 0;
  // per source (index = source id; index 0 unused): line level, pending, in flight (claimed, not completed), priority
  private level = new Uint8Array(PLIC_MAX_SOURCES + 1);
  private pending = new Uint8Array(PLIC_MAX_SOURCES + 1);
  private claimed = new Uint8Array(PLIC_MAX_SOURCES + 1);
  private priority = new Uint8Array(PLIC_MAX_SOURCES + 1).fill(PLIC_DEFAULT_PRIORITY);
  /** Enable flags of each context, by source id */
  private enable: Uint8Array[] = Array.from({ length: PLIC_CONTEXTS }, () => new Uint8Array(PLIC_MAX_SOURCES + 1));
  private threshold: number[] = new Array<number>(PLIC_CONTEXTS).fill(0);
  private label: () => string;
  private lastMeip = false;
  private lastSeip = false;
  /**
   * Called when MEIP (context 0) or SEIP (context 1) changes: a machine wires them into the core's mip
   * (csr.meip / csr.seip) so a batch of run(n) sees them without polling
   */
  onOutputs: ((meip: boolean, seip: boolean) => void) | null = null;

  constructor(key: string, name: () => string) {
    this.key = key;
    this.label = name;
  }

  /** Base address (word-aligned) and number of sources */
  configure(base: number, irqs: number): void {
    this.base = (base & ~3) >>> 0;
    this.sources = Math.max(0, Math.min(PLIC_MAX_SOURCES, Math.trunc(irqs) || 0));
    for (let s = this.sources + 1; s <= PLIC_MAX_SOURCES; s++) {
      this.level[s] = this.pending[s] = this.claimed[s] = 0;
      for (const e of this.enable) e[s] = 0;
    }
    this.changed();
  }

  reset(): void {
    this.level.fill(0);
    this.pending.fill(0);
    this.claimed.fill(0);
    this.priority.fill(PLIC_DEFAULT_PRIORITY);
    for (const e of this.enable) e.fill(0);
    this.threshold.fill(0);
    this.changed();
  }

  get sourceCount(): number {
    return this.sources;
  }

  /**
   * The gateway of a level-triggered source, as the RISC-V PLIC specification (1.0.0, §5) has it: while the line is
   * high and the source is not in flight, the gateway forwards a request and the pending bit is set. Once set, the
   * pending bit stays set until a claim clears it, even if the line drops before then (a request already forwarded
   * is not withdrawn); after the completion, a line still high forwards a new request. QEMU's sifive_plic clears the
   * pending bit when the line drops; LDS follows the specification instead.
   */
  private gate(s: number): void {
    if (this.level[s] && !this.claimed[s]) this.pending[s] = 1;
  }

  /** Samples the IRQ pin levels (index 0 = IRQ0 = source 1) */
  updateIrqs(levels: readonly boolean[]): void {
    for (let i = 0; i < this.sources; i++) {
      this.level[i + 1] = levels[i] ? 1 : 0;
      this.gate(i + 1);
    }
    this.changed();
  }

  /** Sets the line of source `id` (1..sources; others are ignored) */
  setSource(id: number, high: boolean): void {
    if (id < 1 || id > this.sources) return;
    this.level[id] = high ? 1 : 0;
    this.gate(id);
    this.changed();
  }

  isPending(id: number): boolean {
    return id >= 1 && id <= this.sources && this.pending[id] === 1;
  }

  /** The source context `ctx` would claim now (0 when none) */
  private claimId(ctx: number): number {
    const thr = this.threshold[ctx] >>> 0;
    const en = this.enable[ctx];
    let best = 0;
    let bestPriority = 0;
    for (let s = 1; s <= this.sources; s++) {
      if (!this.pending[s] || !en[s]) continue;
      const p = this.priority[s];
      if (p > thr && p > bestPriority) {
        best = s;
        bestPriority = p;
      }
    }
    return best;
  }

  /** The interrupt line of context `ctx` */
  contextPending(ctx: number): boolean {
    return ctx >= 0 && ctx < PLIC_CONTEXTS && this.claimId(ctx) !== 0;
  }

  /** mip.MEIP: context 0 (hart 0, M-mode) */
  get meip(): boolean {
    return this.contextPending(0);
  }
  /** mip.SEIP: context 1 (hart 0, S-mode) */
  get seip(): boolean {
    return this.contextPending(1);
  }
  /** mip.MEIP (the name the RV32IM part uses) */
  get interruptPending(): boolean {
    return this.contextPending(0);
  }

  private changed(): void {
    if (!this.onOutputs) return;
    const m = this.contextPending(0);
    const s = this.contextPending(1);
    if (m === this.lastMeip && s === this.lastSeip) return;
    this.lastMeip = m;
    this.lastSeip = s;
    this.onOutputs(m, s);
  }

  /** Claims for context `ctx` (as a read of its claim register) */
  claim(ctx: number): number {
    const id = this.claimId(ctx);
    if (id !== 0) {
      this.claimed[id] = 1;
      this.pending[id] = 0;
      this.changed();
    }
    return id;
  }

  /** Completes source `id` for context `ctx` (as a write of its claim register) */
  complete(ctx: number, id: number): void {
    if (id < 1 || id > this.sources || !this.enable[ctx][id]) return;
    this.claimed[id] = 0;
    this.gate(id);
    this.changed();
  }

  name(): string {
    return this.label();
  }
  startAddress(): number {
    return this.base;
  }
  sizeInBytes(): number {
    return PLIC_SIZE;
  }

  canHandle(t: SocTransaction): boolean {
    return t.address >= this.base && t.address < this.base + PLIC_SIZE;
  }

  /** Word w of a flag array (sources 32 w .. 32 w + 31) */
  private word(flags: Uint8Array, w: number): number {
    let v = 0;
    for (let b = 0; b < 32; b++) {
      const s = 32 * w + b;
      if (s >= 1 && s <= this.sources && flags[s]) v |= 1 << b;
    }
    return v >>> 0;
  }
  private putWord(flags: Uint8Array, w: number, data: number): void {
    for (let b = 0; b < 32; b++) {
      const s = 32 * w + b;
      if (s >= 1 && s <= this.sources) flags[s] = (data >>> b) & 1;
    }
  }

  handle(t: SocTransaction): void {
    if (!this.canHandle(t)) return;
    t.responder = this.name();
    if (t.access !== WORD_ACCESS) {
      t.error = SocBusError.accessTypeNotSupported;
      return;
    }
    const o = t.address - this.base;
    const R = PLIC_REGS;
    if ((o & 3) === 0 && o < ARRAY_SOURCES * 4) {
      const s = o >>> 2;
      const real = s >= 1 && s <= this.sources;
      if (t.isRead) t.readData = real ? this.priority[s] : 0;
      if (t.isWrite && real) {
        this.priority[s] = t.writeData & PLIC_MAX_PRIORITY;
        this.changed();
      }
      return;
    }
    if ((o & 3) === 0 && o >= R.PENDING && o < R.PENDING + ARRAY_SOURCES / 8) {
      if (t.isWrite) {
        t.error = SocBusError.readOnlyAccess;
        return;
      }
      t.readData = this.word(this.pending, (o - R.PENDING) >>> 2);
      return;
    }
    if ((o & 3) === 0 && o >= R.ENABLE && o < R.ENABLE + R.ENABLE_STRIDE * PLIC_CONTEXTS) {
      const ctx = Math.floor((o - R.ENABLE) / R.ENABLE_STRIDE);
      const w = ((o - R.ENABLE) % R.ENABLE_STRIDE) >>> 2;
      if (t.isRead) t.readData = this.word(this.enable[ctx], w);
      if (t.isWrite) {
        this.putWord(this.enable[ctx], w, t.writeData);
        this.changed();
      }
      return;
    }
    if (o >= R.CONTEXT && o < R.CONTEXT + R.CONTEXT_STRIDE * PLIC_CONTEXTS) {
      const ctx = Math.floor((o - R.CONTEXT) / R.CONTEXT_STRIDE);
      const reg = (o - R.CONTEXT) % R.CONTEXT_STRIDE;
      if (reg === R.THRESHOLD) {
        if (t.isRead) t.readData = this.threshold[ctx] >>> 0;
        if (t.isWrite) {
          this.threshold[ctx] = t.writeData >>> 0;
          this.changed();
        }
        return;
      }
      if (reg === R.CLAIM) {
        // a hidden read (a debugger's peek) shows what a claim would return without taking it
        if (t.isRead) t.readData = t.hidden ? this.claimId(ctx) : this.claim(ctx);
        if (t.isWrite) this.complete(ctx, t.writeData >>> 0);
        return;
      }
    }
    t.error = SocBusError.misalignedAddress; // the answer for an unmapped offset
  }
}
