// GDB server TCP endpoints (v4 phase C, track C3): one server per processor part (holder id), the protocol itself
// runs in the page (src/gdb/stub.ts), where the machine is; this only moves bytes.
// - one client at a time: gdb talks to one stub; a second connection while one is open is closed at once
// - every connection gets a new number in the status, so the page starts a fresh stub for it
// - bound to 127.0.0.1 unless the app-wide network setting (the Telnet one) asks for 0.0.0.0
// Plain Node (no Electron), so it can be tested on its own (tests/gdb/tcp.mjs).
'use strict';

const net = require('net');

const MAX_UNSENT = 1 << 20; // bytes queued for a client that does not read; further sends are dropped
const MAX_SEND = 1 << 16; // longest single send from the page

function validPort(port) {
  return Number.isInteger(port) && port >= 1 && port <= 65535;
}

/**
 * @param {{ onRx: (id: string, bytes: Buffer) => void, onStatus: (status: object) => void }} hooks
 */
function createGdbHub(hooks) {
  let lan = false;
  /** id -> { port, server, host, listening, error, client, connection, remote } */
  const entries = new Map();

  const host = () => (lan ? '0.0.0.0' : '127.0.0.1');

  function status(id, e, extra) {
    hooks.onStatus({
      id,
      port: e.port,
      host: e.host,
      listening: e.listening,
      client: e.client !== null,
      connection: e.connection,
      ...(e.client && e.remote ? { remote: e.remote } : {}),
      ...(e.error ? { error: e.error } : {}),
      ...extra,
    });
  }

  function accept(id, e, socket) {
    if (e.client) {
      socket.destroy();
      return;
    }
    e.client = socket;
    e.connection++;
    e.remote = `${socket.remoteAddress}:${socket.remotePort}`;
    socket.setNoDelay(true);
    socket.on('error', () => {}); // a reset connection just ends
    socket.on('data', (chunk) => {
      if (entries.get(id) === e && e.client === socket) hooks.onRx(id, chunk);
    });
    socket.on('close', () => {
      if (e.client !== socket) return;
      e.client = null;
      e.remote = undefined;
      if (entries.get(id) === e) status(id, e);
    });
    status(id, e);
  }

  function listen(id, e) {
    e.host = host();
    e.listening = false;
    e.error = undefined;
    const server = net.createServer((socket) => accept(id, e, socket));
    e.server = server;
    server.on('error', (err) => {
      if (e.server !== server) return;
      e.listening = false;
      e.error = (err && err.code) || String(err);
      status(id, e);
    });
    server.listen({ port: e.port, host: e.host, exclusive: true }, () => {
      if (e.server !== server) return;
      e.listening = true;
      status(id, e);
    });
  }

  function shutdown(e) {
    if (e.client) e.client.destroy();
    e.client = null;
    e.remote = undefined;
    const server = e.server;
    e.server = null;
    if (server) server.close();
  }

  function close(id) {
    const e = entries.get(id);
    if (!e) return;
    entries.delete(id);
    shutdown(e);
    e.listening = false;
    status(id, e, { closed: true });
  }

  function open(id, port) {
    if (typeof id !== 'string' || id.length === 0 || id.length > 200 || !validPort(port)) return;
    const had = entries.get(id);
    if (had && had.port === port) {
      status(id, had);
      return;
    }
    if (had) close(id);
    const e = { port, server: null, host: host(), listening: false, error: undefined, client: null, connection: 0, remote: undefined };
    entries.set(id, e);
    listen(id, e);
  }

  function send(id, bytes) {
    const e = entries.get(id);
    if (!e || !e.client || !bytes || typeof bytes.length !== 'number' || bytes.length === 0) return;
    if (e.client.writableLength > MAX_UNSENT) return;
    const n = Math.min(bytes.length, MAX_SEND);
    const out = Buffer.alloc(n);
    for (let i = 0; i < n; i++) out[i] = Number(bytes[i]) & 0xff;
    e.client.write(out);
  }

  /** app-wide network setting: every open server listens again on the new address (clients are dropped) */
  function setLan(on) {
    const next = on === true;
    if (next === lan) return lan;
    lan = next;
    for (const [id, e] of entries) {
      shutdown(e);
      listen(id, e);
      status(id, e);
    }
    return lan;
  }

  function closeAll() {
    for (const id of [...entries.keys()]) close(id);
  }

  return { open, close, send, setLan, getLan: () => lan, closeAll, _entries: entries };
}

module.exports = { createGdbHub, validPort };
