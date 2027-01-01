# Third-party parts in the desktop installer

Logic Design Studio itself is GPL-3.0-or-later ([LICENSE](../LICENSE)). The Windows installer
(`npm run electron:build`, electron-builder, `package.json` `build`) packs `dist/`, `electron/`, `package.json` and
the extra resources below. This folder ships in the installer as `<resources>/licenses`.

| Part | Where in the installed app | Version | Licence | Licence text |
| --- | --- | --- | --- | --- |
| LLVM: clang, ld.lld (the desktop C / C++ compiler for RV32I) | `resources/llvm` (from `build/llvm`, `npm run bundle:llvm`) | 23.1.7 (`resources/llvm/VERSION`) | Apache-2.0 WITH LLVM-exception (older parts: the legacy University of Illinois / NCSA licence) | [LLVM-LICENSE.TXT](LLVM-LICENSE.TXT), also `resources/llvm/LICENSE.TXT` |
| zlib, linked into `clang.exe` and `ld.lld.exe` by the LLVM Windows release | inside `resources/llvm/bin` | 1.3.2 (the version string in the binaries) | Zlib | [ZLIB-LICENSE.txt](ZLIB-LICENSE.txt) |
| Zstandard (zstd), linked into `clang.exe` and `ld.lld.exe` | inside `resources/llvm/bin` | as built into the LLVM release | BSD-3-Clause (zstd is dual BSD / GPL-2.0; used under BSD) | [ZSTD-LICENSE.txt](ZSTD-LICENSE.txt) |
| libxml2, linked into `ld.lld.exe` (lld-link's manifest merging) | inside `resources/llvm/bin` | as built into the LLVM release | MIT | [LIBXML2-LICENSE.txt](LIBXML2-LICENSE.txt) |
| SERV (Olof Kindgren), the Verilog of the *SERV from Verilog* example | in the app bundle (`dist/`), from `src/presets/rv32i/hdlSamples` | see the sample | ISC | [SERV-LICENSE.txt](SERV-LICENSE.txt) |
| PicoRV32 (Claire Xenia Wolf), the Verilog of the *PicoRV32 from Verilog* example | in the app bundle (`dist/`), from `src/presets/rv32i/hdlSamples` | see the sample | ISC | [PICORV32-LICENSE.txt](PICORV32-LICENSE.txt) |
| FreeRTOS kernel, for the *FreeRTOS* sample | `resources/toolchain/rv32i/freertos` | see its README | MIT | `resources/toolchain/rv32i/freertos/LICENSE.md` |
| LDS runtime files linked into user programs (crt0, link scripts, `lds-rt.c`, headers) | `resources/toolchain/rv32i` | this release | MIT | `resources/toolchain/rv32i/LICENSE` |
| doomgeneric (Doom engine: id Software's source release via Chocolate Doom), built as `doom.elf` with the LDS platform layer | `resources/doom` (from `build/doom-dist`, `npm run bundle:doom`) | commit `e257a09527062bfb986b6e5e0780839b6cbd5b71` | GPL-2.0-or-later, used under GPL-3.0-or-later | `resources/doom/LICENSES/doomgeneric-LICENSE.txt`; source: `resources/doom/doomgeneric-source.zip` |
| LLVM compiler-rt builtins (soft float, 64-bit division) linked into `doom.elf` | `resources/doom` | tag `llvmorg-21.1.0` | Apache-2.0 WITH LLVM-exception | `resources/doom/LICENSES/compiler-rt-LICENSE.TXT` |
| Freedoom Phase 1, `freedoom1.wad` (the game data Doom plays) | `resources/doom/freedoom1.wad` | 0.13.0 | BSD-3-Clause | `resources/doom/LICENSES/freedoom-COPYING.txt` |
| Electron and Chromium (the desktop runtime) | the install folder | see `package.json` | MIT (Electron), many (Chromium) | `LICENSE.electron.txt`, `LICENSES.chromium.html` (electron-builder adds both) |

| JavaScript libraries in the app bundle: React, React DOM, i18next, react-i18next (MIT), lucide-react (ISC), Tailwind CSS (MIT, its generated CSS) | in `dist/` (`resources/app.asar`) | see `package.json` | MIT / ISC | not yet collected here: their `LICENSE` files are in `node_modules/<name>/`; the bundle keeps only some `@license` banners |

`resources/doom/LICENSES/NOTICE.txt` says what each part of the Doom bundle is, its version, its licence and where
its source is; `resources/doom/manifest.json` has the SHA-256 of the files.

**Not bundled:** id Software's shareware `doom1.wad` (and the commercial `doom.wad` / `doom2.wad`) are not free
software (id's limited-use licence). They are never put in the installer or the repository; a user may load their
own copy.

Not in the installer: the Zephyr board and SoC files (`zephyr/`, Apache-2.0) stay in the repository.
