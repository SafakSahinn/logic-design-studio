// The last ELF the program window compiled, for other parts that run programs (the OS machine's "Load the program
// window's ELF"): a plain store, kept for the session only.

export interface CompiledElf {
  elf: Uint8Array;
  /** The file name the program window would save it under */
  name: string;
  /** Date.now() of the compile */
  at: number;
}

let last: CompiledElf | null = null;
const listeners = new Set<() => void>();

export const lastCompiledElf = (): CompiledElf | null => last;

export function setLastCompiledElf(elf: Uint8Array, name: string): void {
  last = { elf, name, at: Date.now() };
  for (const l of listeners) l();
}

export function onLastCompiledElf(listener: () => void): () => void {
  listeners.add(listener);
  return () => listeners.delete(listener);
}
