// The step D tests (play.ts): the games on the RV32I Game Console with scripted input, the samples, the "build it
// yourself" circuit with a working CPU, lds.h's game I/O on the plain template, and the presets' layout. Bundles
// play.ts with rolldown and runs each job in a process of its own, side by side.
// Exits with code 1 on any failure; prints SKIP and exits with 0 when no clang is installed.
// usage: npm run test:rv32i-games            RV32I_GAMES_ONLY=snake,blocks npm run test:rv32i-games
import { spawn } from 'node:child_process';
import { mkdtempSync, rmSync } from 'node:fs';
import { createRequire } from 'node:module';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { build } from 'rolldown';

const here = dirname(fileURLToPath(import.meta.url));
const root = resolve(here, '..', '..');
// The longest first
const all = ['blocks', 'snake', 'g3d', 'expansion', 'skeleton', 'samples', 'harmless', 'layout'];
all.unshift('bricks', 'bricks-engine');
// the Brick Game jobs (brick.ts): the steps' engine runs take longest
all.unshift('brickImages', 'brickSteps', 'brick');
all.push('brickPace');
// the built-in chips on the expansion bus (periph.ts)
all.push('periphTiles', 'periphVga', 'periphUart', 'periphImages', 'periphAllChips');
// Color Blocks on the tile and sprite chip (colorBlocks.ts)
all.unshift('colorBlocks');
all.push('colorBlocksImage');
// Color Snake on the same console (colorSnake.ts)
all.unshift('colorSnake');
all.push('colorSnakeImage');
// Color Bricks on the same console (colorBricks.ts)
all.unshift('colorBricks');
all.push('colorBricksImage');
// the v3 gate-level game console (gateGame.ts)
all.unshift('gateSnake');
all.push('gateGameImage');
// the v5 gate-level 2D GPU (gpu2d.ts)
all.unshift('gpu2dSample', 'gpu2dDraw');
all.push('gpu2dImage');
// the v5 gate-level 3D vertex transform (xform3d.ts)
all.unshift('xform3dPoints');
all.push('gateCubeSample');
// the Mini RTOS sample (lds_task.h) on the UART preset (miniRtos.ts)
all.push('miniRtos');
// the Preemptive RTOS and FreeRTOS samples on the privileged UART preset (preemptiveRtos.ts)
all.unshift('preemptiveRtos', 'freertos');
const only = process.env.RV32I_GAMES_ONLY ? process.env.RV32I_GAMES_ONLY.split(',') : all;
const jobs = all.filter((j) => only.includes(j));

const { createRv32iCompiler } = createRequire(import.meta.url)('../../electron/rv32iCompiler.cjs');
const clang = process.env.LDS_CLANG && resolve(process.env.LDS_CLANG);
const probe = await createRv32iCompiler({ readSettings: () => (clang ? { toolPaths: { clang } } : {}) }).probe();
if (!probe.available || (clang && probe.clang !== clang)) {
  console.log('SKIP: no clang found (install LLVM, put it on PATH, or set LDS_CLANG to clang.exe)');
} else {
  console.log(`clang: ${probe.clang} (${probe.version}); ${jobs.length} jobs side by side`);
  const dir = mkdtempSync(join(tmpdir(), 'lds-rv32i-games-'));
  try {
    const out = join(dir, 'play.mjs');
    await build({ input: join(here, 'play.ts'), platform: 'node', external: [/^node:/], output: { file: out, format: 'esm' }, logLevel: 'warn' });
    const started = Date.now();
    let failed = 0;
    await Promise.all(
      jobs.map(
        (job) =>
          new Promise((done) => {
            const child = spawn(process.execPath, [out, root, job], { stdio: ['ignore', 'pipe', 'pipe'], windowsHide: true });
            let text = '';
            child.stdout.on('data', (d) => (text += d));
            child.stderr.on('data', (d) => (text += d));
            child.on('error', (e) => (text += String(e)));
            child.on('close', (code) => {
              if (code !== 0) failed++;
              process.stdout.write(code !== 0 && !text.includes('FAIL') ? `FAIL ${job} exited with ${code}\n${text}` : text);
              done();
            });
          }),
      ),
    );
    const s = ((Date.now() - started) / 1000).toFixed(0);
    console.log(failed ? `${failed} of ${jobs.length} jobs failed (${s} s)` : `all ${jobs.length} jobs pass (${s} s)`);
    process.exitCode = failed ? 1 : 0;
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}
