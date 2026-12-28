// The profile-V device set (docs/design/profile-v-devices.md, lds-m-profile.md §7; QEMU virt-like): test finisher
// 0x0010_0000, CLINT 0x0200_0000 (Rv32imClint 'clint' layout), PLIC 0x0C00_0000 (contexts 0 = M, 1 = S of hart 0),
// goldfish RTC 0x0010_1000 on PLIC source 11 (the host's clock), 16550 UART 0x1000_0000 on PLIC source 10, the SiFive
// GPIO0 port 0xF000_2000 on PLIC sources 32..63 (track O; the OS machine's pins), RAM at 0x8000_0000. buildProfileV()
// makes the devices, wires the UART's, the RTC's and the GPIO's interrupts to their PLIC sources and lists them as
// descriptors (base, size, slave, DT data) that an OS machine routes by address and that devicetree.ts turns into the
// device tree.
import type { SocSlave } from '../bus/bus';
import { SocBusError, type SocTransaction } from '../bus/transaction';
import { CLINT_DEFAULT_BASE, CLINT_SIZE, Rv32imClint, type Timebase } from '../rv32im/clint';
import { PLIC_DEFAULT_BASE, PLIC_MAX_SOURCES, PLIC_SIZE, Rv32imPlic } from '../rv32im/plic';
import { LDS_GPIO_BASE, LDS_GPIO_IRQ_BASE, LDS_PLIC_SOURCES, SIFIVE_GPIO_PINS, SIFIVE_GPIO_SIZE, SifiveGpio } from '../sifiveGpio';
import { UART16550_CLOCK_HZ, UART16550_DEFAULT_BASE, UART16550_DEFAULT_BAUD, UART16550_SIZE, Uart16550 } from '../uart16550/uart16550';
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
  /** PLIC sources (riscv,ndev; the GPIO port needs 63) */
  plicSources: number;
  /** The SiFive GPIO0 port at LDS_GPIO_BASE, its pin n on PLIC source LDS_GPIO_IRQ_BASE + n */
  gpio: boolean;
  uartIrq: number;
  /** PLIC source of the goldfish RTC's alarm interrupt */
  rtcIrq: number;
  uartRegShift: 0 | 2;
  /** clock-frequency of the UART node: with the divisor latch it sets the line's baud rate */
  uartClockHz: number;
  /** current-speed of the UART node: the baud rate firmware programs and the divisor latch holds after power-on */
  uartBaud: number;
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
  plicSources: LDS_PLIC_SOURCES,
  gpio: true,
  uartIrq: PROFILE_V_UART_IRQ,
  rtcIrq: GOLDFISH_RTC_IRQ,
  uartRegShift: 0,
  uartClockHz: UART16550_CLOCK_HZ,
  uartBaud: UART16550_DEFAULT_BAUD,
  isa: 'rv32ima',
  mmuType: 'riscv,sv32',
  bootargs: 'console=ttyS0,115200 earlycon=sbi',
  ram: true,
};

export type ProfileVDeviceKind = 'ram' | 'clint' | 'plic' | 'uart' | 'finisher' | 'rtc' | 'gpio';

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
  /** PLIC sources of its interrupts, one per line (the GPIO port: pin n = irqs[n]) */
  irqs?: readonly number[];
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
  /** The GPIO port (null when config.gpio is false) */
  gpio: SifiveGpio | null;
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
  config.plicSources = Math.max(1, Math.min(PLIC_MAX_SOURCES, Math.trunc(config.plicSources)));
  if (config.uartIrq < 1 || config.uartIrq > config.plicSources) throw new RangeError(`UART IRQ ${config.uartIrq} is not a PLIC source`);
  if (config.rtcIrq < 1 || config.rtcIrq > config.plicSources || config.rtcIrq === config.uartIrq) throw new RangeError(`RTC IRQ ${config.rtcIrq} is not a free PLIC source`);
  const label = (n: string) => () => `${prefix}:${n}`;
  const clint = new Rv32imClint(`${prefix}:clint`, label('clint'), { layout: 'clint', base: CLINT_DEFAULT_BASE, timebase: config.timebase });
  const plic = new Rv32imPlic(`${prefix}:plic`, label('plic'));
  plic.configure(PLIC_DEFAULT_BASE, config.plicSources);
  // the UART's time is MTIME at the device tree's timebase-frequency (an OS machine on a real-time timebase sets its own)
  const uart = new Uart16550(`${prefix}:uart`, label('uart'), {
    base: UART16550_DEFAULT_BASE,
    regShift: config.uartRegShift,
    clockHz: config.uartClockHz,
    baud: config.uartBaud,
    now: () => clint.mtime / config.timebaseHz,
    // a real-time timebase's MTIME runs on between the host's slices
    hostPacedBySync: config.timebase === 'external',
  });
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
  const gpio = config.gpio ? gpioDevice(prefix, config, plic) : null;
  if (gpio) devices.push(gpio.device);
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
    gpio: gpio?.gpio ?? null,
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
      gpio?.gpio.reset();
      ram?.clear();
    },
  };
}

/** The GPIO port (track O): its pins' interrupt lines on their PLIC sources, and its descriptor */
function gpioDevice(prefix: string, config: ProfileVConfig, plic: Rv32imPlic): { gpio: SifiveGpio; device: ProfileVDevice } {
  const last = LDS_GPIO_IRQ_BASE + SIFIVE_GPIO_PINS - 1;
  if (config.plicSources < last) throw new RangeError(`the GPIO port needs PLIC sources up to ${last}`);
  const gpio = new SifiveGpio(`${prefix}:gpio`, () => `${prefix}:gpio`, LDS_GPIO_BASE);
  gpio.onIrq = (pin, level) => plic.setSource(LDS_GPIO_IRQ_BASE + pin, level);
  const irqs = Array.from({ length: SIFIVE_GPIO_PINS }, (_, n) => LDS_GPIO_IRQ_BASE + n);
  return { gpio, device: { kind: 'gpio', node: 'gpio', base: LDS_GPIO_BASE, size: SIFIVE_GPIO_SIZE, slave: gpio, irqs } };
}
