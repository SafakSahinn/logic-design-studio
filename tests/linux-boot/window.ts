// The OS machine window's Linux paths, headless (v4 leftovers, track L): the part's attributes and its run-time
// (src/parts/osMachine/index.ts, runtime.ts) as the window drives them, with the page's runner host (MessageChannel):
//   - a profile-V part switched to the Linux mode (32 MB, the mode's minimum), a kernel Image and rootfs.cpio.gz loaded,
//     then the RAM changed to 64 MB from the window's RAM row: the machine is rebuilt with the kernel and the
//     initramfs, the device tree moves to the top of the 64 MB; Start boots it to the shell on the window's screen,
//     /proc/meminfo shows the 64 MB
//   - the single-file Image-initramfs (no initramfs chosen; a chosen one is cleared first) at 64 MB: Start boots it to
//     the shell, the window's input line (text + CR) gets `uname -a` answered
// The images come from scripts/linux (build/linux/ or $LDS_LINUX_DIR); without them: SKIP.
import './env';
import { existsSync, readFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { createComponentInstance } from '../../src/utils/componentModel';
import { createPart, getPart } from '../../src/parts';
import { machineRuntime, loadKernel, setInitrd, typeInto, type MachineRuntime } from '../../src/parts/osMachine/runtime';
import { machineState } from '../../src/parts/osMachine/model';
import { termText } from '../../src/terminal/screen';
import type { CircuitComponentInstance } from '../../src/types/circuit';

const root = resolve(process.argv[2] ?? '.');
const dir = resolve(process.env.LDS_LINUX_DIR ?? join(root, 'build', 'linux'));
const MB = 1024 * 1024;

let failed = 0;
let passed = 0;
function check(name: string, ok: boolean, detail = ''): void {
  if (ok) passed++;
  else failed++;
  console.log(`${ok ? 'ok  ' : 'FAIL'} ${name}${!ok && detail ? `\n     ${detail.replace(/\n/g, '\n     ')}` : ''}`);
}
/** Real time (the det shim freezes Date.now and performance.now) */
const now = () => Number(process.hrtime.bigint()) / 1e6;
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
async function until(cond: () => boolean, ms: number): Promise<boolean> {
  const end = now() + ms;
  while (!cond()) {
    if (now() > end) return false;
    await sleep(20);
  }
  return true;
}

// ---- the timebase a machine starts at (no images needed): profile T counts instructions as the template does,
// profile V's board timer is 10 MHz real time; a choice of the user's survives a profile or a mode change
{
  const attr = (c: CircuitComponentInstance, key: string, value: unknown) => getPart('osMachine')!.attributes!.find((x) => x.key === key)!.set!(c, value as never)!.comp;
  const t = createPart(createComponentInstance('osMachine' as never, 0, 0, undefined, 'osm_timebase'));
  check('timebase: a new machine (profile T) counts instructions', machineState(t).timebaseHz === 0);
  const v = attr(t, 'profile', 'V');
  check('timebase: profile V takes its board timer, 10 MHz real time', machineState(v).timebaseHz === 10_000_000);
  check('timebase: back to profile T, instructions again', machineState(attr(v, 'profile', 'T')).timebaseHz === 0);
  const chosen = attr(v, 'timebase', 1_000_000);
  check('timebase: a chosen rate survives a profile change', machineState(attr(attr(chosen, 'profile', 'T'), 'profile', 'V')).timebaseHz === 1_000_000);
  const det = attr(v, 'timebase', 0);
  check('timebase: the deterministic choice on profile V stays in the bare mode', machineState(det).timebaseHz === 0);
  check('timebase: the Linux mode leaves the instruction timebase for 10 MHz', machineState(attr(det, 'mode', 'linux')).timebaseHz === 10_000_000);
  check('timebase: the Linux mode keeps a chosen rate', machineState(attr(chosen, 'mode', 'linux')).timebaseHz === 1_000_000);
  const old = { ...v, state: { ...v.state, part: { ...(v.state.part as object), timebaseHz: 0 } } } as CircuitComponentInstance;
  check('timebase: a saved machine keeps its saved timebase', machineState(old).timebaseHz === 0);
  // bootargs: the default from before the timed UART (Linux would take 9600 baud from it) becomes the new one
  const withArgs = (args: string) => ({ ...v, state: { ...v.state, part: { ...(v.state.part as object), bootargs: args } } }) as CircuitComponentInstance;
  check('bootargs: an old default becomes console=ttyS0,115200', machineState(withArgs('console=ttyS0 earlycon=sbi')).bootargs === 'console=ttyS0,115200 earlycon=sbi');
  check('bootargs: a line of the user\'s own is kept', machineState(withArgs('console=ttyS0 quiet')).bootargs === 'console=ttyS0 quiet');
}

if (!['Image', 'Image-initramfs', 'rootfs.cpio.gz'].every((f) => existsSync(join(dir, f)))) {
  console.log(`SKIP: no Linux images in ${dir} (Image, Image-initramfs and rootfs.cpio.gz from scripts/linux, or set LDS_LINUX_DIR)`);
  process.exit(0);
}
const file = (name: string) => new Uint8Array(readFileSync(join(dir, name)));

const def = getPart('osMachine')!;
/** An attribute edit as the window applies it (the 'machine' row takes a JSON command) */
function set(comp: CircuitComponentInstance, key: string, value: unknown): CircuitComponentInstance {
  const a = def.attributes!.find((x) => x.key === key)!;
  const r = a.set!(comp, value as never);
  if (!r) throw new Error(`${key} = ${JSON.stringify(value)}: no change`);
  return r.comp;
}
const screen = (rt: MachineRuntime) => termText(rt.screen, true);
const atPrompt = (rt: MachineRuntime) => /# ?$/.test(screen(rt));
/** The window's input line: the text, then CR */
const enter = (rt: MachineRuntime, text: string) => typeInto(rt, [...new TextEncoder().encode(text), 13]);

let comp = createPart(createComponentInstance('osMachine' as never, 100, 100, undefined, 'osm_linux_window'));
comp = set(comp, 'profile', 'V');
comp = set(comp, 'machine', JSON.stringify({ op: 'mode', mode: 'linux' }));
check('the Linux mode starts at 32 MB', machineState(comp).ramBytes === 32 * MB && machineState(comp).mode === 'linux');
let rt = machineRuntime(comp);
check('the part has a Linux-mode machine', !!rt.machine.sbi && rt.machine.ram.size === 32 * MB);

// ---- Image + rootfs.cpio.gz, then 64 MB from the RAM row
const ir = setInitrd(rt, file('rootfs.cpio.gz'), 'rootfs.cpio.gz');
check(`initramfs: ${ir.message}`, ir.ok);
const k = loadKernel(rt, file('Image'), 'Image');
check(`kernel: ${k.message}`, k.ok && /device tree at 0x81e00000/i.test(k.message));
comp = set(comp, 'machine', JSON.stringify({ op: 'ram', bytes: 64 * MB }));
rt = machineRuntime(comp);
const layout = rt.machine.bootLayout;
check(
  `64 MB: the machine is rebuilt with the kernel and the initramfs, the device tree at ${layout ? '0x' + layout.dtbAddress.toString(16) : '-'}`,
  rt.machine.ram.size === 64 * MB && rt.programName === 'Image' && rt.initrdName === 'rootfs.cpio.gz' && layout?.dtbAddress === 0x83e00000 && !!layout.initrd,
  JSON.stringify({ ram: rt.machine.ram.size, name: rt.programName, initrd: rt.initrdName, dtb: layout?.dtbAddress }),
);
let t0 = now();
rt.runner.start();
let up = await until(() => atPrompt(rt), 240000);
check(`Start: Image + rootfs.cpio.gz at 64 MB boots to the shell on the window's screen (${((now() - t0) / 1000).toFixed(1)} s)`, up, screen(rt).slice(-400));
if (up) {
  const from = screen(rt).length;
  enter(rt, 'grep MemTotal /proc/meminfo');
  await until(() => /MemTotal:\s+\d+ kB[\s\S]*# ?$/.test(screen(rt).slice(from)), 30000);
  const kb = Number(/MemTotal:\s+(\d+) kB/.exec(screen(rt).slice(from))?.[1] ?? 0);
  check(`/proc/meminfo: MemTotal ${kb} kB (64 MB less the kernel's own)`, kb > 56 * 1024 && kb <= 64 * 1024, screen(rt).slice(-300));
}
rt.runner.pause();

// ---- the single-file Image-initramfs at 64 MB
const cleared = setInitrd(rt, null, null);
check(`the initramfs cleared: ${cleared.message}`, cleared.ok && rt.initrdName === null && rt.machine.boot.initrd === null);
const k2 = loadKernel(rt, file('Image-initramfs'), 'Image-initramfs');
check(`Image-initramfs: ${k2.message}`, k2.ok && rt.machine.bootLayout?.initrd === null && rt.machine.bootLayout?.dtbAddress === 0x83e00000);
const mark = screen(rt).length;
t0 = now();
rt.runner.start();
up = await until(() => screen(rt).length > mark && /LDS Linux/.test(screen(rt).slice(mark)) && atPrompt(rt), 240000);
check(`Start: Image-initramfs at 64 MB boots to the shell (${((now() - t0) / 1000).toFixed(1)} s, ${rt.runner.mips.toFixed(1)} MIPS)`, up, screen(rt).slice(-400));
if (up) {
  const from = screen(rt).length;
  enter(rt, 'uname -a');
  const got = await until(() => /Linux lds \S+ #\d+ .* riscv32 GNU\/Linux/.test(screen(rt).slice(from)), 30000);
  check('the input line: uname -a is answered', got, screen(rt).slice(-300));
}
rt.runner.dispose();
console.log(failed ? `linux window: ${failed} failed, ${passed} passed` : `linux window: all ${passed} passed`);
process.exit(failed ? 1 : 0);
