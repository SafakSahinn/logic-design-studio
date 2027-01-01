// The programs the desktop app ships for the OS machine (the preset "OS machine: Doom"): window.ldsDoom
// (electron/preload.cjs -> electron/main.cjs lds-doom:read) reads the bundled doom.elf and freedoom1.wad, from the
// app's resources (doom/) when packaged, from build/doom-dist (npm run bundle:doom) in development. The web edition
// has no such bridge: the part says so instead.

/** The files the bridge hands out (its whitelist) */
export type BuiltInFile = 'doom.elf' | 'freedoom1.wad';

export type BuiltInRead = { ok: true; bytes: Uint8Array } | { ok: false; reason: 'missing' | 'bad-request' };

export interface LdsDoomBridge {
  /** The bytes of one bundled file */
  read(name: BuiltInFile): Promise<BuiltInRead>;
  /** Whether both files are there */
  available(): Promise<boolean>;
}

/** The desktop app's bridge, null in the web edition (and in Node) */
export const doomBridge = (): LdsDoomBridge | null =>
  typeof window === 'undefined' ? null : ((window as unknown as { ldsDoom?: LdsDoomBridge }).ldsDoom ?? null);

/** What a built-in program's fetch came to: loading, running (ready), or why it cannot run */
export type BuiltInState = 'loading' | 'ready' | 'web' | 'missing' | 'error';
