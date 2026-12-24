// Typing into a keyboard the running kernel reads from (keyboardRebase, ClockRunner.setStates with a rebase): the
// simulation worker takes a typed key as an input, also after the circuit took characters from the buffer since the
// page's copy, instead of recompiling the circuit.
//   - keyboardRebase cases: characters taken from the front, CLR, an edit behind / inside the taken ones, cursor moves
//   - on the kernel: a keyboard clocked by a clock, a character taken, then a key typed on the page's older copy
// usage: npm run test:keyboard-rebase
import '../../src/parts';
import { keyboardRebase, keyboardType, keyboardKey } from '../../src/parts/keyboard/model';
import { createClockRunner, type StateChange } from '../../src/utils/circuitEngine';
import { Sheet } from '../../src/presets/rv32i/sheet';
import { io5cPinKey } from '../../src/parts/shared/io5c';
import type { CircuitComponentInstance } from '../../src/types/circuit';

let failed = 0, passed = 0;
const check = (ok: boolean, what: string, got?: unknown) => {
  if (ok) passed++;
  else {
    failed++;
    console.log(`FAIL ${what}${got === undefined ? '' : `: ${JSON.stringify(got)}`}`);
  }
};
const st = (kbdBuf: string, kbdCursor: number) => ({ kbdBuf, kbdCursor });
const same = (a: unknown, b: unknown) => JSON.stringify(a) === JSON.stringify(b);

// ---- 1. keyboardRebase ---------------------------------------------------------------------------------------------
{
  // nothing taken: the edit as it is
  check(same(keyboardRebase(st('ab', 2), st('abc', 3), st('ab', 2)), st('abc', 3)), 'nothing taken');
  // one / two taken, a key typed at the end
  check(same(keyboardRebase(st('ab', 2), st('abc', 3), st('b', 1)), st('bc', 2)), 'one taken, typed at the end');
  check(same(keyboardRebase(st('ab', 2), st('abc', 3), st('', 0)), st('c', 1)), 'all taken, typed at the end');
  // CLR emptied the buffer (cursor 0): the typed character stays
  check(same(keyboardRebase(st('abc', 3), st('abcd', 4), st('', 0)), st('d', 1)), 'CLR, typed at the end');
  // typed in the middle, behind the taken one
  check(same(keyboardRebase(st('abc', 2), st('abxc', 3), st('bc', 1)), st('bxc', 2)), 'typed behind the taken one');
  // typed in front of a taken character: cannot go on
  check(keyboardRebase(st('ab', 0), st('xab', 1), st('b', 0)) === null, 'typed in front of a taken one');
  // deleted a character the circuit took: cannot go on
  check(keyboardRebase(st('ab', 0), st('b', 0), st('b', 0)) === null, 'deleted a taken one');
  // the kernel's buffer is not the page's without its front (someone else changed it): cannot go on
  check(keyboardRebase(st('ab', 2), st('abc', 3), st('x', 1)) === null, 'foreign buffer');
  check(keyboardRebase(st('ab', 2), st('abc', 3), st('abz', 3)) === null, 'longer buffer');
  // a kernel cursor that does not follow the taken characters: cannot go on
  check(keyboardRebase(st('ab', 2), st('abc', 3), st('b', 0)) === null, 'cursor out of step');
  // cursor moves on top of taken characters
  check(same(keyboardRebase(st('abc', 3), st('abc', 0), st('bc', 2)), st('bc', 0)), 'home after a take');
  check(same(keyboardRebase(st('abc', 1), st('abc', 0), st('bc', 0)), st('bc', 0)), 'left into the taken one');
  // missing keys count as empty
  check(same(keyboardRebase({}, st('a', 1), {}), st('a', 1)), 'empty states');
}

// ---- 2. on the kernel ----------------------------------------------------------------------------------------------
{
  const s = new Sheet('kr');
  const clk = s.add('clock', { id: 'clk', label: 'CLK' });
  const kbd = s.add('keyboard', { col: 1, id: 'kbd', label: 'KBD', state: { kbdBuf: 'ab', kbdCursor: 2 } });
  s.link([clk, 'out'], [kbd, 'clk']);
  s.finish();
  const OUT = kbd.outputs.findIndex((p) => io5cPinKey(kbd, p) === 'out');
  const runner = createClockRunner();
  runner.resume(s.comps, s.wires, { timing: 'fast' });
  runner.run();
  const base = runner.hand();
  const kOf = (comps: CircuitComponentInstance[]) => comps.find((c) => c.id === kbd.id)!;
  const pageWas = kOf(base.components);
  check(runner.outputWord(kbd.id, OUT) === 'a'.charCodeAt(0), 'kernel: first character out', runner.outputWord(kbd.id, OUT));
  // the clock goes up: the keyboard takes 'a'
  for (let n = 0; n < 2 && runner.outputWord(kbd.id, OUT) !== 'b'.charCodeAt(0); n++) {
    runner.tick();
    runner.run();
  }
  check(runner.outputWord(kbd.id, OUT) === 'b'.charCodeAt(0), 'kernel: took the first character', runner.outputWord(kbd.id, OUT));
  // a key typed on the page's copy from before the take
  const typed = keyboardType(pageWas, 'c');
  const was = pageWas.state as Record<string, unknown>, to = typed.state as Record<string, unknown>;
  const change = (rebase: boolean): StateChange => ({
    id: kbd.id,
    keys: ['kbdBuf', 'kbdCursor'].map((key) => ({ key, was: was[key], to: to[key] })),
    ...(rebase ? { rebase: (now: Record<string, unknown>) => keyboardRebase(was, to, now) } : {}),
  });
  check(runner.setStates([change(false)]) === false, 'kernel: without a rebase the stale change is refused');
  check(runner.setStates([change(true)]) === true, 'kernel: with the rebase the change goes on');
  runner.run();
  const after = kOf(runner.hand().components).state;
  check(after.kbdBuf === 'bc' && after.kbdCursor === 2, 'kernel: buffer is the rest plus the typed key', { kbdBuf: after.kbdBuf, kbdCursor: after.kbdCursor });
  check(runner.outputWord(kbd.id, OUT) === 'b'.charCodeAt(0), 'kernel: still shows the next character', runner.outputWord(kbd.id, OUT));
  // a delete of the taken character, made on the old copy: refused, nothing set
  const deleted = keyboardKey({ ...pageWas, state: { ...pageWas.state, kbdCursor: 0 } }, 'delete');
  const dw = { ...was, kbdCursor: 0 }, dt = deleted.state as Record<string, unknown>;
  const bad: StateChange = { id: kbd.id, keys: ['kbdBuf', 'kbdCursor'].map((key) => ({ key, was: dw[key], to: dt[key] })), rebase: (now) => keyboardRebase(dw, dt, now) };
  check(runner.setStates([bad]) === false, 'kernel: a delete of a taken character is refused');
  check(kOf(runner.hand().components).state.kbdBuf === 'bc', 'kernel: a refused change sets nothing');
}

console.log(`keyboard-rebase: ${passed} passed, ${failed} failed`);
process.exit(failed ? 1 : 0);
