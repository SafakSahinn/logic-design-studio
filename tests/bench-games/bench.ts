// One job of the game benchmark (run.mjs runs it): a sample game in its normal build (not LDS_TEST) on the RV32I Game
// Console, run on the compiled kernel the way the app runs it: batches of clock cycles, the parts handed out after
// each batch. Prints one JSON line: the game, the cycles timed, the seconds and the cycles a second.
// usage (by run.mjs): node bench.js <repo root> <game> <warm-up cycles> <batches> <cycles a batch>
import '../fast-diff/det';
import { constants, setPriority } from 'node:os';
import { rv32iGame } from '../../src/presets/rv32i/game';
import { rv32iSample } from '../../src/rv32iProgram/samples';
import { Machine, compile, repoRoot } from '../rv32i-games/harness';

const [rootArg, game, warmArg, batchesArg, batchArg] = process.argv.slice(2);
const root = repoRoot(rootArg);
const warm = Number(warmArg);
const batches = Number(batchesArg);
const batch = Number(batchArg);

const sample = rv32iSample(game);
if (!sample) throw new Error(`no sample ${game}`);
const m = new Machine(rv32iGame(), await compile(root, sample.files));
for (let c = 0; c < warm; c += batch) {
  m.run(batch);
  m.sync();
}
// (above the other programs on the machine where it may: fewer interruptions while timed)
try {
  setPriority(constants.priority.PRIORITY_HIGH);
} catch {
  // (not allowed: the normal priority)
}
const t0 = process.hrtime.bigint();
const cpu0 = process.cpuUsage();
for (let i = 0; i < batches; i++) {
  m.run(batch);
  m.sync();
}
const seconds = Number(process.hrtime.bigint() - t0) / 1e9;
// (the process's own CPU time: on a loaded machine it varies less than the wall clock)
const cpu = process.cpuUsage(cpu0);
const cpuSeconds = (cpu.user + cpu.system) / 1e6;
const cycles = batches * batch;
if (m.engineRuns !== 0) throw new Error(`${game}: ${m.engineRuns} runs on the engine (not the compiled kernel)`);
// Where the game got to (the same on every build of the kernel that keeps its results): FNV-1a of the screen, the TTY
// and OUT
let hash = 0x811c9dc5;
for (const ch of `${JSON.stringify(m.screen())}|${m.tty()}|${m.out()}`) hash = Math.imul(hash ^ ch.charCodeAt(0), 0x01000193) >>> 0;
console.log(JSON.stringify({ game, cycles, seconds, rate: cycles / seconds, cpuRate: cycles / cpuSeconds, state: hash.toString(16).padStart(8, '0') }));
