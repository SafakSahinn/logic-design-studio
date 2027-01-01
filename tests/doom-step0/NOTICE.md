# Third-party parts of the Doom step-0 measurement

Nothing here is committed: `run.mjs` fetches these into `build/doom/` (gitignored) on the first run.

| Part | Where from | Licence |
| --- | --- | --- |
| doomgeneric (Doom engine, based on Chocolate Doom and id Software's source release) | https://github.com/ozkl/doomgeneric, commit `e257a09527062bfb986b6e5e0780839b6cbd5b71`, not modified | GPL-2.0-or-later (file headers); the repository's LICENSE is the GPL v2 text |
| Freedoom 0.13.0, `freedoom1.wad` | https://github.com/freedoom/freedoom/releases/tag/v0.13.0 | BSD-3-Clause (`COPYING.txt` in the release) |
| compiler-rt builtins (soft float, 64-bit division) | https://github.com/llvm/llvm-project, tag `llvmorg-21.1.0`, `compiler-rt/lib/builtins` | Apache-2.0 WITH LLVM-exception |

The files in this folder (`dg_lds.c`, `libc.c`, `include/`, `doom.ld`, `build.mjs`, `run.ts`, `run.mjs`) are this repository's
(GPL-3.0-or-later).
