# RV32I external editor module

This test covers the desktop app's "open in external editor" for the RV32I program (v2.0 step C-3c-4). It loads
`electron/rv32iSources.cjs` in plain Node, without Electron, and uses a temporary working folder with a real
`fs.watch`. It is not part of the app build.

```sh
npm run test:rv32i-sources   # exits with code 1 on any failure
```

It checks:

1. **Names**: only relative paths of plain segments with a C / C++ source or header extension.
2. **Refused requests**: unsafe names, non-sources, case-blind duplicates, the file, size and total limits.
3. **open**: the folder is emptied, the files are written, and its own writes are not reported.
4. **Saves on disk**: a changed file comes back once, with CRLF turned into LF. New files in folders come back too.
   Dot folders and non-sources are ignored. Bad names and big files are reported once.
5. **write** (the page's edits): changed files are written, removed names are deleted, and nothing is reported back.
   Unknown and unsafe names are ignored.
6. **Deletes on disk** are not reported, since editors delete while saving.
7. **stop**: no more events, and writes are refused.
8. **The editor lookup**: `settings.toolPaths.editor` first, then VS Code in its install folders or on PATH.
