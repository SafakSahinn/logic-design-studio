# Doom bundle: what the installer ships for Doom (step 2)

Status: 2027-01-01. Plan: Doom plan step 2 (Doom playable in the app). This note covers the files the desktop
installer carries and their licences; how the OS machine loads and runs them is `os-machine-doom.md`. Step 0 / 1
(measurement, display, keyboard) are `doom-step0.md` and `os-display-keyboard.md`.

## 1. `npm run bundle:doom`

`scripts/bundle-doom.mjs` builds the interactive Doom and writes `build/doom-dist/` (gitignored, under `/build/`):

| File | What |
| --- | --- |
| `doom.elf` | doomgeneric + `tests/doom-step0/dg_lds.c` built with `-DINTERACTIVE -DMAXFRAMES=0`: `-iwad freedoom1.wad`, no `-timedemo`, no frame limit. The attract demo plays until a key is pressed. RV32IM, `doom.ld` (program + heap below `0x81ff_0000`). |
| `freedoom1.wad` | Freedoom 0.13.0 Phase 1, unchanged (28.8 MB). |
| `doomgeneric-source.zip` | The GPL corresponding source of `doom.elf`: `doomgeneric/` (the pinned commit as committed, read with `git archive`), `lds-platform/` (dg_lds.c, libc.c, include/, doom.ld, crt0-v.S, build.mjs, bundle-doom.mjs, the LDS licence), `compiler-rt/` (the builtins used, with their licence) and a `README.txt` with the build commands. Deterministic: sorted names, fixed dates. |
| `LICENSES/` | `NOTICE.txt` (each part, its version or commit, licence and source), `doomgeneric-LICENSE.txt` (GPL v2 text from the repository), `freedoom-COPYING.txt` (BSD-3-Clause, from the release zip), `compiler-rt-LICENSE.TXT` (Apache-2.0 WITH LLVM-exception, from the same LLVM tag), `LDS-LICENSE.txt` (GPL v3, our platform layer). |
| `manifest.json` | doomgeneric URL + commit, Freedoom version, compiler-rt tag, clang version, the build defines, memory layout (profile V, 64 MB, WAD at `0x8200_0000`, header at `0x81ff_fff0`), bytes and SHA-256 of the three files above, `builtAt`. |

Sizes (2027-01-01): `doom.elf` 507 216 bytes, `freedoom1.wad` 28 795 076, the source zip 3 309 844, about 32.7 MB in all.

The fetching and compiling are in `tests/doom-step0/build.mjs`, shared with `npm run measure:doom`. Objects in
`build/doom/obj` are kept while they are newer than their sources, and a file of the bundle is written only when its
bytes change (`builtAt` stays when nothing else changed), so a second run takes under a second and changes nothing.
Without `build/llvm` the script stops and names `npm run bundle:llvm`.

`dg_lds.c` with `MAXFRAMES=0` has no frame limit and prints only the `LDS running` line every 500 frames (the
measurement builds keep all their lines; their numbers did not change: 100 frames, avg 1 837 673 instructions,
checksum `a25d4725`, before and after).

## 2. The installer

`package.json` `build.extraResources` adds `build/doom-dist` → `<resources>/doom` and `licenses` →
`<resources>/licenses`. `npm run electron:build` runs `bundle:llvm`, then `bundle:doom`, then the app build and
electron-builder, so a release always has both. Checked with `electron-builder --win --dir` into a scratch folder
(16 s): `resources/doom` has the nine files above, `resources/licenses` the licence texts.

## 3. Licences

- doom.elf is GPL-3.0-or-later as a whole (doomgeneric is GPL-2.0-or-later; our layer is GPL-3.0-or-later;
  compiler-rt Apache-2.0 WITH LLVM-exception and crt0-v.S MIT are compatible). The source zip beside the binary is
  the written source; the same files are in the repository at the release tag.
- Freedoom is BSD-3-Clause: its notice ships in `resources/doom/LICENSES`.
- id Software's `doom1.wad` is not free software: never bundled.
- The step 0 review found the installer's notices incomplete. Fixed here: `licenses/` did not ship at all (now
  `<resources>/licenses`), and the LLVM Windows binaries link zlib 1.3.2 (both), zstd (both) and libxml2 (ld.lld)
  statically, whose notices were missing: `licenses/ZLIB-LICENSE.txt`, `ZSTD-LICENSE.txt`, `LIBXML2-LICENSE.txt`.
  `licenses/THIRD-PARTY.md` lists everything the installer ships.
- Still open: the JavaScript libraries in the app bundle (React, i18next, lucide-react, ...) have no collected
  licence texts in the installer (`THIRD-PARTY.md` says so).
