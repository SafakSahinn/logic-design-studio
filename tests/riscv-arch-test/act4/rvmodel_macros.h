// The ACT4 DUT macros of LDS (riscv-arch-test 4.x, README.md): Rv32imCore over one RAM at 0x8000_0000 (link.ld), run
// by tests/riscv-arch-test/run.ts. The test ends like on Sail, through HTIF: 1 written to `tohost` is a pass, 3 a
// failure; a console string goes out a character at a time (the character to tohost, then 0x0101_0000 to tohost + 4),
// which the runner prints. The groups LDS builds raise no interrupts, so the interrupt hooks are empty; an access
// to 0 gets no bus response, an access fault on the core and on Sail.
#ifndef _RVMODEL_MACROS_H
#define _RVMODEL_MACROS_H

#define RVMODEL_DATA_SECTION \
        .pushsection .tohost,"aw",@progbits;                \
        .balign 8; .global tohost; tohost: .dword 0;         \
        .balign 8; .global fromhost; fromhost: .dword 0;     \
        .popsection

#define STANDARD_SM_SUPPORTED

#define RVMODEL_HALT_PASS  \
  li x1, 1                ;\
  la t0, tohost           ;\
  write_tohost_pass:      ;\
    sw x1, 0(t0)          ;\
    sw x0, 4(t0)          ;\
    j write_tohost_pass   ;\

#define RVMODEL_HALT_FAIL \
  li x1, 3                ;\
  la t0, tohost           ;\
  write_tohost_fail:      ;\
    sw x1, 0(t0)          ;\
    sw x0, 4(t0)          ;\
    j write_tohost_fail   ;\

#define RVMODEL_IO_WRITE_STR(_R1, _R2, _R3, _STR_PTR)  \
1:                            ;\
  lbu _R1, 0(_STR_PTR)        ;\
  beqz _R1, 3f                ;\
  la _R2, tohost              ;\
  sw _R1, 0(_R2)              ;\
  li _R1, 0x01010000          ;\
  sw _R1, 4(_R2)              ;\
  addi _STR_PTR, _STR_PTR, 1  ;\
  j 1b                        ;\
3:

#define RVMODEL_ACCESS_FAULT_ADDRESS 0x00000000

#define RVMODEL_INTERRUPT_LATENCY 1
#define RVMODEL_TIMER_INT_SOON_DELAY 100

#define RVMODEL_SET_MEXT_INT(_R1, _R2)
#define RVMODEL_CLR_MEXT_INT(_R1, _R2)
#define RVMODEL_SET_MSW_INT(_R1, _R2)
#define RVMODEL_CLR_MSW_INT(_R1, _R2)
#define RVMODEL_SET_SEXT_INT(_R1, _R2)
#define RVMODEL_CLR_SEXT_INT(_R1, _R2)
#define RVMODEL_SET_SSW_INT(_R1, _R2)
#define RVMODEL_CLR_SSW_INT(_R1, _R2)

#endif // _RVMODEL_MACROS_H
