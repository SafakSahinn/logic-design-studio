# riscv-arch-test on Rv32imCore

The official [RISC-V architectural tests](https://github.com/riscv-non-isa/riscv-arch-test) on the fast core
`Rv32imCore` (`src/soc/rv32im`), checked against the official reference model,
[Sail RISC-V](https://github.com/riscv/sail-riscv), run with the same configuration as the core. Two cores:

| Core | What | Options |
| --- | --- | --- |
| `t` | profile T ([the LDS-M profile](../../docs/design/lds-m-profile.md)): RV32IM, Zicsr, Zifencei, Zicntr, M-mode only, no PMP | none |
| `su` | the Linux-class core: RV32IMA, M / S / U, Sv32 (no ASIDs), 16 PMP entries (grain 4 bytes) | `RV32IMA_SU` |

Two releases of the suite, which work differently:

- **3.10.0**, the last signature-based release (the riscof flow). Each test is built once (`elf/`); Sail runs it and
  dumps the words between `begin_signature` and `end_signature` (`golden/<core>/<test>.sig`); the runner runs the
  same ELF on the core and compares the same words.
- **4.1.0**, ACT4 (the current framework). The test is built with Sail's macros, Sail gives its signature
  (`act4/golden/<core>/<test>.sig.gz`), and the test is built again with those values in it: a self-checking ELF
  (`act4/elf/<core>/<test>.elf.gz`) that compares every result as it goes and ends with pass or fail, printing where
  it failed. `act4.mjs` does what the suite's own framework does (`framework/src/act/build_plan.py`), without its UDB
  step (Ruby): the configuration header it would generate is written from `suites.mjs` `ACT4_CORES`
  (`act4/<core>/rvtest_config.h`, the udb-gen `cfg-c-header` form), and the tests are selected by the framework's
  rules (`select_tests.py`: required extensions, params).

```sh
npm run test:riscv-arch-test                          # every run; exits with 1 on any failure
npm run test:riscv-arch-test -- --suite=3             # 3.10.0 only (--suite=4: 4.1.0 only)
npm run test:riscv-arch-test -- --core=su --group=Sv  # one core, one group
npm run test:riscv-arch-test -- --only=sv32_satp      # tests whose name starts with this
```

The ELFs, the signatures and the test lists are committed, so the test needs neither a compiler nor Sail. A test
whose ELF is missing is reported as skipped.

## Rebuilding

Needs clang + ld.lld (`$LDS_CLANG`, else the bundled `build/llvm`), git, and Sail: a Linux x86-64 binary, run in WSL
on Windows (`wsl -e`), directly elsewhere. Without `$LDS_SAIL` (its Linux path) the scripts download the pinned
release once into `~/.cache/lds-sail-riscv-0.17.1` (in WSL) with curl and tar. The suite checkouts are cloned into
the temporary folder (`lds-riscv-arch-test-<tag>`) unless `--src=` (or `$LDS_ARCH_TEST_SRC`, `$LDS_ACT4_SRC`) names one.

```sh
node tests/riscv-arch-test/build.mjs     # 3.10.0: elf/ and elf/tc/ (--check: build into a temporary folder and compare)
node tests/riscv-arch-test/golden.mjs    # 3.10.0: golden/ (t, su, tc) from Sail (--check: compare)
node tests/riscv-arch-test/act4.mjs      # 4.1.0: act4/elf, act4/golden, act4/<core>.tests (--check: compare)
```

All three are reproducible: `--check` gives the committed files byte for byte (signatures compared line by line).

## Versions

| What | Version |
| --- | --- |
| riscv-arch-test 3.10.0 | `fc32e41d49480fd99ba0a192dfff9c3319b44873` (2024-11-05) |
| riscv-arch-test 4.1.0 | `6e8a45123f14cebfb3df151a0e7b849b4389b33b` (2026-09-08) |
| Sail RISC-V | 0.17.1 release binary (2026-12-08), `sail-riscv-Linux-x86_64.tar.gz` |
| clang | 23.1.7 (`build/llvm`) |

## Files

| File | What |
| --- | --- |
| `suites.mjs` | The pinned releases, the 3.10.0 groups and their tests, the runs (group on core), `ACT4_CORES` (the UDB description of each core: extensions with versions, params) |
| `tools.mjs` | clang lookup, suite checkout, Sail (download, run, `sailConfig()`: the model's configuration of each core) |
| `env/` | 3.10.0: `model_test.h` (the target macros: the halt writes 1 to `tohost`, the signature labels) and `link.ld` (the suite's Sail-plugin layout at 0x8000_0000) |
| `build.mjs`, `golden.mjs` | 3.10.0: the ELFs (`elf/`) and Sail's signatures (`golden/<core>/`, with the Sail configuration used, `golden/<core>.config.json`) |
| `act4/` | 4.1.0: `rvmodel_macros.h` (the DUT macros: HTIF halt and console, access-fault address 0, no interrupt hooks), `link.ld`, `<core>/rvtest_config.h`, `<core>.tests`, `elf/`, `golden/` |
| `act4.mjs` | 4.1.0: the build pipeline (signature build, Sail, self-checking build, Sail runs that one too and must pass it) |
| `run.ts`, `run.mjs` | The runner (`run.mjs` bundles `run.ts` with rolldown) |
| `env/link-t.ld`, `elf/tc/`, `golden/tc/`, `run-template.ts`, `run-template.mjs` | The I group on the privileged template circuit (below) |

Sizes: `elf/` 5.8 MB on disk (180 KB gzipped) and `elf/tc/` 0.8 MB, `golden/` 1.1 MB of text; the 4.1.0 files are kept gzipped (`act4/elf`
3.9 MB, `act4/golden` 0.7 MB), as their self-checking ELFs carry a 15 000-word trap signature area each.

## How a test runs

The ELF goes into one 4 MB RAM at 0x8000_0000 (anything else gives no bus response: an access fault), and the core
runs it until it ends through HTIF: 3.10.0 writes 1 to `tohost`; 4.1.0 writes 1 (pass) or 3 (fail) to `tohost` and
then 0 to `tohost + 4`, and a character it prints is a write to `tohost` followed by 0x0101_0000 to `tohost + 4`. A
test that stops the core, or runs 20 million instructions without ending, fails.

The Sail configuration of a core (`tools.mjs` `sailConfig()`) is Sail's default RV32 one with only the core's
extensions, misa read-only, misaligned loads, stores and AMOs trapping (the profile's choice), the core's WARL masks
(medeleg 0xB3FF, mideleg 0x222, mcounteren / scounteren 7), mstatus.FS / VS read 0, no HPM counters, no mcountinhibit,
no ASIDs, and the PMP (none on `t`). On `t` the physical address is 32 bits (no Sv32).

## Results

| Suite | Group | Core | Result |
| --- | --- | --- | --- |
| 3.10.0 | I | t, su | 39 pass each |
| 3.10.0 | M | t, su | 8 pass each |
| 3.10.0 | Zifencei | t, su | 1 pass each |
| 3.10.0 | privilege (ecall, ebreak, misaligned branches / jumps / loads / stores, trapping) | t, su | 15 pass each |
| 3.10.0 | A (AMOs) | su | 9 pass |
| 3.10.0 | pmp32 | su | 40 pass, 1 skipped (`PMP-CSR-access` does not build: the source defines `main` twice, GNU as refuses it too) |
| 4.1.0 | I, M, Zmmul, Zicsr, Zicntr, Zifencei | t | 39, 8, 4, 6, 2, 1 pass |
| 4.1.0 | I, M, Zmmul, Zicsr, Zicntr, Zifencei, Zaamo, Zalrsc | su | 39, 8, 4, 6, 2, 1, 9, 2 pass |
| 4.1.0 | Sv (Sv32), Svbare, SvPMP, ExceptionsSv, ExceptionsSvZaamo | su | 30, 3, 4, 4, 3 pass |
| 4.1.0 | PMPSm, PMPS, PMPU, PMPZaamo, PMPZalrsc | su | 33, 11, 11, 1, 1 pass |
| 4.1.0 | ExceptionsSvZalrsc | su | 3 expected differences (below) |

In all: 407 pass, 3 expected differences, 1 skipped, 0 failures. Not selected by the 4.1.0 rules: Misalign
(needs misaligned accesses done in hardware), the F / D / C / B / K / V / Zicbo* / Zihpm / Svnapot / Svpbmt / Svadu
groups and the Sv39 / Sv48 / Sv57 tests (extensions the cores do not have). Neither release has interrupt tests in the
groups selected (4.1.0 keeps them out of `tests/`), so the interrupt hooks of `act4/rvmodel_macros.h` are empty.

### Core bug found and fixed

- `4.1.0 Sv sv32_nleaf_pte_DAU_Smode`, `_Umode`: a non-leaf PTE with D, A or U set was followed as a pointer; these
  bits are reserved in a non-leaf PTE and the Sv32 walk must raise a page fault when a reserved bit is set
  (`src/soc/rv32im/mmu.ts`).

### Expected differences

Listed in `run.ts` (`EXPECTED`); the test runs and must still fail the way it is listed (if it passes, the entry is
reported as stale and the run fails).

| Test | Core | Why |
| --- | --- | --- |
| `sv32_exceptions_Zalrsc_Mmode`, `_Smode`, `_Umode` (test case 3) | su | An SC.W without a reservation fails on the core without a bus access, so for an address nothing answers it writes 1 to rd and raises no access fault; Sail checks the address (its PMAs) first and faults. The spec leaves the exceptions of a failing SC open; page faults and PMP faults come before the reservation check on the core as on Sail. The core cannot tell that an address has no device without accessing it (a read can have side effects on MMIO). |

## The privileged template circuit

```sh
npm run test:riscv-arch-test:template                 # the I group on the circuit (about 12 s)
npm run test:riscv-arch-test:template -- --only=I-add
```

`run-template.ts` runs the 3.10.0 I group on the privileged template circuit (`src/presets/rv32i/privTemplate.ts`,
layer T-circuit), compiled for the kernel and driven by the clock runner cycle by cycle as the canvas drives it. The
tests are built a second time for the template's memory map (`env/link-t.ld`: code in the 64 KB ROM at 0, the data
and the signature in the 64 KB RAM at 0x1000_0000) into `elf/tc/`, and Sail runs them on that map (core `tc`, the
profile-T configuration with the template's two memory regions; `golden/tc/`). The run ends when the RAM's `tohost`
word turns 1, and the signature is read out of the circuit's RAM. Rv32imCore runs alongside on the template's map
(`tests/rv32i/refBus.ts`), and a failure names the first cycle at which the two PCs part.

| Group | Result |
| --- | --- |
| I | 32 pass, 7 skipped: `beq`, `bge`, `bgeu`, `blt`, `bltu`, `bne` and `jal` (160 KB to 1.7 MB of code) do not fit the 64 KB ROM, nor the template's 128 KB ROM option; `build.mjs` checks that they still fit neither |

The other groups do not run there: M and Zifencei are not in the template (Zifencei stores code to the RAM and runs
it; the template fetches only from its ROM), and the trap handler of the privilege tests (`arch_test.h`) loads its
dispatch table from `.text` with `auipc` + `lw`, which the template's data bus (RAM and MMIO only) does not reach;
those tests also check misaligned traps and `mtval`, which the T-circuit leaves out (profile §3, §4). The 4.1.0
tests are linked for one RAM too and their setup code uses CSRs outside the T-circuit's list. Speed is not the limit:
the circuit runs about 4 000 instructions a second here (47 808 cycles in 12 s, with the core alongside).
