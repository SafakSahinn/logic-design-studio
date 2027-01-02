// The ROM data port, a template option (v4, LDS-M profile v1.1 section 7; docs/design/lds-m-profile.md): with it the
// data bus reads the ROM too, so a program can keep its constant tables (.rodata) in the ROM and an XIP image (Zephyr)
// can copy its .data out of the ROM at boot. Off by default: without it the template stays Harvard and every preset,
// image and test is as before.
//
// What the option changes on the template (template.ts, privTemplate.ts):
//   - IMEM becomes a dual-port memory part (the dual-port RAM) whose write enables are tied to 0, so it is a ROM with
//     two read ports: port 0 fetches at PC[15:2] as before, port 1 reads the data word at address bits 15:2 (with
//     the 128 KB ROM option, romKb, both read bits 16:2);
//   - ROMP, a new unit IC, selects the ROM for a load from 0x0xxx_xxxx (address bits 31:28 = 0; the ROM repeats
//     over the region as the RAM's 64 KB do over theirs), so LB / LH / LW / LBU / LHU read the ROM through the LSU as
//     they read the RAM;
//   - a store to the ROM region: on the plain template it is ignored (BUS gives it no write enable, as before); on the
//     privileged variant it is a store access fault, mcause 7, through AFAULT, a new unit IC between TRAP and the
//     rest (TRAP's own ports and behaviour are unchanged): the store writes nothing, the trap goes to mtvec, or with
//     mtvec = 0 the core halts with the PC on the store. mtval reads 0, as for every T-circuit trap.
// The existing unit ICs keep their ports and their behaviour. Their gate-level twins are in gates/romPort.ts.
import type { CircuitComponentInstance, CustomSubcircuit } from '../../types/circuit';
import { configureArith, configureRam } from '../../utils/componentModel';
import { Sheet, type Pin } from './sheet';

export const RV32I_ROM_PORT_IC_VERSION = 1;
const icId = (name: string) => `sub_rv32i_${name}_v${RV32I_ROM_PORT_IC_VERSION}`;

export const RV32I_ROM_PORT_IC_IDS = { romp: icId('romp'), afault: icId('afault') } as const;

/** Labels of the option's parts (IMEM keeps the template's label and id) */
export const RV32I_ROM_PORT_LABELS = { romp: 'ROMP', afault: 'AFAULT' } as const;

/** mcause of a store access fault (profile section 4) */
export const RV32I_STORE_ACCESS_FAULT = 7;

/** ROMP: a load or store in the ROM region (address bits 31:28 = 0) */
function romp(): CustomSubcircuit {
  const s = new Sheet('romp');
  const addr = s.input('ADDR', 32);
  const memw = s.input('MEMW');
  s.col(1);
  const [region] = s.slice(addr, 32, [[28, 31]], 'addr[31:28]');
  s.col(2);
  const cmp = s.add('comparator', { label: 'ROM region', configure: (c) => configureArith(c, { width: 4 }), state: { arithMode: 'unsigned' } });
  s.link(region, [cmp, 'a']);
  s.link(s.constant(0, 4), [cmp, 'b']);
  const romSel: Pin = [cmp, 'eq'];
  s.col(3);
  const fault = s.gate('and', [memw, romSel], 1, [], 'store to ROM');
  s.output('ROMSEL', romSel);
  s.output('SFAULT', fault);
  return s.toSubcircuit(
    RV32I_ROM_PORT_IC_IDS.romp,
    'RV32I ROM Data Port Select',
    'RV-ROMP',
    'ROM data port select: ROMSEL when the address is in the ROM region (bits 31:28 = 0), so a load reads the ROM\'s second (data) port; SFAULT when MEMW is set there (a store to the ROM).',
    '#a16207',
  );
}

/**
 * AFAULT: TRAP's outputs with the store access fault added. A store to the ROM (SFAULT), when TRAP takes no exception
 * and does not halt for the instruction already, is an exception with mcause 7; with mtvec = 0 it halts and holds
 * the PC instead. Every other trap passes through unchanged.
 */
function afault(): CustomSubcircuit {
  const s = new Sheet('afault');
  const exc = s.input('EXC');
  const eCause = s.input('ECAUSE', 32);
  const kill = s.input('KILL');
  const halt = s.input('HALT');
  const hold = s.input('HOLD');
  const sfault = s.input('SFAULT');
  const mtvec = s.input('MTVEC', 32);
  s.col(1);
  const cmp = s.add('comparator', { label: 'mtvec = 0: no handler', configure: (c) => configureArith(c, { width: 32 }), state: { arithMode: 'unsigned' } });
  s.link(mtvec, [cmp, 'a']);
  s.link(s.constant(0, 32), [cmp, 'b']);
  const tvz: Pin = [cmp, 'eq'];
  s.col(2);
  const fault = s.gate('and', [sfault, exc, halt], 1, [1, 2], 'store access fault');
  const taken = s.gate('and', [fault, tvz], 1, [1], 'take it');
  const stop = s.gate('and', [fault, tvz], 1, [], 'no handler');
  s.col(3);
  s.output('EXC', s.gate('or', [exc, taken]));
  s.output('ECAUSE', s.mux(fault, 1, [eCause, s.constant(RV32I_STORE_ACCESS_FAULT, 32)], 32, 'cause'), 32);
  s.output('KILL', s.gate('or', [kill, fault]));
  s.output('HALT', s.gate('or', [halt, stop]));
  s.output('HOLD', s.gate('or', [hold, stop]));
  s.output('FAULT', fault);
  return s.toSubcircuit(
    RV32I_ROM_PORT_IC_IDS.afault,
    'RV32I Store Access Fault',
    'RV-AFAULT',
    'Store access fault: TRAP\'s EXC, ECAUSE, KILL, HALT and HOLD, with a store to the ROM (SFAULT) added as an exception of cause 7 when the instruction traps for nothing else; the store is killed, and with mtvec = 0 the core halts on it. FAULT shows the fault.',
    '#b91c1c',
  );
}

/** The option's two unit ICs by name */
export type Rv32iRomPortUnits = Record<keyof typeof RV32I_ROM_PORT_IC_IDS, CustomSubcircuit>;

let built: Rv32iRomPortUnits | null = null;

/** The option's two unit ICs (built once) */
export function rv32iRomPortUnits(): Rv32iRomPortUnits {
  built ??= { romp: romp(), afault: afault() };
  return built;
}

/**
 * IMEM with two read ports: a dual-port memory part with both write enables tied to 0 and an asynchronous read, its
 * port 0 the fetch (`a` / `d`), port 1 the data port (`a1` / `d1`). The caller links the addresses.
 */
export function addDualPortImem(s: Sheet, label: string, id: string, addrBits: number, pages: Record<string, number[]>): CircuitComponentInstance {
  const rom = s.add('dualRam', {
    label,
    id,
    configure: (c) => configureRam(c, { addrWidth: addrBits, dataWidth: 32 }),
    state: { ramAsyncRead: true, memPages: pages },
  });
  const off = s.constant(0, 1, 'no writes');
  const on = s.constant(1, 1, '1');
  const zero = s.constant(0, 32, '0');
  for (const p of ['', '1']) {
    s.link(off, [rom, `we${p}`]);
    s.link(off, [rom, `clk${p}`]);
    s.link(on, [rom, `oe${p}`]);
    s.link(zero, [rom, `din${p}`]);
  }
  return rom;
}
