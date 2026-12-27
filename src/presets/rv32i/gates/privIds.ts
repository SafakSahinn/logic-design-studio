// Ids of the gate-level twins of the privileged variant's five unit ICs (docs/design/v4-gate-priv.md), next to the
// RTL ones (privUnits.ts: sub_rv32i_<unit>_v1) and the plain gate-level units (alu.ts: sub_rv32i_<unit>_gate_v2).
export const RV32I_PRIV_GATE_IC_VERSION = 1;

export const RV32I_PRIV_GATE_IC_IDS = {
  pdec: `sub_rv32i_pdec_gate_v${RV32I_PRIV_GATE_IC_VERSION}`,
  trap: `sub_rv32i_trap_gate_v${RV32I_PRIV_GATE_IC_VERSION}`,
  csr: `sub_rv32i_csr_gate_v${RV32I_PRIV_GATE_IC_VERSION}`,
  ppcu: `sub_rv32i_ppcu_gate_v${RV32I_PRIV_GATE_IC_VERSION}`,
  timer: `sub_rv32i_timer_gate_v${RV32I_PRIV_GATE_IC_VERSION}`,
} as const;

/** Ids of the gate-level twins of the ROM data port's two ICs (romPort.ts: sub_rv32i_romp_v1, sub_rv32i_afault_v1) */
export const RV32I_ROM_PORT_GATE_IC_IDS = {
  romp: `sub_rv32i_romp_gate_v${RV32I_PRIV_GATE_IC_VERSION}`,
  afault: `sub_rv32i_afault_gate_v${RV32I_PRIV_GATE_IC_VERSION}`,
} as const;
