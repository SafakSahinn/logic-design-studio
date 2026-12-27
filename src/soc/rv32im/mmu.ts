// Sv32 virtual memory of the RV32IM core (v4 phase D, privileged spec "Sv32"): the two-level page-table walk (4 KB
// pages, 4 MB megapages), the permission checks (R / W / X / U, SUM, MXR; the caller applies MPRV by passing the
// effective privilege), and a TLB. Only a core made with the supervisor option uses it (cpu.ts).
//
// Choices:
// - A / D bits are set by the hardware: the walk writes the PTE back with A (and D for a store) set, through the bus
//   and the PMP like any S-mode access, instead of raising a page fault. Linux works with either; the riscv-tests
//   accept either (rv32si-p-dirty takes both paths).
// - The TLB is direct-mapped, 256 entries indexed by the virtual page number folded with its top bits (so a kernel
//   at 0x8000_0000 or 0xC000_0000 and a program at 0x1000_0000 do not share slots), one entry per 4 KB page (a
//   megapage fills one entry per 4 KB page it is used at). It keeps the PTE's flags and, per page, the PMP permissions when they are the
//   same over the whole page. No ASIDs (satp.ASID reads 0): a satp write, a PMP change and SFENCE.VMA flush it
//   (SFENCE.VMA with an address drops that page, or the whole TLB while any megapage entry is cached).
// - A non-leaf PTE with D, A or U set (reserved bits) is a page fault, as the walk algorithm asks for any reserved bit.
// - An access whose cached PTE does not allow it walks again before it faults, so a stale entry never causes a
//   page fault the page table no longer asks for.
// The instruction fetch goes through the same TLB; the core's decode cache is keyed by virtual pc and checked against
// the fetched word, so it needs no flush when mappings change.
import { PMP_R, PMP_W, PMP_X, type Pmp } from './pmp';

/** Access kinds */
export const ACC_FETCH = 0;
export const ACC_LOAD = 1;
export const ACC_STORE = 2;
/** An AMO / SC: a store for the page permissions, R and W for the PMP */
export const ACC_AMO = 3;

/** translate() results below 0 */
export const PAGE_FAULT = -1;
export const ACCESS_FAULT = -2;

export const PTE_V = 1;
export const PTE_R = 2;
export const PTE_W = 4;
export const PTE_X = 8;
export const PTE_U = 16;
export const PTE_G = 32;
export const PTE_A = 64;
export const PTE_D = 128;

/** Privilege levels */
export const PRV_U = 0;
export const PRV_S = 1;
export const PRV_M = 3;

const TLB_SIZE = 256;
const TLB_MASK = TLB_SIZE - 1;
const TWO32 = 0x100000000;
/** PMP permission each access kind needs */
const PMP_NEED = [PMP_X, PMP_R, PMP_W, PMP_R | PMP_W];

/** The memory the walk reads and writes (physical, word-aligned); null / false: the access failed on the bus */
export interface MmuMemory {
  readWord(pa: number): number | null;
  writeWord(pa: number, value: number): boolean;
}

/** Whether a leaf PTE's flags allow the access (A / D aside) */
function allowed(pte: number, acc: number, priv: number, sum: boolean, mxr: boolean): boolean {
  if (priv === PRV_U) {
    if ((pte & PTE_U) === 0) return false;
  } else if ((pte & PTE_U) !== 0 && (acc === ACC_FETCH || !sum)) return false;
  if (acc === ACC_FETCH) return (pte & PTE_X) !== 0;
  if (acc === ACC_LOAD) return (pte & PTE_R) !== 0 || (mxr && (pte & PTE_X) !== 0);
  return (pte & PTE_W) !== 0;
}

export class Sv32Mmu {
  /** satp.PPN: the root page table's page number (22 bits) */
  rootPpn = 0;
  private readonly memory: MmuMemory;
  private readonly pmp: Pmp;
  private readonly tag = new Int32Array(TLB_SIZE).fill(-1);
  /** Physical address of the page (up to 34 bits) */
  private readonly base = new Float64Array(TLB_SIZE);
  private readonly flags = new Uint8Array(TLB_SIZE);
  /** PMP permissions over the whole page, or -1: check each access */
  private readonly pmpPerm = new Int8Array(TLB_SIZE);
  private megaEntries = 0;
  /** Page-table walks done (a statistic for tests and the bench) */
  walks = 0;

  constructor(memory: MmuMemory, pmp: Pmp) {
    this.memory = memory;
    this.pmp = pmp;
  }

  /** Drops every cached translation */
  flush(): void {
    this.tag.fill(-1);
    this.megaEntries = 0;
  }

  /** SFENCE.VMA with an address: drops that page's translation (all of them while a megapage is cached) */
  flushPage(va: number): void {
    if (this.megaEntries !== 0) {
      this.flush();
      return;
    }
    const vpn = va >>> 12;
    const s = (vpn ^ (vpn >>> 12)) & TLB_MASK;
    if (this.tag[s] === vpn) this.tag[s] = -1;
  }

  /**
   * The physical address of `va` for an access of kind `acc` at effective privilege `priv` (S or U), or PAGE_FAULT /
   * ACCESS_FAULT. The PMP is checked as well.
   */
  translate(va: number, acc: number, priv: number, sum: boolean, mxr: boolean): number {
    const vpn = va >>> 12;
    const s = (vpn ^ (vpn >>> 12)) & TLB_MASK;
    if (this.tag[s] === vpn) {
      const f = this.flags[s];
      if (allowed(f, acc, priv, sum, mxr) && (acc < ACC_STORE || (f & PTE_D) !== 0)) {
        const pa = this.base[s] + (va & 0xfff);
        const p = this.pmpPerm[s];
        const need = PMP_NEED[acc];
        if (p >= 0 ? (p & need) === need : this.pmp.allows(pa, need, false)) return pa;
        return ACCESS_FAULT;
      }
    }
    return this.walk(va, acc, priv, sum, mxr);
  }

  private walk(va: number, acc: number, priv: number, sum: boolean, mxr: boolean): number {
    this.walks++;
    const mem = this.memory;
    const pmp = this.pmp;
    let table = this.rootPpn * 4096;
    let level = 1;
    let pte = 0;
    let pteAddr = 0;
    for (;;) {
      pteAddr = table + ((level === 1 ? va >>> 22 : (va >>> 12) & 0x3ff) << 2);
      // implicit page-table accesses are S-mode accesses for the PMP
      if (pteAddr >= TWO32 || !pmp.allows(pteAddr, PMP_R, false)) return ACCESS_FAULT;
      const w = mem.readWord(pteAddr);
      if (w === null) return ACCESS_FAULT;
      pte = w >>> 0;
      if ((pte & PTE_V) === 0 || (pte & (PTE_R | PTE_W)) === PTE_W) return PAGE_FAULT;
      if ((pte & (PTE_R | PTE_X)) !== 0) break; // a leaf
      // a pointer to the next level: its D, A and U bits are reserved, and a set reserved bit is a page fault
      if (level === 0 || (pte & (PTE_D | PTE_A | PTE_U)) !== 0) return PAGE_FAULT;
      level = 0;
      table = (pte >>> 10) * 4096;
    }
    if (!allowed(pte, acc, priv, sum, mxr)) return PAGE_FAULT;
    const ppn = pte >>> 10;
    // a megapage must be aligned: PPN[0] = 0
    if (level === 1 && (ppn & 0x3ff) !== 0) return PAGE_FAULT;
    const want = PTE_A | (acc >= ACC_STORE ? PTE_D : 0);
    if ((pte & want) !== want) {
      // hardware A / D update (see the top of the file)
      if (!pmp.allows(pteAddr, PMP_W, false)) return ACCESS_FAULT;
      pte = (pte | want) >>> 0;
      if (!mem.writeWord(pteAddr, pte)) return ACCESS_FAULT;
    }
    const pageBase = level === 1 ? (ppn >>> 10) * 0x400000 + (va & 0x3ff000) : ppn * 4096;
    const vpn = va >>> 12;
    const s = (vpn ^ (vpn >>> 12)) & TLB_MASK;
    this.tag[s] = vpn;
    this.base[s] = pageBase;
    this.flags[s] = pte & 0xff;
    const p = pmp.pagePermissions(pageBase);
    this.pmpPerm[s] = p;
    if (level === 1) this.megaEntries++;
    const pa = pageBase + (va & 0xfff);
    const need = PMP_NEED[acc];
    if (p >= 0 ? (p & need) === need : pmp.allows(pa, need, false)) return pa;
    return ACCESS_FAULT;
  }
}

/**
 * A debugger's view of Sv32 (the GDB stub): the physical address `va` maps to under `satp`, or null when it is not
 * mapped. Unlike Sv32Mmu.translate it has no side effects (no TLB fill, no A / D update) and checks no permissions
 * (R / W / X / U, SUM, the PMP): a debugger reads a kernel's and a user program's pages alike. satp.MODE = 0 (Bare)
 * gives `va` itself. `readWord` reads a page-table entry (physical, word-aligned; null on a bus error).
 */
export function sv32DebugTranslate(va: number, satp: number, readWord: (pa: number) => number | null): number | null {
  va >>>= 0;
  if (satp >>> 31 === 0) return va;
  let table = (satp & 0x3fffff) * 4096;
  for (let level = 1; level >= 0; level--) {
    const pteAddr = table + ((level === 1 ? va >>> 22 : (va >>> 12) & 0x3ff) << 2);
    if (pteAddr >= TWO32) return null;
    const w = readWord(pteAddr);
    if (w === null) return null;
    const pte = w >>> 0;
    if ((pte & PTE_V) === 0 || (pte & (PTE_R | PTE_W)) === PTE_W) return null;
    const ppn = pte >>> 10;
    if ((pte & (PTE_R | PTE_X)) !== 0) {
      if (level === 1 && (ppn & 0x3ff) !== 0) return null;
      const pa = level === 1 ? (ppn >>> 10) * 0x400000 + (va & 0x3fffff) : ppn * 4096 + (va & 0xfff);
      // a physical address past 4 GB (Sv32's 34 bits) is not on this machine's bus
      return pa < TWO32 ? pa : null;
    }
    table = ppn * 4096;
  }
  return null;
}
