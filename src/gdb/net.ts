// The GDB server's network layer: the desktop app's preload exposes `window.ldsGdb` (electron/gdbServer.cjs runs
// one TCP server per processor part in the main process, one client at a time); the web edition has none, and
// hides the control.

export interface LdsGdbStatus {
  /** The part (component id) holding the server */
  id: string;
  port: number;
  /** 127.0.0.1, or 0.0.0.0 when the app-wide network setting is on */
  host: string;
  listening: boolean;
  /** A debugger is connected */
  client: boolean;
  /** Bumped on every new connection (the page starts a new stub) */
  connection: number;
  /** The client's address while connected */
  remote?: string;
  /** Listen error code (EADDRINUSE, EACCES, ...) */
  error?: string;
  /** The server is gone (closed by the page) */
  closed?: boolean;
}

/** Bridge from electron/preload.cjs; its presence means the desktop app */
export interface LdsGdb {
  open(id: string, port: number): void;
  close(id: string): void;
  send(id: string, bytes: Uint8Array): void;
  onRx(cb: (id: string, bytes: Uint8Array) => void): () => void;
  onStatus(cb: (status: LdsGdbStatus) => void): () => void;
}

export function getLdsGdb(): LdsGdb | null {
  if (typeof window === 'undefined') return null;
  const g = (window as unknown as { ldsGdb?: LdsGdb }).ldsGdb;
  return g && typeof g.open === 'function' ? g : null;
}

/** The default port (OpenOCD's GDB port) */
export const GDB_DEFAULT_PORT = 3333;
