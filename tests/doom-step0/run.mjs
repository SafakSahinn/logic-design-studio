// Doom step 0 / 1 (docs/design/doom-step0.md): doomgeneric built for RV32IM with the bundled clang, run headless on the
// OS machine (profile V, bare M-mode, 64 MB RAM, instruction timebase) with Freedoom's freedoom1.wad placed in RAM, under
// -timedemo. The port (dg_lds.c) draws on the machine's display, reads its keyboard and its RTC. Prints the
// instructions per frame (minstret around DG_DrawFrame) and the model's speed on this host; saves a few shown frames
// as PNG. Nothing third-party is committed: the first run fetches doomgeneric (pinned commit),
// Freedoom 0.13.0 and the compiler-rt builtins the program needs (soft float, 64-bit division) into build/doom/
// (build.mjs, shared with scripts/bundle-doom.mjs).
// usage: npm run measure:doom -- [frames]   frames: measured frames (default 300); 0 = the whole demo
//        npm run measure:doom -- nodraw     the whole demo with -nodraw: the game logic alone, per tic
//        npm run measure:doom -- keys       no timedemo: keys typed on the title screen must open and walk the menu
//        npm run measure:doom -- saves      no timedemo: a new game saved (F2) to slot 1, walked on, loaded (F3) back
//        npm run measure:doom -- sound      no timedemo: a silent title, the menu's sounds, a shot's sound in a new game
import { spawnSync } from 'node:child_process';
import { mkdirSync } from 'node:fs';
import { join } from 'node:path';
import { build } from 'rolldown';
import { buildElf, fetchSources, here, root, work } from './build.mjs';

const arg = process.argv[2] ?? '300';
const nodraw = arg === 'nodraw';
const saves = arg === 'saves';
const sound = arg === 'sound';
const keys = arg === 'keys' || saves || sound;
const frames = nodraw || keys ? 0 : Number(arg);
if (!nodraw && !keys && !(Number.isInteger(frames) && frames >= 0)) throw new Error(`usage: [frames | nodraw | keys | saves | sound], got ${arg}`);

// ---- sources and build
const src = await fetchSources();
const { wad } = src;
const variant = nodraw ? 'nodraw' : keys ? 'keys' : `f${frames}`;
const elf = await buildElf(src, variant, [`-DMAXFRAMES=${frames || 1000000}`, ...(nodraw ? ['-DNODRAW'] : []), ...(keys ? ['-DINTERACTIVE'] : [])]);

// ---- run on the OS machine
const bundle = join(work, 'run.mjs');
await build({ input: join(here, 'run.ts'), platform: 'node', external: [/^node:/], output: { file: bundle, format: 'esm' }, logLevel: 'warn' });
const out = join(work, 'frames');
mkdirSync(out, { recursive: true });
const r = spawnSync(process.execPath, [bundle, root, elf, wad, out, sound ? 'sound' : saves ? 'saves' : keys ? 'keys' : 'timedemo'], { stdio: 'inherit' });
console.log(`frames saved in ${out}`);
process.exitCode = r.status ?? 1;
