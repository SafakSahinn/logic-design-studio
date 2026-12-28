// v5 compiled gate islands (docs: tests/v5-compiled/proto.ts for the measurements), behind a flag that is off by
// default. With it on, a kernel with enough flat gates and rising-edge D flip-flops runs them as one island: generated
// straight-line code over a bit array, evaluated as one part (the island's lead) with the parts that are not pure.
// The results are the same at the end of every run (a clock tick and its settle); the waves within a run differ, so
// wave-exact suites keep the flag off. The flag is read when a kernel is compiled. LDS_KERNEL_ISLAND=1 or
// setKernelIsland(true).

let island = ((globalThis as { process?: { env?: Record<string, string | undefined> } }).process?.env?.LDS_KERNEL_ISLAND ?? '') === '1';

export function setKernelIsland(on: boolean): void {
  island = on;
}

export function kernelIsland(): boolean {
  return island;
}

/** The fewest island parts (gates and flip-flops) worth an island */
export const ISLAND_MIN_PARTS = 256;
