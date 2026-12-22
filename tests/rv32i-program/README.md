# rv32i-program

Checks the C / C++ program model of the RV32I template (`src/rv32iProgram`, v2.0 step C-3c-1):

1. file name rules, and that every name the model accepts passes the request checks of `electron/rv32iCompiler.cjs`;
2. the reducer (add, rename, remove, edit, select, optimization, sync); a refused action returns the same object;
3. the limits (64 files, 1 MB per file, 4 MB in all, at least one source) and reading saved programs;
4. every problem message exists in English and Turkish with the same placeholders;
5. with clang installed: the default `main.c` compiles without a diagnostic at -O0/-O1/-O2/-Os and runs on
   `Rv32imCore` to EXIT 0 with the expected terminal text and hex value.
6. the samples box: the sample a program is as it comes (else the placeholder); the editor's syntax highlighting
   (`src/rv32iProgram/highlight.ts`): token kinds of C, C++ and assembly, block comments and continued preprocessor
   lines over lines, every line's tokens joining back to it, memoized lines equal to fresh ones, and a one-line edit
   of a 17 000-line file under 25 ms.

```
npm run test:rv32i-program
```
