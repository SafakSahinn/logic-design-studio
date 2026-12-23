// A/B comparison of Electron / Chromium switches on the GUI speed test.
//
//   node tests/gui-perf/ab.mjs <rounds> <game[,game...]> <label=switches> [<label=switches> ...] [-- <run.mjs options>]
//   node tests/gui-perf/ab.mjs 3 blocks,brick base= semi="--js-flags=--max-semi-space-size=32" -- --trace
//
// Each round runs every variant once per game, interleaved (A B, B A, A B ...), so that a machine whose load drifts
// affects all variants alike. Each run is `run.mjs <game> --json --electron-args=<switches>`. Prints every run and
// the medians, with the spread of the real clock rate.
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const ROOT = fileURLToPath(new URL('../..', import.meta.url));
const argv = process.argv.slice(2);
const dash = argv.indexOf('--');
const [rounds, gamesArg, ...vs] = dash < 0 ? argv : argv.slice(0, dash);
const passThrough = dash < 0 ? [] : argv.slice(dash + 1);
if (!rounds || !gamesArg || !vs.length) {
  console.error('usage: node tests/gui-perf/ab.mjs <rounds> <game[,game...]> <label=switches> ... [-- <run.mjs options>]');
  process.exit(2);
}
const variants = vs.map((v) => {
  const i = v.indexOf('=');
  return i < 0 ? { label: v, args: '' } : { label: v.slice(0, i), args: v.slice(i + 1) };
});
const games = gamesArg.split(',');
const BASE_PORT = Number(process.env.AB_PORT ?? 9411);
let run = 0;
const res = {};
for (let r = 0; r < Number(rounds); r++) {
  // (the variants in order in even rounds, reversed in odd ones, so a load that rises or falls does not favour one)
  for (const v of r % 2 ? [...variants].reverse() : variants) {
    for (const g of games) {
      const port = BASE_PORT + (run++ % 20);
      const a = ['tests/gui-perf/run.mjs', g, '--json', `--port=${port}`, ...passThrough];
      if (v.args) a.push(`--electron-args=${v.args}`);
      const p = spawnSync(process.execPath, a, { cwd: ROOT, encoding: 'utf8', timeout: 300000 });
      const s = p.stdout ?? '';
      let x;
      try {
        x = JSON.parse(s.slice(s.indexOf('{'))).results[0];
      } catch {
        console.log(`r${r} ${g} ${v.label}: no result ${s.slice(0, 200)} ${String(p.stderr ?? '').slice(0, 200)}`);
        continue;
      }
      if (x.error) {
        console.log(`r${r} ${g} ${v.label}: ERROR ${x.error}`);
        continue;
      }
      const main = x.timeline ? Object.values(x.timeline.topMsPerSecond).reduce((m, n) => m + n, 0) : null;
      const row = { rate: x.rateHz, screen: x.screenPerSecond, raf: x.rafPerSecond, batches: x.batches.perSecond, sim: x.batches.simMs ?? 0, show: x.batches.showMs ?? 0, main, thread: x.cpu?.ThreadTime ?? 0, proc: x.cpu?.ProcessTime ?? 0 };
      ((res[g] ??= {})[v.label] ??= []).push(row);
      console.log(
        `r${r} ${g} ${v.label}: rate ${row.rate.toFixed(0)} Hz | screen ${row.screen.toFixed(1)} | rAF ${row.raf.toFixed(1)} | batches ${row.batches.toFixed(1)} ` +
          `(sim ${row.sim.toFixed(1)} ms, show ${row.show.toFixed(1)} ms) | CPU main ${row.thread.toFixed(0)}, proc ${row.proc.toFixed(0)} ms/s${main !== null ? ` | main ${main} ms/s ${JSON.stringify(x.timeline.innerMsPerSecond)}` : ''}`
      );
    }
  }
}
const med = (a) => {
  const s = [...a].sort((x, y) => x - y);
  return s.length % 2 ? s[(s.length - 1) / 2] : (s[s.length / 2 - 1] + s[s.length / 2]) / 2;
};
for (const g of games) {
  const base = res[g]?.[variants[0].label];
  const baseRate = base?.length ? med(base.map((x) => x.rate)) : null;
  for (const v of variants) {
    const rows = res[g]?.[v.label] ?? [];
    if (!rows.length) continue;
    const rate = med(rows.map((x) => x.rate));
    const vsBase = baseRate ? ` (${rate >= baseRate ? '+' : ''}${((100 * (rate - baseRate)) / baseRate).toFixed(1)} % vs ${variants[0].label})` : '';
    console.log(
      `MEDIAN ${g} ${v.label} n=${rows.length}: rate ${rate.toFixed(0)} Hz${vsBase} [${rows.map((x) => x.rate.toFixed(0)).join(', ')}] | ` +
        `screen ${med(rows.map((x) => x.screen)).toFixed(1)} | batches ${med(rows.map((x) => x.batches)).toFixed(1)} | ` +
        `sim ${med(rows.map((x) => x.sim)).toFixed(2)} ms | show ${med(rows.map((x) => x.show)).toFixed(1)} ms | ` +
        `CPU main ${med(rows.map((x) => x.thread)).toFixed(0)}, proc ${med(rows.map((x) => x.proc)).toFixed(0)} ms/s` +
        (rows[0].main !== null ? ` | main ${med(rows.map((x) => x.main)).toFixed(0)} ms/s` : '')
    );
  }
}
