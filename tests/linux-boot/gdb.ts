// GDB against the real Linux on the OS machine (v4 leftovers, track L; docs/gdb.md §4c): Image + rootfs.cpio.gz boot
// to the BusyBox shell under the machine's runner (as in the window, on the instruction timebase), then the OS
// machine's GDB target (src/soc/osMachine/gdbTarget.ts) is driven by a scripted RSP client:
//   - attaching halts the machine; registers (pc in the kernel, S-mode), satp in Sv32 mode
//   - memory at virtual addresses: linux_banner (a kernel address, from System.map) reads "Linux version", the same
//     bytes as the physical RAM under it
//   - a breakpoint on do_sys_openat2 (a kernel symbol), continue, a command typed into the shell hits it; a1 is the
//     file name, a user address: its string is read through the process's page table
//   - the breakpoint removed, continue, the command's output; Ctrl-C halts again; detach lets it run on
//   - lldb (when found: LDS_LLDB, PATH, C:\Program Files\LLVM\bin) with vmlinux over TCP (electron/gdbServer.cjs):
//     attach, a breakpoint by name on do_sys_openat2, continue, the pc and the user file name, detach
// The images come from scripts/linux (build/linux/ or $LDS_LINUX_DIR, vmlinux for lldb); without them: SKIP.
// --verbose prints lldb's session.
import { spawn, spawnSync } from 'node:child_process';
import { existsSync, readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { join, resolve } from 'node:path';
import { OsMachine } from '../../src/soc/osMachine/machine';
import { PROFILE_V } from '../../src/soc/osMachine/profileV';
import { OsRunner, type OsRunnerHost } from '../../src/soc/osMachine/runner';
import { osMachineGdbTarget } from '../../src/soc/osMachine/gdbTarget';
import { GdbStub } from '../../src/gdb/stub';
import { GDB_FIRST_CSR } from '../../src/gdb/target';
import { checksum, framePacket, fromBytes, le32OfHex, toBytes } from '../../src/gdb/packet';
import { PRV_S } from '../../src/soc/rv32im/mmu';
import type { LdsGdb } from '../../src/gdb/net';

const root = resolve(process.argv[2] ?? '.');
const dir = resolve(process.env.LDS_LINUX_DIR ?? join(root, 'build', 'linux'));
const req = createRequire(join(root, 'package.json'));
const MB = 1024 * 1024;
const CSR_SATP = 0x180;
const KERNEL_BASE = 0xc0000000;

let failed = 0;
let passed = 0;
function check(name: string, ok: boolean, detail = ''): void {
  if (ok) passed++;
  else failed++;
  console.log(`${ok ? 'ok  ' : 'FAIL'} ${name}${!ok && detail ? `\n     ${detail.replace(/\n/g, '\n     ')}` : ''}`);
}
const now = () => Number(process.hrtime.bigint()) / 1e6;
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
const hex = (n: number) => '0x' + (n >>> 0).toString(16).padStart(8, '0');

if (!['Image', 'rootfs.cpio.gz', 'System.map'].every((f) => existsSync(join(dir, f)))) {
  console.log(`SKIP: no Linux images in ${dir} (Image, rootfs.cpio.gz and System.map from scripts/linux, or set LDS_LINUX_DIR)`);
  process.exit(0);
}

// ---------------------------------------------------------------- symbols
const symbols = new Map<string, number>();
for (const line of readFileSync(join(dir, 'System.map'), 'utf8').split('\n')) {
  const m = /^([0-9a-f]{8}) \S (\S+)/.exec(line);
  if (m) symbols.set(m[2], parseInt(m[1], 16));
}
const sym = (name: string): number => {
  const a = symbols.get(name);
  if (a === undefined) throw new Error(`no ${name} in System.map`);
  return a;
};

// ---------------------------------------------------------------- the machine under its runner
const host: OsRunnerHost = {
  now,
  schedule(fn, ms) {
    if (ms <= 0) {
      const id = setImmediate(fn);
      return () => clearImmediate(id);
    }
    const id = setTimeout(fn, ms);
    return () => clearTimeout(id);
  },
};
const m = new OsMachine({ profile: PROFILE_V, ramBytes: 32 * MB, timebaseHz: 0, linux: true });
let console_ = '';
m.onOutput = (b) => (console_ += String.fromCharCode(b));
m.setBoot({ initrd: new Uint8Array(readFileSync(join(dir, 'rootfs.cpio.gz'))) });
const loaded = m.loadKernel(new Uint8Array(readFileSync(join(dir, 'Image'))));
if (!loaded.ok) throw new Error(`the kernel does not load: ${JSON.stringify(loaded)}`);
const runner = new OsRunner(m, host, { duty: 1, sliceMs: 50 });
const PROMPT = /[#$] $/;
const typeLine = (s: string) => runner.type([...new TextEncoder().encode(`${s}\r`)]);

async function until(cond: () => boolean, ms: number): Promise<boolean> {
  const end = now() + ms;
  while (!cond()) {
    if (now() > end) return false;
    await sleep(5);
  }
  return true;
}

const t0 = now();
runner.start();
const booted = await until(() => PROMPT.test(console_), 180000);
check(`Linux boots to the shell under the runner (${((now() - t0) / 1000).toFixed(1)} s)`, booted, console_.slice(-300));
if (!booted) process.exit(1);

// ---------------------------------------------------------------- a scripted RSP client
class Client {
  private rx = '';
  last = '';
  constructor(private readonly write: (bytes: Uint8Array) => void) {}
  bytes(b: ArrayLike<number>): void {
    this.rx += fromBytes(b);
  }
  raw(s: string): void {
    this.write(toBytes(s));
  }
  send(data: string): void {
    this.last = data;
    this.raw(framePacket(data));
  }
  async packet(ms = 5000): Promise<string> {
    const end = now() + ms;
    for (;;) {
      while (this.rx.length && (this.rx[0] === '+' || this.rx[0] === '-')) this.rx = this.rx.slice(1);
      const e = this.rx.indexOf('#');
      if (this.rx[0] === '$' && e > 0 && this.rx.length >= e + 3) {
        const data = this.rx.slice(1, e);
        const cs = parseInt(this.rx.slice(e + 1, e + 3), 16);
        this.rx = this.rx.slice(e + 3);
        if (cs !== checksum(data)) throw new Error(`bad checksum: ${data}`);
        this.raw('+');
        return data;
      }
      if (now() > end) throw new Error(`no reply to ${this.last}`);
      await sleep(1);
    }
  }
  async cmd(data: string, ms?: number): Promise<string> {
    this.send(data);
    return this.packet(ms);
  }
}

const reg = (g: string, n: number) => le32OfHex(g.substr(8 * n, 8));
const stopPc = (reply: string) => {
  const r = /20:([0-9a-f]{8});/.exec(reply);
  return r ? le32OfHex(r[1]) : null;
};
const unhex = (h: string) => String.fromCharCode(...(h.match(/../g) ?? []).map((x) => parseInt(x, 16)));
/** A NUL-terminated string at `address` through the stub */
async function cString(client: Client, address: number): Promise<string | null> {
  const r = await client.cmd(`m${(address >>> 0).toString(16)},40`);
  if (r.startsWith('E')) return null;
  const s = unhex(r);
  const z = s.indexOf('\0');
  return z >= 0 ? s.slice(0, z) : s;
}

let stub: GdbStub | null = null;
const ends: string[] = [];
const client = new Client((b) => stub!.receive(b));
stub = new GdbStub(osMachineGdbTarget(runner), { send: (b) => client.bytes(b), onEnd: (how) => ends.push(how) });
check('attaching halts the machine (the runner pauses)', runner.status === 'paused', runner.status);
check('? answers a stop', /^[ST]05/.test(await client.cmd('?')));
const g = await client.cmd('g');
const pc = reg(g, 32);
check(`registers: the pc ${hex(pc)} is a kernel address, the hart in S-mode`, pc >= KERNEL_BASE && m.core.privilege === PRV_S, `${hex(pc)} priv ${m.core.privilege}`);
const satp = le32OfHex(await client.cmd(`p${(GDB_FIRST_CSR + CSR_SATP).toString(16)}`));
check(`satp ${hex(satp)} is in Sv32 mode`, satp >>> 31 === 1);

// a kernel virtual address, and the physical RAM under it (the kernel's linear map: 0xC000_0000 = the load address)
const banner = sym('linux_banner');
const text = await cString(client, banner);
check(`memory at the kernel address linux_banner ${hex(banner)}: "${text?.slice(0, 30)}"`, !!text?.startsWith('Linux version 6.'), String(text));
const phys = banner - KERNEL_BASE + m.ram.base;
check('the same bytes as the physical RAM under it', text !== null && String.fromCharCode(...m.ram.u8.subarray(phys - m.ram.base, phys - m.ram.base + text.length)) === text);
check('an unmapped kernel address (0xE000_0000, past the linear map) is an error', (await client.cmd('me0000000,4')).startsWith('E'));

// a breakpoint on a kernel function, hit by a command in the shell; the user pointer argument through the process's
// page table
const open = sym('do_sys_openat2');
check('Z0 on do_sys_openat2', (await client.cmd(`Z0,${open.toString(16)},4`)) === 'OK');
typeLine('cat /proc/version');
let hit: string | null = null;
let name: string | null = null;
let a1 = 0;
for (let i = 0; i < 20 && name !== '/proc/version'; i++) {
  hit = await client.cmd('c', 30000);
  if (stopPc(hit) !== open) break;
  a1 = reg(await client.cmd('g'), 11);
  name = await cString(client, a1);
}
check(`continue stops at the breakpoint do_sys_openat2 ${hex(open)} (swbreak)`, hit !== null && stopPc(hit) === open && hit.includes('swbreak'), String(hit));
check(`a1 = ${hex(a1)} is a user address whose string is the opened file "${name}"`, a1 < KERNEL_BASE && name === '/proc/version', `${hex(a1)} ${name}`);
check('z0 removes it', (await client.cmd(`z0,${open.toString(16)},4`)) === 'OK');
const outFrom = console_.length;
client.send('c');
const answered = await until(() => /Linux version 6\./.test(console_.slice(outFrom)) && PROMPT.test(console_), 30000);
check('continue: the command answers (Linux version ...) and the shell prompts again', answered, console_.slice(outFrom).slice(-200));
client.raw('\x03');
const intr = await client.packet(5000);
check('Ctrl-C halts the running kernel (SIGINT)', /^T02/.test(intr) && runner.status === 'paused', `${intr} ${runner.status}`);
check('detach', (await client.cmd('D')) === 'OK' && ends.includes('detach'));
stub.close();
stub = null;
runner.start();
const runsOn = console_.length;
typeLine('echo detached $((6*7))');
check('after the detach the machine runs on', await until(() => /detached 42/.test(console_.slice(runsOn)), 20000));

// ---------------------------------------------------------------- lldb with vmlinux over TCP
function findLldb(): string | null {
  const exe = process.platform === 'win32' ? 'lldb.exe' : 'lldb';
  const cands = [process.env.LDS_LLDB, join(root, 'build', 'llvm', 'bin', exe), 'C:\\Program Files\\LLVM\\bin\\lldb.exe'].filter((x): x is string => !!x);
  for (const c of cands) if (existsSync(c)) return c;
  return spawnSync(exe, ['--version'], { encoding: 'utf8' }).status === 0 ? exe : null;
}
const lldb = findLldb();
const vmlinux = join(dir, 'vmlinux');
if (!lldb || !existsSync(vmlinux)) console.log(`SKIP lldb: ${!lldb ? 'no lldb found (set LDS_LLDB)' : `no vmlinux in ${dir}`}`);
else {
  const { createGdbHub } = req('./electron/gdbServer.cjs') as { createGdbHub: (hooks: { onRx(id: string, b: Uint8Array): void; onStatus(s: { client: boolean }): void }) => LdsGdb & { closeAll(): void; _entries: Map<string, { listening: boolean }> } };
  let lstub: GdbStub | null = null;
  const hub = createGdbHub({
    onRx: (_id, b) => lstub?.receive(b),
    onStatus: (s) => {
      if (s.client && !lstub) lstub = new GdbStub(osMachineGdbTarget(runner), { send: (b) => hub.send('lldb', b) });
    },
  });
  let port = 0;
  for (const p of [43350, 43351, 43352, 43353]) {
    hub.open('lldb', p);
    await sleep(100);
    if (hub._entries.get('lldb')?.listening) {
      port = p;
      break;
    }
    hub.close('lldb');
  }
  // the command waits in the console while the machine is paused: lldb's continue runs it into the breakpoint
  await until(() => PROMPT.test(console_), 10000);
  runner.pause();
  typeLine('cat /proc/version');
  const args = [
    vmlinux,
    '-b',
    '-o', `gdb-remote 127.0.0.1:${port}`,
    '-o', 'register read pc',
    '-o', 'breakpoint set --name do_sys_openat2',
    '-o', 'continue',
    '-o', 'register read pc a1',
    '-o', 'memory read --format c --count 13 $a1',
    '-o', `memory read --format c --count 13 0x${banner.toString(16)}`,
    '-o', 'breakpoint delete --force',
    '-o', 'detach',
  ];
  const started = now();
  const out = await new Promise<string>((res) => {
    const p = spawn(lldb, args, { stdio: ['ignore', 'pipe', 'pipe'] });
    let t = '';
    p.stdout.on('data', (d) => (t += d));
    p.stderr.on('data', (d) => (t += d));
    const timer = setTimeout(() => p.kill(), 120000);
    p.on('close', () => {
      clearTimeout(timer);
      res(t);
    });
  });
  if (process.argv.includes('--verbose')) console.log(out);
  const pcs = [...out.matchAll(/pc = 0x([0-9a-f]+)/g)].map((x) => parseInt(x[1], 16));
  check(`lldb (${((now() - started) / 1000).toFixed(1)} s): attach, the pc in the kernel`, pcs.length >= 1 && pcs[0] >= KERNEL_BASE, out);
  check('lldb: a breakpoint by name on do_sys_openat2 from vmlinux, continue stops there', pcs.length >= 2 && pcs[1] === open, `pcs ${pcs.map(hex).join(' ')}\n${out}`);
  const user = /\n0x([0-9a-f]+): \/proc\/version/.exec(out);
  check('lldb: memory at a1, a user address: /proc/version', !!user && parseInt(user[1], 16) < KERNEL_BASE, out);
  check('lldb: memory at linux_banner, a kernel address: Linux version', new RegExp(`\\n0x${banner.toString(16)}: Linux version`).test(out), out);
  hub.closeAll();
  lstub = null;
  if (runner.status === 'paused') runner.start();
}
runner.dispose();
console.log(failed ? `linux gdb: ${failed} failed, ${passed} passed` : `linux gdb: all ${passed} passed`);
process.exit(failed ? 1 : 0);
