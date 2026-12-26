// Physical memory protection of the RV32IM core (v4 phase D, privileged spec "PMP"): 16 entries, pmpcfg0-3 and
// pmpaddr0-15, address matching OFF / TOR / NA4 / NAPOT, the lock bit, granularity 4 bytes (G = 0). Only a core made
// with the supervisor option has it (cpu.ts); a profile-T core has no PMP CSRs.
//
// Checks (on physical addresses, 34 bits, as plain numbers): an S / U access is allowed by the lowest-numbered entry
// that matches it, and fails when none matches; an M access is checked only against locked entries and succeeds when
// none matches. The core asks for a check only when it can fail (see allowsAll / checksMachine), so a hart whose
// firmware set the usual single all-access entry pays nothing.

/** pmpcfg bits */
export const PMP_R = 1;
export const PMP_W = 2;
export const PMP_X = 4;
const PMP_A = 3 << 3;
const PMP_L = 0x80;
const A_OFF = 0;
const A_TOR = 1;
const A_NA4 = 2;
// 3: NAPOT

export const PMP_ENTRIES = 16;
const TWO32 = 0x100000000;
/** The physical address space of Sv32: 34 bits */
const PA_END = 4 * TWO32;

export class Pmp {
  /** pmpcfg byte of each entry (bits 6:5 read 0, W without R is not kept) */
  readonly cfg = new Uint8Array(PMP_ENTRIES);
  /** pmpaddr of each entry: bits 33:2 of the address */
  readonly addr = new Uint32Array(PMP_ENTRIES);
  // the active entries (A != OFF), in priority order: [lo, hi) in bytes, permissions, locked
  private lo: number[] = [];
  private hi: number[] = [];
  private perm: number[] = [];
  private locked: boolean[] = [];
  /** Every access of every mode is allowed (the first active entry covers the whole space with R, W and X) */
  allowsAll = false;
  /** Some active entry is locked: M-mode accesses must be checked too */
  checksMachine = false;

  reset(): void {
    this.cfg.fill(0);
    this.addr.fill(0);
    this.compile();
  }

  constructor() {
    this.reset();
  }

  /** pmpcfg<n> (n = 0..3): four entries' bytes */
  readCfg(n: number): number {
    const c = this.cfg;
    const i = 4 * n;
    return (c[i] | (c[i + 1] << 8) | (c[i + 2] << 16) | (c[i + 3] << 24)) >>> 0;
  }

  writeCfg(n: number, value: number): void {
    for (let k = 0; k < 4; k++) {
      const i = 4 * n + k;
      if ((this.cfg[i] & PMP_L) !== 0) continue; // a locked entry ignores writes
      let b = (value >>> (8 * k)) & 0x9f;
      if ((b & (PMP_R | PMP_W)) === PMP_W) b &= ~PMP_W; // W without R is reserved: W is dropped
      this.cfg[i] = b;
    }
    this.compile();
  }

  /** pmpaddr<i>: with G = 0 every bit reads as written */
  readAddr(i: number): number {
    return this.addr[i] >>> 0;
  }

  writeAddr(i: number, value: number): void {
    if ((this.cfg[i] & PMP_L) !== 0) return;
    // a locked TOR entry above locks this one's address too (it is that entry's bottom)
    if (i + 1 < PMP_ENTRIES && (this.cfg[i + 1] & PMP_L) !== 0 && ((this.cfg[i + 1] & PMP_A) >>> 3) === A_TOR) return;
    this.addr[i] = value >>> 0;
    this.compile();
  }

  private compile(): void {
    this.lo = [];
    this.hi = [];
    this.perm = [];
    this.locked = [];
    for (let i = 0; i < PMP_ENTRIES; i++) {
      const c = this.cfg[i];
      const a = (c & PMP_A) >>> 3;
      if (a === A_OFF) continue;
      let lo: number;
      let hi: number;
      const addr = this.addr[i];
      if (a === A_TOR) {
        lo = i === 0 ? 0 : this.addr[i - 1] * 4;
        hi = addr * 4;
      } else if (a === A_NA4) {
        lo = addr * 4;
        hi = lo + 4;
      } else {
        // NAPOT (3): k trailing ones give a region of 2^(k + 3) bytes
        let k = 0;
        while (k < 32 && ((addr >>> k) & 1) === 1) k++;
        const size = 2 ** (k + 3);
        lo = k >= 32 ? 0 : Math.floor((addr * 4) / size) * size;
        hi = Math.min(lo + size, PA_END);
      }
      if (hi <= lo) continue; // an empty TOR range matches nothing
      this.lo.push(lo);
      this.hi.push(hi);
      this.perm.push(c & (PMP_R | PMP_W | PMP_X));
      this.locked.push((c & PMP_L) !== 0);
    }
    this.checksMachine = this.locked.some((l) => l);
    this.allowsAll = this.lo.length > 0 && this.lo[0] === 0 && this.hi[0] >= PA_END && this.perm[0] === (PMP_R | PMP_W | PMP_X);
  }

  /** Whether an access (`need`: PMP_R, PMP_W or PMP_X, or R | W for an AMO) at physical address `pa` is allowed */
  allows(pa: number, need: number, machine: boolean): boolean {
    const n = this.lo.length;
    for (let k = 0; k < n; k++) {
      if (pa >= this.lo[k] && pa < this.hi[k]) {
        if (machine && !this.locked[k]) return true;
        return (this.perm[k] & need) === need;
      }
    }
    return machine;
  }

  /**
   * The permissions an S / U access has everywhere in the 4 KB page at `pageBase` (PMP_R | PMP_W | PMP_X bits),
   * or -1 when they differ inside the page (each access must then be checked); the TLB keeps this per page
   */
  pagePermissions(pageBase: number): number {
    const end = pageBase + 4096;
    const n = this.lo.length;
    for (let k = 0; k < n; k++) {
      const lo = this.lo[k];
      const hi = this.hi[k];
      if (end <= lo || pageBase >= hi) continue; // this entry does not touch the page
      if (lo <= pageBase && hi >= end) return this.perm[k]; // it covers the whole page, above any later entry
      return -1;
    }
    return 0;
  }
}
