// Loading a program into the RV32I template (v2.0 step C-4b): an ELF (a compile result or a file) becomes the
// contents of the template's labelled ROM and RAM. Pure functions over the circuit's components; the canvas
// (CircuitSimulator) puts the result in its state and presses RESET.
//
// The linker script (toolchain/rv32i/lds-rv32i.ld) puts .text in the ROM at 0x0000_0000 and .rodata, .data and .bss
// in the RAM at 0x1000_0000, so a load is a plain copy: there is no copy loop in crt0. The loaded contents are kept
// beside the live ones (state.loadedPages), and the template's RESET button puts them back, so a run that changed
// the RAM starts again from the program as it was loaded.
import type { CircuitComponentInstance } from '../types/circuit';
import { getRamConfig, MEM_PAGE_SIZE } from '../parts/shared/ram';
import { EM_RISCV, ElfError, readElf } from '../soc/elf/reader';
import { programFromElf, type ProgramImage, type ProgramSymbol } from '../soc/program';
import { RV32I_LABELS, RV32I_MEM_ADDR_BITS, RV32I_RAM_BASE, RV32I_ROM_BASE } from '../presets/rv32i/memoryMap';

type Pages = Record<string, number[]>;

/** Bytes of the ROM and of the RAM (the template's default; its romKb option makes the ROM 128 KB) */
export const RV32I_MEM_BYTES = 4 << RV32I_MEM_ADDR_BITS;

/** Bytes of the template's ROM and RAM a program may fill */
export interface Rv32iMemSizes {
  rom: number;
  ram: number;
}

const DEFAULT_SIZES: Rv32iMemSizes = { rom: RV32I_MEM_BYTES, ram: RV32I_MEM_BYTES };

export interface Rv32iMemoryImage {
  rom: Pages;
  ram: Pages;
  /** Bytes the program puts in each (data and zero fill) */
  romBytes: number;
  ramBytes: number;
  entry: number;
  /** The program's symbols (functions, labels), for the debugger (C-5); kept in the ROM's state */
  symbols?: ProgramSymbol[];
}

/** Why a program cannot go into the template; code is a key of the rv32iProgram namespace ("load.error.<code>") */
export type Rv32iLoadProblem =
  | { code: 'elf'; elf: ElfError }
  | { code: 'outside'; params: { start: string; end: string } }
  | { code: 'entry'; params: { entry: string } }
  | { code: 'empty' }
  | { code: 'noTemplate' }
  | { code: 'manyTemplates' };

export type Rv32iImageResult = { ok: true; image: Rv32iMemoryImage } | { ok: false; problem: Rv32iLoadProblem };

export const hex32 = (v: number): string => `0x${(v >>> 0).toString(16).padStart(8, '0')}`;

/**
 * The ROM and RAM contents of a program; every byte must fall in one of the two (of `sizes`, the template's on the
 * canvas: rv32iMemSizesOf) and the entry must be the reset PC
 */
export function rv32iImage(program: ProgramImage, sizes: Rv32iMemSizes = DEFAULT_SIZES): Rv32iImageResult {
  const rom: Pages = {};
  const ram: Pages = {};
  let romBytes = 0;
  let ramBytes = 0;
  const put = (pages: Pages, offset: number, byte: number) => {
    if (byte === 0) return;
    const word = offset >>> 2;
    const k = String(Math.floor(word / MEM_PAGE_SIZE));
    const page = (pages[k] ??= new Array<number>(MEM_PAGE_SIZE).fill(0));
    const i = word % MEM_PAGE_SIZE;
    page[i] = (page[i] | (byte << (8 * (offset & 3)))) >>> 0;
  };
  for (const c of program.chunks) {
    const total = c.data.length + c.zeroFill;
    if (total === 0) continue;
    const start = c.address >>> 0;
    const end = start + total - 1;
    const inRom = start >= RV32I_ROM_BASE && end < RV32I_ROM_BASE + sizes.rom;
    const inRam = start >= RV32I_RAM_BASE && end < RV32I_RAM_BASE + sizes.ram;
    if (!inRom && !inRam) return { ok: false, problem: { code: 'outside', params: { start: hex32(start), end: hex32(end) } } };
    const pages = inRom ? rom : ram;
    const base = inRom ? RV32I_ROM_BASE : RV32I_RAM_BASE;
    for (let j = 0; j < c.data.length; j++) put(pages, start - base + j, c.data[j]);
    if (inRom) romBytes += total;
    else ramBytes += total;
  }
  if (romBytes === 0) return { ok: false, problem: { code: 'empty' } };
  if (program.entry >>> 0 !== RV32I_ROM_BASE) return { ok: false, problem: { code: 'entry', params: { entry: hex32(program.entry) } } };
  return { ok: true, image: { rom, ram, romBytes, ramBytes, entry: program.entry >>> 0, symbols: program.symbols } };
}

/** The ROM and RAM contents of an RV32I ELF executable */
export function rv32iImageFromElf(bytes: Uint8Array, sizes: Rv32iMemSizes = DEFAULT_SIZES): Rv32iImageResult {
  try {
    return rv32iImage(programFromElf(readElf(bytes, { machine: EM_RISCV, littleEndian: true })), sizes);
  } catch (e) {
    if (e instanceof ElfError) return { ok: false, problem: { code: 'elf', elf: e } };
    throw e;
  }
}

type C = CircuitComponentInstance;

// IMEM is a ROM part, or with the ROM data port option (presets/rv32i/romPort.ts) a dual-port memory part
const isRom = (c: C) => (c.type === 'rom' || c.type === 'dualRam') && c.label === RV32I_LABELS.rom;
const isRam = (c: C) => c.type === 'ram' && c.label === RV32I_LABELS.ram;

/** The template's RESET button: pressing it reloads a loaded program */
export const isRv32iReset = (c: C): boolean => c.type === 'pushbutton' && c.label === RV32I_LABELS.reset;

/** The template's ROM, RAM and RESET on the canvas (exactly one ROM and one RAM) */
export function findRv32iTemplate(components: readonly C[]): { rom: C; ram: C; reset: C | null } | Rv32iLoadProblem {
  const roms = components.filter(isRom);
  const rams = components.filter(isRam);
  if (roms.length === 0 || rams.length === 0) return { code: 'noTemplate' };
  if (roms.length > 1 || rams.length > 1) return { code: 'manyTemplates' };
  return { rom: roms[0], ram: rams[0], reset: components.find(isRv32iReset) ?? null };
}

/** Bytes of a memory part of the template, by its address width (the ROM 64 or 128 KB, the RAM 64 KB) */
export const rv32iMemBytesOf = (c: C | undefined): number => (c ? 4 << getRamConfig(c).addrWidth : RV32I_MEM_BYTES);

/** The sizes of the ROM and the RAM of the template on the canvas (the defaults without exactly one) */
export function rv32iMemSizesOf(components: readonly C[]): Rv32iMemSizes {
  const found = findRv32iTemplate(components);
  return 'code' in found ? DEFAULT_SIZES : { rom: rv32iMemBytesOf(found.rom), ram: rv32iMemBytesOf(found.ram) };
}

/**
 * The components with the image in the template's ROM and RAM, live and kept for RESET. The pages are shared
 * between the two: a run copies a page before it writes it (parts/shared/pages.ts).
 */
export function withRv32iImage(components: readonly C[], image: Rv32iMemoryImage): C[] | Rv32iLoadProblem {
  const found = findRv32iTemplate(components);
  if ('code' in found) return found;
  return components.map((c) => {
    if (c === found.rom) return { ...c, state: { ...c.state, memPages: image.rom, loadedPages: image.rom, programSymbols: image.symbols ?? [] } };
    if (c === found.ram) return { ...c, state: { ...c.state, memPages: image.ram, loadedPages: image.ram } };
    return c;
  });
}

/** The components with every loaded program's contents back in its memory (RESET); the same array when none has one */
export function withLoadedPagesRestored(components: readonly C[]): readonly C[] {
  if (!components.some((c) => c.state.loadedPages && c.state.memPages !== c.state.loadedPages)) return components;
  return components.map((c) =>
    c.state.loadedPages && c.state.memPages !== c.state.loadedPages ? { ...c, state: { ...c.state, memPages: c.state.loadedPages } } : c,
  );
}
