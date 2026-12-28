// v5 compiled gate islands: the hook through which an island's generated C reaches WebAssembly.
// The kernel (island/*.ts) generates a freestanding C file for an island (no headers, no libc: -nostdlib) and asks the
// registered builder for its wasm bytes. The builder is the host's: on the desktop the sim worker registers one that asks
// the Electron main process (bundled clang --target=wasm32 + ld.lld -flavor wasm, cached by key); the web and the tests
// register none, and the island stays on its JS backend.
//
// The C file exports, by __attribute__((export_name)), the functions the island calls, and its memory; the builder
// does not look inside it. `key` names the source (a hash of it), for a cache.

export interface IslandWasmRequest {
  /** A hash of `source` (hex), stable across runs: a cache key */
  key: string;
  /** The freestanding C source */
  source: string;
}

/** Resolves to the wasm bytes, or undefined when no wasm can be built here (the island keeps JS) */
export type IslandWasmBuilder = (req: IslandWasmRequest) => Promise<Uint8Array | undefined>;

let builder: IslandWasmBuilder | undefined;

export function setIslandWasmBuilder(b: IslandWasmBuilder | undefined): void {
  builder = b;
}

export function islandWasmBuilder(): IslandWasmBuilder | undefined {
  return builder;
}

/** FNV-1a 64-bit (as two 32-bit halves) of a string, hex: the cache key of a source */
export function sourceKey(source: string): string {
  let h1 = 0x811c9dc5;
  let h2 = 0xcbf29ce4;
  for (let i = 0; i < source.length; i++) {
    const c = source.charCodeAt(i);
    h1 = Math.imul(h1 ^ c, 0x01000193);
    h2 = Math.imul(h2 ^ (c + 0x9e), 0x01000193);
  }
  return (h1 >>> 0).toString(16).padStart(8, '0') + (h2 >>> 0).toString(16).padStart(8, '0') + source.length.toString(16);
}
