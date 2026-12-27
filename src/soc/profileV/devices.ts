// The profile-V device set (docs/design/profile-v-devices.md, lds-m-profile.md §7; QEMU virt-like): test finisher
// 0x0010_0000, CLINT 0x0200_0000 (Rv32imClint 'clint' layout), PLIC 0x0C00_0000 (contexts 0 = M, 1 = S of hart 0),
// goldfish RTC 0x0010_1000 on PLIC source 11 (the host's clock), 16550 UART 0x1000_0000 on PLIC source 10, RAM at
// 0x8000_0000. buildProfileV() makes the devices, wires the UART's
// interrupt to its PLIC source and lists them as descriptors (base, size, slave, DT data) that an OS machine routes
// by address and that devicetree.ts turns into the device tree.
import type { SocSlave } from '../bus/bus';
import { SocBusError, type SocTransaction } from '../bus/transaction';
import { CLINT_DEFAULT_BASE, CLINT_SIZE, Rv32imClint, type Timebase } from '../rv32im/clint';
import { MAX_IRQS, PLIC_DEFAULT_BASE, PLIC_SIZE, Rv32imPlic } from '../rv32im/plic';
import { UART16550_CLOCK_HZ, UART16550_DEFAULT_BASE, UART16550_SIZE, Uart16550 } from '../uart16550/uart16550';
import { FINISHER_DEFAULT_BASE, FINISHER_SIZE, TestFinisher } from './finisher';
import { GOLDFISH_RTC_DEFAULT_BASE, GOLDFISH_RTC_IRQ, GOLDFISH_RTC_SIZE, GoldfishRtc } from './goldfishRtc';
import { FlatRam } from './flatRam';

export const PROFILE_V_RAM_BASE = 0x80000000;
export const PROFILE_V_UART_IRQ = 10;
/** QEMU virt's timebase (10 MHz) */
export const PROFILE_V_TIMEBASE_HZ = 10_000_000;
/** The most RAM profile V maps (64 MB) */
export const PROFILE_V_MAX_RAM = 64 * 1024 * 1024;

export interface ProfileVConfig {
  /** RAM bytes at 0x8000_0000 (default 16 MB; at most 64 MB) */
  ramBytes: number;
  /** The CLINT's timebase ('external': the machine advances MTIME at timebaseHz) */
  timebase: Timebase;
  /** timebase-frequency in the device tree */
  timebaseHz: number;
  /** PLIC sources (riscv,ndev) */
  plicSources: number;
  uartIrq: number;
  /** PLIC source of the goldfish RTC's alarm interrupt */
  rtcIrq: number;
  uartRegShift: 0 | 2;
  /** clock-frequency of the UART node (the divisor changes nothing in the emulation) */
  uartClockHz: number;
  /** Character timeout of the UART in advance() ticks */
  uartRxTimeout: number;
  /** riscv,isa of the CPU node */
  isa: string;
  /** mmu-type of the CPU node; '' leaves it out (an M-mode only machine) */
  mmuType: string;
  /** chosen/bootargs ('' leaves it out) */
  bootargs: string;
  /** Allocate the RAM as a FlatRam slave (false: the machine brings its own RAM; the descriptor has no slave) */
  ram: boolean;
}

export const PROFILE_V_DEFAULT_CONFIG: Readonly<ProfileVConfig> = {
  ramBytes: 16 * 1024 * 1024,
  timebase: 'external',
  timebaseHz: PROFILE_V_TIMEBASE_HZ,
  plicSources: MAX_IRQS,
  uartIrq: PROFILE_V_UART_IRQ,
  rtcIrq: GOLDFISH_RTC_IRQ,
  uartRegShift: 0,
  uartClockHz: UART16550_CLOCK_HZ,
  uartRxTimeout: 0,
  isa: 'rv32ima',
  mmuType: 'riscv,sv32',
  bootargs: 'console=ttyS0 earlycon=sbi',
  ram: true,
};

export type ProfileVDeviceKind = 'ram' | 'clint' | 'plic' | 'uart' | 'finisher' | 'rtc';

/** One device of the set: where it is on the bus, what answers there, and what the device tree says of it */
export interface ProfileVDevice {
  kind: ProfileVDeviceKind;
  /** Device tree node name without the unit address ("serial", "memory", ...) */
  node: string;
  base: number;
  size: number;
  /** The bus slave (undefined: the RAM when config.ram is false) */
  slave?: SocSlave;
  /** PLIC source of its interrupt (the UART, the RTC) */
  irq?: number;
}

export interface ProfileVPlatform {
  config: ProfileVConfig;
  /** Sorted by base address */
  devices: readonly ProfileVDevice[];
  clint: Rv32imClint;
  plic: Rv32imPlic;
  uart: Uart16550;
  finisher: TestFinisher;
  rtc: GoldfishRtc;
  /** The RAM slave (null when config.ram is false) */
  ram: FlatRam | null;
  /** The device answering `address` (a sorted-table lookup), or undefined */
  deviceAt(address: number): ProfileVDevice | undefined;
  /** Routes a transaction to its device (SocBusError.noResponse when none) */
  transact(t: SocTransaction): void;
  /** Resets every device (the RAM is cleared) */
  reset(): void;
}

/** Profile V's devices: `prefix` keys them (`${prefix}:uart`, ...) and names them in traces */
export function buildProfileV(prefix: string, overrides: Partial<ProfileVConfig> = {}): ProfileVPlatform {
  const config: ProfileVConfig = { ...PROFILE_V_DEFAULT_CONFIG, ...overrides };
  config.ramBytes = Math.max(4096, Math.min(PROFILE_V_MAX_RAM, Math.trunc(config.ramBytes) & ~3));
  config.plicSources = Math.max(1, Math.min(MAX_IRQS, Math.trunc(config.plicSources)));
  if (config.uartIrq < 1 || config.uartIrq > config.plicSources) throw new RangeError(`UART IRQ ${config.uartIrq} is not a PLIC source`);
  if (config.rtcIrq < 1 || config.rtcIrq > config.plicSources || config.rtcIrq === config.uartIrq) throw new RangeError(`RTC IRQ ${config.rtcIrq} is not a free PLIC source`);
  const label = (n: string) => () => `${prefix}:${n}`;
  const clint = new Rv32imClint(`${prefix}:clint`, label('clint'), { layout: 'clint', base: CLINT_DEFAULT_BASE, timebase: config.timebase });
  const plic = new Rv32imPlic(`${prefix}:plic`, label('plic'));
  plic.configure(PLIC_DEFAULT_BASE, config.plicSources);
  const uart = new Uart16550(`${prefix}:uart`, label('uart'), { base: UART16550_DEFAULT_BASE, regShift: config.uartRegShift, rxTimeout: config.uartRxTimeout });
  uart.onIrq = (level) => plic.setSource(config.uartIrq, level);
  const finisher = new TestFinisher(`${prefix}:test`, label('test'), FINISHER_DEFAULT_BASE);
  // the goldfish RTC (goldfishRtc.ts): the host's clock, its alarm on its own PLIC source
  const rtc = new GoldfishRtc(`${prefix}:rtc`, label('rtc'), GOLDFISH_RTC_DEFAULT_BASE);
  rtc.onIrq = (level) => plic.setSource(config.rtcIrq, level);
  const ram = config.ram ? new FlatRam(`${prefix}:ram`, label('ram'), PROFILE_V_RAM_BASE, config.ramBytes) : null;
  const devices: ProfileVDevice[] = [
    { kind: 'finisher', node: 'test', base: FINISHER_DEFAULT_BASE, size: FINISHER_SIZE, slave: finisher },
    { kind: 'rtc', node: 'rtc', base: GOLDFISH_RTC_DEFAULT_BASE, size: GOLDFISH_RTC_SIZE, slave: rtc, irq: config.rtcIrq },
    { kind: 'clint', node: 'clint', base: CLINT_DEFAULT_BASE, size: CLINT_SIZE, slave: clint },
    { kind: 'plic', node: 'interrupt-controller', base: PLIC_DEFAULT_BASE, size: PLIC_SIZE, slave: plic },
    { kind: 'uart', node: 'serial', base: UART16550_DEFAULT_BASE, size: UART16550_SIZE, slave: uart, irq: config.uartIrq },
    { kind: 'ram', node: 'memory', base: PROFILE_V_RAM_BASE, size: config.ramBytes, slave: ram ?? undefined },
  ];
  devices.sort((a, b) => a.base - b.base);
  const deviceAt = (address: number): ProfileVDevice | undefined => {
    const a = address >>> 0;
    let lo = 0;
    let hi = devices.length - 1;
    while (lo <= hi) {
      const mid = (lo + hi) >> 1;
      const d = devices[mid];
      if (a < d.base) hi = mid - 1;
      else if (a - d.base >= d.size) lo = mid + 1;
      else return d;
    }
    return undefined;
  };
  return {
    config,
    devices,
    clint,
    plic,
    uart,
    finisher,
    rtc,
    ram,
    deviceAt,
    transact(t: SocTransaction): void {
      const d = deviceAt(t.address);
      if (!d?.slave) t.error = SocBusError.noResponse;
      else d.slave.handle(t);
    },
    reset(): void {
      clint.reset();
      plic.reset();
      uart.reset();
      finisher.reset();
      rtc.reset();
      ram?.clear();
    },
  };
}
