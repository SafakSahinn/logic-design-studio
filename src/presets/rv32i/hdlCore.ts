// v6 milestone M5 (docs/design/v6-hdl-to-gates.md sections 10 - 11): a CPU written in Verilog (SERV, PicoRV32),
// turned into a tree of gate-library ICs by hdlToGates (src/gatesynth), in the RV32I console: the template's ROM, RAM
// and memory-mapped I/O (template.ts) around it in place of the template's own single-cycle core.
//
// The console bus. Each core is wrapped in a small Verilog bus adapter (the samples below), generated together with
// the core, so the console sees one interface whatever the core:
//   adr[31:0]   byte address of the access (the instruction fetch or the load / store)
//   wdat[31:0]  store data, on its byte lanes;  be[3:0] the lanes a store writes
//   we          a store: the console writes wdat at the next rising edge (RAM byte lanes, or an MMIO register)
//   rdat[31:0]  the word at adr, read without a clock (ROM, RAM, MMIO), as the template's memories read
//   fetch, ack  the access is an instruction fetch; it completes at the next rising edge (for the tests' PC trace)
//   sys         the core has finished: it executed an ECALL or EBREAK (it asks for the next fetch after one, the
//               trap handler's; or, PicoRV32, its trap output); the console halts
//   hold        from the console, halted: complete no more accesses (SERV waits on its bus; PicoRV32 is held in
//               reset, which keeps its registers: it may have fetched one instruction ahead, see below)
//   rst         the console's RESET; the adapter adds a power-on reset of its own (flip-flops start at 0)
// An access completes one cycle after the core asks (a registered acknowledge), so the memories' asynchronous read has
// the whole cycle. The ECALL / EBREAK fetch completes like any other: PicoRV32 fetches the next instruction before it
// makes a load's or store's data access, so a core stopped at that fetch would never finish the load before it.
// Memory map as the template's: ROM 0x0000_0000 (stores ignored, loads read it), RAM 0x1000_0000,
// MMIO 0xF000_0000 (OUT, TTY, switches, cycles, EXIT; the expansion bus at 0xF000_1000 is not wired here).
import type { CircuitComponentInstance, CircuitWire, CustomSubcircuit } from '../../types/circuit';
import { configureMem, configureRam } from '../../utils/componentModel';
import { createSubcircuitInstance } from '../../utils/subcircuitManager';
import type { GateBuild } from '../../gatesynth';
import { withState } from '../../parts/verilogEntity/model';
import { Sheet, type Pin } from './sheet';
import { closeMmioRead, memPagesOf, rv32iMmio } from './template';
import { RV32I_LABELS, RV32I_MEM_ADDR_BITS, RV32I_MMIO } from './memoryMap';

/** The adapters' common part: the registered acknowledge, ECALL / EBREAK on a fetch, the power-on reset */
const BUS_CORE = `
// LDS console bus (src/presets/rv32i/hdlCore.ts): one access at a time, acknowledged a cycle after it is asked for.
// ECALL_FETCH: the core has finished once it asks for a fetch after fetching an ECALL / EBREAK (for a core that
// fetches no instruction it may drop); else only its trap input says so
module lds_bus_ack #(parameter ECALL_FETCH = 1) (input clk, input rst, input hold, input cyc, input fetch, input [31:0] rdat, input trap,
                   output ack, output sys, output core_rst);
  reg ack_r = 1'b0;
  reg ecall = 1'b0;
  reg [1:0] por = 2'b00;
  // (two cycles of reset after power-on: the flip-flops start at 0, the cores need a reset to start)
  always @(posedge clk) if (!por[1]) por <= por + 2'b01;
  assign core_rst = rst | ~por[1];
  // an ECALL / EBREAK fetched: the next fetch the core asks for is the trap handler's
  always @(posedge clk)
    if (core_rst) ecall <= 1'b0;
    else if (ECALL_FETCH && cyc && fetch && ack_r && (rdat == 32'h00000073 || rdat == 32'h00100073)) ecall <= 1'b1;
  assign sys = (ecall & cyc & fetch) | trap;
  always @(posedge clk)
    if (core_rst) ack_r <= 1'b0;
    else ack_r <= cyc & ~ack_r & ~hold & ~sys;
  assign ack = ack_r;
endmodule
`;

/** The SERV adapter (top module lds_serv): SERV's Wishbone instruction and data buses on the console bus */
export const SERV_ADAPTER_V = `${BUS_CORE}
// SERV (serv_rf_top, github.com/olofk/serv) on the LDS console bus. SERV never asks on both buses at once (as its own
// serv_arbiter assumes): the instruction bus has the address while it asks.
module lds_serv(input clk, input rst, input hold, input [31:0] rdat,
                output [31:0] adr, output [31:0] wdat, output [3:0] be, output we, output fetch, output ack, output sys);
  wire [31:0] ibus_adr, dbus_adr, dbus_dat;
  wire [3:0] dbus_sel;
  wire ibus_cyc, dbus_cyc, dbus_we, core_rst;
  wire cyc = ibus_cyc | dbus_cyc;
  lds_bus_ack bus(.clk(clk), .rst(rst), .hold(hold), .cyc(cyc), .fetch(ibus_cyc), .rdat(rdat), .trap(1'b0),
                  .ack(ack), .sys(sys), .core_rst(core_rst));
  serv_rf_top #(.RESET_PC(32'd0)) cpu(
    .clk(clk), .i_rst(core_rst), .i_timer_irq(1'b0),
    .o_ibus_adr(ibus_adr), .o_ibus_cyc(ibus_cyc), .i_ibus_rdt(rdat), .i_ibus_ack(ack & ibus_cyc),
    .o_dbus_adr(dbus_adr), .o_dbus_dat(dbus_dat), .o_dbus_sel(dbus_sel), .o_dbus_we(dbus_we), .o_dbus_cyc(dbus_cyc),
    .i_dbus_rdt(rdat), .i_dbus_ack(ack & dbus_cyc & ~ibus_cyc),
    .o_ext_rs1(), .o_ext_rs2(), .o_ext_funct3(), .i_ext_rd(32'd0), .i_ext_ready(1'b0), .o_mdu_valid());
  assign fetch = ibus_cyc;
  assign adr = ibus_cyc ? ibus_adr : dbus_adr;
  assign wdat = dbus_dat;
  assign be = dbus_sel;
  assign we = ack & dbus_cyc & ~ibus_cyc & dbus_we;
endmodule
`;

/** The PicoRV32 adapter (top module lds_pico): PicoRV32's native memory interface on the console bus */
export const PICO_ADAPTER_V = `${BUS_CORE}
// PicoRV32 (github.com/YosysHQ/picorv32, default parameters) on the LDS console bus: mem_valid asks, mem_ready is the
// acknowledge, a store has a nonzero mem_wstrb. ECALL / EBREAK make it trap (no IRQs): it stops by itself. It fetches
// the instruction after a branch before it knows the branch is taken (and drops it), so a fetched ECALL is no halt
module lds_pico(input clk, input rst, input hold, input [31:0] rdat,
                output [31:0] adr, output [31:0] wdat, output [3:0] be, output we, output fetch, output ack, output sys);
  wire mem_valid, mem_instr, core_rst, trap;
  wire [3:0] mem_wstrb;
  lds_bus_ack #(.ECALL_FETCH(0)) bus(.clk(clk), .rst(rst), .hold(hold), .cyc(mem_valid), .fetch(mem_instr), .rdat(rdat), .trap(trap),
                  .ack(ack), .sys(sys), .core_rst(core_rst));
  // (held in reset while the console is halted: its registers keep their values, it writes none)
  picorv32 cpu(
    .clk(clk), .resetn(~(core_rst | hold)), .trap(trap),
    .mem_valid(mem_valid), .mem_instr(mem_instr), .mem_ready(ack), .mem_addr(adr), .mem_wdata(wdat),
    .mem_wstrb(mem_wstrb), .mem_rdata(rdat),
    .mem_la_read(), .mem_la_write(), .mem_la_addr(), .mem_la_wdata(), .mem_la_wstrb(),
    .pcpi_valid(), .pcpi_insn(), .pcpi_rs1(), .pcpi_rs2(),
    .pcpi_wr(1'b0), .pcpi_rd(32'd0), .pcpi_wait(1'b0), .pcpi_ready(1'b0),
    .irq(32'd0), .eoi(), .trace_valid(), .trace_data());
  assign fetch = mem_valid & mem_instr;
  assign be = mem_wstrb;
  assign we = ack & mem_valid & (|mem_wstrb);
endmodule
`;

export type Rv32iHdlCoreName = 'serv' | 'pico';
/** The adapter's Verilog and its top module, by core */
export const RV32I_HDL_ADAPTERS: Record<Rv32iHdlCoreName, { top: string; source: string }> = {
  serv: { top: 'lds_serv', source: SERV_ADAPTER_V },
  pico: { top: 'lds_pico', source: PICO_ADAPTER_V },
};

export interface Rv32iHdlConsole {
  components: CircuitComponentInstance[];
  wires: CircuitWire[];
  subcircuits: CustomSubcircuit[];
}

/**
 * The console around a generated core (`core`: hdlToGates of a core's files and its adapter, the adapter the top
 * module): `program` (words from address 0) in the ROM, `data` (words) in the RAM. Part ids as the template's
 * (rv_imem, rv_dmem, rv_halted, rv_tty, rv_out, rv_exit, ...); the core is rv_core
 */
export interface Rv32iHdlConsoleOptions {
  /** The clock's own rate (the samples': the toolbar's 1 Hz would show nothing for minutes) */
  clockHz?: number;
  /**
   * A Verilog Entity part beside the core holding its Verilog (the samples': id rv_hdl, so "Expand to gates" on it
   * regenerates the core's ICs); its inputs are left open, it takes no part in the run
   */
  verilog?: { text: string; label: string };
}

export function rv32iHdlConsole(core: GateBuild, program: readonly number[], data: readonly number[] = [], options: Rv32iHdlConsoleOptions = {}): Rv32iHdlConsole {
  const s = new Sheet('rv');
  s.col(0);
  const clk: Pin = [s.add('clock', { label: 'CLK', id: 'clk', ...(options.clockHz ? { state: { clockRateHz: options.clockHz } } : {}) }), 'out'];
  const rst: Pin = [s.add('pushbutton', { label: RV32I_LABELS.reset, id: 'reset' }), 'out'];
  const haltReg = s.add('register', { label: RV32I_LABELS.halt, id: 'halted', configure: (c) => configureMem(c, { width: 1 }) });
  const run = s.not([haltReg, 'q']);

  s.col(1);
  const ic = s.placeIc((x, y) => ({ ...createSubcircuitInstance(core.top, x, y), id: 'rv_core', label: core.top.name }));
  // (the ports hdlToGates adds: the constants, and each data port from the same signal as its design port)
  const design: Record<string, Pin> = { clk, rst, hold: [haltReg, 'q'] };
  if (core.onePort) s.link(s.constant(1, 1, '1'), ic.pin(core.onePort));
  if (core.zeroPort) s.link(s.constant(0, 1, '0'), ic.pin(core.zeroPort));
  for (const [name, pin] of Object.entries(design)) s.link(pin, ic.pin(name));
  for (const [extra, port] of Object.entries(core.dataPorts)) {
    if (!design[port]) throw new Error(`rv32iHdlConsole: data port ${extra} mirrors ${port}, which the console does not drive`);
    s.link(design[port], ic.pin(extra));
  }
  if (options.verilog) {
    const { text, label } = options.verilog;
    s.add('verilogEntity', { label, id: 'hdl', configure: (c) => withState(c, { verilog: text, parameters: '' }).comp });
  }
  const adr = ic.pin('adr');
  const wdat = ic.pin('wdat');
  const we = ic.pin('we');

  // the region: address bits 31 and 28 (0x0 ROM, 0x1 RAM, 0xF MMIO; the template decodes the same bits)
  s.col(2);
  const [a12, a28, a31] = s.slice(adr, 32, [[12, 12], [28, 28], [31, 31]], 'region');
  const [word] = s.slice(adr, 32, [[2, 2 + RV32I_MEM_ADDR_BITS - 1]], 'adr[15:2]');
  const [mmioReg] = s.slice(adr, 32, [[2, 6]], 'adr[6:2]');
  const isRam = s.gate('and', [a28, a31], 1, [1], 'RAM');
  s.col(3);
  const rom = s.add('rom', {
    label: RV32I_LABELS.rom,
    id: 'imem',
    configure: (c) => configureRam(c, { addrWidth: RV32I_MEM_ADDR_BITS, dataWidth: 32 }),
    state: { memPages: memPagesOf(program) },
  });
  s.link(word, [rom, 'a']);
  const ram = s.add('ram', {
    label: RV32I_LABELS.ram,
    id: 'dmem',
    configure: (c) => configureRam(c, { addrWidth: RV32I_MEM_ADDR_BITS, dataWidth: 32, byteEnables: true }),
    state: { ramAsyncRead: true, ...(data.length ? { memPages: memPagesOf(data) } : {}) },
  });
  s.link(word, [ram, 'a']);
  s.link(wdat, [ram, 'din']);
  s.link(s.constant(1, 1, '1'), [ram, 'oe']);
  s.link(s.gate('and', [we, isRam]), [ram, 'we']);
  s.link(clk, [ram, 'clk']);
  s.slice(ic.pin('be'), 4, [[0, 0], [1, 1], [2, 2], [3, 3]], 'BE').forEach((p, i) => s.link(p, [ram, `be${i}`]));

  // MMIO: the template's registers (writes while not halted; a store to the expansion window, address bit 12, writes
  // none, as on the template without peripherals; a load there reads the registers: not decoded)
  const { sel, mmioRead } = rv32iMmio(s, { clk, rst, run, wdata: wdat, mmioWe: s.gate('and', [we, a31, a12], 1, [2], 'MMIO write'), mmioReg }, 4);
  // halt: the adapter's ECALL / EBREAK, or a write to EXIT
  s.col(0);
  s.link(s.constant(1, 1, '1'), [haltReg, 'd']);
  s.link(clk, [haltReg, 'clk']);
  s.link(rst, [haltReg, 'clr']);
  s.link(s.gate('and', [s.gate('or', [ic.pin('sys'), sel[RV32I_MMIO.EXIT / 4]]), run]), [haltReg, 'en']);

  // the word read: ROM, RAM or MMIO by the region
  s.col(2);
  const region = s.concat([[a28, 1], [a31, 1]], 'region');
  s.link(s.mux(region, 2, [[rom, 'd'], [ram, 'd'], mmioRead, mmioRead], 32, 'read'), ic.pin('rdat'));
  closeMmioRead(s, mmioRead[0]);
  s.finish();
  return { components: s.comps, wires: s.wires, subcircuits: core.defs };
}
