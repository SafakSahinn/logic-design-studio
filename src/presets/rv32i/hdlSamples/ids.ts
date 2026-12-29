// v6 M7: the ids the samples "SERV from Verilog" and "PicoRV32 from Verilog" are built with, shared by the presets
// (index.ts) and their generator (tests/v6-cpu/samples.ts).

/** The sample's Verilog Entity part (Sheet prefix rv + "hdl"): its ICs are generated from source part:<this> */
export const HDL_SAMPLE_PART_ID = 'rv_hdl';

/** createdAt of the shipped ICs (fixed, so a generation writes the same files): 2026-12-29 */
export const HDL_SAMPLE_CREATED_AT = Date.UTC(2026, 11, 29);
