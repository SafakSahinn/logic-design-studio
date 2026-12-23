// A circuit of the RV32I template family with a compiled program in it, loaded as the program window loads one: the
// image in the ROM and the RAM, kept for RESET, with its symbols for the debugger (rv32iProgram/load.ts,
// withRv32iImage). The presets of the built-in chips on the expansion bus open this way, running their sample.
import { withRv32iImage } from '../../rv32iProgram/load';
import type { Rv32iTemplate } from './template';
import type { PeriphImage } from './periphImages';

export function withProgramImage(t: Rv32iTemplate, image: PeriphImage | undefined): Rv32iTemplate {
  if (!image) return t;
  const components = withRv32iImage(t.components, { rom: image.rom, ram: image.ram, romBytes: 0, ramBytes: 0, entry: 0, symbols: [...image.symbols] });
  if (!Array.isArray(components)) throw new Error(`program image: ${components.code}`);
  return { ...t, components };
}
