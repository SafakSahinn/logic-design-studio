/*
 * The UDB configuration of the LDS core "t" (tests/riscv-arch-test/suites.mjs ACT4_CORES), written by
 * tests/riscv-arch-test/act4.mjs in the form of udb-gen cfg-c-header:
 *   Extensions:     #define NAME_SUPPORTED and #define NAMEverPver_SUPPORTED
 *   Boolean params: #define UDB_NAME (present when true, absent when false)
 *   Integer params: #define UDB_NAME value and #define UDB_NAME_<value>
 *   Integer arrays: #define UDB_NAME_<value> (one per unique element, sorted)
 */

#ifndef UDB_CFG_LDS_T_H
#define UDB_CFG_LDS_T_H

/* Implemented extensions */
#define I_SUPPORTED
#define I2P1_SUPPORTED
#define M_SUPPORTED
#define M2P0_SUPPORTED
#define SM_SUPPORTED
#define SM1P12P0_SUPPORTED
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
#define UDB_NUM_PMP_ENTRIES 0
#define UDB_NUM_PMP_ENTRIES_0
#define UDB_PHYS_ADDR_WIDTH 32
#define UDB_PHYS_ADDR_WIDTH_32
#define UDB_PMP_GRANULARITY 2
#define UDB_PMP_GRANULARITY_2

#endif /* UDB_CFG_LDS_T_H */
