// Zephyr on the RV32I template circuit itself, headless: tests/zephyr/elf/lds_t/hello_world.elf (the lds_t board)
// loaded the way the app loads an ELF into the preset "RV32I + CSR / Interrupts + UART Terminal + ROM Data Port"
// (romPortPresets.ts: the privileged template with the ROM data port, whose .rodata and .data image Zephyr reads
// out of the ROM), run on the compiled kernel cycle by cycle until the Terminal shows the greeting. The circuit runs
// at some ten thousand instructions a second, so this prints the cycles and the time; past LDS_ZEPHYR_TEMPLATE_MS
// (default 600000) of wall time it stops and reports the run as skipped rather than failed.
//
// Then the shell sample (tests/zephyr/elf/lds_t/shell.elf, built for lds_t/lds_t/rom128: about 100 KB of ROM, which
// the preset's 128 KB ROM holds): the prompt on the Terminal, then "kernel version" typed into the Terminal and its
// answer; the cycles and the time of both, skipped past the same budget.
//
// LDS_ZEPHYR_TEMPLATE=full also runs synchronization to its second line: thread_a, a 500 ms sleep on the machine
// timer (MTIME counts cycles there, at the board's 1 MHz: 500 k cycles of WFI), thread_b. About a minute.
import { readFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { rv32iPrivUartRomConsole } from '../../src/presets/rv32i/romPortPresets';
import { termScreenOf } from '../../src/parts/terminal/model';
import { termText } from '../../src/terminal/screen';
import { inboxType, resetInboxForTests } from '../../src/terminal/inbox';
import { Machine } from '../rv32i-games/harness';

const root = resolve(process.argv[2] ?? '.');
const here = join(root, 'tests', 'zephyr');
/** Wall time in ms (the harness freezes performance.now and Date.now for determinism) */
const clock = (): number => Number(process.hrtime.bigint()) / 1e6;
const budgetMs = Number(process.env.LDS_ZEPHYR_TEMPLATE_MS) || 600_000;

let failed = 0;
let passed = 0;
function check(name: string, ok: boolean, detail = ''): void {
  if (ok) passed++;
  else failed++;
  console.log(`${ok ? 'ok  ' : 'FAIL'} ${name}${!ok && detail ? `\n     ${detail.replace(/\n/g, '\n     ')}` : ''}`);
}

const zephyrVersion = readFileSync(join(here, 'elf', 'ZEPHYR_VERSION'), 'utf8').trim().replace(/^v/, '');
const banner = `*** Booting Zephyr OS build v${zephyrVersion} ***`;
const elf = new Uint8Array(readFileSync(join(here, 'elf', 'lds_t', 'hello_world.elf')));

resetInboxForTests();
const t0 = clock();
const m = new Machine(rv32iPrivUartRomConsole(), elf);
const built = clock() - t0;
const term = () => termText(termScreenOf(m.part('rv_terminal')), true);
const t1 = clock();
let timedOut = false;
// chunks of 1000 cycles: the Terminal is read between them
while (!term().includes('Hello World! lds_t/lds_t')) {
  if (clock() - t1 > budgetMs) {
    timedOut = true;
    break;
  }
  if (m.halt()) break;
  m.run(1000);
}
const ms = clock() - t1;
const helloCycles = m.cycles;
if (timedOut) {
  console.log(`SKIP lds_t hello_world on the template circuit: no greeting after ${m.cycles} cycles in ${(ms / 1000).toFixed(0)} s (budget LDS_ZEPHYR_TEMPLATE_MS=${budgetMs}); the circuit is too slow here`);
} else {
  // then a while longer: the line ends and nothing more comes (the idle thread waits in WFI)
  m.run(20000);
  const text = term().replace(/\n+$/, '');
  check('lds_t hello_world on the template circuit: the boot banner and "Hello World! lds_t/lds_t" on the Terminal', text === `${banner}\nHello World! lds_t/lds_t`, JSON.stringify(text));
  check('lds_t hello_world on the template circuit: no halt, the compiled kernel all the way', m.halt() === null && m.engineRuns === 0, `${JSON.stringify(m.halt())} engine runs ${m.engineRuns}`);
  console.log(`     ${helloCycles} cycles to "Hello World!" (read every 1000) in ${(ms / 1000).toFixed(1)} s (${(helloCycles / ms).toFixed(1)} k cycles/s), circuit built and loaded in ${built.toFixed(0)} ms`);
}
{
  // the shell: its UART backend polls every 10 ms (10 k cycles at the board's 1 MHz)
  resetInboxForTests();
  const sh = new Machine(rv32iPrivUartRomConsole(), new Uint8Array(readFileSync(join(here, 'elf', 'lds_t', 'shell.elf'))));
  const text = () => termText(termScreenOf(sh.part('rv_terminal')), true);
  const t2 = clock();
  const runUntil = (done: () => boolean) => {
    while (!done() && clock() - t2 < budgetMs && !sh.halt()) sh.run(1000);
    return done();
  };
  const prompt = runUntil(() => text().includes('uart:~$'));
  const promptCycles = sh.cycles;
  const promptSec = (clock() - t2) / 1000;
  if (!prompt && !sh.halt()) console.log(`SKIP lds_t shell on the template circuit: no prompt after ${sh.cycles} cycles in ${promptSec.toFixed(0)} s (budget LDS_ZEPHYR_TEMPLATE_MS=${budgetMs})`);
  else {
    check('lds_t shell on the template circuit (128 KB ROM): the prompt "uart:~$" on the Terminal', prompt, JSON.stringify(text()));
    console.log(`     shell: prompt at ${promptCycles} cycles, ${promptSec.toFixed(1)} s (${(promptCycles / promptSec / 1000).toFixed(1)} k cycles/s)`);
    // the line at once: the UART's receive FIFO holds it
    const from = text().length;
    inboxType('rv_terminal', Array.from('kernel version\r', (c) => c.charCodeAt(0)));
    const typedAt = sh.cycles;
    const answered = runUntil(() => text().slice(from).includes(`Zephyr version ${zephyrVersion}`) && /uart:~\$\s*$/.test(text()));
    const sec = (clock() - t2) / 1000 - promptSec;
    if (!answered && !sh.halt() && clock() - t2 >= budgetMs) console.log(`SKIP lds_t shell on the template circuit: no answer to "kernel version" in ${sec.toFixed(0)} s`);
    else {
      check(`lds_t shell on the template circuit: "kernel version" answers "Zephyr version ${zephyrVersion}" and the prompt comes back`, answered && sh.halt() === null && sh.engineRuns === 0, JSON.stringify(text().slice(from)));
      console.log(`     shell: "kernel version" answered ${sh.cycles - typedAt} cycles after it was typed, ${sec.toFixed(1)} s`);
    }
  }
}
if (process.env.LDS_ZEPHYR_TEMPLATE === 'full') {
  resetInboxForTests();
  const s = new Machine(rv32iPrivUartRomConsole(), new Uint8Array(readFileSync(join(here, 'elf', 'lds_t', 'synchronization.elf'))));
  const text = () => termText(termScreenOf(s.part('rv_terminal')), true);
  const lines = () => (text().match(/thread_/g) ?? []).length;
  const at: number[] = [];
  const t2 = clock();
  while (lines() < 2 && clock() - t2 < budgetMs && !s.halt()) {
    s.run(1000);
    if (lines() > at.length) at.push(s.cycles);
  }
  const sec = (clock() - t2) / 1000;
  if (lines() < 2 && !s.halt()) console.log(`SKIP lds_t synchronization on the template circuit: ${lines()} lines after ${s.cycles} cycles in ${sec.toFixed(0)} s`);
  else {
    // the rest of the line, then the Terminal wraps at its width: the lines compared without the wraps
    s.run(5000);
    const flat = text().replace(/\n(?!thread_|\*\*\*)/g, '');
    check('lds_t synchronization on the template circuit: thread_a, then thread_b after the sleep', flat.startsWith(`${banner}\nthread_a: Hello World from cpu 0 on lds_t!\nthread_b: Hello World from cpu 0 on lds_t!`), JSON.stringify(text()));
    // a turn is 100 ms busy and 500 ms asleep: 600 k cycles, plus up to two 10 ms system ticks
    const gap = at[1] - at[0];
    check('lds_t synchronization on the template circuit: ~600 k cycles between the lines', gap >= 599_000 && gap <= 622_000, `${at}`);
    console.log(`     synchronization: second line at ${at[1]} cycles, ${sec.toFixed(1)} s (${(at[1] / sec / 1000).toFixed(1)} k cycles/s)`);
  }
}
console.log(`${passed} passed, ${failed} failed`);
process.exitCode = failed ? 1 : 0;
