// Boots the real RV32 Linux + BusyBox on the OS machine headless (v4 E3): bundles run.ts with rolldown and runs it.
// The images (Image, rootfs.cpio.gz, System.map: E2's scripts/linux output) go in build/linux/ or $LDS_LINUX_DIR;
// without them it prints SKIP.
// usage: npm run test:linux-boot [-- --ram 64] [--image Image-initramfs] [--max 4000] [--quiet] [--log file]
import { spawnSync } from 'node:child_process';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { build } from 'rolldown';

const here = dirname(fileURLToPath(import.meta.url));
const dir = mkdtempSync(join(tmpdir(), 'lds-linux-boot-'));
let status = 0;
try {
  const out = join(dir, 'run.mjs');
  await build({ input: join(here, 'run.ts'), platform: 'node', external: [/^node:/], output: { file: out, format: 'esm' }, logLevel: 'warn' });
  const r = spawnSync(process.execPath, [out, resolve(here, '..', '..'), ...process.argv.slice(2)], { stdio: 'inherit' });
  status = r.status ?? 1;
} finally {
  rmSync(dir, { recursive: true, force: true });
}
process.exitCode = status;
