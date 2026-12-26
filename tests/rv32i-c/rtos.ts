// The Mini RTOS sample (src/rv32iProgram/samples/miniRtos.ts, lds_task.h) on Rv32imCore, typed at over the UART of
// the reference bus (taskBus.ts): each shell command's answer, the tasks on the hex digits going on while the shell
// waits and while it writes, kill and start seen on OUT and in ps, and how soon a typed byte is taken.
import { Rv32imCore } from '../../src/soc/rv32im/cpu';
import { TaskBus } from './taskBus';

/** CYCLES counts at this rate in the sample (lds_task.h's LDS_TASK_HZ) */
const HZ = 10000;
const PROMPT = '\n> ';
const MAX_CYCLES = 20_000_000;
/** A key every 50 ms at the nominal rate: 20 keys a second, a fast typist */
const KEY_GAP = HZ / 20;

const bcd = (n: number) => parseInt(String(n), 16);

/** The n-th prime (1-based) */
function nthPrime(n: number): number {
  let found = 0;
  for (let p = 2; ; p++) {
    let prime = true;
    for (let d = 2; d * d <= p; d++) if (p % d === 0) prime = false;
    if (prime && ++found === n) return p;
  }
}

/** Runs the session; returns a note for the report (cycles, how soon the typed bytes were taken) */
export function rtosSession(img: { rom: Uint8Array; ram: Uint8Array }, entry: number, errors: string[]): string {
  const bus = new TaskBus(img.rom, img.ram);
  const core = new Rv32imCore(bus);
  bus.fetchPc = () => core.pc;
  core.reset(entry);
  core.toggleRun();
  const check = (ok: boolean, what: string) => {
    if (!ok) errors.push(what);
  };
  let overrun = false;
  const run = (n: number, until?: () => boolean): boolean => {
    for (let i = 0; i < n; i++) {
      if (until?.()) return true;
      if (bus.exited || core.runState !== 'running') throw new Error(`the program stopped: ${core.runState} ${JSON.stringify(core.halt)} EXIT ${bus.exit | 0} at pc 0x${(core.pc >>> 0).toString(16)}`);
      core.tick();
      bus.cycle++;
      if (bus.cycle % 50 === 0) {
        // the UART's RX FIFO holds 16 bytes: more arrived and not taken would be lost
        const waiting = bus.typed.filter((b) => b.taken < 0 && b.at <= bus.cycle).length;
        if (waiting > 16) overrun = true;
      }
    }
    return until?.() ?? true;
  };
  const prompt = () => bus.rxEmpty && bus.text.endsWith(PROMPT);
  const say = (line: string): string => {
    const before = bus.text.length;
    bus.type(line + '\r', bus.cycle, KEY_GAP);
    if (!run(MAX_CYCLES, () => bus.rxEmpty && bus.text.length > before && prompt())) throw new Error(`no prompt after ${JSON.stringify(line)}`);
    return bus.text.slice(before);
  };
  const expectSay = (line: string, want: string | RegExp, shown = line): string => {
    const got = say(line);
    check(typeof want === 'string' ? got === `${shown}\n${want}> ` : want.test(got), `${JSON.stringify(line)} gave ${JSON.stringify(got)}`);
    return got;
  };

  // the greeting
  check(run(MAX_CYCLES, prompt), 'no first prompt');
  check(bus.text === "Mini RTOS: 5 tasks. Type 'help'." + PROMPT, `the greeting ${JSON.stringify(bus.text)}`);
  // let the tasks run a while (a second at the nominal rate)
  run(HZ);

  expectSay(
    'help',
    'ps        the tasks\nmem       the memory\nkill ID   end a task\nstart P   start count, blink,\n          seconds or primes\necho TEXT write TEXT\nuptime    the time since reset\nprimes    the primes found\n',
  );
  expectSay('echo hello  world', 'hello  world\n');

  // ps: every task, its state, its stack's high-water mark within the stack, the CPU shares
  const psRows = (text: string) =>
    text
      .split('\n')
      .slice(2, -1)
      .map((l) => /^ ?(\d) (\S+) +(ready|run|sleep) +(?:(\d+)\/(\d+) +|main +)(\d+)%$/.exec(l));
  const ps1 = say('ps');
  const rows = psRows(ps1);
  check(ps1.startsWith('ps\nID NAME    STATE STACK     CPU\n') && rows.length === 6 && rows.every((r) => r !== null), `ps gave ${JSON.stringify(ps1)}`);
  if (rows.every((r) => r !== null) && rows.length === 6) {
    const names = rows.map((r) => `${r![1]}:${r![2]}`).join(' ');
    check(names === '0:idle 1:shell 2:count 3:blink 4:seconds 5:primes', `ps: the tasks ${names}`);
    check(rows[1]![3] === 'run' && rows[0]![3] === 'ready', `ps: the states ${rows.map((r) => r![3]).join(' ')}`);
    for (const r of rows.slice(1)) check(Number(r![4]) > 64 && Number(r![4]) < Number(r![5]), `ps: ${r![2]} used ${r![4]} of ${r![5]} bytes of stack`);
    const cpu = rows.map((r) => Number(r![6]));
    const sum = cpu.reduce((a, b) => a + b, 0);
    check(sum >= 94 && sum <= 100 && cpu[5] > 15, `ps: the CPU shares ${cpu.join(' ')}`);
  }

  // Backspace takes characters back on the screen and in the line
  expectSay('eco\b\bcho x', 'x\n', 'eco\b \b\b \bcho x');

  // kill: the counter stops on OUT and leaves ps; the shell, task 0 and other ids are refused
  expectSay('kill 2', 'killed 2 (count)\n');
  const stopped = bus.out & 0xffff;
  run(3 * HZ);
  check((bus.out & 0xffff) === stopped, `kill: the counter went on (${stopped.toString(16)} -> ${(bus.out & 0xffff).toString(16)})`);
  const ps2 = say('ps');
  check(!ps2.includes('count') && psRows(ps2).length === 5, `ps after kill gave ${JSON.stringify(ps2)}`);
  expectSay('kill 1', 'the shell cannot kill itself\n');
  expectSay('kill 0', 'task 0 is the idle task\n');
  expectSay('kill 7', 'no task 7\n');
  expectSay('kill x', 'usage: kill ID (see ps)\n');
  // start: the counter again from 0, in the slot kill freed
  expectSay('start blink', 'blink runs already\n');
  const restarted = bus.cycle;
  expectSay('start count', 'started 2 (count)\n');
  const replied = bus.cycle;
  run(HZ / 2);
  // the counter steps ten times a second from the reply on (it started a little before)
  const n = Number((bus.out & 0xffff).toString(16));
  const steps = (bus.cycle - replied) / (HZ / 10);
  check(n >= steps - 1 && n <= steps + (replied - restarted) / (HZ / 10) + 1, `start: the counter is at ${(bus.out & 0xffff).toString(16)} ${bus.cycle - replied} cycles after the reply`);
  expectSay('start frob', 'usage: start count|blink|seconds|primes\n');

  // uptime: the cycles, in seconds at the nominal rate
  const asked = bus.cycle;
  const up = say('uptime');
  const u = /^uptime\nup (\d+)\.(\d) s \((\d+) cycles at 10000 Hz\)\n(\d+) task switches\n> $/.exec(up);
  check(!!u && Number(u[3]) > asked && Number(u[3]) < bus.cycle && Number(u[1]) === Math.floor(Number(u[3]) / HZ) && Number(u[4]) > 100, `uptime gave ${JSON.stringify(up)} at cycle ${bus.cycle}`);

  // mem: the data up to __bss_end, the main stack from the top of the RAM, the room between
  const m = say('mem');
  const mm = /^mem\nRAM   64 KB at 0x10000000\ndata  (\d+) B up to 0x([0-9a-f]{8})\nmain  stack from 0x10010000 down\nfree  (\d+) B between them\ntasks (\d+) B of stacks in data\n> $/.exec(m);
  check(!!mm && 0x10000000 + Number(mm[1]) === parseInt(mm[2], 16) && Number(mm[1]) > Number(mm[4]) && Number(mm[3]) > 50_000 && Number(mm[1]) + Number(mm[3]) < 65536, `mem gave ${JSON.stringify(m)}`);

  // primes: the count and the last one agree
  const pr = say('primes');
  const p = /^primes\n(\d+) primes so far, the last (\d+)\n> $/.exec(pr);
  check(!!p && Number(p[1]) > 10 && nthPrime(Number(p[1])) === Number(p[2]), `primes gave ${JSON.stringify(pr)}`);
  expectSay('frob', 'unknown: frob (try help)\n');
  const empty = say('');
  check(empty === PROMPT, `an empty line gave ${JSON.stringify(empty)}`);

  // the digits through the session: the blinking pair (88 / 00, a quarter second each) and the seconds (00, 01 ...
  // once a second), each paced by task_sleep_until, so a late turn is made up for
  const changes = (digits: (o: number) => number) => {
    const at: { cycle: number; value: number }[] = [];
    const w = bus.outWrites;
    for (let i = 1; i < w.length; i++) if (digits(w[i].value) !== digits(w[i - 1].value)) at.push({ cycle: w[i].cycle, value: digits(w[i].value) });
    return at;
  };
  const blink = changes((o) => o >>> 24);
  const blinkPeriods = (blink[blink.length - 1].cycle - blink[0].cycle) / (HZ / 4);
  check(blink.every((c) => c.value === 0x88 || c.value === 0) && blink.length > 40 && Math.abs(blink.length - 1 - blinkPeriods) <= 2, `blink: ${blink.length} changes over ${blinkPeriods.toFixed(1)} periods`);
  const secs = changes((o) => (o >>> 16) & 0xff);
  const secPeriods = (secs[secs.length - 1].cycle - secs[0].cycle) / HZ;
  const counted = secs.every((c, i) => i === 0 || c.value === bcd((Number(secs[i - 1].value.toString(16)) + 1) % 60));
  check(counted && secs.length > 10 && Math.abs(secs.length - 1 - secPeriods) <= 1, `seconds: ${secs.length} changes over ${secPeriods.toFixed(1)} s, ${counted ? '' : 'not '}counting by one`);
  check(bus.outWrites.some((o) => o.cycle > restarted && (o.value & 0xffff) === 0), 'start: the counter did not start from 0');
  check(!overrun, 'a typed byte waited past the 16 the RX FIFO holds');

  // how soon each typed byte was taken
  const waits = bus.typed.map((b) => b.taken - b.at);
  const slowest = Math.max(...waits);
  check(waits.every((w) => w >= 0), 'a typed byte was never taken');
  return `${String(bus.cycle).padStart(8)} cycles, ${bus.typed.length} bytes typed, taken within ${slowest} cycles (mean ${Math.round(waits.reduce((a, b) => a + b, 0) / waits.length)})`;
}
