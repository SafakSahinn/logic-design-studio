// "Open in external editor" for the RV32I C / C++ program (v2.0 step C-3c-4).
//
// The sources stay in the project. open() writes them into one working folder that this module owns
// (<userData>/rv32i-src/program), and an editor is pointed at it. fs.watch, after a short pause, rescans the folder and
// reports every source file whose text changed (a save in the editor, a new file) through onChange; the page puts
// them into the project. The page's own edits come back through write(), so an editor that reloads changed files
// shows them; a file this module wrote is not reported back.
//
// Security boundary. The page sends only file names and texts. Every name is a relative path of plain segments with
// a C / C++ source or header extension, and every path is checked to stay inside the working folder. The scan skips
// links, dot entries (.vscode, .git) and anything over the limits; only the files' texts cross back.
//
// Editor lookup (findEditor): settings.toolPaths.editor (an absolute path, set by the app, not by the page), then
// VS Code in its usual install folders or on PATH. With none, main.cjs opens the folder with the system's file
// manager.
//
// No Electron dependency: tests/rv32i-sources loads this file in plain Node.
'use strict';

const { spawn } = require('child_process');
const fs = require('fs');
const path = require('path');
const { isSafeRelativePath } = require('./pathRules.cjs');

const IS_WIN = process.platform === 'win32';

/** Same as RV32I_PROGRAM_LIMITS in src/rv32iProgram/model.ts and BASE_LIMITS in rv32iCompiler.cjs */
const BASE_LIMITS = {
  files: 64,
  fileBytes: 1024 * 1024,
  totalBytes: 4 * 1024 * 1024,
  nameLength: 260,
  /** Folder depth and entries the scan looks at, so a huge tree dropped into the folder cannot stall it */
  depth: 8,
  entries: 4000,
  debounceMs: 300,
};

/** Same as COMPILED_RE + HEADER_RE and SEGMENT_RE in src/rv32iProgram/model.ts */
const SOURCE_RE = /\.(c|cc|cpp|cxx|s|h|hh|hpp|hxx|inc)$/i;
const SEGMENT_RE = /^[A-Za-z0-9_][A-Za-z0-9_.+-]*$/;

/** A program file name the folder may hold: "lib/sum.c" */
function isSourceName(name, limits = BASE_LIMITS) {
  return (
    typeof name === 'string' &&
    name.length <= limits.nameLength &&
    isSafeRelativePath(name) &&
    !name.includes('\\') &&
    name.split('/').every((s) => SEGMENT_RE.test(s)) &&
    SOURCE_RE.test(name)
  );
}

const utf8Bytes = (text) => Buffer.byteLength(text, 'utf8');
const toLf = (text) => text.replace(/\r\n?/g, '\n');

/**
 * createRv32iSources({ dir, onChange, limits? })
 *   dir         the working folder, or a function returning it (main.cjs asks Electron only when it is needed)
 *   onChange    called with { files: [{ name, text }], skipped: [{ name, reason }] } after a change on disk, and with
 *               { stopped: true, message } when the watch fails
 * Returns { open, write, scan, stop, isOpen, dir }.
 */
function createRv32iSources({ dir, onChange, limits }) {
  const LIMITS = { ...BASE_LIMITS, ...(limits && typeof limits === 'object' ? limits : {}) };
  const folder = () => path.resolve(typeof dir === 'function' ? dir() : dir);
  let root = null;
  let watcher = null;
  let timer = null;
  /** name -> text, as this module last wrote or read it */
  let known = new Map();
  /** "name|reason" pairs already reported, so a bad file is named once, not on every scan */
  let reported = new Set();

  const inside = (base, p) => {
    const rel = path.relative(base, p);
    return rel !== '' && !rel.startsWith('..') && !path.isAbsolute(rel);
  };

  /** Checks a request's files: [{ name, text }] -> { files } or { error } */
  function checkFiles(raw, what) {
    if (!Array.isArray(raw)) return { error: `${what}: files must be a list` };
    if (raw.length > LIMITS.files) return { error: `${what}: more than ${LIMITS.files} files` };
    const files = [];
    const seen = new Set();
    let total = 0;
    for (const f of raw) {
      const name = f && typeof f.name === 'string' ? f.name : null;
      const text = f && typeof f.text === 'string' ? f.text : null;
      if (name === null || text === null) return { error: `${what}: a file needs a name and a text` };
      if (!isSourceName(name, LIMITS)) return { error: `${what}: not a usable source name: ${name}` };
      const key = name.toLowerCase();
      if (seen.has(key)) return { error: `${what}: the name is used twice: ${name}` };
      seen.add(key);
      const bytes = utf8Bytes(text);
      if (bytes > LIMITS.fileBytes) return { error: `${what}: ${name} is over ${LIMITS.fileBytes} bytes` };
      total += bytes;
      if (total > LIMITS.totalBytes) return { error: `${what}: the program is over ${LIMITS.totalBytes} bytes` };
      files.push({ name, text });
    }
    return { files };
  }

  function writeOne(base, name, text) {
    const target = path.resolve(base, name);
    if (!inside(base, target)) throw new Error(`Outside the working folder: ${name}`);
    fs.mkdirSync(path.dirname(target), { recursive: true });
    known.set(name, text);
    fs.writeFileSync(target, text, 'utf8');
  }

  function stop() {
    if (timer) clearTimeout(timer);
    timer = null;
    if (watcher) {
      try {
        watcher.close();
      } catch {
        /* already closed */
      }
    }
    watcher = null;
    root = null;
    known = new Map();
    reported = new Set();
  }

  /**
   * Starts a session: empties the working folder, writes the files, watches it. req = { files: [{ name, text }],
   * active } -> { ok: true, dir, file } (file: the active file's path, or null) or { ok: false, error }.
   */
  function open(req) {
    const checked = checkFiles(req && req.files, 'open');
    if (checked.error) return { ok: false, error: checked.error };
    stop();
    const base = folder();
    try {
      fs.rmSync(base, { recursive: true, force: true });
      fs.mkdirSync(base, { recursive: true });
      for (const f of checked.files) writeOne(base, f.name, f.text);
      root = base;
      watcher = fs.watch(base, { recursive: true }, () => schedule());
      watcher.on('error', (err) => {
        stop();
        onChange({ stopped: true, message: err && err.message ? err.message : String(err) });
      });
    } catch (err) {
      stop();
      return { ok: false, error: err && err.message ? err.message : String(err) };
    }
    const active = req && typeof req.active === 'string' ? checked.files.find((f) => f.name === req.active) : null;
    return { ok: true, dir: base, file: active ? path.resolve(base, active.name) : null };
  }

  /**
   * The page's edits: writes the files whose text differs from the folder's and deletes the removed ones (only names
   * this module knows). req = { files, removed } -> { ok, written, removed } or { ok: false, error }.
   */
  function write(req) {
    if (!root) return { ok: false, error: 'No external editor session' };
    const checked = checkFiles(req && req.files, 'write');
    if (checked.error) return { ok: false, error: checked.error };
    let written = 0;
    let gone = 0;
    try {
      for (const f of checked.files) {
        if (known.get(f.name) === f.text) continue;
        writeOne(root, f.name, f.text);
        written++;
      }
      for (const name of Array.isArray(req.removed) ? req.removed : []) {
        if (typeof name !== 'string' || !known.has(name) || !isSourceName(name, LIMITS)) continue;
        const target = path.resolve(root, name);
        if (!inside(root, target)) continue;
        known.delete(name);
        fs.rmSync(target, { force: true });
        gone++;
      }
    } catch (err) {
      return { ok: false, error: err && err.message ? err.message : String(err) };
    }
    return { ok: true, written, removed: gone };
  }

  function schedule() {
    if (!root) return;
    if (timer) clearTimeout(timer);
    timer = setTimeout(() => {
      timer = null;
      scan();
    }, LIMITS.debounceMs);
  }

  /** Rescans the folder; reports changed and new files (deleted ones are not: editors delete while saving) */
  function scan() {
    if (!root) return null;
    const files = [];
    const skipped = [];
    const skip = (name, reason) => {
      const key = `${name}|${reason}`;
      if (!reported.has(key)) skipped.push({ name, reason });
      reported.add(key);
    };
    let entries = 0;
    let retry = false;
    const walk = (abs, rel, depth) => {
      let list;
      try {
        list = fs.readdirSync(abs, { withFileTypes: true });
      } catch {
        return;
      }
      for (const ent of list) {
        if (++entries > LIMITS.entries) return;
        if (ent.name.startsWith('.')) continue;
        const name = rel ? `${rel}/${ent.name}` : ent.name;
        const full = path.join(abs, ent.name);
        if (ent.isSymbolicLink()) continue;
        if (ent.isDirectory()) {
          if (depth < LIMITS.depth) walk(full, name, depth + 1);
          continue;
        }
        if (!ent.isFile() || !SOURCE_RE.test(ent.name)) continue;
        if (!isSourceName(name, LIMITS)) {
          skip(name, 'name');
          continue;
        }
        let text;
        try {
          if (fs.statSync(full).size > LIMITS.fileBytes) {
            skip(name, 'size');
            continue;
          }
          text = toLf(fs.readFileSync(full, 'utf8'));
        } catch {
          // Still being written (or locked by the editor): look again after the next pause
          retry = true;
          continue;
        }
        if (known.get(name) === text) continue;
        known.set(name, text);
        files.push({ name, text });
        reported.delete(`${name}|size`);
      }
    };
    walk(root, '', 0);
    if (retry) schedule();
    if (files.length || skipped.length) onChange({ files, skipped });
    return { files, skipped };
  }

  return { open, write, scan, stop, isOpen: () => root !== null, dir: () => root };
}

/**
 * The editor to start: { exe, name } or null. settings.toolPaths.editor first, then VS Code. env and exists are
 * parameters for the tests.
 */
function findEditor(settings, env = process.env, exists = (p) => fs.existsSync(p)) {
  const fixed = settings && settings.toolPaths && settings.toolPaths.editor;
  if (typeof fixed === 'string' && path.isAbsolute(fixed) && exists(fixed)) return { exe: fixed, name: path.basename(fixed, path.extname(fixed)) };
  const candidates = [];
  if (IS_WIN) {
    if (env.LOCALAPPDATA) candidates.push(path.join(env.LOCALAPPDATA, 'Programs', 'Microsoft VS Code', 'Code.exe'));
    for (const pf of [env.ProgramFiles, env['ProgramFiles(x86)']]) if (pf) candidates.push(path.join(pf, 'Microsoft VS Code', 'Code.exe'));
    // "code" on PATH is <install>\bin\code.cmd; start the Code.exe next to that folder, not the .cmd (no shell)
    for (const d of String(env.PATH || env.Path || '').split(';')) if (d && path.isAbsolute(d)) candidates.push(path.join(d, '..', 'Code.exe'));
  } else {
    if (process.platform === 'darwin') candidates.push('/Applications/Visual Studio Code.app/Contents/Resources/app/bin/code');
    for (const d of String(env.PATH || '').split(':')) if (d && path.isAbsolute(d)) candidates.push(path.join(d, 'code'));
  }
  for (const c of candidates) if (exists(c)) return { exe: path.normalize(c), name: 'VS Code' };
  return null;
}

/** Starts the editor on the folder (and the open file), detached. Resolves to true once it started. */
function launchEditor(editor, dir, file) {
  return new Promise((resolve) => {
    const env = { ...process.env };
    // Inherited from an Electron parent, it would make Code.exe run as plain Node
    delete env.ELECTRON_RUN_AS_NODE;
    let child;
    try {
      child = spawn(editor.exe, file ? [dir, file] : [dir], { detached: true, stdio: 'ignore', windowsHide: false, env });
    } catch {
      resolve(false);
      return;
    }
    child.once('error', () => resolve(false));
    child.once('spawn', () => {
      child.unref();
      resolve(true);
    });
  });
}

module.exports = { createRv32iSources, findEditor, launchEditor, isSourceName, BASE_LIMITS };
