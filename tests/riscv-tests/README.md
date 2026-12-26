# riscv-tests on LDS-M profile T

The conformance part of [the LDS-M profile](../../docs/design/lds-m-profile.md) (section 9): the official
[riscv-tests](https://github.com/riscv-software-src/riscv-tests) ISA tests in their "p" environment (physical
memory, machine mode, one hart), linked for the profile-T memory map and run on `Rv32imCore`; and, for the v4 phase-D
core (`Rv32imCore` with `RV32IMA_SU`: M / S / U modes, Sv32, PMP, A), `rv32si-p`, `rv32ua-p` and the "v"
environment (`rv32ui-v`, `rv32um-v`, `rv32ua-v`: the test runs in U-mode on demand-paged Sv32 pages).

```sh
npm run test:riscv-tests                          # layer T-fast: rv32ui, rv32um, rv32mi; then the S/U core; exits with 1 on any failure
npm run test:riscv-tests -- --layer=template      # the layer T-circuit stub (see below)
npm run test:riscv-tests -- --suite=rv32mi --only=csr
npm run test:riscv-tests -- --env=v                # only the v builds
npm run test:riscv-tests -- --pending             # also the tests marked "pending B1"
node tests/riscv-tests/build.mjs                  # rebuild elf/ from vendor/ (needs clang + ld.lld)
node tests/riscv-tests/build.mjs --check          # rebuild into a temporary folder and compare with elf/
```

## Files

| File | What |
| --- | --- |
| `vendor/` | The riscv-tests sources the suites need, unchanged: `isa/rv32ui`, `isa/rv32um`, `isa/rv32mi`, the `isa/rv64ui`, `isa/rv64mi` and `isa/rv64si` files they include, `isa/macros/scalar/test_macros.h`, and from the `riscv-test-env` submodule `env/encoding.h`, `env/p/riscv_test.h`, `env/p/link.ld` (for reference; not used). BSD 3-clause licence, the University of California: `vendor/LICENSE`, `vendor/env/LICENSE`. |
| `vendor/` (phase D) | `isa/rv32si`, `isa/rv32ua`, the `isa/rv64si` (`dirty`, `wfi`) and `isa/rv64ua` files they include, `env/v` (`entry.S`, `vm.c`, `string.c`, `riscv_test.h`; its `link.ld` is a link to `env/p/link.ld` upstream and is not copied). Same commits and licence. |
| `libc/` | Three small headers (`string.h`, `stdio.h`, `ctype.h`) so that `env/v`'s C code builds without a C library; `env/v/string.c` defines the functions. |
| `lds-t.ld` | The linker script: `.text.init` and `.text` in the ROM at `0x0000_0000`, `.tohost` and the test data in the RAM at `0x1000_0000`. |
| `suites.mjs` | The tests of each suite (the order of the vendor Makefrags), the `-march` each is built with, and the builds (`BUILDS`: environment and memory layout). |
| `build.mjs` | Builds `elf/` with clang: `$LDS_CLANG`, else the bundled `build/llvm`, else the app's lookup. `-mno-relax`, relative paths and no build id, so the ELFs are the same on every machine. |
| `elf/` | The built tests, committed (about 12 KB each), so the test needs no compiler. |
| `run.ts`, `run.mjs` | The runner (`run.mjs` bundles `run.ts` with rolldown). |

Pinned versions: riscv-tests `d11abcf43810c3f3abcb3e033d4b7de165cd07e7` (2026-12-18), its `env` submodule
(riscv-test-env) `6de71edb142be36319e380ce782c3d1830c65d68` (2025-04-01). Built with clang 23.1.7.

`-march`: `rv32i_zicsr_zifencei` for rv32ui and rv32mi (profile T, both layers), `rv32im_zicsr_zifencei` for rv32um
(T-fast only), `rv32ima_zicsr_zifencei` for rv32si-p and rv32ua-p. The v builds use `rv32imaf_zicsr_zifencei`: F only
so that the assembler accepts the one `fssr` word the environment's trap handler compares with (never executed; no F
code is generated, the ABI stays `ilp32`), with the vendor Makefile's options (`-O2 -mcmodel=medany -std=gnu99`,
`-DENTROPY` = the first 7 hex digits of md5("<test name>\n")).

The phase-D builds (rv32si-p, rv32ua-p, all v builds) are linked by the vendor's `env/p/link.ld` at 0x8000_0000
(`DRAM_BASE` of `encoding.h`; `rv32si-p-dirty` and the v environment need code and data in one RAM there) and run on
one 1 MB RAM at 0x8000_0000 (anything else answers with a bus error).

## How a test runs

The ELF goes into a 64 KB ROM and a 64 KB RAM image, and `Rv32imCore` runs it over the reference bus with the
template's memory map (`tests/rv32i/refBus.ts`, used as it is). The bus is wrapped to watch the stores to the
`tohost` symbol: the "p" environment writes 1 there on a pass and `(n << 1) | 1` when test case n fails (with 1337
or-ed into the test number for an exception its trap vector does not expect). A test that halts the core, hits a bus
error or runs a million instructions without writing `tohost` fails as well.

## Suites and results

| Run | Core | Result |
| --- | --- | --- |
| rv32ui-p | profile T | 42 pass, 1 skipped |
| rv32um-p | profile T | 8 pass |
| rv32mi-p | profile T | 14 pass, 2 skipped |
| rv32mi-p | S/U core | 15 pass (`pmpaddr` too), 1 skipped |
| rv32si-p | S/U core | 6 pass |
| rv32ua-p | S/U core | 10 pass |
| rv32ui-v | S/U core | 42 pass, 1 skipped |
| rv32um-v | S/U core | 8 pass |
| rv32ua-v | S/U core | 10 pass |

## Skipped tests

Each skipped test has its reason in `run.ts` and in the output. Two kinds:

- **outside the profile** (`skip`): the test needs something the profile leaves out. They never run.
- **pending B1** (`PEND`): the profile asks for it but `Rv32imCore` does not do it yet; track B1 adds it. Run them
  with `--pending`; once they pass, drop their entries.

Layer T-fast (`Rv32imCore`):

| Test | Kind | Reason |
| --- | --- | --- |
| `rv32ui-p-fence_i` | pending B1 | `FENCE.I` traps as an illegal instruction; the profile makes it a no-op that drops the decode cache |
| `rv32mi-p-instret_overflow` | pending B1 | `minstret` / `minstreth` hold 53 bits (a write to `minstreth` keeps 21), so `minstreth` reads `0x200000`, not 0, after `0xFFFFFFFF_FFFFFFFF + 1` |
| `rv32ui-p-ma_data` | outside | needs misaligned loads and stores done in hardware; on profile T they trap (cause 4 / 6, checked by `rv32mi-p-*-misaligned` and `ma_addr`) |
| `rv32mi-p-breakpoint` | outside | debug triggers (`tselect`, `tdata1`, `tdata2`) are only storage on T-fast, so the trigger the test sets never fires |
| `rv32mi-p-pmpaddr` | outside | PMP is not in the profile; the test assumes it |

S/U core: `rv32ui-p-ma_data` and `rv32mi-p-breakpoint` as above; `rv32ui-v-ma_data` (misaligned accesses trap to
M-mode, and the v environment has no handler that emulates them).

Layer T-circuit (the template stub), on top of the list above: `rv32ui-p-fence_i` runs instructions it stored into
the RAM, and the template fetches only from its ROM; `rv32ui-p-ma_data` is outside the profile, as the template does
not check alignment. The list for rv32mi on the template (the misaligned tests, `ma_fetch`, `ma_addr`,
`instret_overflow`) is in `run.ts` for the circuit run.

## The template stub

`--layer=template` runs the rv32ui tests the template should run, still on `Rv32imCore`, but with the template's
Harvard check on the bus: a data load from the ROM fails the test. None does with `lds-t.ld`, so no rv32ui test besides
`fence_i` reads `.text` as data. The run on the privileged template circuit itself (and rv32mi there) comes with the
privileged template (phase B).
