// The Preemptive RTOS sample (src/rv32iProgram/samples/preemptiveRtos.ts, toolchain/rv32i/lds_preempt.h) and the
// FreeRTOS sample (samples/freertosDemo.ts, toolchain/rv32i/freertos) on Rv32imCore over the profile-T reference bus
// with the UART (taskBus.ts; the machine timer at +20..+30 counts instruction cycles). The preemptive sample is typed
// at: its shell answers while two tasks that never yield both go on counting (the tick preempts them), round robin
// shares the processor between them, the mutex keeps the shared pair whole and its absence tears it, a priority
// change starves the lower task, and the blinking task keeps its pace. The FreeRTOS sample runs until it has listed
// its tasks twice: the queue's numbers in order, a mutex-guarded line each, the software timer's seconds, and the
// spinner that never yields counting on between the lists.
import { Rv32imCore } from '../../src/soc/rv32im/cpu';
import { TaskBus } from './taskBus';

/** lds_preempt.h's defaults: a tick every 2000 cycles, 20000 cycles a nominal second */
const TICK = 2000;
const PROMPT = '\n> ';
const MAX_CYCLES = 20_000_000;
/** A key every 500 cycles: the shell takes the waiting bytes at its next tick */
const KEY_GAP = 500;

function machine(img: { rom: Uint8Array; ram: Uint8Array }, entry: number) {
  const bus = new TaskBus(img.rom, img.ram);
  const core = new Rv32imCore(bus);
  bus.fetchPc = () => core.pc;
  core.reset(entry);
  core.toggleRun();
  const run = (n: number, until?: () => boolean): boolean => {
    for (let i = 0; i < n; i++) {
      if (until?.()) return true;
      if (bus.exited || core.runState !== 'running') throw new Error(`the program stopped: ${core.runState} ${JSON.stringify(core.halt)} EXIT 0x${(bus.exit >>> 0).toString(16)} at pc 0x${(core.pc >>> 0).toString(16)}\n${bus.text.slice(-300)}`);
      core.tick();
      bus.cycle++;
    }
    return until?.() ?? true;
  };
  return { bus, core, run };
}

/** Types at the Preemptive RTOS sample; returns a note for the report */
export function preemptSession(img: { rom: Uint8Array; ram: Uint8Array }, entry: number, errors: string[]): string {
  const { bus, run } = machine(img, entry);
  const check = (ok: boolean, what: string) => {
    if (!ok) errors.push(what);
  };
  const prompt = () => bus.rxEmpty && bus.text.endsWith(PROMPT);
  const say = (line: string): string => {
    const before = bus.text.length;
    bus.type(line + '\r', bus.cycle, KEY_GAP);
    if (!run(MAX_CYCLES, () => bus.rxEmpty && bus.text.length > before && prompt())) throw new Error(`no prompt after ${JSON.stringify(line)}`);
    return bus.text.slice(before);
  };
  const expectSay = (line: string, want: string | RegExp): RegExpExecArray | null => {
    const got = say(line);
    const m = typeof want === 'string' ? (got === `${line}\n${want}> ` ? ([got] as unknown as RegExpExecArray) : null) : want.exec(got);
    check(m !== null, `${JSON.stringify(line)} gave ${JSON.stringify(got)}`);
    return m;
  };
  const counts = (): [number, number] => {
    const m = expectSay('count', /^count\nspin1 (\d+)\nspin2 (\d+)\n> $/);
    return m ? [Number(m[1]), Number(m[2])] : [0, 0];
  };
  const psRows = () => {
    const text = say('ps');
    const rows = text
      .split('\n')
      .slice(2, -1)
      .map((l) => /^ ?(\d) (\S+) +(\d) (ready|run|sleep|wait) +(?:(\d+)\/(\d+) *|main +)(\d+)%$/.exec(l));
    check(text.startsWith('ps\nID NAME   P STATE STACK     CPU\n') && rows.length === 5 && rows.every((r) => r !== null), `ps gave ${JSON.stringify(text)}`);
    return rows.every((r) => r !== null) ? (rows as RegExpExecArray[]) : null;
  };

  check(run(MAX_CYCLES, prompt), 'no first prompt');
  check(bus.text === "Preemptive RTOS: 5 tasks.\nType 'help'." + PROMPT, `the greeting ${JSON.stringify(bus.text)}`);
  run(20 * TICK);
  expectSay(
    'help',
    'ps         the tasks, CPU shares\ncount      the spinners\' counts\npair       the shared pair\nmutex on|off  guard the pair\nnice ID P  priority P (1, 2)\nuptime     ticks and switches\n',
  );

  // the two spinners never yield, and both go on: the tick preempts them
  const [a1, b1] = counts();
  run(40 * TICK);
  const [a2, b2] = counts();
  check(a2 - a1 > 1000 && b2 - b1 > 1000, `count: the spinners went from ${a1} ${b1} to ${a2} ${b2}`);
  // (not exactly even: a spinner blocked on the mutex gives the rest of its turn to the holder)
  const even = Math.abs(a2 - a1 - (b2 - b1)) < Math.max(a2 - a1, b2 - b1) / 2;
  check(even, `count: round robin shares unevenly (${a2 - a1} against ${b2 - b1})`);

  // ps: the tasks, priorities, the spinners' shares since the last ps
  psRows();
  run(40 * TICK);
  const rows = psRows();
  if (rows) {
    const names = rows.map((r) => `${r[1]}:${r[2]}:${r[3]}`).join(' ');
    check(names === '0:idle:0 1:shell:2 2:spin1:1 3:spin2:1 4:blink:3', `ps: the tasks ${names}`);
    check(rows[1][4] === 'run' && rows[4][4] === 'sleep', `ps: the states ${rows.map((r) => r[4]).join(' ')}`);
    const cpu = rows.map((r) => Number(r[7]));
    check(cpu[2] >= 25 && cpu[3] >= 25 && cpu[0] === 0, `ps: the CPU shares ${cpu.join(' ')}`);
    for (const r of rows.slice(1)) check(Number(r[5]) >= 128 && Number(r[5]) < Number(r[6]), `ps: ${r[2]} used ${r[5]} of ${r[6]} bytes of stack`);
  }

  // the mutex: the pair stays whole; without it a preempted spinner leaves it torn for the other one to see
  const pair = (want: 'on' | 'off') => {
    const m = expectSay('pair', new RegExp(`^pair\\npair (\\d+) (\\d+), torn (\\d+)\\nmutex ${want}, (\\d+) waits\\n> $`));
    return m ? { a: Number(m[1]), b: Number(m[2]), torn: Number(m[3]), waits: Number(m[4]) } : { a: 0, b: -1, torn: -1, waits: -1 };
  };
  const p1 = pair('on');
  check(p1.a === p1.b && p1.a > 100 && p1.torn === 0 && p1.waits > 0, `pair with the mutex: ${JSON.stringify(p1)}`);
  expectSay('mutex off', 'mutex off\n');
  run(100 * TICK);
  const p2 = pair('off');
  check(p2.torn > 0, `pair without the mutex: not torn ${JSON.stringify(p2)}`);
  expectSay('mutex on', 'mutex on\n');
  run(10 * TICK);
  const p3 = pair('on');
  run(60 * TICK);
  const p4 = pair('on');
  check(p4.torn === p3.torn && p4.a === p4.b && p4.a > p3.a, `pair with the mutex again: ${JSON.stringify(p3)} then ${JSON.stringify(p4)}`);

  // priorities: spin1 up to the shell's 2 starves spin2 (the shell sleeps, spin1 is the highest ready task)
  expectSay('nice 2 2', 'task 2: priority 2\n');
  psRows();
  const [s1, s2] = counts();
  run(40 * TICK);
  const [t1, t2] = counts();
  check(t1 - s1 > 2000 && t2 === s2, `nice: spin2 should stop (${s1} ${s2} -> ${t1} ${t2})`);
  const starved = psRows();
  if (starved) check(Number(starved[3][7]) === 0 && Number(starved[2][7]) >= 50, `nice: the CPU shares ${starved.map((r) => r[7]).join(' ')}`);
  expectSay('nice 2 1', 'task 2: priority 1\n');
  expectSay('nice 1 1', 'not the idle task or the shell\n');
  expectSay('nice 2 3', 'usage: nice ID 1|2\n');
  expectSay('nice 7 1', 'no task 7\n');
  run(20 * TICK);
  const [u1, u2] = counts();
  check(u1 > t1 && u2 > t2, `nice back: spin2 should go on (${t1} ${t2} -> ${u1} ${u2})`);

  // uptime: ticks, switches, preemptions
  const asked = bus.cycle;
  const up = expectSay('uptime', /^uptime\nup (\d+)\.(\d) s: (\d+) ticks\n(\d+) switches, (\d+) preempted\n> $/);
  if (up) {
    const ticks = Number(up[3]);
    check(ticks * TICK <= bus.cycle && ticks * TICK > asked - 2 * TICK - 2000, `uptime: ${ticks} ticks at cycle ${asked}`);
    check(Number(up[1]) * 10 + Number(up[2]) === ticks, `uptime: ${up[1]}.${up[2]} s for ${ticks} ticks`);
    check(Number(up[5]) > ticks / 3 && Number(up[4]) >= Number(up[5]), `uptime: ${up[4]} switches, ${up[5]} preemptions in ${ticks} ticks`);
  }
  expectSay('frob', 'unknown: frob (try help)\n');

  // the blinking pair (88 / 00, every 500 ms = 5 ticks), on time although two tasks never yield
  const blinkAt: number[] = [];
  for (let i = 1; i < bus.outWrites.length; i++) if (bus.outWrites[i].value >>> 24 !== bus.outWrites[i - 1].value >>> 24) blinkAt.push(bus.outWrites[i].cycle);
  const periods = blinkAt.slice(1).map((c, i) => c - blinkAt[i]);
  check(blinkAt.length > 40 && periods.every((p) => Math.abs(p - 5 * TICK) <= TICK), `blink: ${blinkAt.length} changes, periods ${Math.min(...periods)}..${Math.max(...periods)}`);
  // the right digits: spin1's counter / 1024
  check((bus.out & 0xffff) > 0, `OUT 0x${bus.out.toString(16)}: spin1's digits`);

  const waits = bus.typed.map((b) => b.taken - b.at);
  check(waits.every((w) => w >= 0 && w <= 2 * TICK + 500), `a typed byte waited ${Math.max(...waits)} cycles`);
  return `${String(bus.cycle).padStart(8)} cycles, ${bus.typed.length} bytes typed, taken within ${Math.max(...waits)} cycles`;
}

/** Runs the FreeRTOS sample until it has listed its tasks twice; returns a note for the report */
export function freertosSession(img: { rom: Uint8Array; ram: Uint8Array }, entry: number, errors: string[]): string {
  const { bus, run } = machine(img, entry);
  const check = (ok: boolean, what: string) => {
    if (!ok) errors.push(what);
  };
  const lists = () => bus.text.split('heap free').length - 1;
  check(run(MAX_CYCLES, () => lists() >= 2 && bus.text.endsWith('\n')), `not two task lists: ${JSON.stringify(bus.text.slice(-400))}`);
  const text = bus.text;
  const banner = 'FreeRTOS V11.1.0 on LDS:\n3 tasks, a queue, a mutex,\na software timer\n';
  check(text.startsWith(banner), `the banner ${JSON.stringify(text.slice(0, 80))}`);
  // the queue: every number in order, each put announced by the producer and taken at once by the consumer, whose
  // priority is higher; every line whole (the print mutex)
  const lines = text.slice(banner.length).split('\n');
  let n = 0;
  let sum = 0;
  const tables: { rows: RegExpExecArray[]; seconds: number; spins: number; heap: number }[] = [];
  for (let i = 0; i < lines.length - 1; i++) {
    const l = lines[i];
    if (l.startsWith('producer: ')) {
      n++;
      sum += n;
      const ok = l === `producer: put ${n}` && lines[i + 1] === `consumer: got ${n}, sum ${sum}`;
      check(ok, `queue: line ${i}: ${JSON.stringify(l)} ${JSON.stringify(lines[i + 1])} (want ${n}, sum ${sum})`);
      if (!ok) break;
      i++;
    } else if (l === 'TASK     P STATE FREE  CPU') {
      const rows = lines.slice(i + 1, i + 6).map((r) => /^(\S+(?: \S+)?) +(\d) (run|ready|wait|susp) +(\d+) +(\d+)%$/.exec(r));
      const tail = /^(\d+) s, spinner at (\d+)$/.exec(lines[i + 6]);
      const heap = /^heap free (\d+) of 32768$/.exec(lines[i + 7]);
      check(rows.every((r) => r !== null) && !!tail && !!heap, `task list at line ${i}: ${JSON.stringify(lines.slice(i, i + 8))}`);
      if (rows.every((r) => r !== null) && tail && heap) tables.push({ rows: rows as RegExpExecArray[], seconds: Number(tail[1]), spins: Number(tail[2]), heap: Number(heap[1]) });
      i += 7;
    } else check(false, `line ${i}: ${JSON.stringify(l)}`);
  }
  check(n >= 16 && tables.length === 2, `${n} numbers, ${tables.length} task lists`);
  if (tables.length === 2) {
    const [t1, t2] = tables;
    const names = t1.rows.map((r) => `${r[1]}:${r[2]}`).sort().join(' ');
    check(names === 'IDLE:0 Tmr Svc:4 consumer:3 producer:2 spinner:1', `task list: ${names}`);
    const row = (t: typeof t1, name: string) => t.rows.find((r) => r[1] === name);
    check(row(t1, 'consumer')?.[3] === 'run' && row(t1, 'spinner')?.[3] === 'ready', `task list: the states ${t1.rows.map((r) => `${r[1]}=${r[3]}`).join(' ')}`);
    check(Number(row(t2, 'spinner')?.[5]) >= 15, `task list: the spinner's share ${row(t2, 'spinner')?.[5]}%`);
    check(t1.rows.every((r) => Number(r[4]) >= 64), `task list: a stack nearly full ${t1.rows.map((r) => r[4]).join(' ')}`);
    // 8 numbers every 4 s (one each 500 ms): the timer's seconds go on with them; the spinner, never yielding, too
    check(t1.seconds >= 3 && t1.seconds <= 6 && t2.seconds - t1.seconds >= 3 && t2.seconds - t1.seconds <= 5, `the timer's seconds ${t1.seconds} then ${t2.seconds}`);
    check(t2.spins - t1.spins > 1000, `the spinner went from ${t1.spins} to ${t2.spins}`);
    check(t1.heap === t2.heap && t1.heap > 16384, `the heap ${t1.heap} then ${t2.heap}`);
  }
  check((bus.out >>> 0) > 0, `OUT 0x${bus.out.toString(16)}: the seconds`);
  return `${String(bus.cycle).padStart(8)} cycles to the second task list`;
}
