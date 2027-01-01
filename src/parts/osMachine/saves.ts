// The OS machine's saves on the page (docs/design/os-machine-sound.md §5): the files a program keeps through the
// machine's save store device (src/soc/osMachine/saveStore.ts), kept per program, not per circuit. A store is named by
// the program: "doom" for the built-in Doom, else the loaded ELF's file name. The desktop app keeps them in its user
// data folder (window.ldsSaves, electron/osSaves.cjs: <userData>/<store>-saves/), the web edition in IndexedDB.
//
// The device runs its requests at once, between two instructions, so it works on a map in memory: every machine of a
// program shares that program's map (the store's `files`), loaded once from the backend, and each change the program
// makes goes through to the backend in order, in the background. A machine reset leaves the map as it is.
import { OS_SAVE_MAX_FILES, saveNameOk } from '../../soc/osMachine';

interface SaveBackend {
  list(store: string): Promise<{ name: string; bytes: Uint8Array }[]>;
  write(store: string, name: string, bytes: Uint8Array): Promise<void>;
  remove(store: string, name: string): Promise<void>;
  clear(store: string): Promise<void>;
}

type BridgeResult = { ok: boolean; reason?: string; files?: { name: string; bytes: Uint8Array }[] };
interface LdsSavesBridge {
  list(store: string): Promise<BridgeResult>;
  write(store: string, name: string, bytes: Uint8Array): Promise<BridgeResult>;
  remove(store: string, name: string): Promise<BridgeResult>;
  clear(store: string): Promise<BridgeResult>;
}

const failed = (what: string, r: BridgeResult) => {
  if (!r.ok) throw new Error(`${what}: ${r.reason ?? 'failed'}`);
};

function desktopBackend(b: LdsSavesBridge): SaveBackend {
  return {
    async list(store) {
      const r = await b.list(store);
      failed('list', r);
      return r.files ?? [];
    },
    async write(store, name, bytes) {
      failed('write', await b.write(store, name, bytes));
    },
    async remove(store, name) {
      failed('remove', await b.remove(store, name));
    },
    async clear(store) {
      failed('clear', await b.clear(store));
    },
  };
}

// ---- IndexedDB: one object store, keyed "<store>/<name>"
const DB = 'lds-os-saves';
const OBJECTS = 'files';
let dbOpen: Promise<IDBDatabase> | null = null;
function db(): Promise<IDBDatabase> {
  dbOpen ??= new Promise((ok, fail) => {
    const r = indexedDB.open(DB, 1);
    r.onupgradeneeded = () => r.result.createObjectStore(OBJECTS);
    r.onsuccess = () => ok(r.result);
    r.onerror = () => fail(r.error);
  });
  return dbOpen;
}
function tx<T>(mode: IDBTransactionMode, run: (s: IDBObjectStore) => IDBRequest<T> | void): Promise<T | undefined> {
  return db().then(
    (d) =>
      new Promise((ok, fail) => {
        const t = d.transaction(OBJECTS, mode);
        const req = run(t.objectStore(OBJECTS));
        t.oncomplete = () => ok(req ? req.result : undefined);
        t.onerror = () => fail(t.error);
      }),
  );
}
const range = (store: string) => IDBKeyRange.bound(`${store}/`, `${store}/\uffff`);
const webBackend: SaveBackend = {
  async list(store) {
    const files: { name: string; bytes: Uint8Array }[] = [];
    await tx('readonly', (s) => {
      const c = s.openCursor(range(store));
      c.onsuccess = () => {
        const cur = c.result;
        if (!cur) return;
        files.push({ name: String(cur.key).slice(store.length + 1), bytes: new Uint8Array(cur.value as ArrayBuffer) });
        cur.continue();
      };
    });
    return files;
  },
  async write(store, name, bytes) {
    await tx('readwrite', (s) => s.put(bytes.slice().buffer, `${store}/${name}`));
  },
  async remove(store, name) {
    await tx('readwrite', (s) => s.delete(`${store}/${name}`));
  },
  async clear(store) {
    await tx('readwrite', (s) => s.delete(range(store)));
  },
};

function backend(): SaveBackend | null {
  if (typeof window === 'undefined') return null;
  const bridge = (window as unknown as { ldsSaves?: LdsSavesBridge }).ldsSaves;
  if (bridge) return desktopBackend(bridge);
  return typeof indexedDB !== 'undefined' ? webBackend : null;
}

/** One program's saves: the map the machines' save stores share, and where the backend's copy is */
export interface ProgramSaves {
  store: string;
  files: Map<string, Uint8Array>;
  /** Settles once the backend's files are in the map (at once without a backend) */
  loaded: Promise<void>;
  /** The last error of the backend, null while all went well */
  error: string | null;
  /** Bumped on every change (the window shows the list) */
  version: number;
}

const programs = new Map<string, ProgramSaves>();
const listeners = new Set<() => void>();
/** The backend's changes of each store, in order */
const queues = new Map<string, Promise<void>>();

function changed(p: ProgramSaves): void {
  p.version++;
  for (const l of listeners) l();
}

function queue(p: ProgramSaves, run: (b: SaveBackend) => Promise<void>): void {
  const b = backend();
  if (!b) return;
  const next = (queues.get(p.store) ?? Promise.resolve())
    .then(() => run(b))
    .then(
      () => {
        if (p.error) {
          p.error = null;
          changed(p);
        }
      },
      (e: unknown) => {
        p.error = e instanceof Error ? e.message : String(e);
        changed(p);
      },
    );
  queues.set(p.store, next);
}

/** A program's store name from its ELF file name ("doom" for the built-in Doom); null when it cannot be one */
export function storeNameOf(programName: string | null, builtIn: boolean): string | null {
  if (builtIn) return 'doom';
  if (!programName) return null;
  const s = programName.replace(/[^A-Za-z0-9._-]/g, '_').replace(/^[._-]+/, '').replace(/\.+$/, '').slice(0, 64);
  return s === '' || /^(con|prn|aux|nul|com[0-9]|lpt[0-9])$/i.test(s.split('.')[0]) ? null : s;
}

/** The program's saves, loaded from the backend the first time */
export function programSaves(store: string): ProgramSaves {
  let p = programs.get(store);
  if (p) return p;
  const files = new Map<string, Uint8Array>();
  const entry: ProgramSaves = { store, files, loaded: Promise.resolve(), error: null, version: 0 };
  const b = backend();
  if (b)
    entry.loaded = b.list(store).then(
      (list) => {
        // (a file the program wrote meanwhile is newer than the backend's)
        for (const f of list) if (saveNameOk(f.name) && !files.has(f.name) && files.size < OS_SAVE_MAX_FILES) files.set(f.name, f.bytes);
        changed(entry);
      },
      (e: unknown) => {
        entry.error = e instanceof Error ? e.message : String(e);
        changed(entry);
      },
    );
  programs.set(store, entry);
  return entry;
}

/** The device's onChange for a program: the map already has the change; the backend gets it */
export function persistChange(p: ProgramSaves, name: string, bytes: Uint8Array | null): void {
  changed(p);
  queue(p, (b) => (bytes ? b.write(p.store, name, bytes) : b.remove(p.store, name)));
}

/** Removes every file of the program's saves (the window's Clear) */
export function clearProgramSaves(p: ProgramSaves): void {
  p.files.clear();
  changed(p);
  queue(p, (b) => b.clear(p.store));
}

export function subscribeSaves(cb: () => void): () => void {
  listeners.add(cb);
  return () => listeners.delete(cb);
}

/** Test hook */
export function resetSavesForTests(): void {
  programs.clear();
  queues.clear();
}
