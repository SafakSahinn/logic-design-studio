# RV32I compiler module

This test covers the desktop app's C / C++ compiler for the RV32I template (v2.0 step C-3b). It loads
`electron/rv32iCompiler.cjs` and `electron/ccDiagnostics.cjs` in plain Node, without Electron. It is not part of the
app build.

```sh
npm run test:rv32i-cc   # exits with code 1 on any failure
```

It checks three things:

1. **The diagnostics parser**, on fixed clang and ld.lld output, with Windows and POSIX run folders. It covers include
   chains, notes in toolchain headers, `fatal error`, undefined and duplicate symbols, memory overflows, driver
   messages, and the dropped `linker command failed` line. Paths must come back as the user's own file names.
2. **Request checks**: unsafe or absolute names, files that are not C / C++ sources or headers, duplicates that
   differ only in case or separator, an optimization level outside `-O0 -O1 -O2 -Os`, and the size limits.
3. **Compiling**, when clang and ld.lld are found the way the app finds them:
   - `hello.c` at the default level and at each allowed level runs on `Rv32imCore` to EXIT 42 with the right TTY text.
   - A C++ and C program split over folders runs too.
   - Seven broken programs each give the expected diagnostics, and no temporary run folder appears in the log.
   - A compile is cancelled, another times out, and the run id can be used again afterwards.

Without clang, part 3 prints `SKIP compiling` and the rest still runs.
