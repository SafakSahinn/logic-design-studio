const { contextBridge, ipcRenderer } = require('electron');

contextBridge.exposeInMainWorld('electronAPI', {
  isDesktop: true,
  platform: process.platform,
});

// Telnet parts (Aşama 5c-2b): see src/utils/telnetNet.ts (LdsNet) and electron/telnetServer.cjs
ipcRenderer.send('lds-net:hello');
const listen = (channel, wrap) => (cb) => {
  if (typeof cb !== 'function') return () => {};
  const handler = (_e, payload) => wrap(cb, payload);
  ipcRenderer.on(channel, handler);
  return () => ipcRenderer.removeListener(channel, handler);
};
contextBridge.exposeInMainWorld('ldsNet', {
  open: (id, port, telnetMode) => ipcRenderer.send('lds-net:open', { id: String(id), port: Number(port), telnetMode: telnetMode === true }),
  close: (id) => ipcRenderer.send('lds-net:close', String(id)),
  send: (id, bytes) => ipcRenderer.send('lds-net:send', { id: String(id), bytes: Array.from(bytes, (b) => Number(b) & 0xff) }),
  onRx: listen('lds-net:rx', (cb, p) => cb(p.port, Array.from(p.bytes))),
  onStatus: listen('lds-net:status', (cb, p) => cb(p)),
  getLan: () => ipcRenderer.invoke('lds-net:get-lan'),
  setLan: (on) => ipcRenderer.invoke('lds-net:set-lan', on === true),
});

// GDB server of a processor part (v4 C3): see src/gdb/net.ts (LdsGdb) and electron/gdbServer.cjs
const byteCopy = (bytes) => Uint8Array.from(bytes ?? [], (b) => Number(b) & 0xff);
contextBridge.exposeInMainWorld('ldsGdb', {
  open: (id, port) => ipcRenderer.send('lds-gdb:open', { id: String(id), port: Number(port) }),
  close: (id) => ipcRenderer.send('lds-gdb:close', String(id)),
  send: (id, bytes) => ipcRenderer.send('lds-gdb:send', { id: String(id), bytes: byteCopy(bytes) }),
  onRx: listen('lds-gdb:rx', (cb, p) => cb(String(p.id), byteCopy(p.bytes))),
  onStatus: listen('lds-gdb:status', (cb, p) => cb(p)),
});

// Chronogram log file (logging step c): see src/components/useChronoLogFile.ts and electron/main.cjs
contextBridge.exposeInMainWorld('ldsLog', {
  choose: (suggestedName) => ipcRenderer.invoke('lds-log:choose', String(suggestedName ?? '')),
  append: (file, text) => ipcRenderer.invoke('lds-log:append', String(file), String(text)),
});

// External EDA tools (Aşama 6.0c): see src/tools/nativeBackend.ts and electron/toolRunner.cjs.
// Only plain data crosses: strings, string arrays, and file maps of string or Uint8Array.
const plainFiles = (files) => {
  const out = {};
  if (files && typeof files === 'object') {
    for (const [name, data] of Object.entries(files)) {
      out[String(name)] = data instanceof Uint8Array ? new Uint8Array(data) : String(data);
    }
  }
  return out;
};
contextBridge.exposeInMainWorld('ldsTool', {
  probe: (tool) => ipcRenderer.invoke('lds-tool:probe', String(tool)),
  run: (req) =>
    ipcRenderer.invoke('lds-tool:run', {
      runId: String(req && req.runId),
      tool: String(req && req.tool),
      args: Array.isArray(req && req.args) ? req.args.map(String) : [],
      files: plainFiles(req && req.files),
      outputs: Array.isArray(req && req.outputs) ? req.outputs.map(String) : [],
      timeoutMs: Number(req && req.timeoutMs) || 0,
    }),
  cancel: (runId) => ipcRenderer.invoke('lds-tool:cancel', String(runId)),
  // Vendor FPGA tools (Aşama 6k-1): no path crosses from the page; "choose" opens the main process's folder dialog
  vendorStatus: () => ipcRenderer.invoke('lds-tool:vendor-status'),
  vendorCheck: (kind) => ipcRenderer.invoke('lds-tool:vendor-check', String(kind)),
  vendorChoose: () => ipcRenderer.invoke('lds-tool:vendor-choose'),
  vendorClear: (kind) => ipcRenderer.invoke('lds-tool:vendor-clear', String(kind)),
  vendorHwServer: () => ipcRenderer.invoke('lds-tool:vendor-hw-server'),
  onProgress: listen('lds-tool:progress', (cb, p) => cb(p.runId, p.progress)),
});

// The RV32I C / C++ compiler (v2.0 step C-3b): see src/tools/rv32iCompile.ts and electron/rv32iCompiler.cjs.
// Only source files, an optimization level, a target name and a time limit cross; the main process builds the clang
// command line.
contextBridge.exposeInMainWorld('ldsCc', {
  probe: () => ipcRenderer.invoke('lds-cc:probe'),
  compile: (req) =>
    ipcRenderer.invoke('lds-cc:compile', {
      runId: String(req && req.runId),
      files: plainFiles(req && req.files),
      optimization: req && req.optimization !== undefined ? String(req.optimization) : undefined,
      target: req && req.target !== undefined ? String(req.target) : undefined,
      timeoutMs: Number(req && req.timeoutMs) || 0,
    }),
  cancel: (runId) => ipcRenderer.invoke('lds-cc:cancel', String(runId)),
});

// v5 compiled gate islands: an island's C built to WebAssembly (src/simWorker/islandWasm.ts ->
// electron/islandWasm.cjs). Only a key and the C text cross; every flag is the main process's.
contextBridge.exposeInMainWorld('ldsIsland', {
  buildWasm: (req) => ipcRenderer.invoke('lds-island:build-wasm', { key: String(req && req.key), source: String(req && req.source) }),
});

// "Open in external editor" for the RV32I program (v2.0 step C-3c-4): see src/tools/rv32iSources.ts and
// electron/rv32iSources.cjs. Only file names and texts cross; the main process owns the working folder.
const textFiles = (files) =>
  Array.isArray(files) ? files.map((f) => ({ name: String(f && f.name), text: String(f && f.text) })) : [];
contextBridge.exposeInMainWorld('ldsSrc', {
  open: (req) => ipcRenderer.invoke('lds-src:open', { files: textFiles(req && req.files), active: req && typeof req.active === 'string' ? req.active : null }),
  write: (req) =>
    ipcRenderer.invoke('lds-src:write', {
      files: textFiles(req && req.files),
      removed: Array.isArray(req && req.removed) ? req.removed.map(String) : [],
    }),
  reveal: () => ipcRenderer.invoke('lds-src:reveal'),
  stop: () => ipcRenderer.invoke('lds-src:stop'),
  onChanged: listen('lds-src:changed', (cb, p) => cb(p)),
});

// Doom on the OS machine (Doom step 2): see src/parts/osMachine/builtIn.ts and electron/main.cjs. Only a file name
// from the main process's list crosses; the bytes come back.
contextBridge.exposeInMainWorld('ldsDoom', {
  read: (name) => ipcRenderer.invoke('lds-doom:read', String(name)),
  available: () => ipcRenderer.invoke('lds-doom:available'),
});

// The OS machine's save store (src/parts/osMachine/saves.ts, electron/osSaves.cjs): a store's name, file names and
// bytes cross; the main process checks the names and keeps the files under the user data folder.
contextBridge.exposeInMainWorld('ldsSaves', {
  list: (store) => ipcRenderer.invoke('lds-saves:list', String(store)),
  write: (store, name, bytes) => ipcRenderer.invoke('lds-saves:write', String(store), String(name), bytes instanceof Uint8Array ? bytes : new Uint8Array(0)),
  remove: (store, name) => ipcRenderer.invoke('lds-saves:remove', String(store), String(name)),
  clear: (store) => ipcRenderer.invoke('lds-saves:clear', String(store)),
});

// Links that leave the app (a lesson's book section): see src/lessons/ui/openLink.ts. Only the URL crosses; the main
// process opens https links in the system browser and refuses anything else.
contextBridge.exposeInMainWorld('ldsShell', {
  openExternal: (url) => ipcRenderer.invoke('lds-shell:open-external', String(url)),
});
