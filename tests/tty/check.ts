// The text terminal's (TTY) model and scrollback: ttyAdd returns the row that leaves the top, ttyStep keeps it in
// state.ttyHistory (at most TTY_HISTORY_MAX rows, CLR empties it, form feed keeps it), ttyView shows the rows some
// rows back with the cursor only at the bottom. Driven through the step with a SimContext of its own (CLK, WE, IN, CLR).
import { createComponentInstance } from '../../src/utils/componentModel';
import { createPart } from '../../src/parts';
import type { CircuitComponentInstance } from '../../src/types/circuit';
import type { SimContext } from '../../src/parts/registry';
import { numberToBits } from '../../src/types/logic';
import { TTY_HISTORY_MAX, ttyAdd, ttyAddScrolling, ttyPins, ttyScreen, ttyStep, ttyView, withScrolled } from '../../src/parts/tty/model';
import { configureIo5cPins } from '../../src/parts/shared/io5c';

let passed = 0;
let failed = 0;
const check = (name: string, ok: boolean, detail = '') => {
  if (ok) passed++;
  else failed++;
  console.log(`${ok ? 'ok  ' : 'FAIL'} ${name}${!ok && detail ? ` (${detail})` : ''}`);
};

/** A terminal of `rows` x `cols` and a writer: each call is one rising edge with WE = 1 and the character on IN */
function terminal(rows: number, cols: number) {
  let comp: CircuitComponentInstance = createPart(createComponentInstance('tty' as never, 0, 0, undefined, 'tty1'));
  comp = configureIo5cPins(comp, { ttyRows: rows, ttyCols: cols });
  const pins = ttyPins(comp);
  const level = { clk: 0, we: 1, clr: 0, code: 0 };
  const ctx = {
    readBits: (index: number, width: number) => {
      if (index === pins.clk) return [level.clk];
      if (index === pins.we) return [level.we];
      if (index === pins.clr) return [level.clr];
      if (index === pins.in) return numberToBits(level.code, width);
      return new Array(width).fill(0);
    },
  } as unknown as SimContext;
  const edge = () => {
    level.clk = 0;
    ttyStep(comp, ctx, pins);
    level.clk = 1;
    return ttyStep(comp, ctx, pins);
  };
  return {
    comp,
    put: (text: string) => {
      for (const ch of text) {
        level.code = ch.charCodeAt(0);
        edge();
      }
    },
    clr: () => {
      level.clr = 1;
      const changed = ttyStep(comp, ctx, pins);
      level.clr = 0;
      return changed;
    },
  };
}

// ---- ttyAdd: the row that leaves the top
{
  const full = { ttyLines: ['a', 'b'], ttyRow: 2, ttyLast: 'c' };
  const r = ttyAddScrolling(full, 8, 10);
  const s = r.contents;
  check('ttyAdd: a newline on the bottom row scrolls; the top row is returned as scrolled', r.scrolled === 'a' && s.ttyLines.join() === 'b,c' && s.ttyLast === '');
  check('ttyAdd keeps its shape (the contents only, as reference models compare it)', JSON.stringify(ttyAdd(full, 8, 10)) === JSON.stringify(s));
  check('ttyAdd: a newline above the bottom scrolls nothing', ttyAddScrolling({ ttyLines: ['a', ''], ttyRow: 1, ttyLast: 'x' }, 8, 10).scrolled === undefined);
  check('ttyAdd: a one-row terminal scrolls its single row away', ttyAddScrolling({ ttyLines: [], ttyRow: 0, ttyLast: 'only' }, 8, 10).scrolled === 'only');
  const wrap = ttyAddScrolling({ ttyLines: ['a', 'b'], ttyRow: 2, ttyLast: 'cccc' }, 4, 'd'.charCodeAt(0));
  check('ttyAdd: a full bottom row wraps and scrolls too', wrap.scrolled === 'a' && wrap.contents.ttyLast === 'd');
}

// ---- withScrolled: the cap
{
  let h: string[] = [];
  for (let i = 0; i < TTY_HISTORY_MAX + 25; i++) h = withScrolled(h, `r${i}`);
  check(`withScrolled: at most ${TTY_HISTORY_MAX} rows, the oldest dropped`, h.length === TTY_HISTORY_MAX && h[0] === 'r25' && h.at(-1) === `r${TTY_HISTORY_MAX + 24}`);
  const before = ['x'];
  const after = withScrolled(before, 'y');
  check('withScrolled: a new array (the state compares by value, an old snapshot keeps its own)', after !== before && before.length === 1);
}

// ---- ttyStep: the scrollback in the state
{
  const t = terminal(3, 10);
  t.put('one\ntwo\nthree');
  check('ttyStep: nothing scrolled off yet on a 3-row screen with 3 rows written', (t.comp.state.ttyHistory ?? []).length === 0, JSON.stringify(t.comp.state.ttyHistory));
  t.put('\n');
  check('ttyStep: the newline that needs a 4th row scrolls the first away', JSON.stringify(t.comp.state.ttyHistory) === '["one"]', JSON.stringify(t.comp.state.ttyHistory));
  t.put('four\nfive\n');
  check('ttyStep: the rows that left the top are in ttyHistory, oldest first', JSON.stringify(t.comp.state.ttyHistory) === JSON.stringify(['one', 'two', 'three']), JSON.stringify(t.comp.state.ttyHistory));
  check('ttyStep: the screen shows the last rows', ttyScreen(t.comp).rows.join('|') === 'four|five|');
  t.put('\f');
  check('ttyStep: form feed clears the screen, the scrollback stays', ttyScreen(t.comp).rows.join('|') === '||' && (t.comp.state.ttyHistory ?? []).length === 3);
  check('ttyStep: CLR reports a change', t.clr());
  check('ttyStep: CLR empties the scrollback', (t.comp.state.ttyHistory ?? []).length === 0);
  check('ttyStep: a second CLR changes nothing', !t.clr());
}

// ---- ttyView: looking back
{
  const t = terminal(3, 10);
  t.put('1\n2\n3\n4\n5\n6');
  // history 1,2,3; screen 4,5,6 (cursor on row 3)
  const v0 = ttyView(t.comp, 0);
  check('ttyView 0: the screen with its cursor', v0.rows.join('|') === '4|5|6' && v0.cursor?.row === 2 && v0.cursor.col === 1 && v0.total === 6);
  const v1 = ttyView(t.comp, 1);
  check('ttyView 1: one row back, no cursor', v1.rows.join('|') === '3|4|5' && v1.cursor === null && v1.back === 1);
  const v9 = ttyView(t.comp, 9);
  check('ttyView: back is clamped to the scrollback (the oldest rows at the top)', v9.back === 3 && v9.rows.join('|') === '1|2|3');
  check('ttyView: a negative back is the screen', ttyView(t.comp, -2).back === 0);
}

console.log(`tty: ${passed} passed, ${failed} failed`);
process.exitCode = failed === 0 ? 0 : 1;
