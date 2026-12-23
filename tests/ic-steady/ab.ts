// In-process A/B of the steady-source IC flag (icSteady.ts) on the game benchmark: machines on the same game, each
// compiled with the flag as given (A off, B on; or A/A both off for the bias), run in alternating batches; prints the
// cycles a second of each and B/A, and checks both end in the same state.
// usage: node tests/ic-steady/run.mjs [game] [warm-up cycles] [rounds] [cycles a batch] [aa]
import '../fast-diff/det';
import { rv32iGame } from '../../src/presets/rv32i/game';
import { rv32iSample } from '../../src/rv32iProgram/samples';
import { setIcFastSteady } from '../../src/kernel/icSteady';
import { Machine, compile, repoRoot } from '../rv32i-games/harness';

const [rootArg, game, warmArg, roundsArg, batchArg, mode] = process.argv.slice(2);
const root = repoRoot(rootArg);
const sample = rv32iSample(game);
if (!sample) throw new Error(`no sample ${game}`);
const elf = await compile(root, sample.files);
const flags = mode === 'aa' ? [false, false] : [false, true];
const ms = flags.map((f) => {
  setIcFastSteady(f);
  const m = new Machine(rv32iGame(), elf);
  return m;
});
const step = (i: number, n: number): number => {
  setIcFastSteady(flags[i]);
  const t0 = process.hrtime.bigint();
  ms[i].run(n);
  ms[i].sync();
  return Number(process.hrtime.bigint() - t0) / 1e9;
};
const batch = Number(batchArg);
for (let c = 0; c < Number(warmArg); c += batch) for (let i = 0; i < 2; i++) step(i, batch);
const secs = [0, 0];
const ratios: number[] = [];
for (let r = 0; r < Number(roundsArg); r++) {
  const order = r % 2 ? [1, 0] : [0, 1];
  const t = [0, 0];
  for (const i of order) t[i] = step(i, batch);
  secs[0] += t[0];
  secs[1] += t[1];
  ratios.push(t[0] / t[1]);
}
const hash = (m: Machine): string => {
  let h = 0x811c9dc5;
  for (const ch of `${JSON.stringify(m.screen())}|${m.tty()}|${m.out()}`) h = Math.imul(h ^ ch.charCodeAt(0), 0x01000193) >>> 0;
  return h.toString(16);
};
const states = ms.map(hash);
if (states[0] !== states[1] || ms.some((m) => m.engineRuns)) throw new Error(`${game}: states ${states.join(' ')}, engine runs ${ms.map((m) => m.engineRuns).join(' ')}`);
ratios.sort((a, b) => a - b);
const cycles = Number(roundsArg) * batch;
console.log(
  `${game} ${mode === 'aa' ? 'A/A' : 'A/B'}: A ${(cycles / secs[0]).toFixed(0)} B ${(cycles / secs[1]).toFixed(0)} cycles/s; B/A total ${((secs[0] / secs[1] - 1) * 100).toFixed(1)}%, median batch ${((ratios[ratios.length >> 1] - 1) * 100).toFixed(1)}%, state ${states[0]}`,
);
