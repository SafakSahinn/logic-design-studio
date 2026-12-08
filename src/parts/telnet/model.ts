// Telnet model (Logisim-evolution Telnet, Aşama 5c-2b): TelnetServer.ByteBuffer (bytes received from the client)
// and the bytes sent to it. Moved out of circuitEngine in Aşama 7e-10d; the canvas's network layer and terminal
// window use these helpers. Its settings, pins and layout are shared with the keyboard and the terminal
// (src/parts/shared/io5c.ts).
import type { CircuitComponentInstance } from '../../types/circuit';
import { getIo5cConfig } from '../shared/io5c';

/** Sent Telnet bytes kept in the state for the terminal / network side to pick up (older ones are dropped) */
export const TELNET_TX_KEEP = 4096;

/**
 * Bytes from the Telnet client (TelnetServer.dataReceived, after telnet escapes are removed): kept while the
 * server's buffer has room. The server is shared by the parts on one port, so the caller gives the bytes to one of
 * them (the next simulation step copies its buffer to the others); giving them to each would add them once per part.
 */
export function telnetReceive(comp: CircuitComponentInstance, bytes: number[]): CircuitComponentInstance {
  const cap = comp.state.telnetSrvBuf ?? getIo5cConfig(comp).telnetBufLen;
  let rx = comp.state.telnetRx ?? '';
  for (const b of bytes) if (rx.length < cap) rx += String.fromCharCode(b & 0xff);
  return { ...comp, state: { ...comp.state, telnetRx: rx, telnetDirty: true } };
}

/** Bytes the circuit sent with index from `from` on (telnetTxCount counts every byte; the state keeps the last TELNET_TX_KEEP) */
export function telnetSent(comp: CircuitComponentInstance, from: number): { bytes: number[]; count: number } {
  const tx = comp.state.telnetTx ?? '';
  const count = comp.state.telnetTxCount ?? 0;
  const first = count - tx.length;
  const start = Math.max(from, first) - first;
  return { bytes: Array.from(tx.slice(start), (c) => c.charCodeAt(0)), count };
}

/**
 * Bytes the circuit sent since the last call, once per server: the Telnet parts on one port share one server
 * (state.telnetSrv names it) and so one sent log, every part's copy the same, so the mark is kept per server and
 * only the first of its parts passes the new bytes on. `seen` is the caller's memory between calls ('p:<part id>'
 * and 's:<server>' marks). A server met for the first time starts at its own start count, unless its part is met
 * for the first time too (a loaded file, a part placed by undo): then what it sent before is history and nothing
 * is passed on.
 */
export function telnetOutgoing(
  components: readonly CircuitComponentInstance[],
  seen: Map<string, number>
): Array<{ id: string; port: number; bytes: number[] }> {
  const out: Array<{ id: string; port: number; bytes: number[] }> = [];
  for (const c of components) {
    if (c.type !== 'telnet') continue;
    const srv = c.state.telnetSrv;
    const newPart = !seen.has(`p:${c.id}`);
    seen.set(`p:${c.id}`, 1);
    if (!srv) continue;
    // the server's other parts find their mark already at the shared count
    const count = c.state.telnetTxCount ?? 0;
    const key = `s:${srv}`;
    const start = Number(srv.slice(srv.lastIndexOf('|') + 1)) || 0;
    const from = seen.get(key) ?? (newPart ? count : start);
    seen.set(key, count);
    if (count <= from) continue;
    const { bytes } = telnetSent(c, from);
    if (bytes.length) out.push({ id: c.id, port: getIo5cConfig(c).telnetPort, bytes });
  }
  return out;
}
