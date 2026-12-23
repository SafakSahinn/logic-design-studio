// Speed regression guard (npm run test:perf): the kernel game benchmark (tests/bench-games) and the GUI speed test
// (tests/gui-perf) for every game, each repeated and reduced to its median, then checked against
//   - tests/perf/thresholds.json (committed): the hard frame-rate floor and the allowed kernel drop;
//   - tests/perf/baselines.local.json (gitignored): the kernel cycles a second recorded on this machine, keyed by
//     host name and CPU model (kernel speed depends on the machine, so it is never committed).
// Prints a table and exits 1 when a check fails (2 when it cannot run at all).
//
//   node tests/perf/run.mjs [--update-baseline] [--runs=3] [--port=9381] [--skip-gui] [--skip-kernel]
//
// --update-baseline records this run's kernel medians as the machine's baseline (the fps floor is still checked).
// Needs `npm run build` first for the GUI part (it measures dist/).
import { spawnSync } from 'node:child_process';
import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { cpus, hostname } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const here = dirname(fileURLToPath(import.meta.url));
const root = resolve(here, '..', '..');
const THRESHOLDS_FILE = join(here, 'thresholds.json');
const BASELINE_FILE = join(here, 'baselines.local.json');

const args = process.argv.slice(2);
const opt = (name, def) => {
  const a = args.find((x) => x === `--${name}` || x.startsWith(`--${name}=`));
  if (!a) return def;
  return a.includes('=') ? a.slice(a.indexOf('=') + 1) : true;
};
const thresholds = JSON.parse(readFileSync(THRESHOLDS_FILE, 'utf8'));
const RUNS = Number(opt('runs', thresholds.runs ?? 3));
const PORT = Number(opt('port', 9381));
const UPDATE = !!opt('update-baseline', false);
const SKIP_GUI = !!opt('skip-gui', false);
const SKIP_KERNEL = !!opt('skip-kernel', false);
const machine = `${hostname()} | ${cpus()[0]?.model.trim() ?? 'unknown CPU'}`;

const median = (xs) => {
  const s = xs.filter((x) => Number.isFinite(x)).sort((a, b) => a - b);
  if (!s.length) return NaN;
  const m = Math.floor(s.length / 2);
  return s.length % 2 ? s[m] : (s[m - 1] + s[m]) / 2;
};
const fmt = (x, digits = 0) => (Number.isFinite(x) ? x.toFixed(digits) : '-');

/** Rows of [check, value, limit, status]; any FAIL makes the exit code 1 */
const rows = [];
let failed = false;
const row = (check, value, limit, ok, note = '') => {
  rows.push([check, value, limit, ok === null ? 'skip' : ok ? 'ok' : 'FAIL', note]);
  if (ok === false) failed = true;
};

// ---- kernel: bench:games, the median of RUNS reps (each rep in a process of its own) -------------------------------
const kernel = {};
if (!SKIP_KERNEL) {
  console.log(`kernel: bench:games, ${RUNS} reps of ${thresholds.kernelGames.join(', ')}`);
  const p = spawnSync(process.execPath, [join(root, 'tests/bench-games/run.mjs'), `--reps=${RUNS}`, `--games=${thresholds.kernelGames.join(',')}`], {
    cwd: root,
    encoding: 'utf8',
    windowsHide: true,
  });
  const out = `${p.stdout}${p.stderr}`;
  if (p.status !== 0) {
    console.error(out);
    console.error('kernel benchmark failed');
    process.exit(2);
  }
  if (/^SKIP/m.test(out)) {
    console.log(out.trim());
    for (const game of thresholds.kernelGames) row(`kernel ${game}`, '-', '-', null, 'no clang');
  } else {
    // "  snake: rate 1234567 cycles/s" after "median of N:"
    for (const m of out.split('median of')[1]?.matchAll(/^\s+(\S+): rate (\d+) cycles\/s/gm) ?? []) kernel[m[1]] = Number(m[2]);
    for (const game of thresholds.kernelGames) if (!(game in kernel)) throw new Error(`no kernel result for ${game}:\n${out}`);
  }
}

// ---- GUI: gui-perf for every game, RUNS times on its own port each --------------------------------------------------
const gui = {};
if (!SKIP_GUI) {
  if (!existsSync(join(root, 'dist/index.html'))) {
    console.error('dist/index.html is missing: run `npm run build` first (or pass --skip-gui)');
    process.exit(2);
  }
  for (let r = 0; r < RUNS; r++) {
    console.log(`gui: run ${r + 1} of ${RUNS} (${thresholds.guiGames.join(', ')}), port ${PORT + r}`);
    // gui-perf's own floors are off (0): this script checks the medians; its structural failures (a stuck clock loop,
    // the test profile not used, a broken sheet) still come back in each result's failures
    const p = spawnSync(process.execPath, [join(root, 'tests/gui-perf/run.mjs'), ...thresholds.guiGames, '--json', '--min-screen=0', '--min-frame=0', `--port=${PORT + r}`], {
      cwd: root,
      encoding: 'utf8',
      windowsHide: true,
      maxBuffer: 64 * 1024 * 1024,
    });
    const start = p.stdout.indexOf('{\n');
    if (start < 0) {
      console.error(`${p.stdout}${p.stderr}`);
      console.error(`gui-perf run ${r + 1} printed no results`);
      process.exit(2);
    }
    for (const res of JSON.parse(p.stdout.slice(start)).results) (gui[res.game] ??= []).push(res);
  }
}

// ---- checks ---------------------------------------------------------------------------------------------------------
const baselines = existsSync(BASELINE_FILE) ? JSON.parse(readFileSync(BASELINE_FILE, 'utf8')) : {};
const base = baselines[machine];
const maxDrop = thresholds.maxKernelDropPct;
for (const [game, rate] of Object.entries(kernel)) {
  const b = base?.kernel?.[game];
  if (UPDATE || !b) row(`kernel ${game} cycles/s`, fmt(rate), '-', true, UPDATE ? 'baseline recorded' : 'no baseline (run with --update-baseline)');
  else {
    const change = (rate / b - 1) * 100;
    row(`kernel ${game} cycles/s`, fmt(rate), `>= ${fmt(b * (1 - maxDrop / 100))}`, change >= -maxDrop, `baseline ${fmt(b)}, ${change >= 0 ? '+' : ''}${change.toFixed(1)}%`);
  }
}
for (const game of SKIP_GUI ? [] : thresholds.guiGames) {
  const runs = gui[game] ?? [];
  const errors = runs.filter((r) => r.error).map((r) => r.error);
  const structural = runs.flatMap((r) => (r.error ? [] : r.failures));
  const good = runs.filter((r) => !r.error);
  const screen = median(good.map((r) => r.screenPerSecond));
  const rate = median(good.map((r) => r.rateHz));
  const gameRate = median(good.map((r) => r.gameRate));
  // The game's frames a second: blocks and brick draw one picture a game frame (their game rate), snake moves one
  // step every few frames, so its frames a second are its screen updates
  const gated = game !== 'snake';
  const fps = gated ? Math.min(gameRate, screen) : screen;
  const note = `real ${rate >= 1e6 ? fmt(rate / 1e6, 2) + ' MHz' : fmt(rate / 1e3, 1) + ' kHz'}, screen ${fmt(screen, 1)}/s, game ${fmt(gameRate, 1)} ${gated ? 'frames' : 'steps'}/s, ${good.length}/${runs.length} runs`;
  row(`gui ${game} fps`, fmt(fps, 1), `>= ${thresholds.minFps}`, good.length > 0 && fps >= thresholds.minFps, note);
  for (const e of new Set([...errors, ...structural])) row(`gui ${game}`, '-', '-', false, e);
}

if (UPDATE && Object.keys(kernel).length) {
  baselines[machine] = { recorded: new Date().toISOString(), kernel: { ...(base?.kernel ?? {}), ...kernel } };
  writeFileSync(BASELINE_FILE, JSON.stringify(baselines, null, 2) + '\n');
}

// ---- table ----------------------------------------------------------------------------------------------------------
const head = ['check', 'value', 'limit', 'status', 'note'];
const widths = head.map((h, i) => Math.max(h.length, ...rows.map((r) => String(r[i]).length)));
const line = (cells) => cells.map((c, i) => (i === 1 ? String(c).padStart(widths[i]) : String(c).padEnd(widths[i]))).join('  ').trimEnd();
console.log(`\nmachine: ${machine}\nmedian of ${RUNS} run(s); fps floor ${thresholds.minFps}, kernel drop allowed ${maxDrop}%`);
console.log(line(head));
console.log(widths.map((w) => '-'.repeat(w)).join('  '));
for (const r of rows) console.log(line(r));
if (UPDATE && Object.keys(kernel).length) console.log(`\nbaseline written to ${BASELINE_FILE}`);
console.log(failed ? '\nFAIL' : '\nok');
process.exit(failed ? 1 : 0);
