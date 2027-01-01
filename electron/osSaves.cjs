// The OS machine's save store on the desktop (docs/design/os-machine-sound.md §5): the files a program keeps through
// the machine's save store device (src/soc/osMachine/saveStore.ts), one folder per program under the app's user data
// folder, <userData>/<store>-saves/ (doom-saves/ for the built-in Doom). The page sends a store name, a file name and
// bytes; both names are checked here as the device checks them (and against Windows' reserved names), so nothing the
// page sends can name a path outside the folder. Limits as the device's: 32 files, 1 MB each.
const fs = require('node:fs');
const path = require('node:path');

const MAX_FILES = 32;
const MAX_BYTES = 1 << 20;
const RESERVED = /^(con|prn|aux|nul|com[0-9]|lpt[0-9])$/i;

/** A store's name: a program's (its ELF file name, or "doom") */
const storeOk = (s) => typeof s === 'string' && /^[A-Za-z0-9][A-Za-z0-9._-]{0,63}$/.test(s) && !RESERVED.test(s.split('.')[0]) && !/\.$/.test(s);
/** A file's name: the same rule as saveNameOk in src/soc/osMachine/saveStore.ts (the device refuses what this would) */
const nameOk = (n) =>
  typeof n === 'string' && /^[\x20-\x7e]{1,63}$/.test(n) && !/[/\\:*?"<>|]/.test(n) && !n.startsWith('.') && !/[. ]$/.test(n) && !RESERVED.test(n.split('.')[0]);

function createOsSaves({ root }) {
  const dirOf = (store) => path.join(root(), `${store}-saves`);
  return {
    /** The store's files: [{ name, bytes }] (none when its folder does not exist) */
    async list(store) {
      if (!storeOk(store)) return { ok: false, reason: 'bad-request' };
      const dir = dirOf(store);
      let names;
      try {
        names = await fs.promises.readdir(dir);
      } catch {
        return { ok: true, files: [] };
      }
      const files = [];
      for (const name of names.filter(nameOk).sort().slice(0, MAX_FILES)) {
        const file = path.join(dir, name);
        const st = await fs.promises.stat(file).catch(() => null);
        if (!st || !st.isFile() || st.size > MAX_BYTES) continue;
        const b = await fs.promises.readFile(file);
        files.push({ name, bytes: new Uint8Array(b.buffer, b.byteOffset, b.length) });
      }
      return { ok: true, files };
    },
    async write(store, name, bytes) {
      if (!storeOk(store) || !nameOk(name) || !(bytes instanceof Uint8Array) || bytes.length > MAX_BYTES) return { ok: false, reason: 'bad-request' };
      const dir = dirOf(store);
      await fs.promises.mkdir(dir, { recursive: true });
      const have = await fs.promises.readdir(dir);
      if (!have.includes(name) && have.filter(nameOk).length >= MAX_FILES) return { ok: false, reason: 'full' };
      // (written beside it, then renamed over it: a crash leaves the old file or the new one, never half of one)
      const tmp = path.join(dir, `.${name}.tmp`);
      await fs.promises.writeFile(tmp, bytes);
      await fs.promises.rename(tmp, path.join(dir, name));
      return { ok: true };
    },
    async remove(store, name) {
      if (!storeOk(store) || !nameOk(name)) return { ok: false, reason: 'bad-request' };
      await fs.promises.rm(path.join(dirOf(store), name), { force: true });
      return { ok: true };
    },
    /** Every file of the store */
    async clear(store) {
      if (!storeOk(store)) return { ok: false, reason: 'bad-request' };
      const dir = dirOf(store);
      const names = await fs.promises.readdir(dir).catch(() => []);
      for (const n of names) if (nameOk(n) || /^\..+\.tmp$/.test(n)) await fs.promises.rm(path.join(dir, n), { force: true });
      return { ok: true };
    },
  };
}

module.exports = { createOsSaves, storeOk, nameOk, MAX_FILES, MAX_BYTES };
