// The Preemptive RTOS sample (lds_preempt.h, target t) and the FreeRTOS sample (target t-freertos) on the
// privileged template with the UART Terminal ("RV32I + CSR / Interrupts + UART Terminal", privUartConsole.ts), on
// the compiled kernel (play.ts runs them). The circuit's timer interrupt preempts the tasks that never yield: the
// shell answers while both spinners count on, and FreeRTOS's queue, mutex, software timer and its spinner all go on
// to the first task list. The notes give the cycles and the circuit's speed here.
import { rv32iPrivUartConsole } from '../../src/presets/rv32i/privUartConsole';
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

/** lds_preempt.h's tick */
const TICK = 2000;

function sampleChecks(id: string, target: string, check: Context['check']) {
  const s = rv32iSample(id);
  check(s?.preset === 'rv32i_priv_uart' && s.target === target && samplePresetKeys(s).loaded === 'samples.loadedPrivUart', `${id}: not a sample for the privileged UART preset and target ${target}`);
  for (const dict of [en, tr]) {
    const t = (dict.samples as Record<string, { name?: string; description?: string }>)[id];
    check(!!t?.name && !!t.description, `${id}: no name / description`);
  }
  return s!;
}

export async function preemptiveRtos({ root, check, notes, timed }: Context): Promise<void> {
  const s = sampleChecks('preemptiveRtos', 't', check);
  const elf = await compile(root, s.files, [], '-O2', s.target);
  resetInboxForTests();
  const m = new Machine(rv32iPrivUartConsole(), elf);
  const term = () => termText(termScreenOf(m.part('rv_terminal')), true);
  /** Types `line` and Enter (a key every 500 cycles); the Terminal's text after it, up to the next prompt */
  const say = (line: string, max = 200_000): string => {
    const before = term();
    for (const ch of line + '\r') {
      inboxType('rv_terminal', [ch.charCodeAt(0)]);
      m.run(500);
    }
    check(m.until(() => term().endsWith('\n>') && term().length > before.length, max, 200), `preemptiveRtos: no prompt after ${JSON.stringify(line)}`);
    return term().slice(before.length);
  };
  const counts = (): [number, number] => {
    const got = say('count');
    const c = /^ count\nspin1 (\d+)\nspin2 (\d+)\n>$/.exec(got);
    check(!!c, `preemptiveRtos: count gave ${JSON.stringify(got)}`);
    return c ? [Number(c[1]), Number(c[2])] : [0, 0];
  };

  timed(m, () => {
    check(m.until(() => term().endsWith('\n>'), 100_000, 200), `preemptiveRtos: no first prompt: ${JSON.stringify(term())}`);
    check(term() === "Preemptive RTOS: 5 tasks.\nType 'help'.\n>", `preemptiveRtos: the greeting ${JSON.stringify(term())}`);
    const [a1, b1] = counts();
    m.run(30 * TICK);
    const [a2, b2] = counts();
    // neither spinner ever yields: the circuit's timer interrupt shares the processor between them and the shell
    check(a2 - a1 > 1000 && b2 - b1 > 1000, `preemptiveRtos: the spinners went from ${a1} ${b1} to ${a2} ${b2}`);
    const ps = say('ps');
    const rows = ps.split('\n').slice(2, -1);
    const names = rows.map((r) => /^ ?(\d) (\S+) +(\d) /.exec(r)?.slice(1, 4).join(':')).join(' ');
    check(ps.startsWith(' ps\nID NAME   P STATE STACK     CPU\n') && names === '0:idle:0 1:shell:2 2:spin1:1 3:spin2:1 4:blink:3', `preemptiveRtos: ps gave ${JSON.stringify(ps)}`);
    const pair = say('pair');
    check(/^ pair\npair (\d+) \1, torn 0\nmutex on, \d+ waits\n>$/.test(pair), `preemptiveRtos: pair gave ${JSON.stringify(pair)}`);
    // the blinking pair on the left digits goes on too (priority 3, every 5 ticks)
    const blinks = new Set<number>();
    for (let i = 0; i < 12; i++) {
      m.run(TICK);
      blinks.add(m.word('rv_out') >>> 24);
    }
    check(blinks.has(0x88) && blinks.has(0), `preemptiveRtos: the pair did not blink (${[...blinks].map((b) => b.toString(16)).join(' ')})`);
  });
  check(m.engineRuns === 0, 'preemptiveRtos: runs on the engine');
  check(m.halt() === null, `preemptiveRtos: the program ended ${JSON.stringify(m.halt())}`);
  notes.push(`${m.cycles} cycles`);
}

export async function freertos({ root, check, notes, timed }: Context): Promise<void> {
  const s = sampleChecks('freertos', 't-freertos', check);
  const elf = await compile(root, s.files, [], '-O2', s.target);
  resetInboxForTests();
  const m = new Machine(rv32iPrivUartConsole(), elf);
  const term = () => termText(termScreenOf(m.part('rv_terminal')), true);
  timed(m, () => {
    check(m.until(() => term().includes('heap free'), 400_000, 1000), `freertos: no task list: ${JSON.stringify(term().slice(-300))}`);
  });
  const text = term();
  check(text.startsWith('FreeRTOS V11.1.0 on LDS:\n3 tasks, a queue, a mutex,\na software timer\nproducer: put 1\nconsumer: got 1, sum 1\nproducer: put 2\n'), `freertos: the start ${JSON.stringify(text.slice(0, 160))}`);
  check(text.includes('producer: put 8\nconsumer: got 8, sum 36\nTASK     P STATE FREE  CPU\n'), `freertos: no list after 8 numbers ${JSON.stringify(text.slice(-400))}`);
  const spinner = /\nspinner  1 ready +\d+ +(\d+)%\n/.exec(text);
  const tail = /\n(\d+) s, spinner at (\d+)\nheap free (\d+) of 32768/.exec(text);
  check(!!spinner && Number(spinner[1]) >= 15, `freertos: the spinner's row ${JSON.stringify(text.slice(-400))}`);
  check(!!tail && Number(tail[1]) >= 3 && Number(tail[2]) > 1000, `freertos: the seconds and the spinner ${tail?.slice(1).join(' ')}`);
  check(m.engineRuns === 0, 'freertos: runs on the engine');
  check(m.halt() === null, `freertos: the program ended ${JSON.stringify(m.halt())}`);
  notes.push(`${m.cycles} cycles to the first task list`);
}
