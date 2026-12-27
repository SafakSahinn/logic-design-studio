/*
 * The UDB configuration of the LDS core "su" (tests/riscv-arch-test/suites.mjs ACT4_CORES), written by
 * tests/riscv-arch-test/act4.mjs in the form of udb-gen cfg-c-header:
 *   Extensions:     #define NAME_SUPPORTED and #define NAMEverPver_SUPPORTED
 *   Boolean params: #define UDB_NAME (present when true, absent when false)
 *   Integer params: #define UDB_NAME value and #define UDB_NAME_<value>
 *   Integer arrays: #define UDB_NAME_<value> (one per unique element, sorted)
 */

#ifndef UDB_CFG_LDS_SU_H
#define UDB_CFG_LDS_SU_H

/* Implemented extensions */
#define A_SUPPORTED
#define A2P1P0_SUPPORTED
#define I_SUPPORTED
#define I2P1_SUPPORTED
#define M_SUPPORTED
#define M2P0_SUPPORTED
#define S_SUPPORTED
#define S1P12P0_SUPPORTED
#define SM_SUPPORTED
#define SM1P12P0_SUPPORTED
#define SV32_SUPPORTED
#define SV321P11P0_SUPPORTED
#define U_SUPPORTED
#define U1P0P0_SUPPORTED
#define ZAAMO_SUPPORTED
#define ZAAMO1P0P0_SUPPORTED
#define ZALRSC_SUPPORTED
#define ZALRSC1P0P0_SUPPORTED
#define ZICNTR_SUPPORTED
#define ZICNTR2P0P0_SUPPORTED
#define ZICSR_SUPPORTED
#define ZICSR2P0_SUPPORTED
#define ZIFENCEI_SUPPORTED
#define ZIFENCEI2P0_SUPPORTED
#define ZMMUL_SUPPORTED
#define ZMMUL1P0P0_SUPPORTED

/* Configuration parameters */
#define UDB_MTVEC_BASE_ALIGNMENT_DIRECT 4
#define UDB_MTVEC_BASE_ALIGNMENT_DIRECT_4
#define UDB_MTVEC_BASE_ALIGNMENT_VECTORED 4
#define UDB_MTVEC_BASE_ALIGNMENT_VECTORED_4
#define UDB_MTVEC_MODES_0
#define UDB_MTVEC_MODES_1
#define UDB_MXLEN 32
#define UDB_MXLEN_32
#define UDB_NUM_PMP_ENTRIES 16
#define UDB_NUM_PMP_ENTRIES_16
#define UDB_NUM_USABLE_PMP_ENTRIES 16
#define UDB_NUM_USABLE_PMP_ENTRIES_16
#define UDB_PHYS_ADDR_WIDTH 34
#define UDB_PHYS_ADDR_WIDTH_34
#define UDB_PMP_GRANULARITY 2
#define UDB_PMP_GRANULARITY_2
#define UDB_PMP_NA4_SUPPORTED
#define UDB_PMP_NAPOT_SUPPORTED
#define UDB_PMP_TOR_SUPPORTED
#define UDB_STVEC_BASE_ALIGNMENT_VECTORED 4
#define UDB_STVEC_BASE_ALIGNMENT_VECTORED_4
#define UDB_STVEC_MODES_0
#define UDB_STVEC_MODES_1

#endif /* UDB_CFG_LDS_SU_H */
