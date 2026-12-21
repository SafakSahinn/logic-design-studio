// "Open in external editor" for the RV32I program (v2.0 step C-3c-4), on the page's side: the desktop app writes the
// program's files into a working folder of its own, starts an editor on it and reports the files saved there. See
// electron/rv32iSources.cjs. The web build has no bridge: rv32iSourcesSupported() is false and the button is hidden.

export interface Rv32iSourceFile {
  name: string;
  text: string;
}

/** Why a file in the working folder was not taken: an unusable name, or over the size limit */
export interface Rv32iSourceSkip {
  name: string;
  reason: 'name' | 'size';
}

/** A change on disk: the files whose text changed (new ones included), or the end of the session */
export interface Rv32iSourcesChange {
  files?: Rv32iSourceFile[];
  skipped?: Rv32iSourceSkip[];
  stopped?: boolean;
  message?: string;
}

export interface Rv32iSourcesShown {
  ok: boolean;
  dir?: string;
  /** "editor": an editor was started on the folder; "folder": the file manager shows it */
  opened?: 'editor' | 'folder';
  editor?: string;
  error?: string;
}

interface LdsSrcBridge {
  open(req: { files: Rv32iSourceFile[]; active: string | null }): Promise<Rv32iSourcesShown>;
  write(req: { files: Rv32iSourceFile[]; removed: string[] }): Promise<{ ok: boolean; error?: string }>;
  reveal(): Promise<Rv32iSourcesShown>;
  stop(): Promise<boolean>;
  onChanged(cb: (change: Rv32iSourcesChange) => void): () => void;
}

function bridge(): LdsSrcBridge | null {
  if (typeof window === 'undefined') return null;
  const b = (window as unknown as { ldsSrc?: LdsSrcBridge }).ldsSrc;
  return b && typeof b.open === 'function' ? b : null;
}

export const rv32iSourcesSupported = (): boolean => bridge() !== null;

const noBridge: Rv32iSourcesShown = { ok: false, error: 'The external editor needs the desktop app' };

/** Starts a session: empties the working folder, writes the files, opens the editor on it */
export const openRv32iSources = (files: Rv32iSourceFile[], active: string | null): Promise<Rv32iSourcesShown> =>
  bridge()?.open({ files, active }) ?? Promise.resolve(noBridge);

/** The page's edits: writes changed files into the folder and deletes the removed ones */
export const writeRv32iSources = (files: Rv32iSourceFile[], removed: string[]): Promise<{ ok: boolean; error?: string }> =>
  bridge()?.write({ files, removed }) ?? Promise.resolve(noBridge);

/** Opens the editor (or the folder) again */
export const revealRv32iSources = (): Promise<Rv32iSourcesShown> => bridge()?.reveal() ?? Promise.resolve(noBridge);

/** Ends the session: the folder is no longer watched */
export const stopRv32iSources = (): Promise<boolean> => bridge()?.stop() ?? Promise.resolve(false);

/** Listens for changes on disk; returns the function that stops listening */
export const onRv32iSourcesChanged = (cb: (change: Rv32iSourcesChange) => void): (() => void) => bridge()?.onChanged(cb) ?? (() => {});
