// Boots the real RV32 Linux + BusyBox on the OS machine headless (v4 E3): bundles run.ts with rolldown and runs it,
// then window.ts (the OS machine window's paths: 64 MB, Image-initramfs) and gdb.ts (the GDB stub and lldb against the
// running kernel).
// The images (Image, rootfs.cpio.gz, System.map, vmlinux: E2's scripts/linux output) go in build/linux/ or
// $LDS_LINUX_DIR; without them it prints SKIP.
// usage: npm run test:linux-boot [-- --ram 64] [--image Image-initramfs] [--max 4000] [--quiet] [--log file]
//        [--no-gdb | --gdb-only]
import { spawnSync } from 'node:child_process';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { build } from 'rolldown';

const here = dirname(fileURLToPath(import.meta.url));
const repo = resolve(here, '..', '..');
const args = process.argv.slice(2);
const gdbOnly = args.includes('--gdb-only');
const noGdb = args.includes('--no-gdb');
const dir = mkdtempSync(join(tmpdir(), 'lds-linux-boot-'));
let status = 0;
try {
  for (const [entry, run] of [['run', !gdbOnly], ['window', !gdbOnly], ['gdb', !noGdb]]) {
    if (!run) continue;
    const out = join(dir, `${entry}.mjs`);
    await build({ input: join(here, `${entry}.ts`), platform: 'node', external: [/^node:/], output: { file: out, format: 'esm' }, logLevel: 'warn' });
    const r = spawnSync(process.execPath, [out, repo, ...args.filter((a) => a !== '--gdb-only' && a !== '--no-gdb')], { stdio: 'inherit' });
    if ((r.status ?? 1) !== 0) status = r.status ?? 1;
  }
} finally {
  rmSync(dir, { recursive: true, force: true });
}
process.exitCode = status;
