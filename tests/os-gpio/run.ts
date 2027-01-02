// The OS machine's pins (track O; docs/design/os-machine.md §9), headless:
//   1. the SiFive GPIO0 port alone: registers, levels, pull-ups, out_xor, the four kinds of pending bits, the lines
//   2. the machines: the port at 0xF000_2000 and its pins on PLIC sources 32..63, the IRQ inputs on 24..31, in
//      profile T (beside the UART's source 1) and profile V; a reset keeps the inputs' levels
//   3. profile V's device tree: the gpio0 node (sifive,gpio0, one interrupt per pin), in the DTS and in the DTB
//   4. tests/os-machine/programs/gpio.c on profile T and on profile V: outputs, a GPIO edge interrupt, an IRQ input
//   5. the runner: a machine asleep in WFI wakes when a pin changes
//   6. the preset "OS machine: LEDs, switches and a button": its built-in ELF is the sample compiled now
//      (OS_GPIO_ELF_UPDATE=1 rewrites src/presets/osMachine/gpioDemoElf.ts), and on its circuit the program drives the
//      LEDs and the digits, reads the switches (a GPIO interrupt) and counts the button (an IRQ input)
//   7. an OS machine saved before it had pins (main b267a9e): opened, it has them where a new part has them, wires
//      attach and the sample runs on the circuit
//   8. the preset with a clock, run by the simulation worker (a worker thread, modules of its own: no machine there)
//      while the machine runs on the page: the worker does not refuse it, GPIO out reaches the worker's circuit (the
//      LEDs and the digits in its snapshots), the button pressed on the page reaches the machine through a snapshot
//      (IRQ0), and the canvas is not asked to simulate meanwhile
//   9. the samples "OS machine pins with FreeRTOS" (t-m-freertos) and "... with the Mini RTOS" (lds_task.h, t-m) on
//      the preset's circuit: the same light, button and switches as the bare-metal sample
//  10. a machine made (its window opened) or built anew (a new profile) on a circuit that already holds its inputs:
//      it takes the levels the part shows at once (the switches on GPIO 23:16, the button on IRQ0), on the page and
//      during a worker run (where no snapshot would bring them again), without asking the canvas to simulate
//  12. the machines are kept per sheet: the same component id on two sheets (an older file, a lesson's sheet, a cut
//      and paste between sheets) is two machines, each with its program and console; the shown sheet's machines run,
//      the others pause and keep their state; GPIO out for a worker run is the shown sheet's
//  11. the latency of the pins (latency.ts, hand-assembled: no clang needed): with GPIO out wired back to GPIO in, the
//      circuit sees every edge the program makes, and the circuit's answer reaches input_val within 2 loads, in
//      normal and fast mode on the page and through the simulation worker; GPIO out not wired: the run does not wait
//      and a 5 kHz clock on IRQ0 and GPIO in 0 run by the worker reaches the machine edge by edge, latching rise_ip
//      and the PLIC's pending bit
// Parts 4, 6, 8, 9 and the run of part 7 print SKIP without clang; the worker runs of parts 8, 10 and 11 without the
// worker bundle.
import '../fast-diff/det';
import { readFileSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { READ_TRANSACTION, SocBusError, SocTransaction, WORD_ACCESS, WRITE_TRANSACTION, BYTE_ACCESS } from '../../src/soc/bus/transaction';
import { EM_RISCV, readElf } from '../../src/soc/elf/reader';
import { programFromElf, type ProgramImage } from '../../src/soc/program';
import { SifiveGpio, SIFIVE_GPIO_REG as R, LDS_GPIO_BASE, LDS_GPIO_IRQ_BASE, LDS_EXT_IRQ_BASE } from '../../src/soc/sifiveGpio';
import { OsMachine } from '../../src/soc/osMachine/machine';
import { PROFILE_V } from '../../src/soc/osMachine/profileV';
import { OsRunner, type OsRunnerHost } from '../../src/soc/osMachine/runner';
import { linuxTree } from '../../src/soc/osMachine/linuxBoot';
import { buildProfileV, profileVDts, profileVDtb, fdtRead, fdtFind, fdtCells, fdtStrings } from '../../src/soc/profileV';
import { simulateCircuit } from '../../src/utils/circuitEngine';
import { createComponentInstance, updatePinPositions } from '../../src/utils/componentModel';
import { CIRCUIT_PRESETS } from '../../src/presets';
import type { CircuitComponentInstance, CircuitPin, CircuitWire } from '../../src/types/circuit';
import { loadElf, machineRuntime, peekMachine, resetMachineRuntimeForTests, setMachineSheet, syncMachines, type MachineRuntime } from '../../src/parts/osMachine/runtime';
import { withMachineState } from '../../src/parts/osMachine/model';
import { upgradeLegacyCircuit } from '../../src/utils/legacyMemory';
import { projectReviver } from '../../src/utils/projectCodec';
import { Worker } from 'node:worker_threads';
import { applyLists, diffLists, type CircuitLists } from '../../src/simWorker/delta';
import type { FromWorker, ToWorker } from '../../src/simWorker/protocol';
import { onSimulationRequest, partsFromWorker } from '../../src/parts';
import { linkOsPins, osPinOutsNow } from '../../src/parts/osMachine/pinLink';
import { getAllSubcircuits } from '../../src/utils/subcircuitManager';
import { OS_GPIO_C } from '../../src/rv32iProgram/samples/osGpio';
import { rv32iSample } from '../../src/rv32iProgram/samples';
import { OS_GPIO_ELF } from '../../src/presets/osMachine/gpioDemoElf';
import { OS_MACHINE_GPIO_PRESET_ID, OS_GPIO_TIMEBASE_HZ } from '../../src/presets/osMachine/gpioDemo';
import { compile, compilerOf } from '../rv32i-games/harness';
import { gpioLatency } from './latency';

const root = resolve(process.argv[2] ?? '.');
let failed = 0;
let passed = 0;
function check(name: string, ok: boolean, detail = ''): void {
  if (ok) passed++;
  else failed++;
  console.log(`${ok ? 'ok  ' : 'FAIL'} ${name}${!ok && detail ? `\n     ${detail.replace(/\n/g, '\n     ')}` : ''}`);
}
const hex = (n: number) => `0x${(n >>> 0).toString(16)}`;
const text = (bytes: readonly number[]) => String.fromCharCode(...bytes);

// ---------------------------------------------------------------- 1. the port alone

{
  const g = new SifiveGpio('g', () => 'g', 0x1000);
  const irqs: string[] = [];
  let outs = 0;
  g.onIrq = (pin, level) => irqs.push(`${pin}${level ? '+' : '-'}`);
  g.onOutputs = () => outs++;
  g.reset();
  const tx = (type: number, offset: number, data = 0, access: 1 | 2 | 3 = WORD_ACCESS, hidden = false) => {
    const t = new SocTransaction(type, 0x1000 + offset, data, access, 'test');
    t.hidden = hidden;
    g.handle(t);
    return t;
  };
  const rd = (o: number) => tx(READ_TRANSACTION, o).readData >>> 0;
  const wr = (o: number, v: number) => tx(WRITE_TRANSACTION, o, v);
  check('gpio: after reset every register reads 0', [0, 4, 8, 0xc, 0x10, 0x18, 0x1c, 0x24, 0x2c, 0x34, 0x40].every((o) => rd(o) === 0));
  check('gpio: a byte access is a bus error, an offset past the registers reads 0', tx(READ_TRANSACTION, 0, 0, BYTE_ACCESS).error === SocBusError.accessTypeNotSupported && rd(0x100) === 0);
  wr(R.OUTPUT_VAL, 0xa5);
  check('gpio: output_val alone drives nothing (output_en 0)', g.outputs().enable === 0 && g.outputs().value === 0 && outs === 0);
  wr(R.OUTPUT_EN, 0xff);
  check('gpio: output_en drives the pins', g.outputs().enable === 0xff && g.outputs().value === 0xa5 && outs === 1, `${hex(g.outputs().value)} ${hex(g.outputs().enable)} ${outs}`);
  wr(R.OUT_XOR, 0x0f);
  check('gpio: out_xor inverts the driven level, output_val reads as written', g.outputs().value === 0xaa && rd(R.OUTPUT_VAL) === 0xa5);
  wr(R.OUT_XOR, 0);
  check('gpio: input_val is 0 while input_en is 0', rd(R.INPUT_VAL) === 0);
  wr(R.INPUT_EN, 0xffff);
  check('gpio: an output pin reads its own level', (rd(R.INPUT_VAL) & 0xff) === 0xa5);
  g.setInputs(0x1200, 0xff00);
  check('gpio: pins driven from outside read their levels', rd(R.INPUT_VAL) === 0x12a5, hex(rd(R.INPUT_VAL)));
  g.setInputs(0, 0);
  wr(R.PUE, 0x0f00);
  check('gpio: a floating pin reads its pull-up', rd(R.INPUT_VAL) === 0x0fa5, hex(rd(R.INPUT_VAL)));
  wr(R.PUE, 0);
  // the pending bits
  for (const o of [R.RISE_IP, R.FALL_IP, R.HIGH_IP, R.LOW_IP]) wr(o, 0xffffffff);
  const pin = 1 << 9;
  g.setInputs(0, pin);
  wr(R.RISE_IP, pin);
  wr(R.FALL_IP, pin);
  wr(R.LOW_IP, pin);
  check('gpio: a level-low pin is set again at once after its write-1-to-clear', (rd(R.LOW_IP) & pin) !== 0 && (rd(R.RISE_IP) & pin) === 0);
  wr(R.LOW_IP, pin); // (set again: low)
  wr(R.RISE_IE, pin);
  g.setInputs(pin, pin);
  check('gpio: a rising edge sets rise_ip and, with rise_ie, raises the pin\'s line', (rd(R.RISE_IP) & pin) !== 0 && (rd(R.HIGH_IP) & pin) !== 0 && g.irqLines === pin && irqs.join() === '9+', `${hex(rd(R.RISE_IP))} lines ${hex(g.irqLines)} ${irqs}`);
  g.setInputs(0, pin);
  check('gpio: the line stays up until the pending bit is cleared (sticky); fall_ip set', g.irqLines === pin && (rd(R.FALL_IP) & pin) !== 0);
  wr(R.RISE_IP, pin);
  check('gpio: write-1-to-clear rise_ip lowers the line', g.irqLines === 0 && irqs.join() === '9+,9-');
  wr(R.HIGH_IE, pin);
  check('gpio: high_ie with high_ip still set from the edge: the line rises', g.irqLines === pin);
  wr(R.HIGH_IP, pin);
  check('gpio: the pin is low now: high_ip cleared stays clear, the line falls', g.irqLines === 0 && (rd(R.HIGH_IP) & pin) === 0);
  g.setInputs(pin, pin);
  wr(R.HIGH_IP, pin);
  check('gpio: while high, high_ip cannot be cleared (a level interrupt)', g.irqLines === pin && (rd(R.HIGH_IP) & pin) !== 0);
  wr(R.HIGH_IE, 0);
  wr(R.RISE_IE, 0);
  check('gpio: clearing the enables lowers the line', g.irqLines === 0);
  wr(R.INPUT_EN, 0);
  wr(R.RISE_IE, pin);
  wr(R.RISE_IP, pin);
  g.setInputs(0, pin);
  g.setInputs(pin, pin);
  check('gpio: with input_en off no edge is seen', (rd(R.RISE_IP) & pin) === 0 && g.irqLines === 0);
  wr(R.IOF_EN, 0x3);
  wr(R.IOF_SEL, 0x1);
  wr(R.DS, 0xf);
  check('gpio: iof_en, iof_sel and ds read back (no effect)', rd(R.IOF_EN) === 3 && rd(R.IOF_SEL) === 1 && rd(R.DS) === 0xf && g.outputs().value === 0xa5);
  tx(WRITE_TRANSACTION, R.OUTPUT_VAL, 0, WORD_ACCESS, true);
  check('gpio: a hidden (debugger) store changes nothing', rd(R.OUTPUT_VAL) === 0xa5);
  wr(R.INPUT_VAL, 0xffffffff);
  check('gpio: input_val is read only', (rd(R.INPUT_VAL) & 0xff00) === 0);
}

// ---------------------------------------------------------------- 2. the machines

function bus(m: OsMachine) {
  return {
    rd(a: number): number {
      const t = new SocTransaction(READ_TRANSACTION, a >>> 0, 0, WORD_ACCESS, 'test');
      m.transact(t);
      return t.error === SocBusError.none ? t.readData >>> 0 : -1;
    },
    wr(a: number, v: number): void {
      m.transact(new SocTransaction(WRITE_TRANSACTION, a >>> 0, v >>> 0, WORD_ACCESS, 'test'));
    },
  };
}
const PLIC = 0x0c000000;

for (const profile of ['T', 'V'] as const) {
  const m = new OsMachine(profile === 'V' ? { profile: PROFILE_V, ramBytes: 1 << 20 } : {});
  const b = bus(m);
  let changes = 0;
  m.onPinsChange = () => changes++;
  check(`${profile}: the GPIO port answers at 0xF000_2000`, m.gpio !== null && b.rd(LDS_GPIO_BASE + R.OUTPUT_EN) === 0 && m.plic.sourceCount === 63);
  b.wr(LDS_GPIO_BASE + R.OUTPUT_EN, 0xff);
  b.wr(LDS_GPIO_BASE + R.OUTPUT_VAL, 0x3c);
  check(`${profile}: a store to the port's outputs tells the owner`, m.gpio!.outputs().value === 0x3c && changes === 2, `${changes}`);
  // an IRQ input
  b.wr(PLIC + 4 * (LDS_EXT_IRQ_BASE + 3), 1);
  b.wr(PLIC + 0x2000, 1 << (LDS_EXT_IRQ_BASE + 3));
  m.setIrqInputs(1 << 3);
  check(`${profile}: IRQ input 3 is pending on source 27 and raises MEIP when enabled`, m.plic.isPending(LDS_EXT_IRQ_BASE + 3) && m.core.csr.meip && b.rd(PLIC + 0x1000) === (1 << 27) >>> 0, hex(b.rd(PLIC + 0x1000)));
  check(`${profile}: the claim returns source 27`, b.rd(PLIC + 0x200004) === 27 && !m.core.csr.meip);
  b.wr(PLIC + 0x200004, 27);
  check(`${profile}: completed with the line still high: pending again (level-triggered)`, m.plic.isPending(27) && m.core.csr.meip);
  // the RISC-V PLIC specification: a request the gateway forwarded stays pending until a claim, even if the line drops
  m.setIrqInputs(0);
  check(`${profile}: the line low before the claim: still pending, MEIP still high (the spec, not QEMU)`, m.plic.isPending(27) && m.core.csr.meip);
  check(`${profile}: the claim still returns source 27`, b.rd(PLIC + 0x200004) === 27 && !m.plic.isPending(27) && !m.core.csr.meip);
  b.wr(PLIC + 0x200004, 27);
  check(`${profile}: completed with the line low: not pending, MEIP low`, !m.plic.isPending(27) && !m.core.csr.meip);
  // a GPIO pin's interrupt
  b.wr(LDS_GPIO_BASE + R.INPUT_EN, 1 << 20);
  b.wr(LDS_GPIO_BASE + R.RISE_IE, 1 << 20);
  b.wr(PLIC + 4 * (LDS_GPIO_IRQ_BASE + 20), 1);
  b.wr(PLIC + 0x2004, 1 << 20);
  m.setGpioInputs(1 << 20, 1 << 20);
  check(`${profile}: a rising edge on GPIO 20 is source 52 (the second pending word)`, m.plic.isPending(52) && b.rd(PLIC + 0x1004) === 1 << 20 && m.core.csr.meip, hex(b.rd(PLIC + 0x1004)));
  b.wr(LDS_GPIO_BASE + R.RISE_IP, 1 << 20);
  check(`${profile}: clearing rise_ip before the claim lowers the line, source 52 stays pending`, m.gpio!.irqLines === 0 && m.plic.isPending(52) && m.core.csr.meip);
  check(`${profile}: the claim returns source 52`, b.rd(PLIC + 0x200004) === 52 && !m.core.csr.meip);
  b.wr(PLIC + 0x200004, 52);
  check(`${profile}: completed with rise_ip clear: source 52 not pending, MEIP low`, !m.plic.isPending(52) && !m.core.csr.meip);
  if (profile === 'T') {
    // the UART's line (source 1, sampled by the machine) next to an IRQ input
    m.setIrqInputs(1);
    m.type([65]);
    check('T: the UART\'s source 1 and IRQ input 0 (source 24) are pending side by side', m.plic.isPending(1) && m.plic.isPending(24));
    b.rd(0xf0001000);
    m.updateIrqs();
    check('T: the UART read empties it: its line falls, source 1 stays pending until claimed, source 24 stays', m.plic.isPending(1) && m.plic.isPending(24));
    b.wr(PLIC + 4 * 1, 1);
    b.wr(PLIC + 0x2000, 1 << 1);
    check('T: the claim (source 1 enabled alone) returns source 1, source 24 stays', b.rd(PLIC + 0x200004) === 1 && !m.plic.isPending(1) && m.plic.isPending(24));
    b.wr(PLIC + 0x200004, 1);
    check('T: completed with the UART empty: source 1 not pending', !m.plic.isPending(1) && m.plic.isPending(24));
  }
  m.setIrqInputs(1 << 5);
  m.reset();
  check(`${profile}: a reset clears the port and keeps an IRQ input that is still high`, m.gpio!.outputs().enable === 0 && m.plic.isPending(LDS_EXT_IRQ_BASE + 5) && m.irqInputLevels === 1 << 5);
}

// ---------------------------------------------------------------- 3. the device tree

{
  const p = buildProfileV('v');
  const dts = profileVDts(p);
  const want = [
    'gpio0: gpio@f0002000 {',
    'compatible = "sifive,gpio0";',
    'reg = <0xf0002000 0x1000>;',
    'interrupt-parent = <&plic>;',
    `interrupts = <${Array.from({ length: 32 }, (_, n) => `0x${(32 + n).toString(16)}`).join(' ')}>;`,
    'gpio-controller;',
    '#gpio-cells = <2>;',
    'interrupt-controller;',
    '#interrupt-cells = <2>;',
    'ngpios = <0x20>;',
    'riscv,ndev = <0x3f>;',
  ];
  const missing = want.filter((w) => !dts.includes(w));
  check('DT: profile V\'s DTS has the gpio0 node', missing.length === 0, `missing ${missing.join(' | ')}\n${dts}`);
  const dtb = fdtRead(profileVDtb(p)).root;
  const node = fdtFind(dtb, '/soc/gpio@f0002000');
  const prop = (name: string) => node?.props.find((q) => q.name === name)?.value ?? new Uint8Array(0);
  const irqs = fdtCells(prop('interrupts'));
  check('DT: the DTB has /soc/gpio@f0002000, sifive,gpio0, 32 interrupts from 32', !!node && fdtStrings(prop('compatible'))[0] === 'sifive,gpio0' && irqs.length === 32 && irqs[0] === 32 && irqs[31] === 63, `${irqs}`);
  const lt = linuxTree({ ramBytes: 32 << 20, timebaseHz: 10_000_000, bootargs: 'console=ttyS0', initrd: null });
  const soc = lt.children.find((c) => c.name === 'soc');
  check('DT: the Linux mode\'s tree has the gpio node too', !!soc?.children.some((c) => c.name === 'gpio@f0002000'));
}

// ---------------------------------------------------------------- 4 - 6. with clang

class FakeHost implements OsRunnerHost {
  private t = 0;
  private queue: { at: number; fn: () => void; dead: boolean }[] = [];
  runner: OsRunner | null = null;
  constructor(readonly mips: number) {}
  now = (): number => this.t + (this.runner?.executed ?? 0) / (this.mips * 1000);
  schedule = (fn: () => void, ms: number): (() => void) => {
    const e = { at: this.now() + ms, fn, dead: false };
    this.queue.push(e);
    return () => {
      e.dead = true;
    };
  };
  drain(until: () => boolean, steps = 100000): boolean {
    for (let i = 0; i < steps; i++) {
      if (until()) return true;
      this.queue = this.queue.filter((e) => !e.dead);
      if (this.queue.length === 0) return until();
      this.queue.sort((a, b) => a.at - b.at);
      const e = this.queue.shift()!;
      if (e.at > this.now()) this.t += e.at - this.now();
      e.fn();
    }
    return until();
  }
}

function runUntil(m: OsMachine, until: () => boolean, max = 5_000_000): number {
  if (m.core.runState !== 'running') m.core.toggleRun();
  let n = 0;
  while (!until() && n < max) {
    m.updateIrqs();
    const r = m.run(2000);
    n += r.executed;
    if (r.reason === 'halt' || r.reason === 'breakpoint') break;
  }
  return n;
}

const imageOf = (elf: Uint8Array): ProgramImage => programFromElf(readElf(elf, { machine: EM_RISCV, littleEndian: true }));
const gpioSource = readFileSync(join(root, 'tests', 'os-machine', 'programs', 'gpio.c'), 'utf8');

async function gpioProgram(profile: 'T' | 'V'): Promise<void> {
  // profile V: the same source with crt0-v.S / lds-v.ld (build target v)
  const elf = await compile(root, [{ name: 'gpio.c', text: gpioSource }], profile === 'V' ? ['LDS_PROFILE_V'] : [], '-O2', profile === 'V' ? 'v' : 't-m');
  const m = new OsMachine(profile === 'V' ? { profile: PROFILE_V, ramBytes: 1 << 20 } : {});
  const out: number[] = [];
  m.onOutput = (b) => out.push(b);
  const r = m.load(imageOf(elf));
  if (!r.ok) throw new Error(`gpio.c (${profile}) does not load`);
  runUntil(m, () => text(out).includes('ready\n'));
  const o = () => m.gpio!.outputs();
  check(`gpio.c ${profile}: pins 7:0 drive 0x5a`, o().enable === 0xff && o().value === 0x5a, `${hex(o().value)} / ${hex(o().enable)}`);
  m.setGpioInputs(0x0300, 0xff00);
  runUntil(m, () => o().value === 0x03, 200_000);
  check(`gpio.c ${profile}: a rising edge on pin 8 interrupts; the handler copies 15:8 to 7:0`, o().value === 0x03, hex(o().value));
  m.setGpioInputs(0x0200, 0xff00);
  runUntil(m, () => false, 20_000);
  check(`gpio.c ${profile}: a falling edge does not (rise_ie only)`, o().value === 0x03);
  m.setGpioInputs(0x0500, 0xff00);
  runUntil(m, () => o().value === 0x05, 200_000);
  check(`gpio.c ${profile}: the next rising edge`, o().value === 0x05);
  m.setIrqInputs(1);
  runUntil(m, () => m.exitCode !== null, 200_000);
  check(`gpio.c ${profile}: IRQ input 0 ends it: 2 edges, LEDs 05, no stray trap`, m.exitCode === 0 && text(out).endsWith('edges 02 leds 05\n'), `${JSON.stringify(text(out))} exit ${m.exitCode}`);
}

async function wakeFromWfi(): Promise<void> {
  // the runner asleep in WFI (no timer deadline: it waits) wakes when an IRQ input rises
  const elf = await compile(root, [{ name: 'gpio.c', text: gpioSource }], [], '-O2', 't-m');
  const m = new OsMachine();
  const out: number[] = [];
  m.onOutput = (b) => out.push(b);
  m.load(imageOf(elf));
  const host = new FakeHost(20);
  const runner = new OsRunner(m, host);
  host.runner = runner;
  runner.start();
  host.drain(() => runner.status === 'waiting');
  check('runner: the program sleeps in WFI (waiting)', runner.status === 'waiting' && text(out) === 'ready\n', `${runner.status} ${JSON.stringify(text(out))}`);
  m.setIrqInputs(1);
  runner.wake();
  host.drain(() => runner.status === 'stopped');
  check('runner: a pin change wakes it; the interrupt is taken and the program ends', runner.status === 'stopped' && m.exitCode === 0 && text(out).includes('edges 00'), `${runner.status} exit ${m.exitCode}`);
  runner.dispose();
}

const toBase64 = (b: Uint8Array) => Buffer.from(b).toString('base64');

/** The preset's circuit with the machine's built-in program set to `elf` (base64; '' takes it away) */
function presetCircuit(elf: string, elfName = 'os-gpio.elf'): { comps: CircuitComponentInstance[]; wires: CircuitWire[] } | null {
  const p = CIRCUIT_PRESETS.find((x) => x.id === OS_MACHINE_GPIO_PRESET_ID);
  if (!p) return null;
  const comps = p.components.map((c) => {
    if (c.type !== 'osMachine') return c;
    const { elf: _e, elfName: _n, autorun: _a, ...part } = c.state.part as Record<string, unknown>;
    return { ...c, state: { ...c.state, part: elf ? { ...part, elf, elfName, autorun: true } : part } };
  });
  return { comps, wires: p.wires };
}

/** The preset's circuit run headless: the machine on 1 MHz real time advanced by hand, the circuit simulated after each step */
interface Bench {
  rt: MachineRuntime;
  said: number[];
  run(ms: number): void;
  leds(): number;
  digit(id: 'hi' | 'lo'): number;
  press(on: boolean): void;
  switches(v: number): void;
}

/** A bench on the circuit; the machine as its body makes it (a built-in program loads and starts), paused: the bench runs it */
function bench(start: { comps: CircuitComponentInstance[]; wires: CircuitWire[] }, osId = 'osg_os'): Bench {
  let comps = start.comps;
  const { wires } = start;
  const sim = () => {
    comps = simulateCircuit(comps, wires).components;
  };
  sim();
  const rt = machineRuntime(comps.find((c) => c.id === osId)!);
  rt.runner.pause();
  const m = rt.machine;
  const said: number[] = [];
  m.onOutput = (b) => said.push(b);
  let us = 0;
  const bits = (id: string) => {
    const c = comps.find((x) => x.id === id)!;
    return c.inputs[0].bits ?? [c.inputs[0].value];
  };
  const word = (b: readonly unknown[]) => b.reduce<number>((v, x, k) => (x === 1 ? v | (1 << k) : x === 0 ? v : NaN), 0);
  const setState = (id: string, patch: Record<string, unknown>) => {
    comps = comps.map((c) => (c.id === id ? { ...c, state: { ...c.state, ...patch } } : c));
    sim();
  };
  return {
    rt,
    said,
    run(ms) {
      if (m.core.runState !== 'running') m.core.toggleRun();
      const end = us + ms * 1000;
      while (us < end) {
        us += 100;
        m.setRealTime(us);
        m.updateIrqs();
        m.run(2000);
      }
      sim();
    },
    leds: () => (bits('osg_leds') as unknown[]).reduce<number>((v, b, k) => (b === 1 ? v | (1 << k) : v), 0),
    digit: (id) => word(bits(`osg_${id}`)),
    press: (on) => setState('osg_btn', { on }),
    switches: (v) => setState('osg_sw', { inputValue: v }),
  };
}

/** The preset's sample on a bench: the running light, the button on the digits, the switches */
function checkGpioSample(tag: string, b: Bench, programName = 'os-gpio.elf'): void {
  const { rt } = b;
  check(`${tag}: the program is loaded, the timebase 1 MHz`, rt.programName === programName && rt.machine.timebaseHz === OS_GPIO_TIMEBASE_HZ, `${rt.programName} ${rt.machine.timebaseHz}`);
  b.run(5);
  const first = b.leds();
  check(`${tag}: the LEDs show one lit LED, the digits 00`, [1, 2, 4, 8, 16, 32, 64, 128].includes(first) && b.digit('hi') === 0 && b.digit('lo') === 0, `leds ${hex(first)} digits ${b.digit('hi')}${b.digit('lo')}`);
  const seen = new Set<number>();
  for (let i = 0; i < 12; i++) {
    b.run(25);
    seen.add(b.leds());
  }
  check(`${tag}: the running light moves (a step every 25 ms with the switches at 0)`, seen.size >= 6, [...seen].map(hex).join(' '));
  // the button: IRQ0 -> source 24
  for (let i = 0; i < 2; i++) {
    b.press(true);
    b.run(5);
    b.press(false);
    b.run(30);
  }
  check(`${tag}: two presses of the button count 02 on the digits`, b.digit('hi') === 0 && b.digit('lo') === 2 && text(b.said).includes('button: 2'), `digits ${b.digit('hi')}${b.digit('lo')} ${JSON.stringify(text(b.said))}`);
  // the switches: a GPIO edge interrupt, the light slower
  b.switches(3);
  b.run(10);
  check(`${tag}: the switches at 3: the program sees them (bare metal and FreeRTOS: a GPIO interrupt), a step every 100 ms`, text(b.said).includes('switches: 03, a step every 100 ms'), JSON.stringify(text(b.said)));
  // 100 ms a step now: over 300 ms the light moves about 3 times, not 12
  const steps: number[] = [];
  for (let i = 0; i < 30; i++) {
    b.run(10);
    if (steps[steps.length - 1] !== b.leds()) steps.push(b.leds());
  }
  check(`${tag}: slower: 2 to 4 steps in 300 ms`, steps.length >= 3 && steps.length <= 5, steps.map(hex).join(' '));
}

async function preset(): Promise<string> {
  // the built-in ELF is the sample compiled now
  const elf = await compile(root, [{ name: 'main.c', text: OS_GPIO_C }], [], '-O2', 't-m');
  const fresh = toBase64(elf);
  const file = join(root, 'src', 'presets', 'osMachine', 'gpioDemoElf.ts');
  if (process.env.OS_GPIO_ELF_UPDATE) {
    const source = readFileSync(file, 'utf8').replace(/export const OS_GPIO_ELF = '[^']*';/, `export const OS_GPIO_ELF = '${fresh}';`);
    writeFileSync(file, source);
    console.log('     gpioDemoElf.ts written');
  } else check('preset: its built-in ELF is the sample "OS machine pins" compiled now (OS_GPIO_ELF_UPDATE=1 writes it)', OS_GPIO_ELF === fresh);

  const p = CIRCUIT_PRESETS.find((x) => x.id === OS_MACHINE_GPIO_PRESET_ID);
  check('preset: listed, in the OS machine group', p?.category === 'os_machine');
  const circuit = presetCircuit(fresh);
  if (!circuit) return fresh;
  const { comps, wires } = circuit;
  const os = comps.find((c) => c.id === 'osg_os')!;
  const wired = (pin: string) => wires.some((w) => w.fromPinId === pin || w.toPinId === pin);
  check('preset: the machine\'s pins are wired (GPIO in, IRQ0, GPIO out)', os.inputs.length === 9 && os.outputs.length === 1 && wired(os.inputs[0].id) && wired(os.inputs[1].id) && wired(os.outputs[0].id), `${os.inputs.map((p) => p.id)} ${wires.map((w) => `${w.fromPinId}>${w.toPinId}`).join(' ')}`);
  resetMachineRuntimeForTests();
  const before = simulateCircuit(comps, wires).components;
  check('preset: no machine yet, GPIO out floats', (before.find((c) => c.id === os.id)!.outputs[0].bits ?? []).every((b) => b === 'Z'));
  const b = bench(circuit);
  check('preset: the built-in program loads and starts by itself', b.rt.programName === 'os-gpio.elf');
  checkGpioSample('preset', b);
  check('preset: the console greets', text(b.said).length > 0 || b.rt.pending.length > 0);
  resetMachineRuntimeForTests();
  return fresh;
}

// ---------------------------------------------------------------- 7. an OS machine saved before it had pins

/**
 * The part as main b267a9e saved it (before track O): no pins, the settings in state.part, no built-in program. A
 * project file holding it opens through the old-file converter (legacyMemory.ts upgradeLegacyCircuit, as the
 * page's open and its autosave restore do): the pins come, with a new part's ids and spots.
 */
function oldMachine(now: CircuitComponentInstance): CircuitComponentInstance {
  const { elf: _e, elfName: _n, autorun: _a, ...part } = now.state.part as Record<string, unknown>;
  return { id: now.id, type: 'osMachine', label: '', x: now.x, y: now.y, inputs: [], outputs: [], state: { on: false, frequencyHz: 1, q: 0, qBar: 1, part } } as CircuitComponentInstance;
}

function legacyFile(elf: string | null): void {
  const circuit = presetCircuit('');
  if (!circuit) return;
  const now = circuit.comps.find((c) => c.type === 'osMachine')!;
  // an old project file: the machine and the parts around it, no wires (the old part had no pins to wire)
  const file = JSON.stringify({ version: 1, components: circuit.comps.map((c) => (c === now ? oldMachine(c) : c)), wires: [] });
  const data = JSON.parse(file, projectReviver) as { components: CircuitComponentInstance[]; wires: CircuitWire[] };
  check('old file: the machine has no pins as saved', data.components.find((c) => c.id === now.id)!.inputs.length === 0);
  const { circuit: up } = upgradeLegacyCircuit(data);
  const opened = up.components.map((c) => updatePinPositions(c));
  const os = opened.find((c) => c.id === now.id)!;
  const fresh = updatePinPositions(createComponentInstance('osMachine', now.x, now.y, undefined, now.id));
  const sameAs = (a: CircuitPin[], b: CircuitPin[]) => a.length === b.length && a.every((p, i) => p.id === b[i].id && p.x === b[i].x && p.y === b[i].y && (p.width ?? 1) === (b[i].width ?? 1));
  check('old file: opened, the machine has GPIO in, IRQ0-7 and GPIO out, where a new part has them', os.inputs.length === 9 && os.outputs.length === 1 && sameAs(os.inputs, fresh.inputs) && sameAs(os.outputs, fresh.outputs), `${os.inputs.map((p) => `${p.id}@${p.x},${p.y}`).join(' ')}`);
  check('old file: its settings are kept', JSON.stringify(os.state.part) === JSON.stringify(oldMachine(now).state.part));
  const again = upgradeLegacyCircuit({ components: opened, wires: [] });
  check('old file: a machine that has its pins is left alone', again.circuit.components === opened);
  // wires drawn to the new pins: the preset's own, by pin id (an end named loc_x_y is a bend or a junction)
  const pinIds = new Set(opened.flatMap((c) => [...c.inputs, ...c.outputs].map((p) => p.id)));
  const loose = circuit.wires.flatMap((w) => [w.fromPinId, w.toPinId]).filter((id) => !id.startsWith('loc_') && !pinIds.has(id));
  const onMachine = circuit.wires.flatMap((w) => [w.fromPinId, w.toPinId]).filter((id) => id.startsWith(`${now.id}_`));
  check('old file: the preset\'s wires attach to the opened machine\'s pins', loose.length === 0 && onMachine.length === 3, `${loose} / ${onMachine}`);
  if (!elf) return;
  resetMachineRuntimeForTests();
  const b = bench({ comps: opened, wires: circuit.wires });
  check('old file: no built-in program', b.rt.programName === null);
  check('old file: the sample loads in the machine (as the window loads an ELF)', loadElf(b.rt, Uint8Array.from(Buffer.from(elf, 'base64')), 'os-gpio.elf').ok);
  checkGpioSample('old file', b);
  resetMachineRuntimeForTests();
}

// ---------------------------------------------------------------- 9. the RTOS samples

async function rtosSamples(): Promise<void> {
  for (const [id, target, tag] of [['osGpioFreertos', 't-m-freertos', 'FreeRTOS'], ['osGpioMiniRtos', 't-m', 'Mini RTOS']] as const) {
    const s = rv32iSample(id);
    check(`${tag}: the sample is listed for the preset, target ${target}`, s?.preset === OS_MACHINE_GPIO_PRESET_ID && s.target === target);
    if (!s) continue;
    const elf = await compile(root, s.files, [], '-O2', target);
    const circuit = presetCircuit(toBase64(elf), `${id}.elf`);
    if (!circuit) return;
    resetMachineRuntimeForTests();
    const b = bench(circuit);
    checkGpioSample(tag, b, `${id}.elf`);
    check(`${tag}: it greets on the console, no stop (exit, assert, stack overflow)`, text(b.said).startsWith(`OS machine pins with ${tag === 'FreeRTOS' ? 'FreeRTOS' : 'the Mini RTOS'}`) && b.rt.machine.exitCode === null && !text(b.said).includes('FreeRTOS:'), `${JSON.stringify(text(b.said))} exit ${b.rt.machine.exitCode}`);
    resetMachineRuntimeForTests();
  }
}

// ---------------------------------------------------------------- 8. the simulation worker

async function workerRun(elf: string): Promise<void> {
  const file = process.env.OS_GPIO_WORKER;
  if (!file) {
    console.log('SKIP the worker run: no worker bundle (run through run.mjs)');
    return;
  }
  const circuit = presetCircuit(elf);
  if (!circuit) return;
  // a clock beside the preset (not wired): the worker runs the circuit while a clock runs
  const clock = updatePinPositions(createComponentInstance('clock', 0, -200, undefined, 'osg_clk'));
  let page: CircuitLists = { components: [...circuit.comps, clock], wires: circuit.wires };
  resetMachineRuntimeForTests();
  const rt = machineRuntime(page.components.find((c) => c.id === 'osg_os')!);
  rt.runner.pause();
  const m = rt.machine;
  const said: number[] = [];
  m.onOutput = (b) => said.push(b);
  let simRequests = 0;
  const offSim = onSimulationRequest(() => simRequests++);
  const worker = new Worker(file);
  const inbox: FromWorker[] = [];
  worker.on('message', (x: FromWorker) => inbox.push(x));
  const post = (x: ToWorker) => worker.postMessage(x);
  // the page's side as simWorker/client.ts does it: the outputs on every change, each snapshot applied and acked
  let epoch = 1;
  let seq = 0;
  let snapshots = 0;
  let refused = '';
  const offPins = linkOsPins(() => queueMicrotask(() => post({ type: 'osPins', outs: osPinOutsNow() })));
  post({ type: 'start', epoch, lists: page, options: { timing: 'fast' }, subcircuits: getAllSubcircuits(), rates: [[1000, [clock.id]]], phases: {}, inbox: [], osPins: osPinOutsNow() });
  const wait = (ms: number) => new Promise((r) => setTimeout(r, ms));
  const take = () => {
    for (const x of inbox.splice(0)) {
      if (x.type === 'refused' || x.type === 'error') refused = x.type === 'refused' ? x.reason : x.message;
      if (x.type !== 'snapshot' || x.epoch !== epoch || x.seq !== seq + 1) continue;
      page = applyLists(page, x.delta);
      partsFromWorker(page.components, x.delta.parts.map((p) => p.i));
      seq = x.seq;
      snapshots++;
      post({ type: 'ack', epoch, seq });
    }
  };
  let us = 0;
  /** The machine for `ms` of its time, then the messages both ways for a while */
  const run = async (ms: number) => {
    if (m.core.runState !== 'running') m.core.toggleRun();
    const end = us + ms * 1000;
    while (us < end) {
      us += 100;
      m.setRealTime(us);
      m.updateIrqs();
      m.run(2000);
    }
    for (let i = 0; i < 6; i++) {
      await wait(5);
      take();
    }
  };
  const bitsOf = (id: string) => {
    const c = page.components.find((x) => x.id === id)!;
    return c.inputs[0].bits ?? [c.inputs[0].value];
  };
  const leds = () => bitsOf('osg_leds').reduce<number>((v, b, k) => (b === 1 ? v | (1 << k) : v), 0);
  const digit = (id: string) => bitsOf(`osg_${id}`).reduce<number>((v, b, k) => (b === 1 ? v | (1 << k) : b === 0 ? v : NaN), 0);
  // a press on the page: an input edit on the shown lists, as the client posts it
  const press = async (on: boolean) => {
    const edited = { components: page.components.map((c) => (c.id === 'osg_btn' ? { ...c, state: { ...c.state, on } } : c)), wires: page.wires };
    const delta = diffLists(page, edited);
    const on0 = { epoch, seq };
    epoch++;
    seq = 0;
    post({ type: 'edit', epoch, on: on0, delta: delta!, input: true, acted: ['osg_btn'] });
    page = edited;
    await run(5);
  };
  try {
    // (the worker thread loads its bundle first)
    for (let i = 0; i < 500 && snapshots === 0 && !refused; i++) {
      await wait(10);
      take();
    }
    await run(5);
    check('worker: the circuit with the OS machine runs in the worker (not refused)', refused === '' && snapshots > 0, `${refused} snapshots ${snapshots}`);
    const seen = new Set<number>();
    for (let i = 0; i < 10; i++) {
      await run(25);
      seen.add(leds());
    }
    check('worker: GPIO out reaches the worker\'s circuit: the running light moves on its LEDs', seen.size >= 5 && [...seen].every((v) => [1, 2, 4, 8, 16, 32, 64, 128].includes(v)), [...seen].map(hex).join(' '));
    for (let i = 0; i < 2; i++) {
      await press(true);
      await run(10);
      await press(false);
      await run(30);
    }
    check('worker: the button on the page reaches the machine through the worker (IRQ0): the digits show 02', digit('hi') === 0 && digit('lo') === 2 && text(said).includes('button: 2'), `digits ${digit('hi')}${digit('lo')} ${JSON.stringify(text(said))}`);
    check('worker: the canvas is not asked to simulate while the worker runs the circuit', simRequests === 0, `${simRequests}`);
    check('worker: still not refused', refused === '', refused);
  } finally {
    offPins();
    offSim();
    post({ type: 'stop' });
    await worker.terminate();
    resetMachineRuntimeForTests();
  }
}

// ---------------------------------------------------------------- 10. a new machine takes the inputs the part shows

/** The machine's view of its inputs: GPIO 23:16 as its port reads them, IRQ input 0 and PLIC source 24 */
function inputsSeen(rt: MachineRuntime): { sw: number; irq: number; pending: boolean } {
  const b = bus(rt.machine);
  b.wr(LDS_GPIO_BASE + R.INPUT_EN, 0xffffffff);
  const sw = (b.rd(LDS_GPIO_BASE + R.INPUT_VAL) >>> 16) & 0xff;
  b.wr(LDS_GPIO_BASE + R.INPUT_EN, 0);
  return { sw, irq: rt.machine.irqInputLevels, pending: rt.machine.plic.isPending(LDS_EXT_IRQ_BASE) };
}
const seenText = (v: { sw: number; irq: number; pending: boolean }) => `switches ${hex(v.sw)} irq ${v.irq} pending ${v.pending}`;
const held = (v: { sw: number; irq: number; pending: boolean }) => v.sw === 0x5a && v.irq === 1 && v.pending;

/** The preset without its built-in program, the switches at 0x5a and the button held */
function heldCircuit(): { comps: CircuitComponentInstance[]; wires: CircuitWire[] } | null {
  const circuit = presetCircuit('');
  if (!circuit) return null;
  const comps = circuit.comps.map((c) => (c.id === 'osg_sw' ? { ...c, state: { ...c.state, inputValue: 0x5a } } : c.id === 'osg_btn' ? { ...c, state: { ...c.state, on: true } } : c));
  return { comps, wires: circuit.wires };
}

function newMachineOnPage(): void {
  const circuit = heldCircuit();
  if (!circuit) return;
  resetMachineRuntimeForTests();
  try {
    // the circuit simulated before the machine exists (nothing to hand the levels to then)
    const comps = simulateCircuit(circuit.comps, circuit.wires).components;
    const os = comps.find((c) => c.id === 'osg_os')!;
    const rt = machineRuntime(os);
    const made = inputsSeen(rt);
    check('new machine (page): made after the circuit ran, it sees the switches at 0x5a and IRQ0 held (source 24 pending)', held(made), seenText(made));
    // a new profile builds a new machine
    const first = rt.machine;
    const v = withMachineState(os, { profile: 'V', ramBytes: 1 << 20 });
    const rebuilt = machineRuntime(v);
    const vSeen = inputsSeen(rebuilt);
    check('new machine (page): a new profile builds it anew and the new machine sees the inputs too', rebuilt.machine !== first && rebuilt.config.startsWith('V:') && held(vSeen), `${rebuilt.config} ${seenText(vSeen)}`);
    // and back through syncMachines (the canvas's path)
    syncMachines(comps.map((c) => (c.id === os.id ? withMachineState(os, { profile: 'T' }) : c)));
    const tSeen = inputsSeen(rebuilt);
    check('new machine (page): built anew by syncMachines, it sees them as well', rebuilt.config.startsWith('T:') && held(tSeen), `${rebuilt.config} ${seenText(tSeen)}`);
  } finally {
    resetMachineRuntimeForTests();
  }
}

async function newMachineInWorkerRun(): Promise<void> {
  const file = process.env.OS_GPIO_WORKER;
  if (!file) {
    console.log('SKIP the new machine in a worker run: no worker bundle (run through run.mjs)');
    return;
  }
  const circuit = heldCircuit();
  if (!circuit) return;
  resetMachineRuntimeForTests();
  const clock = updatePinPositions(createComponentInstance('clock', 0, -200, undefined, 'osg_clk'));
  let page: CircuitLists = { components: [...circuit.comps, clock], wires: circuit.wires };
  let simRequests = 0;
  const offSim = onSimulationRequest(() => simRequests++);
  const worker = new Worker(file);
  const inbox: FromWorker[] = [];
  worker.on('message', (x: FromWorker) => inbox.push(x));
  const post = (x: ToWorker) => worker.postMessage(x);
  const offPins = linkOsPins(() => queueMicrotask(() => post({ type: 'osPins', outs: osPinOutsNow() })));
  const epoch = 1;
  let seq = 0;
  let refused = '';
  let fromWorkerHooks = 0;
  post({ type: 'start', epoch, lists: page, options: { timing: 'fast' }, subcircuits: getAllSubcircuits(), rates: [[1000, [clock.id]]], phases: {}, inbox: [], osPins: osPinOutsNow() });
  const wait = (ms: number) => new Promise((r) => setTimeout(r, ms));
  const take = () => {
    for (const x of inbox.splice(0)) {
      if (x.type === 'refused' || x.type === 'error') refused = x.type === 'refused' ? x.reason : x.message;
      if (x.type !== 'snapshot' || x.epoch !== epoch || x.seq !== seq + 1) continue;
      page = applyLists(page, x.delta);
      const osAt = page.components.findIndex((c) => c.id === 'osg_os');
      if (x.delta.parts.some((p) => p.i === osAt)) fromWorkerHooks++;
      partsFromWorker(page.components, x.delta.parts.map((p) => p.i));
      seq = x.seq;
      post({ type: 'ack', epoch, seq });
    }
  };
  try {
    // the worker's run settles the circuit: the part's input pins show the switches and the button
    const shows = () => {
      const os = page.components.find((c) => c.id === 'osg_os')!;
      return os.inputs[1]?.value === 1 && (os.inputs[0]?.bits ?? []).slice(16, 24).every((b, k) => b === ((0x5a >>> k) & 1));
    };
    for (let i = 0; i < 500 && !shows() && !refused; i++) {
      await wait(10);
      take();
    }
    check('new machine (worker): the worker\'s snapshots show the switches and the button on the part\'s input pins', shows() && refused === '', refused);
    // the window opens now: the machine is made on the shown part, while the inputs no longer change
    const hooksBefore = fromWorkerHooks;
    const rt = machineRuntime(page.components.find((c) => c.id === 'osg_os')!);
    for (let i = 0; i < 10; i++) {
      await wait(5);
      take();
    }
    const seen = inputsSeen(rt);
    check('new machine (worker): made during the run, it sees the switches at 0x5a and IRQ0 held, with no snapshot bringing them', held(seen) && fromWorkerHooks === hooksBefore, `${seenText(seen)} snapshots for the part ${fromWorkerHooks - hooksBefore}`);
    check('new machine (worker): the canvas is not asked to simulate', simRequests === 0, `${simRequests}`);
  } finally {
    offPins();
    offSim();
    post({ type: 'stop' });
    await worker.terminate();
    resetMachineRuntimeForTests();
  }
}

// ---------------------------------------------------------------- 12. the machines are kept per sheet

function machinesPerSheet(): void {
  const circuit = presetCircuit('');
  if (!circuit) return;
  resetMachineRuntimeForTests();
  try {
    const os = circuit.comps.find((c) => c.id === 'osg_os')!;
    setMachineSheet('sheet_a');
    const a = machineRuntime(os);
    const loaded = loadElf(a, new Uint8Array(Buffer.from(OS_GPIO_ELF, 'base64')), 'a.elf');
    a.runner.start();
    a.pending.push(...Array.from('on sheet A', (ch) => ch.charCodeAt(0)));
    check('per sheet: the machine on sheet A loads a program and runs', loaded.ok && a.programName === 'a.elf' && a.runner.status !== 'paused', `${loaded.message} ${a.runner.status}`);
    // the same id on sheet B
    setMachineSheet('sheet_b');
    check('per sheet: sheet B shown, the id has no machine yet', peekMachine(os.id) === undefined);
    const b = machineRuntime(os);
    check('per sheet: sheet B\'s part gets a machine of its own: no program, its own console', b !== a && b.machine !== a.machine && b.programName === null && b.image === null && b.pending.length === 0 && b.sheet === 'sheet_b' && b.id === os.id, `${b.programName} ${b.pending.length}`);
    syncMachines(circuit.comps);
    check('per sheet: a run on sheet B pauses sheet A\'s machine, which keeps its program', a.runner.status === 'paused' && a.programName === 'a.elf', a.runner.status);
    const outs = osPinOutsNow();
    check('per sheet: GPIO out for a worker run names the shown sheet\'s part once', JSON.stringify(Object.keys(outs)) === JSON.stringify([os.id]), JSON.stringify(outs));
    // back on sheet A
    setMachineSheet('sheet_a');
    check('per sheet: back on sheet A, its part finds its machine with its program and console', peekMachine(os.id) === a && machineRuntime(os) === a && a.programName === 'a.elf' && a.pending.length > 0);
    check('per sheet: and sheet B\'s machine stays apart', peekMachine(os.id) !== b && b.programName === null);
  } finally {
    resetMachineRuntimeForTests();
  }
}

newMachineOnPage();
machinesPerSheet();
await newMachineInWorkerRun();
await gpioLatency(check);

const probe = await compilerOf(root).probe();
try {
  if (!probe.available) {
    console.log('SKIP the C programs and the preset: no clang found (install LLVM, put it on PATH, or set LDS_CLANG)');
    legacyFile(null);
  } else {
    await gpioProgram('T');
    await gpioProgram('V');
    await wakeFromWfi();
    const elf = await preset();
    legacyFile(elf);
    await rtosSamples();
    await workerRun(elf);
  }
} catch (e) {
  failed++;
  console.log(`FAIL ${e instanceof Error ? (e.stack ?? e.message) : String(e)}`);
}
console.log(failed ? `${failed} failed, ${passed} passed` : `all ${passed} passed`);
// (the page scheduler's MessageChannel in src/parts/osMachine/runtime.ts keeps Node's event loop alive)
process.exit(failed ? 1 : 0);
