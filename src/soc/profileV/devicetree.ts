// Device tree of a profile-V platform: a small tree model, the tree built from the device set (devices.ts), and its
// source text (DTS). fdt.ts encodes the same tree as a flattened blob (DTB) for a kernel / OpenSBI.
//
// The tree follows QEMU virt where it matters to Zephyr and Linux: one hart with an `riscv,cpu-intc`, the CLINT
// (`sifive,clint0`) on MSI / MTI, the PLIC (`sifive,plic-1.0.0`, `riscv,plic0`) with context 0 on the M external
// interrupt (11) and context 1 on the S external interrupt (9), the UART (`ns16550a`) on its PLIC source, the test
// finisher (`sifive,test1`, `sifive,test0`, `syscon`) with syscon-poweroff (0x5555) and syscon-reboot (0x7777), the
// goldfish RTC (`google,goldfish-rtc`) on its PLIC source, chosen/stdout-path and bootargs, and the GPIO port
// (`sifive,gpio0`, track O) with one PLIC source per pin. Addresses and sizes are one cell each (a 32-bit machine).
import { PLIC_CONTEXTS, PLIC_MAX_PRIORITY } from '../rv32im/plic';
import { FINISHER_PASS, FINISHER_RESET } from './finisher';
import type { ProfileVDevice, ProfileVPlatform } from './devices';
import { fdtWrite } from './fdt';

/** A cell: a number (unsigned 32-bit) or a reference to a labelled node (its phandle) */
export type DtCell = number | { ref: string };

export type DtValue =
  | { type: 'empty' }
  | { type: 'cells'; cells: DtCell[] }
  | { type: 'strings'; strings: string[] }
  | { type: 'bytes'; bytes: Uint8Array };

export interface DtProperty {
  name: string;
  value: DtValue;
}

export interface DtNode {
  /** Node name with its unit address ("serial@10000000"); "" for the root */
  name: string;
  /** Label other nodes reference (`&label` in the source, a phandle in the blob) */
  label?: string;
  props: DtProperty[];
  children: DtNode[];
}

export const dtEmpty = (): DtValue => ({ type: 'empty' });
export const dtCells = (...cells: DtCell[]): DtValue => ({ type: 'cells', cells });
export const dtStrings = (...strings: string[]): DtValue => ({ type: 'strings', strings });
export const dtRef = (label: string): DtCell => ({ ref: label });
export const dtProp = (name: string, value: DtValue): DtProperty => ({ name, value });

const hex = (n: number) => (n >>> 0).toString(16);
const unitName = (d: ProfileVDevice) => `${d.node}@${hex(d.base)}`;

/** The goldfish RTC's node (goldfishRtc.ts) */
function rtcNode(d: ProfileVDevice): DtNode {
  return {
    name: unitName(d),
    props: [dtProp('compatible', dtStrings('google,goldfish-rtc')), dtProp('reg', dtCells(d.base, d.size)), dtProp('interrupt-parent', dtCells(dtRef('plic'))), dtProp('interrupts', dtCells(d.irq!))],
    children: [],
  };
}

/** The device tree of a platform (labels: cpu0, cpu0_intc, plic, uart0, test) */
export function profileVTree(p: ProfileVPlatform): DtNode {
  const c = p.config;
  const dev = (kind: ProfileVDevice['kind']) => p.devices.find((d) => d.kind === kind)!;
  const ram = dev('ram');
  const uart = dev('uart');
  const plic = dev('plic');
  const clint = dev('clint');
  const test = dev('finisher');
  const reg = (d: ProfileVDevice) => dtProp('reg', dtCells(d.base, d.size));

  const intc: DtNode = {
    name: 'interrupt-controller',
    label: 'cpu0_intc',
    props: [dtProp('#interrupt-cells', dtCells(1)), dtProp('interrupt-controller', dtEmpty()), dtProp('compatible', dtStrings('riscv,cpu-intc'))],
    children: [],
  };
  const cpuProps: DtProperty[] = [
    dtProp('device_type', dtStrings('cpu')),
    dtProp('reg', dtCells(0)),
    dtProp('status', dtStrings('okay')),
    dtProp('compatible', dtStrings('riscv')),
    dtProp('riscv,isa', dtStrings(c.isa)),
  ];
  if (c.mmuType) cpuProps.push(dtProp('mmu-type', dtStrings(c.mmuType)));
  const cpus: DtNode = {
    name: 'cpus',
    props: [dtProp('#address-cells', dtCells(1)), dtProp('#size-cells', dtCells(0)), dtProp('timebase-frequency', dtCells(c.timebaseHz))],
    children: [{ name: 'cpu@0', label: 'cpu0', props: cpuProps, children: [intc] }],
  };

  // PLIC contexts in order: 0 = M external (11), 1 = S external (9)
  const contextIrqs = [11, 9].slice(0, PLIC_CONTEXTS);
  const uartProps: DtProperty[] = [
    dtProp('compatible', dtStrings('ns16550a')),
    reg(uart),
    dtProp('clock-frequency', dtCells(c.uartClockHz)),
    dtProp('current-speed', dtCells(c.uartBaud)),
    dtProp('interrupt-parent', dtCells(dtRef('plic'))),
    dtProp('interrupts', dtCells(uart.irq ?? c.uartIrq)),
  ];
  if (c.uartRegShift) uartProps.push(dtProp('reg-shift', dtCells(c.uartRegShift)), dtProp('reg-io-width', dtCells(4)));
  const soc: DtNode = {
    name: 'soc',
    props: [dtProp('#address-cells', dtCells(1)), dtProp('#size-cells', dtCells(1)), dtProp('compatible', dtStrings('simple-bus')), dtProp('ranges', dtEmpty())],
    children: [
      { name: unitName(test), label: 'test', props: [dtProp('compatible', dtStrings('sifive,test1', 'sifive,test0', 'syscon')), reg(test)], children: [] },
      {
        name: 'poweroff',
        props: [dtProp('compatible', dtStrings('syscon-poweroff')), dtProp('regmap', dtCells(dtRef('test'))), dtProp('offset', dtCells(0)), dtProp('value', dtCells(FINISHER_PASS))],
        children: [],
      },
      {
        name: 'reboot',
        props: [dtProp('compatible', dtStrings('syscon-reboot')), dtProp('regmap', dtCells(dtRef('test'))), dtProp('offset', dtCells(0)), dtProp('value', dtCells(FINISHER_RESET))],
        children: [],
      },
      {
        name: unitName(clint),
        props: [dtProp('compatible', dtStrings('sifive,clint0', 'riscv,clint0')), reg(clint), dtProp('interrupts-extended', dtCells(dtRef('cpu0_intc'), 3, dtRef('cpu0_intc'), 7))],
        children: [],
      },
      {
        name: unitName(plic),
        label: 'plic',
        props: [
          dtProp('compatible', dtStrings('sifive,plic-1.0.0', 'riscv,plic0')),
          reg(plic),
          dtProp('#address-cells', dtCells(0)),
          dtProp('#interrupt-cells', dtCells(1)),
          dtProp('interrupt-controller', dtEmpty()),
          dtProp('riscv,ndev', dtCells(c.plicSources)),
          dtProp('riscv,max-priority', dtCells(PLIC_MAX_PRIORITY)),
          dtProp('interrupts-extended', dtCells(...contextIrqs.flatMap((irq) => [dtRef('cpu0_intc'), irq]))),
        ],
        children: [],
      },
      { name: unitName(uart), label: 'uart0', props: uartProps, children: [] },
      ...gpioNodes(p),
    ],
  };
  // the RTC goes right after the test finisher (its address order)
  soc.children.splice(3, 0, rtcNode(dev('rtc')));
  const stdout = `/soc/${unitName(uart)}`;
  const chosen: DtNode = { name: 'chosen', props: [dtProp('stdout-path', dtStrings(stdout))], children: [] };
  if (c.bootargs) chosen.props.push(dtProp('bootargs', dtStrings(c.bootargs)));
  return {
    name: '',
    props: [dtProp('#address-cells', dtCells(1)), dtProp('#size-cells', dtCells(1)), dtProp('compatible', dtStrings('lds,profile-v')), dtProp('model', dtStrings('LDS profile V'))],
    children: [
      chosen,
      { name: 'aliases', props: [dtProp('serial0', dtStrings(stdout))], children: [] },
      { name: `memory@${hex(ram.base)}`, props: [dtProp('device_type', dtStrings('memory')), reg(ram)], children: [] },
      cpus,
      soc,
    ],
  };
}

/**
 * The GPIO port's node (label gpio0), as the sifive,gpio0 binding and Linux's gpio-sifive driver want it: one
 * interrupt per pin (the driver counts the pins by them), a GPIO controller and an interrupt controller of two cells
 */
function gpioNodes(p: ProfileVPlatform): DtNode[] {
  const gpio = p.devices.find((d) => d.kind === 'gpio');
  if (!gpio?.irqs) return [];
  return [
    {
      name: unitName(gpio),
      label: 'gpio0',
      props: [
        dtProp('compatible', dtStrings('sifive,gpio0')),
        dtProp('reg', dtCells(gpio.base, gpio.size)),
        dtProp('interrupt-parent', dtCells(dtRef('plic'))),
        dtProp('interrupts', dtCells(...gpio.irqs)),
        dtProp('gpio-controller', dtEmpty()),
        dtProp('#gpio-cells', dtCells(2)),
        dtProp('interrupt-controller', dtEmpty()),
        dtProp('#interrupt-cells', dtCells(2)),
        dtProp('ngpios', dtCells(gpio.irqs.length)),
      ],
      children: [],
    },
  ];
}

// ---- source text

const quote = (s: string) => '"' + s.replace(/\\/g, '\\\\').replace(/"/g, '\\"').replace(/\n/g, '\\n') + '"';
const cellText = (c: DtCell) => (typeof c === 'number' ? ((c >>> 0) < 10 ? String(c >>> 0) : '0x' + hex(c)) : `&${c.ref}`);

function valueText(v: DtValue): string {
  switch (v.type) {
    case 'empty':
      return '';
    case 'cells':
      return ` = <${v.cells.map(cellText).join(' ')}>`;
    case 'strings':
      return ` = ${v.strings.map(quote).join(', ')}`;
    case 'bytes':
      return ` = [${[...v.bytes].map((b) => b.toString(16).padStart(2, '0')).join(' ')}]`;
  }
}

function nodeText(n: DtNode, depth: number, out: string[]): void {
  const pad = '\t'.repeat(depth);
  const head = n.name === '' ? '/' : n.name;
  out.push(`${pad}${n.label ? `${n.label}: ` : ''}${head} {`);
  for (const p of n.props) out.push(`${pad}\t${p.name}${valueText(p.value)};`);
  for (const c of n.children) {
    if (n.props.length || c !== n.children[0]) out.push('');
    nodeText(c, depth + 1, out);
  }
  out.push(`${pad}};`);
}

/** The tree as device tree source (dtc input) */
export function dtsText(root: DtNode, header = ''): string {
  const out = ['/dts-v1/;', ''];
  if (header) out.push(...header.split('\n').map((l) => `// ${l}`), '');
  nodeText(root, 0, out);
  return out.join('\n') + '\n';
}

/** The device tree source of a platform */
export function profileVDts(p: ProfileVPlatform): string {
  return dtsText(profileVTree(p), 'LDS profile V (generated from the device set, src/soc/profileV)');
}

/** The flattened device tree (DTB) of a platform, for a kernel / OpenSBI in RAM (a1 at boot) */
export function profileVDtb(p: ProfileVPlatform): Uint8Array {
  return fdtWrite(profileVTree(p));
}
