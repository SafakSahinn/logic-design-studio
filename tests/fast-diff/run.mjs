// Fast mode against unit delay: bundles fastdiff.ts with rolldown, runs it in unit delay and in fast mode as two
// processes side by side, compares their lines circuit by circuit and checks the tally against baseline.json.
// usage: npm run test:fast-diff [-- --update] [-- --list]
//   --update  write the current tally and differing circuits to baseline.json
//   --list    print every circuit whose results differ
import { spawn } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { build } from 'rolldown';

const here = dirname(fileURLToPath(import.meta.url));
const args = process.argv.slice(2);
const dir = mkdtempSync(join(tmpdir(), 'lds-fastdiff-'));
const out = join(dir, 'fastdiff.mjs');

/** Runs the bundle in one mode; resolves with its lines */
function runMode(timing) {
  return new Promise((resolve, reject) => {
    const child = spawn(process.execPath, [out], { env: { ...process.env, FAST_DIFF_TIMING: timing }, stdio: ['ignore', 'pipe', 'inherit'] });
    const chunks = [];
    child.stdout.on('data', (c) => chunks.push(c));
    child.on('error', reject);
    child.on('close', (code) => {
      if (code !== 0) reject(new Error(`${timing} run exited with code ${code}`));
      else resolve(Buffer.concat(chunks).toString('utf8').trim().split('\n').map((l) => l.split('\t')));
    });
  });
}

/**
 * The kind of a circuit: how fast mode ran it (fast, or fallback to unit delay), -osc when either run oscillated,
 * -same or -DIFF for the tick-end results of the run loop, -STEPDIFF when the manual single step differs, -RUNDIFF
 * when the clock runner differs from simulateCircuit per tick in either mode, -ERR when either mode threw (also the
 * same error in both: a crash is never a pass)
 */
function compare(unit, fast) {
  if (unit.length !== fast.length) throw new Error(`unit gave ${unit.length} circuits, fast ${fast.length}`);
  const tally = {};
  const differing = {};
  unit.forEach((u, i) => {
    const f = fast[i];
    if (u[0] !== f[0]) throw new Error(`circuit ${i} is ${u[0]} in unit delay, ${f[0]} in fast mode`);
    const ut = u[2].split(' ');
    const ft = f[2].split(' ');
    const first = ut.findIndex((x, k) => x !== ft[k]);
    const osc = /!/.test(u[2] + f[2]);
    const err = /ERR/.test(u[2] + u[3] + u[4] + f[2] + f[3] + f[4]);
    const runDiff = u[2] !== u[4] || f[2] !== f[4];
    const kind = `${f[1]}${osc ? '-osc' : ''}${first < 0 ? '-same' : '-DIFF'}${u[3] === f[3] ? '' : '-STEPDIFF'}${runDiff ? '-RUNDIFF' : ''}${err ? '-ERR' : ''}`;
    tally[kind] = (tally[kind] ?? 0) + 1;
    if (first >= 0 || u[3] !== f[3] || runDiff || err) differing[u[0].split(' ')[0]] = first >= 0 ? `${kind} t${first}` : kind;
  });
  return { tally, differing };
}

try {
  await build({ input: join(here, 'fastdiff.ts'), platform: 'node', external: [/^node:/], output: { file: out, format: 'esm' }, logLevel: 'warn' });
  const [unit, fast] = await Promise.all([runMode('unit'), runMode('fast')]);
  const result = compare(unit, fast);
  const sorted = (o) => Object.fromEntries(Object.entries(o).sort(([a], [b]) => a.localeCompare(b, 'en', { numeric: true })));
  const current = { circuits: unit.length, tally: sorted(result.tally), differing: result.differing };
  console.log(`${current.circuits} circuits: ${JSON.stringify(current.tally)}`);
  if (args.includes('--list')) for (const [name, kind] of Object.entries(current.differing)) console.log(`  ${name} ${kind}`);
  const file = join(here, 'baseline.json');
  if (args.includes('--update')) {
    writeFileSync(file, JSON.stringify(current, null, 2) + '\n');
    console.log('baseline.json written');
  } else {
    const base = JSON.parse(readFileSync(file, 'utf8'));
    const problems = [];
    if (base.circuits !== current.circuits) problems.push(`circuits: ${base.circuits} in the baseline, ${current.circuits} now`);
    if (JSON.stringify(base.tally) !== JSON.stringify(current.tally)) problems.push(`tally: ${JSON.stringify(base.tally)} in the baseline`);
    for (const [name, kind] of Object.entries(current.differing)) if (base.differing[name] !== kind) problems.push(`${name}: ${kind} now, ${base.differing[name] ?? 'same'} in the baseline`);
    for (const [name, kind] of Object.entries(base.differing)) if (!(name in current.differing)) problems.push(`${name}: same now, ${kind} in the baseline`);
    if (problems.length) {
      for (const p of problems.slice(0, 40)) console.log(`FAIL ${p}`);
      if (problems.length > 40) console.log(`... ${problems.length - 40} more`);
      process.exitCode = 1;
    } else console.log('matches baseline.json');
  }
} finally {
  rmSync(dir, { recursive: true, force: true });
}
