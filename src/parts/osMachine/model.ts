// The OS machine part's state (comp.state.part, JSON-safe): the memory map profile, the ROM and RAM sizes, the
// timebase of MTIME, and profile V's mode (bare M-mode, or Linux: S / U modes, Sv32 and the built-in SBI) with the
// Linux mode's bootargs, and a built-in program a preset brings (an ELF that loads, and may start, when the machine is
// made; or a program the desktop app ships, builtIn: 'doom', fetched with its data file when the machine is made, so
// the circuit file stays small). The machine itself (core, memories, devices, the loaded program, the terminal) lives in the run-time object
// of runtime.ts, keyed by the component id. Geometry of the body and its pins (track O: the GPIO port and the IRQ
// inputs, along the bottom edge).
import type { CircuitComponentInstance } from '../../types/circuit';
import { partName } from '../registry';
import { socPartName } from '../shared/socRuntime';
import { PART_ID } from './id';

/** Body: a title bar, the status line, the terminal's screen (80 x 24 cells of 5 x 10) and a strip for the pins' names */
export const BODY_WIDTH = 420;
export const BODY_HEIGHT = 330;
/** The pins, on the bottom edge: IRQ0..IRQ7, GPIO in (32 bits), GPIO out (32 bits) */
export const IRQ_PINS = 8;
export const IRQ_X0 = 20;
export const IRQ_DX = 20;
export const GPIO_IN_X = 250;
export const GPIO_OUT_X = 370;
/** Input pin indices: GPIO in, then IRQ0..IRQ7; the only output is GPIO out */
export const GPIO_IN_PIN = 0;
export const IRQ_PIN0 = 1;
export const SCREEN_X = 10;
export const SCREEN_Y = 50;
export const CELL_W = 5;
export const CELL_H = 10;
export const SCREEN_COLS = 80;
export const SCREEN_ROWS = 24;

const KB = 1024;
const MB = 1024 * KB;
export const ROM_SIZES: readonly number[] = [64 * KB, 128 * KB, 256 * KB, 512 * KB, 1 * MB];
export const RAM_SIZES: readonly number[] = [64 * KB, 256 * KB, 1 * MB, 4 * MB, 16 * MB, 32 * MB, 64 * MB];
/** Memory map profiles: T (the template's map, ROM + RAM), V (QEMU virt-like, RAM only) */
export const PROFILES: readonly string[] = ['T', 'V'];
/** The RAM a profile starts with (profile V's programs are wholly in RAM, their stack at its top: lds-v.ld wants 1 MB) */
export const defaultRam = (profile: string): number => (profile === 'V' ? 16 * MB : 64 * KB);
/**
 * A new machine's timebase: profile V's board has a timer clock of its own (10 MHz, its device tree's
 * timebase-frequency), so MTIME counts real time as on the board; profile T's timer counts the core's cycles, as on
 * the template. The instruction timebase stays as a deterministic choice (as QEMU's icount)
 */
export const defaultTimebase = (profile: string): number => (profile === 'V' ? 10_000_000 : 0);
/** Profile V's modes: bare (M-mode, as before) and linux (S / U modes, Sv32, the A extension, the built-in SBI) */
export const MODES: readonly string[] = ['bare', 'linux'];
/** The RAM the Linux mode wants at least (a kernel and a busybox initramfs) */
export const LINUX_MIN_RAM = 32 * MB;
export const DEFAULT_BOOTARGS = 'console=ttyS0,115200 earlycon=sbi';
/** The default before the UART was timed: Linux takes 9600 baud from it, so a machine saved with it takes the new one */
const OLD_DEFAULT_BOOTARGS = 'console=ttyS0 earlycon=sbi';
/** The longest bootargs line kept */
export const BOOTARGS_MAX = 1024;
/** MTIME's rate: 0 counts instructions, the others are real time */
export const TIMEBASES: readonly number[] = [0, 10_000, 100_000, 1_000_000, 10_000_000];
/** The timebase the Linux mode switches to (from the instruction timebase): 10 MHz, as QEMU's virt machine */
export const LINUX_TIMEBASE_HZ = 10_000_000;

/** The command the window applies through the part's "machine" row */
export type MachineCommand =
  | { op: 'timebase'; hz: number }
  | { op: 'mode'; mode: string }
  | { op: 'ram'; bytes: number }
  | { op: 'bootargs'; text: string };

export interface OsMachinePartState {
  /** Memory map profile ('T' or 'V') */
  profile: string;
  romBytes: number;
  ramBytes: number;
  /** 0: instruction cycles; else Hz */
  timebaseHz: number;
  /** Profile V's mode ('bare' or 'linux'; profile T is always bare) */
  mode: string;
  /** chosen/bootargs of the Linux mode's device tree */
  bootargs: string;
  /** A built-in program (a preset's): an RV32 ELF, base64, loaded when the machine is made; undefined: none */
  elf?: string;
  /** Its file name in the window */
  elfName?: string;
  /** The built-in program starts by itself once loaded */
  autorun?: boolean;
  /**
   * A program the desktop app ships (BUILT_INS) instead of an ELF in the circuit: fetched with its data file when the
   * machine is made, then started (profile V, bare); undefined: none
   */
  builtIn?: string;
}

/** The programs the desktop app ships (electron/main.cjs lds-doom:read) */
export const BUILT_INS: readonly string[] = ['doom'];
/**
 * The share of the time the runner takes (OsRunner.duty): the default, and Doom's. Doom runs every slice back to back,
 * with only a zero-delay yield between them (the page still draws and takes input in between): measured in the app,
 * 30 MIPS instead of 24 and about a quarter more frames a second (os-machine-doom.md "Speed"). A duty between the two
 * gains nothing: a rest under about 4 ms is a nested setTimeout, which the browser makes 4 ms long
 */
export const DEFAULT_DUTY = 0.8;
export const DOOM_DUTY = 1;
export const runDuty = (s: OsMachinePartState): number => (s.builtIn === 'doom' ? DOOM_DUTY : DEFAULT_DUTY);

const pick = (v: unknown, list: readonly number[], fallback: number): number => (typeof v === 'number' && list.includes(v) ? v : fallback);

export function machineState(comp: CircuitComponentInstance): OsMachinePartState {
  const s = comp.state.part as Partial<OsMachinePartState> | undefined;
  const profile = typeof s?.profile === 'string' && PROFILES.includes(s.profile) ? s.profile : 'T';
  return {
    profile,
    romBytes: pick(s?.romBytes, ROM_SIZES, 64 * KB),
    ramBytes: pick(s?.ramBytes, RAM_SIZES, defaultRam(profile)),
    timebaseHz: pick(s?.timebaseHz, TIMEBASES, defaultTimebase(profile)),
    mode: profile === 'V' && s?.mode === 'linux' ? 'linux' : 'bare',
    bootargs: typeof s?.bootargs === 'string' && s.bootargs !== OLD_DEFAULT_BOOTARGS ? s.bootargs.slice(0, BOOTARGS_MAX) : DEFAULT_BOOTARGS,
    ...(typeof s?.elf === 'string' && s.elf ? { elf: s.elf, elfName: typeof s.elfName === 'string' ? s.elfName : 'program.elf', autorun: s.autorun === true } : {}),
    ...(profile === 'V' && typeof s?.builtIn === 'string' && BUILT_INS.includes(s.builtIn) ? { builtIn: s.builtIn, autorun: s.autorun === true } : {}),
  };
}

/** The machine runs in the Linux mode */
export const isLinux = (s: OsMachinePartState): boolean => s.profile === 'V' && s.mode === 'linux';

/** The state patch for a new mode: the Linux mode takes at least LINUX_MIN_RAM */
export function modePatch(s: OsMachinePartState, mode: string): Partial<OsMachinePartState> | null {
  if (!MODES.includes(mode) || s.profile !== 'V') return null;
  if (mode !== 'linux') return { mode };
  return {
    mode,
    ...(s.ramBytes < LINUX_MIN_RAM ? { ramBytes: LINUX_MIN_RAM } : {}),
    // Linux keeps time by its timer (uptime, sleep, timestamps): a real-time timebase, unless one was chosen already
    ...(s.timebaseHz === 0 ? { timebaseHz: LINUX_TIMEBASE_HZ } : {}),
  };
}

export function withMachineState(comp: CircuitComponentInstance, patch: Partial<OsMachinePartState>): CircuitComponentInstance {
  return { ...comp, state: { ...comp.state, part: { ...machineState(comp), ...patch } satisfies OsMachinePartState } };
}

export function machineName(comp: CircuitComponentInstance): string {
  return socPartName(comp.label, partName(PART_ID), comp.x, comp.y);
}

/** A new part: the defaults and no label */
export function newMachine(comp: CircuitComponentInstance): CircuitComponentInstance {
  const next = withMachineState(comp, {});
  return comp.label === partName(PART_ID) ? { ...next, label: '' } : next;
}

/** "64 KB", "1 MB" */
export const sizeText = (bytes: number): string => (bytes >= MB ? `${bytes / MB} MB` : `${bytes / KB} KB`);
