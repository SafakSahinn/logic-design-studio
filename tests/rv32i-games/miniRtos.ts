// The Mini RTOS sample (src/rv32iProgram/samples/miniRtos.ts, toolchain/rv32i/lds_task.h) on the RV32I + UART
// Terminal preset itself (play.ts runs it): compiled by the app's compiler, typed at through the Terminal on the
// compiled kernel, a key at a time. The shell's answers, the counter stopped by kill on the hex digits while the
// blinking pair goes on, the cycles a typed key waits to be echoed, and from those the clock rate the template needs
// for the sample to keep its nominal pace (LDS_TASK_HZ, 10 kHz) and to answer a key within 0.1 s.
import { rv32iUartConsole } from '../../src/presets/rv32i/uartConsole';
import { rv32iSample, samplePresetKeys } from '../../src/rv32iProgram/samples';
import { termScreenOf } from '../../src/parts/terminal/model';
import { termText } from '../../src/terminal/screen';
import { inboxType, resetInboxForTests } from '../../src/terminal/inbox';
import en from '../../src/rv32iProgram/locales/en.json';
import tr from '../../src/rv32iProgram/locales/tr.json';
import { Machine, compile } from './harness';

interface Context {
  root: string;
  check: (ok: boolean, what: string) => void;
  notes: string[];
  timed: <T>(m: Machine, f: () => T) => T;
}

/** lds_task.h's LDS_TASK_HZ: the rate the sample's times assume */
const NOMINAL_HZ = 10000;
/** A key every 50 ms at the nominal rate */
const KEY_GAP = NOMINAL_HZ / 20;

export async function miniRtos({ root, check, notes, timed }: Context): Promise<void> {
  const s = rv32iSample('miniRtos');
  check(s?.preset === 'rv32i_uart' && !!s && samplePresetKeys(s).loaded === 'samples.loadedUart', 'miniRtos: not a sample for the UART preset');
  for (const dict of [en, tr]) {
    const t = (dict.samples as Record<string, { name?: string; description?: string }>).miniRtos;
    check(!!t?.name && !!t.description, 'miniRtos: no name / description');
  }
  const elf = await compile(root, s!.files);
  resetInboxForTests();
  const m = new Machine(rv32iUartConsole(), elf);
  const term = () => termText(termScreenOf(m.part('rv_terminal')), true);
  const out = () => m.word('rv_out') >>> 0;
  /** Types `line` and Enter a key at a time; the Terminal's text after it, up to the next prompt */
  const waits: number[] = [];
  const say = (line: string, max = 400_000): string => {
    const before = term();
    for (const ch of line + '\r') {
      const shown = term().length;
      inboxType('rv_terminal', [ch.charCodeAt(0)]);
      const typed = m.cycles;
      // a printable key is echoed: the cycles until it shows (a space only shows with the next key)
      if (ch > ' ') {
        check(m.until(() => term().length > shown, 20_000, 20), `miniRtos: ${JSON.stringify(ch)} of ${JSON.stringify(line)} not echoed`);
        waits.push(m.cycles - typed);
      }
      m.run(Math.max(0, KEY_GAP - (m.cycles - typed)));
    }
    check(m.until(() => term().endsWith('\n>'), max, 200), `miniRtos: no prompt after ${JSON.stringify(line)}`);
    return term().slice(before.length);
  };

  timed(m, () => {
    check(m.until(() => term().endsWith('\n>'), 100_000, 200), `miniRtos: no first prompt: ${JSON.stringify(term())}`);
    check(term() === "Mini RTOS: 5 tasks. Type 'help'.\n>", `miniRtos: the greeting ${JSON.stringify(term())}`);
    const echo = say('echo hi');
    check(echo === ' echo hi\nhi\n>', `miniRtos: echo gave ${JSON.stringify(echo)}`);
    const ps = say('ps');
    const rows = ps.split('\n').slice(2, -1);
    const names = rows.map((r) => /^ ?(\d) (\S+) +(ready|run|sleep) /.exec(r)?.slice(1, 3).join(':')).join(' ');
    check(ps.startsWith(' ps\nID NAME    STATE STACK     CPU\n') && names === '0:idle 1:shell 2:count 3:blink 4:seconds 5:primes', `miniRtos: ps gave ${JSON.stringify(ps)}`);
    const killed = say('kill 2');
    check(killed === ' kill 2\nkilled 2 (count)\n>', `miniRtos: kill gave ${JSON.stringify(killed)}`);
    // the counter's digits stand still, the blinking pair goes on
    const counter = out() & 0xffff;
    const blinks = new Set<number>();
    for (let i = 0; i < 40; i++) {
      m.run(250);
      blinks.add(out() >>> 24);
      check((out() & 0xffff) === counter, `miniRtos: the counter went on after kill (${counter.toString(16)} -> ${(out() & 0xffff).toString(16)})`);
    }
    check(blinks.has(0x88) && blinks.has(0), `miniRtos: the pair did not blink (${[...blinks].map((b) => b.toString(16)).join(' ')})`);
    const up = say('uptime');
    const u = /^ uptime\nup (\d+)\.(\d) s \((\d+) cycles at 10000 Hz\)\n(\d+) task switches\n>$/.exec(up);
    check(!!u && Number(u[3]) < m.cycles + 50 && Number(u[3]) > m.cycles - 60_000, `miniRtos: uptime gave ${JSON.stringify(up)} at cycle ${m.cycles}`);
  });
  check(m.engineRuns === 0, 'miniRtos: runs on the engine');
  check(m.halt() === null, `miniRtos: the program ended ${JSON.stringify(m.halt())}`);

  const slowest = Math.max(...waits);
  const mean = waits.reduce((a, b) => a + b, 0) / waits.length;
  // a key echoed within 0.1 s needs 10 x the slowest wait a second; the sample's pace needs NOMINAL_HZ
  notes.push(`${m.cycles} cycles; a key echoed within ${slowest} cycles (mean ${Math.round(mean)}): ${slowest * 10} instructions/s answer every key within 0.1 s, ${NOMINAL_HZ} keep the sample's nominal pace`);
}
