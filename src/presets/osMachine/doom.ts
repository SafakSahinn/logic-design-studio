// "OS machine: Doom" (Doom plan step 2; docs/design/os-machine-doom.md): one OS machine, profile V, bare M-mode, 64 MB
// of RAM, on the instruction timebase (Doom keeps its time by the goldfish RTC, the host's clock, so the timebase does
// not change its speed). No ELF in the circuit: builtIn 'doom' makes the machine fetch doom.elf and freedoom1.wad from
// the desktop app when it is made (src/parts/osMachine/builtIn.ts), put the WAD into the RAM as its data file and start
// Doom, the body saying it runs; the machine's window opens with the preset (openDialog; a double-click opens it again),
// its Display panel on. The web edition says Doom needs the desktop app. The user may load another IWAD through the
// window's Data file row.
import type { CircuitComponentInstance, CircuitWire } from '../../types/circuit';
import { Sheet } from '../rv32i/sheet';

export const OS_MACHINE_DOOM_PRESET_ID = 'os_machine_doom';
/** The machine's component id */
export const OS_MACHINE_DOOM_PART_ID = 'doom_os';

const MB = 1024 * 1024;

export function osMachineDoomPreset(): { components: CircuitComponentInstance[]; wires: CircuitWire[]; openDialog: string } {
  const sh = new Sheet('doom');
  sh.add('osMachine', {
    col: 0,
    id: 'os',
    state: { part: { profile: 'V', romBytes: 64 * 1024, ramBytes: 64 * MB, timebaseHz: 0, mode: 'bare', bootargs: '', builtIn: 'doom', autorun: true } },
  });
  sh.finish();
  if (!sh.comps.some((c) => c.id === OS_MACHINE_DOOM_PART_ID)) throw new Error(`doom preset: no part ${OS_MACHINE_DOOM_PART_ID}`);
  return { components: sh.comps, wires: sh.wires, openDialog: OS_MACHINE_DOOM_PART_ID };
}
