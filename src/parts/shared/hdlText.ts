// Small text helpers of the Verilog / VHDL output shared by the HDL generator and the registry parts' hdl() hooks
// (moved out of utils/hdlGenerator.ts in Aşama 7e-8).

/** A plain signal name, optionally with one bit index (Verilog name[3], VHDL name(3)): edge and sensitivity lists need one */
export function isHdlSignalName(e: string): boolean {
  return /^[a-z][a-z0-9_]*(\[\d+\]|\(\d+\))?$/.test(e);
}

/**
 * Verilog only: at time 0 a clock settling from x to 0 / 1 is not an edge (Logisim, the simulator and VHDL
 * rising_edge see none, but Verilog's posedge fires, e.g. on a ripple counter's ~q). The body of an
 * edge-triggered block whose first event is its clock runs at time 0 only for an active asynchronous control.
 * Simulation only: synthesis tools define SYNTHESIS.
 */
export function vPowerUpGuard(events: string, lines: string[]): string[] {
  const asyncs = events
    .split(' or ')
    .slice(1)
    .map((e) => {
      const [edge, sig] = e.trim().split(/\s+/);
      return `${sig} === 1'b${edge === 'negedge' ? 0 : 1}`;
    });
  return ['`ifndef SYNTHESIS', `if (${['$time != 0', ...asyncs].join(' || ')}) begin`, '`endif', ...lines.map((l) => `  ${l}`), '`ifndef SYNTHESIS', 'end', '`endif'];
}
