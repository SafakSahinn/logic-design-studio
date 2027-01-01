const { app, BrowserWindow, Menu, ipcMain, dialog, shell } = require('electron');
const path = require('path');
const { pathToFileURL } = require('url');

const fs = require('fs');
const { createTelnetHub } = require('./telnetServer.cjs');
const { createGdbHub } = require('./gdbServer.cjs');
const { createToolRunner } = require('./toolRunner.cjs');
const { createRv32iCompiler } = require('./rv32iCompiler.cjs');
const { createIslandWasmBuilder } = require('./islandWasm.cjs');
const { createOsSaves } = require('./osSaves.cjs');
const { createRv32iSources, findEditor, launchEditor } = require('./rv32iSources.cjs');
const distHtml = path.join(__dirname, '../dist/index.html');
const isDev = process.env.NODE_ENV === 'development' || (!app.isPackaged && !fs.existsSync(distHtml));

// Keep app data (settings, saved session) in one fixed folder, %APPDATA%\logicdesign-studio. Electron names the
// folder after productName in a packaged build, so renaming the product would otherwise lose the user's data.
// A --user-data-dir switch wins: the GUI tests (tests/gui-perf) run on a fresh profile of their own and must never
// touch the user's saved session.
const userDataDir = app.commandLine.getSwitchValue('user-data-dir');
app.setPath('userData', userDataDir ? path.resolve(userDataDir) : path.join(app.getPath('appData'), 'logicdesign-studio'));

// Performance optimizations for instant startup
app.commandLine.appendSwitch('high-dpi-support', '1');
app.commandLine.appendSwitch('force-device-scale-factor', '1');

let mainWindow = null;

// The window shows only the app itself. Any other URL (a link, a redirect, injected script) would inherit the
// preload bridges, so navigation away and new windows are refused.
const DEV_URL = 'http://localhost:5173';
const appFileUrl = pathToFileURL(distHtml).href;
function isAppUrl(url) {
  if (typeof url !== 'string') return false;
  if (isDev) return url === DEV_URL || url.startsWith(`${DEV_URL}/`);
  return url === appFileUrl || url.startsWith(`${appFileUrl}#`) || url.startsWith(`${appFileUrl}?`);
}

// App-wide settings (not part of any circuit file): userData/lds-settings.json
const settingsFile = () => path.join(app.getPath('userData'), 'lds-settings.json');
function readSettings() {
  try {
    const s = JSON.parse(fs.readFileSync(settingsFile(), 'utf8'));
    return s && typeof s === 'object' ? s : {};
  } catch {
    return {};
  }
}
function writeSettings(patch) {
  const next = { ...readSettings(), ...patch };
  try {
    fs.mkdirSync(path.dirname(settingsFile()), { recursive: true });
    fs.writeFileSync(settingsFile(), JSON.stringify(next, null, 2));
  } catch {
    /* the setting still applies for this run */
  }
}

// Telnet parts (Aşama 5c-2b): TCP servers in this process, bytes to and from the page over IPC
const toPage = (channel, payload) => {
  if (mainWindow && !mainWindow.isDestroyed()) mainWindow.webContents.send(channel, payload);
};
const telnet = createTelnetHub({
  onRx: (port, bytes) => toPage('lds-net:rx', { port, bytes: new Uint8Array(bytes) }),
  onStatus: (status) => toPage('lds-net:status', status),
});
// GDB server of a processor part (v4 C3): the TCP side here, the protocol in the page (src/gdb/stub.ts)
const gdb = createGdbHub({
  onRx: (id, bytes) => toPage('lds-gdb:rx', { id, bytes: new Uint8Array(bytes) }),
  onStatus: (status) => toPage('lds-gdb:status', status),
});
const fromPage = (e) => mainWindow && e.sender === mainWindow.webContents;
ipcMain.on('lds-net:hello', (e) => {
  // a (re)loaded page starts without parts: servers held by the previous page are released
  if (fromPage(e)) {
    telnet.closeAll();
    gdb.closeAll();
    tools.cancelAll();
    compiler.cancelAll();
    sources.stop();
  }
});
ipcMain.on('lds-net:open', (e, msg) => {
  if (fromPage(e) && msg) telnet.open(msg.id, msg.port, msg.telnetMode);
});
ipcMain.on('lds-net:close', (e, id) => {
  if (fromPage(e)) telnet.close(id);
});
ipcMain.on('lds-net:send', (e, msg) => {
  if (fromPage(e) && msg) telnet.send(msg.id, msg.bytes);
});
ipcMain.on('lds-gdb:open', (e, msg) => {
  if (fromPage(e) && msg) gdb.open(msg.id, msg.port);
});
ipcMain.on('lds-gdb:close', (e, id) => {
  if (fromPage(e)) gdb.close(id);
});
ipcMain.on('lds-gdb:send', (e, msg) => {
  if (fromPage(e) && msg) gdb.send(msg.id, msg.bytes);
});
ipcMain.handle('lds-net:get-lan', () => telnet.getLan());
ipcMain.handle('lds-net:set-lan', (e, on) => {
  if (!fromPage(e)) return telnet.getLan();
  const lan = telnet.setLan(on === true);
  gdb.setLan(lan);
  writeSettings({ telnetLan: lan });
  return lan;
});

// Chronogram log file (logging step c): the page picks a file through a save
// dialog (an existing non-empty file: overwrite / append / cancel) and appends text to it. Only files picked in this
// run can be written.
const logFiles = new Set();
ipcMain.handle('lds-log:choose', async (e, suggestedName) => {
  if (!fromPage(e)) return null;
  const r = await dialog.showSaveDialog(mainWindow, {
    title: 'Kayıt dosyası',
    defaultPath: typeof suggestedName === 'string' && suggestedName ? suggestedName : 'log.txt',
    filters: [
      { name: 'Metin dosyası (*.txt)', extensions: ['txt'] },
      { name: 'Tüm dosyalar', extensions: ['*'] },
    ],
  });
  if (r.canceled || !r.filePath) return null;
  const file = r.filePath;
  let stat = null;
  try {
    stat = fs.statSync(file);
  } catch {
    /* a new file */
  }
  if (stat && stat.isDirectory()) return { error: `“${path.basename(file)}” bir klasör.` };
  if (stat && stat.size > 0) {
    const { response } = await dialog.showMessageBox(mainWindow, {
      type: 'question',
      title: 'Dosya zaten var',
      message: `“${path.basename(file)}” dosyası zaten var.`,
      buttons: ['Üzerine yaz', 'Sona ekle', 'İptal'],
      defaultId: 0,
      cancelId: 2,
      noLink: true,
    });
    if (response === 2) return null;
    if (response === 0) {
      try {
        fs.writeFileSync(file, '');
      } catch {
        return { error: `“${path.basename(file)}” dosyasına yazma izniniz yok.` };
      }
    }
  }
  try {
    fs.appendFileSync(file, '');
  } catch {
    return { error: `“${path.basename(file)}” dosyasına yazma izniniz yok.` };
  }
  logFiles.add(file);
  return { path: file };
});
ipcMain.handle('lds-log:append', async (e, file, text) => {
  if (!fromPage(e) || !logFiles.has(file) || typeof text !== 'string') return false;
  try {
    await fs.promises.appendFile(file, text, 'utf8');
    return true;
  } catch {
    return false;
  }
});

// External EDA tools (Aşama 6.0c): see electron/toolRunner.cjs (allowlist, temp dir, limits) and src/tools/.
// The page names a tool id; this process alone maps it to an executable.
const tools = createToolRunner({
  readSettings,
  onProgress: (runId, progress) => toPage('lds-tool:progress', { runId, progress }),
  confirmRun: confirmToolRun,
});

// Texts of the main-process confirmation; the page's language setting only picks between them.
const CONFIRM_TEXT = {
  flashWrite: {
    en: {
      title: 'Write to FPGA flash',
      message: 'Write the bitstream to the board’s flash memory?',
      detail: (file, kb) =>
        `${file} (${kb} KB) will be written to the board’s configuration flash for good and replace what is there. The board will start with this design every time it powers up.`,
      buttons: ['Write to flash', 'Cancel'],
    },
    tr: {
      title: 'FPGA flash belleğine yaz',
      message: 'Bitstream karttaki flash belleğe yazılsın mı?',
      detail: (file, kb) =>
        `${file} (${kb} KB) kartın yapılandırma flash belleğine kalıcı olarak yazılacak ve oradaki içeriğin yerini alacak. Kart her açılışta bu tasarımla başlayacak.`,
      buttons: ['Flash’a yaz', 'İptal'],
    },
  },
  // quartus_pgm writing a .pof into a CPLD (MAX 7000, MAX II / V), iMPACT a .jed (CoolRunner-II, XC9500): the chip
  // keeps it, there is no SRAM load
  cpldWrite: {
    en: {
      title: 'Program the CPLD',
      message: 'Write the design into the board’s CPLD?',
      detail: (file, kb) =>
        `${file} (${kb} KB) will be written into the CPLD’s own memory for good and replace the design that is there. The CPLD keeps it after power-off.`,
      buttons: ['Program', 'Cancel'],
    },
    tr: {
      title: 'CPLD’yi programla',
      message: 'Tasarım karttaki CPLD’ye yazılsın mı?',
      detail: (file, kb) =>
        `${file} (${kb} KB) CPLD’nin kendi belleğine kalıcı olarak yazılacak ve oradaki tasarımın yerini alacak. CPLD bu tasarımı güç kesilince de korur.`,
      buttons: ['Programla', 'İptal'],
    },
  },
};

async function pageLanguage() {
  try {
    const lang = await Promise.race([
      mainWindow.webContents.executeJavaScript("localStorage.getItem('lds.language')"),
      new Promise((resolve) => setTimeout(() => resolve(null), 500)),
    ]);
    if (lang === 'tr' || lang === 'en') return lang;
  } catch {
    /* fall back to the page's own default */
  }
  // The page does not follow the system language either (src/i18n DEFAULT_LANGUAGE)
  return 'en';
}

/**
 * Asks the user before a tool run that changes the board for good (toolRunner confirmRun). A native dialog: the
 * page cannot draw, hide or click it. "Cancel" is the default button.
 */
async function confirmToolRun({ kind, file, bytes, signal }) {
  if (!Object.prototype.hasOwnProperty.call(CONFIRM_TEXT, kind) || !mainWindow || mainWindow.isDestroyed() || signal?.aborted) return false;
  const text = CONFIRM_TEXT[kind][await pageLanguage()];
  if (signal?.aborted) return false;
  const { response } = await dialog.showMessageBox(mainWindow, {
    type: 'warning',
    title: text.title,
    message: text.message,
    detail: text.detail(String(file), Math.max(1, Math.round(Number(bytes) / 1024))),
    buttons: text.buttons,
    defaultId: 1,
    cancelId: 1,
    noLink: true,
    // The run was cancelled (Cancel button, page reload) while the question is open: close it
    signal,
  });
  return response === 0;
}
// Tool requests are accepted only from the app's own top-level page, never from an iframe or a foreign URL.
const fromAppFrame = (e) => fromPage(e) && e.senderFrame === mainWindow.webContents.mainFrame && isAppUrl(e.senderFrame.url);
ipcMain.handle('lds-tool:probe', (e, tool) => (fromAppFrame(e) ? tools.probe(String(tool)) : { available: false, reason: 'not-installed' }));
ipcMain.handle('lds-tool:run', (e, req) => (fromAppFrame(e) ? tools.run(req) : { error: { kind: 'bad-request', message: 'Not from the app page' } }));
ipcMain.handle('lds-tool:cancel', (e, runId) => (fromAppFrame(e) ? tools.cancel(String(runId)) : false));

// The C / C++ compiler of the RV32I template (v2.0 step C-3b): see electron/rv32iCompiler.cjs. Not the generic
// lds-tool:run: the page sends only sources and an optimization level, every clang flag is built here. Packaged, the
// trimmed LLVM and the toolchain folder sit in the app's resources (step C-3d); in development the repo's
// toolchain/rv32i and an installed LLVM are used.
const compiler = createRv32iCompiler({ readSettings, resourcesPath: app.isPackaged ? process.resourcesPath : undefined, packaged: app.isPackaged });
ipcMain.handle('lds-cc:probe', (e) => (fromAppFrame(e) ? compiler.probe() : { available: false, reason: 'no-clang', optimizations: [] }));
ipcMain.handle('lds-cc:compile', (e, req) =>
  fromAppFrame(e) ? compiler.compile(req) : { ok: false, error: { kind: 'bad-request', message: 'Not from the app page' }, log: '', diagnostics: [] },
);
ipcMain.handle('lds-cc:cancel', (e, runId) => (fromAppFrame(e) ? compiler.cancel(String(runId)) : false));

// Doom on the OS machine (Doom step 2; docs/design/os-machine-doom.md): the page reads the bundled doom.elf and
// freedoom1.wad, nothing else (the name is checked against the list, no path crosses). Packaged they sit in the app's
// resources (doom/), in development in build/doom-dist (npm run bundle:doom).
const DOOM_FILES = ['doom.elf', 'freedoom1.wad'];
const doomDir = () => (app.isPackaged ? path.join(process.resourcesPath, 'doom') : path.resolve(__dirname, '..', 'build', 'doom-dist'));
ipcMain.handle('lds-doom:read', async (e, name) => {
  if (!fromAppFrame(e) || !DOOM_FILES.includes(name)) return { ok: false, reason: 'bad-request' };
  try {
    const bytes = await fs.promises.readFile(path.join(doomDir(), name));
    return { ok: true, bytes: new Uint8Array(bytes.buffer, bytes.byteOffset, bytes.length) };
  } catch {
    return { ok: false, reason: 'missing' };
  }
});
ipcMain.handle('lds-doom:available', (e) => fromAppFrame(e) && DOOM_FILES.every((f) => fs.existsSync(path.join(doomDir(), f))));

// The OS machine's save store (electron/osSaves.cjs): a program's saves in <userData>/<store>-saves/; the names are
// checked there, only bytes and names cross.
const osSaves = createOsSaves({ root: () => app.getPath('userData') });
const savesRefused = { ok: false, reason: 'bad-request' };
ipcMain.handle('lds-saves:list', (e, store) => (fromAppFrame(e) ? osSaves.list(store) : savesRefused));
ipcMain.handle('lds-saves:write', (e, store, name, bytes) => (fromAppFrame(e) ? osSaves.write(store, name, bytes) : savesRefused));
ipcMain.handle('lds-saves:remove', (e, store, name) => (fromAppFrame(e) ? osSaves.remove(store, name) : savesRefused));
ipcMain.handle('lds-saves:clear', (e, store) => (fromAppFrame(e) ? osSaves.clear(store) : savesRefused));

// v5 compiled gate islands: an island's generated C built to WebAssembly (electron/islandWasm.cjs). The page sends a
// hex key and the C text only; the same clang as above, ld.lld -flavor wasm, a cache in userData/island-wasm. In
// development the repo's build/llvm/bin is searched first.
const islandWasm = createIslandWasmBuilder({
  cacheDir: path.join(app.getPath('userData'), 'island-wasm'),
  readSettings,
  resourcesPath: app.isPackaged ? process.resourcesPath : undefined,
  searchDirs: app.isPackaged ? [] : [path.resolve(__dirname, '..', 'build', 'llvm', 'bin')],
});
ipcMain.handle('lds-island:build-wasm', (e, req) =>
  fromAppFrame(e) ? islandWasm.build(req) : { ok: false, error: { kind: 'bad-request', message: 'Not from the app page' } },
);

// "Open in external editor" for the RV32I program (v2.0 step C-3c-4): see electron/rv32iSources.cjs. The page sends
// file names and texts only; the working folder is this app's own, and the editor comes from the settings or the
// VS Code install, never from the page.
const sources = createRv32iSources({
  dir: () => path.join(app.getPath('userData'), 'rv32i-src', 'program'),
  onChange: (change) => toPage('lds-src:changed', change),
});
/** Points the editor (or, with none, the file manager) at the working folder */
async function showSources(file) {
  const dir = sources.dir();
  if (!dir) return { ok: false, error: 'No external editor session' };
  const editor = findEditor(readSettings());
  if (editor && (await launchEditor(editor, dir, file))) return { ok: true, dir, opened: 'editor', editor: editor.name };
  const failed = await shell.openPath(dir);
  return failed ? { ok: false, dir, error: failed } : { ok: true, dir, opened: 'folder' };
}
const notFromApp = { ok: false, error: 'Not from the app page' };
ipcMain.handle('lds-src:open', async (e, req) => {
  if (!fromAppFrame(e)) return notFromApp;
  const r = sources.open(req);
  return r.ok ? showSources(r.file) : r;
});
ipcMain.handle('lds-src:reveal', (e) => (fromAppFrame(e) ? showSources(null) : notFromApp));
ipcMain.handle('lds-src:write', (e, req) => (fromAppFrame(e) ? sources.write(req) : notFromApp));
ipcMain.handle('lds-src:stop', (e) => {
  if (fromAppFrame(e)) sources.stop();
  return true;
});

// A link the page asks to open in the system browser (a lesson's book section): https only
ipcMain.handle('lds-shell:open-external', async (e, url) => {
  if (!fromAppFrame(e)) return notFromApp;
  let target;
  try {
    target = new URL(String(url));
  } catch {
    return { ok: false, error: 'Not a URL' };
  }
  if (target.protocol !== 'https:') return { ok: false, error: 'Only https links open outside the app' };
  try {
    await shell.openExternal(target.toString());
    return { ok: true };
  } catch (err) {
    return { ok: false, error: String((err && err.message) || err) };
  }
});

// Vendor FPGA tools (Aşama 6k-1): which installs were found, a version check, and the "where is it" setting. The
// page never sends a path: it asks this process to open its own folder dialog, and only a folder that holds a
// known vendor executable is stored (settings.vendorPaths).
const VENDOR_KINDS = ['vivado', 'quartus', 'quartusLegacy', 'ise'];
ipcMain.handle('lds-tool:vendor-status', (e) => (fromAppFrame(e) ? tools.vendorStatus() : null));
ipcMain.handle('lds-tool:vendor-check', (e, kind) => (fromAppFrame(e) ? tools.vendorCheck(String(kind)) : { ok: false }));
ipcMain.handle('lds-tool:vendor-choose', async (e) => {
  if (!fromAppFrame(e) || !mainWindow || mainWindow.isDestroyed()) return { cancelled: true };
  const en = (await pageLanguage()) === 'en';
  const { canceled, filePaths } = await dialog.showOpenDialog(mainWindow, {
    title: en ? 'Folder of Vivado, Quartus or ISE' : 'Vivado, Quartus veya ISE klasörü',
    properties: ['openDirectory', 'dontAddToRecent'],
  });
  if (canceled || !filePaths || !filePaths[0]) return { cancelled: true };
  const hit = await tools.locateVendorFolder(filePaths[0]);
  if (!hit) return { notFound: true };
  const current = readSettings().vendorPaths;
  writeSettings({ vendorPaths: { ...(current && typeof current === 'object' ? current : {}), [hit.kind]: { exe: hit.exe, version: hit.version } } });
  tools.resetProbes();
  return { kind: hit.kind, exe: hit.exe, version: hit.version };
});
// Whether Vivado's hw_server is running (it holds the JTAG cable openFPGALoader needs). Only a look: no process is stopped.
ipcMain.handle('lds-tool:vendor-hw-server', (e) => (fromAppFrame(e) ? tools.hwServerRunning() : null));
ipcMain.handle('lds-tool:vendor-clear', (e, kind) => {
  if (!fromAppFrame(e) || !VENDOR_KINDS.includes(kind)) return false;
  const current = readSettings().vendorPaths;
  if (!current || typeof current !== 'object' || !Object.prototype.hasOwnProperty.call(current, kind)) return false;
  const next = { ...current };
  delete next[kind];
  writeSettings({ vendorPaths: next });
  tools.resetProbes();
  return true;
});

// Startup splash: a small frameless window in the logo blue (logo, app name, progress bar) shown
// while the main window loads. The main process tells it the load stages.
let splashWindow = null;
function createSplash() {
  splashWindow = new BrowserWindow({
    width: 520,
    height: 250,
    frame: false,
    resizable: false,
    movable: true,
    minimizable: false,
    maximizable: false,
    fullscreenable: false,
    skipTaskbar: false,
    center: true,
    show: false,
    backgroundColor: '#2563eb',
    icon: path.join(__dirname, 'icon.ico'),
    webPreferences: { nodeIntegration: false, contextIsolation: true, sandbox: true, javascript: true },
  });
  splashWindow.webContents.on('will-navigate', (event) => event.preventDefault());
  splashWindow.webContents.setWindowOpenHandler(() => ({ action: 'deny' }));
  splashWindow.once('ready-to-show', () => splashWindow && !splashWindow.isDestroyed() && splashWindow.show());
  splashWindow.on('closed', () => { splashWindow = null; });
  splashWindow.loadFile(path.join(__dirname, 'splash.html'), { query: { v: app.getVersion() } });
}
function splashProgress(p) {
  if (!splashWindow || splashWindow.isDestroyed()) return;
  splashWindow.webContents.executeJavaScript(`window.setProgress && window.setProgress(${Number(p)})`).catch(() => {});
}
function closeSplash() {
  if (!splashWindow || splashWindow.isDestroyed()) return;
  splashProgress(1);
  const w = splashWindow;
  setTimeout(() => { if (!w.isDestroyed()) w.close(); }, 180);
}

function createWindow() {
  mainWindow = new BrowserWindow({
    width: 1440,
    height: 900,
    minWidth: 1024,
    minHeight: 700,
    title: 'Logic Design Studio',
    backgroundColor: '#ffffff',
    // Taskbar and title bar icon (the packaged exe gets the same one from build.win.icon)
    icon: path.join(__dirname, 'icon.ico'),
    show: false, // Prevents white/black flicker before DOM paints
    autoHideMenuBar: true,
    webPreferences: {
      backgroundThrottling: false, // Ensures simulation and clock ticks stay smooth
      nodeIntegration: false,
      contextIsolation: true,
      preload: path.join(__dirname, 'preload.cjs'),
    },
  });

  mainWindow.webContents.on('will-navigate', (event, url) => {
    if (!isAppUrl(url)) event.preventDefault();
  });
  mainWindow.webContents.on('will-redirect', (event, url) => {
    if (!isAppUrl(url)) event.preventDefault();
  });
  mainWindow.webContents.setWindowOpenHandler(() => ({ action: 'deny' }));

  // Remove default menu bar for modern clean CAD ribbon UI
  Menu.setApplicationMenu(null);

  // Show window as soon as content is parsed
  mainWindow.webContents.once('did-start-loading', () => splashProgress(0.3));
  mainWindow.webContents.once('dom-ready', () => splashProgress(0.6));
  mainWindow.webContents.once('did-finish-load', () => splashProgress(0.85));
  // A failed load must not leave the splash up with no window behind it
  mainWindow.webContents.once('did-fail-load', () => { closeSplash(); if (mainWindow) { mainWindow.maximize(); mainWindow.show(); } });
  // Opens maximized (the user's wish, 2026-12-25); un-maximizing returns to the 1440x900 size above
  mainWindow.once('ready-to-show', () => {
    mainWindow.maximize();
    mainWindow.show();
    closeSplash();
  });

  mainWindow.on('closed', () => {
    telnet.closeAll();
    gdb.closeAll();
    tools.cancelAll();
    compiler.cancelAll();
    sources.stop();
    mainWindow = null;
  });

  if (isDev) {
    mainWindow.loadURL(DEV_URL);
  } else {
    mainWindow.loadFile(distHtml);
  }
}

app.whenReady().then(() => {
  telnet.setLan(readSettings().telnetLan === true);
  gdb.setLan(telnet.getLan());
  createSplash();
  createWindow();

  app.on('activate', () => {
    if (BrowserWindow.getAllWindows().length === 0) {
      createWindow();
    }
  });
});

app.on('window-all-closed', () => {
  telnet.closeAll();
  gdb.closeAll();
  tools.cancelAll();
  compiler.cancelAll();
  sources.stop();
  if (process.platform !== 'darwin') {
    app.quit();
  }
});
