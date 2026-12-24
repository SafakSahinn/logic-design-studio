// Phase 4 (docs/design/v3-gate-level-rv32i.md, section 11): kernel paths for gate-level circuits, behind a flag that
// is on by default. With it on the kernel gives the very same results (kernel-diff 0 differ), only faster
// on circuits of thousands of 1-bit gates and flip-flops:
//   - the marked pure parts wait in bit sets of their places in the level order instead of a heap (the same order);
//   - an edge-triggered flip-flop's data and enable inputs are quiet (a change of them alone changes nothing);
//   - flip-flops that share their clock, clear, preset, enable and trigger form a bank: a change of a shared net marks
//     the bank once, and its evaluation reads the shared nets once and passes over the members that do not load.
// The flag is read when a kernel is compiled. Tests switch it off with LDS_KERNEL_GATE_FAST=0.

let gateFast = ((globalThis as { process?: { env?: Record<string, string | undefined> } }).process?.env?.LDS_KERNEL_GATE_FAST ?? '') !== '0';

export function setKernelGateFast(on: boolean): void {
  gateFast = on;
}

export function kernelGateFast(): boolean {
  return gateFast;
}

// Word slices (slices.ts, experimental, off by default): with the gate paths on, groups of like 1-bit gates evaluated
// as one word operation. LDS_KERNEL_SLICES=1 or setKernelSlices(true); read when a kernel is compiled.
let slices = ((globalThis as { process?: { env?: Record<string, string | undefined> } }).process?.env?.LDS_KERNEL_SLICES ?? '') === '1';

export function setKernelSlices(on: boolean): void {
  slices = on;
}

export function kernelSlices(): boolean {
  return slices && gateFast;
}

/** A bit set of n places, as 32-bit words */
export const bitSet = (n: number): Int32Array<ArrayBuffer> => new Int32Array((n >> 5) + 1);

/** Place p into the bit set */
export function setPlace(set: Int32Array, p: number): void {
  set[p >> 5] |= 1 << (p & 31);
}

/**
 * Flip-flop banks: the flat flip-flops (by their op's arguments, types.ts FLAT_FLIPFLOP) grouped by trigger, clock,
 * clear, preset and enable nets, for the edge-triggered ones whose outputs are 1 bit wide. Per bank of two or more
 * its members in index order (flat, from start indices); per part the bank it leads (-1: none) and its bank's leader
 * (itself when it is in none)
 */
export interface FlipFlopBanks {
  start: Int32Array;
  members: Int32Array;
  bankOf: Int32Array;
  leader: Int32Array;
}

export function flipFlopBanks(count: number, edge: (ci: number) => string | undefined): FlipFlopBanks {
  const groups = new Map<string, number[]>();
  for (let ci = 0; ci < count; ci++) {
    const key = edge(ci);
    if (key === undefined) continue;
    const g = groups.get(key);
    if (g) g.push(ci);
    else groups.set(key, [ci]);
  }
  const bankOf = new Int32Array(count).fill(-1);
  const leader = Int32Array.from({ length: count }, (_, ci) => ci);
  const lists = [...groups.values()].filter((g) => g.length > 1);
  const start = new Int32Array(lists.length + 1);
  lists.forEach((g, b) => {
    start[b + 1] = start[b] + g.length;
    bankOf[g[0]] = b;
    for (const ci of g) leader[ci] = g[0];
  });
  const members = Int32Array.from(lists.flat());
  return { start, members, bankOf, leader };
}
