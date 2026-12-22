# RV32I compiler of the web edition

This test covers the web edition's C / C++ compiler for the RV32I template (v2.0 step C-7,
`src/tools/rv32iClang/core.ts`). It runs the WebAssembly clang + ld.lld 23.1.7 in plain Node and compares every
result with the desktop app's compiler (`electron/rv32iCompiler.cjs` with the bundled native LLVM of the same
version). It is not part of the app build.

```sh
npm run fetch:web-clang     # once: the WebAssembly clang + ld.lld into build/rv32i-clang (about 95 MiB)
npm run bundle:llvm         # once: the desktop LLVM into build/llvm (or set LDS_CLANG to a clang.exe)
npm run test:rv32i-web-cc   # exits with code 1 on any failure
```

It checks three things:

1. **The diagnostics parser**: the browser copy (`src/tools/rv32iClang/diagnostics.ts`) gives the same list as
   `electron/ccDiagnostics.cjs` on fixed clang and ld.lld output.
2. **Request checks**: the requests the desktop app refuses are refused with `bad-request`.
3. **Web against desktop**, on the C samples of `tests/rv32i-c`, Snake and Falling Blocks, a C++ and C program in
   folders, a program with its own assembly file, and broken programs (syntax error, warning only, error in an
   included header, misuse of `lds.h`, errors in two files, undefined and duplicate symbols, data past the ROM):
   - the same success or failure and the same diagnostics;
   - the same loadable program: the entry point and every load segment, byte for byte. The whole ELF files are
     byte-identical too (13 of 13 when this was written); the test prints how many and names any that differ.
   - A 3000-term expression is deeper than a JavaScript engine's stack allows. The web compiler must then stop with a
     clang message and still compile the next program.

Without `build/rv32i-clang` the comparisons print SKIP; without a desktop clang only parts 1 and 2 run.
