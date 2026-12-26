// The OS machine part's state (comp.state.part, JSON-safe): the memory map profile, the ROM and RAM sizes and the
// timebase of MTIME. The machine itself (core, memories, devices, the loaded program, the terminal) lives in the
// run-time object of runtime.ts, keyed by the component id. Geometry of the body.
import type { CircuitComponentInstance } from '../../types/circuit';
import { partName } from '../registry';
import { socPartName } from '../shared/socRuntime';
import { PART_ID } from './id';

/** Body: a title bar, the status line and the terminal's screen (80 x 24 cells of 5 x 10) */
export const BODY_WIDTH = 420;
export const BODY_HEIGHT = 300;
export const SCREEN_X = 10;
export const SCREEN_Y = 50;
export const CELL_W = 5;
export const CELL_H = 10;
export const SCREEN_COLS = 80;
export const SCREEN_ROWS = 24;

const KB = 1024;
const MB = 1024 * KB;
export const ROM_SIZES: readonly number[] = [64 * KB, 128 * KB, 256 * KB, 512 * KB, 1 * MB];
export const RAM_SIZES: readonly number[] = [64 * KB, 256 * KB, 1 * MB, 4 * MB, 16 * MB, 64 * MB];
/** Memory map profiles: T (the template's map, ROM + RAM), V (QEMU virt-like, RAM only) */
export const PROFILES: readonly string[] = ['T', 'V'];
/** The RAM a profile starts with (profile V's programs are wholly in RAM, their stack at its top: lds-v.ld wants 1 MB) */
export const defaultRam = (profile: string): number => (profile === 'V' ? 16 * MB : 64 * KB);
/** MTIME's rate: 0 counts instructions, the others are real time */
export const TIMEBASES: readonly number[] = [0, 10_000, 100_000, 1_000_000, 10_000_000];

/** The command the window applies through the part's "machine" row */
export type MachineCommand = { op: 'timebase'; hz: number };

export interface OsMachinePartState {
  /** Memory map profile ('T' or 'V') */
  profile: string;
  romBytes: number;
  ramBytes: number;
  /** 0: instruction cycles; else Hz */
  timebaseHz: number;
}

const pick = (v: unknown, list: readonly number[], fallback: number): number => (typeof v === 'number' && list.includes(v) ? v : fallback);

export function machineState(comp: CircuitComponentInstance): OsMachinePartState {
  const s = comp.state.part as Partial<OsMachinePartState> | undefined;
  const profile = typeof s?.profile === 'string' && PROFILES.includes(s.profile) ? s.profile : 'T';
  return {
    profile,
    romBytes: pick(s?.romBytes, ROM_SIZES, 64 * KB),
    ramBytes: pick(s?.ramBytes, RAM_SIZES, defaultRam(profile)),
    timebaseHz: pick(s?.timebaseHz, TIMEBASES, 0),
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
