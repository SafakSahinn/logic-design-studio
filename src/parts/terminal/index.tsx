// Terminal: a text screen with a keyboard, like a serial monitor or a VT100. Serial mode: it has its own 8N1 UART and
// talks to a UART (or a UART built from gates) over RX / TX; parallel mode: a byte bus (DIN / WE to write, DOUT / AV /
// RE to read typed bytes). The screen understands CR / LF, backspace, tabs and a VT100 / ANSI subset (cursor moves,
// clearing, 16 colours, bold), keeps a scrollback, and takes the keys typed while its screen is focused (model.ts).
import { registerNamespace } from '../../i18n';
import type { CircuitComponentInstance } from '../../types/circuit';
import { bitsToNumber, numberToBits, type SignalValue } from '../../types/logic';
import { inboxEnd } from '../../terminal/inbox';
import { OpenTerminalWindowRow } from '../../terminal/ui/OpenWindowRow';
import { partNamespace, registerPart, type PartAttrEdit, type PartAttribute, type SimContext } from '../registry';
import { compileSimulate } from '../shared/simKernel';
import { UART_DIV_MAX, uartBaud } from '../uart/core';
import { UART_DIV_CHOICES } from '../uart/model';
import { drawTerminal } from './draw';
import { PART_ID } from './id';
import en from './locales/en.json';
import tr from './locales/tr.json';
import {
  TERM_COLS,
  TERM_ENTERS,
  TERM_LINE_ENDS,
  TERM_MODES,
  TERM_ROWS,
  TERM_SCROLLBACK,
  TERM_THEMES,
  configureTerm,
  defaultTerm,
  getTermConfig,
  termOutputs,
  termPartOf,
  termPartState,
  termPinKey,
  termPinPoints,
  termSize,
  termStep,
  type TermConfig,
} from './model';
import { t } from './text';
import { edgeByKey } from '../shared/edgeRoles';

registerNamespace(partNamespace(PART_ID), { en, tr });

const def = defaultTerm();

/** A new size or mode moves the pins along the edges (they keep their ids, so their wires follow) */
function reconfigure(c: CircuitComponentInstance, patch: Partial<TermConfig>): PartAttrEdit | null {
  const cur = getTermConfig(c);
  if ((Object.keys(patch) as (keyof TermConfig)[]).every((k) => cur[k] === patch[k])) return null;
  const next = configureTerm(c, patch);
  const pinsMove = 'cols' in patch || 'rows' in patch || 'mode' in patch;
  return pinsMove ? { comp: next } : { comp: next, stateOnly: true };
}

/** A row of choices from a list, with option labels from the dictionary (or shown as they are) */
function choiceRow<K extends keyof TermConfig>(key: K, attr: string, list: readonly TermConfig[K][], kind: 'select' | 'buttons', named = true): PartAttribute {
  return {
    key: attr,
    kind,
    options: list.map((v) => (named ? { value: String(v), labelKey: `attributes.${attr}.options.${String(v)}` } : { value: v as number, label: String(v) })),
    get: (c) => getTermConfig(c)[key] as string | number,
    set: (c, v) => reconfigure(c, { [key]: typeof list[0] === 'number' ? Number(v) : v } as Partial<TermConfig>),
  };
}

export function simulateTerminal(comp: CircuitComponentInstance, ctx: SimContext): void {
  const at = (k: string) => comp.inputs.findIndex((p) => termPinKey(comp, p) === k);
  const bit = (k: string): SignalValue => {
    const i = at(k);
    return i < 0 ? 'X' : ctx.readBits(i, 1)[0];
  };
  const clk = bit('clk');
  const prev = comp.state.lastClk;
  comp.state.lastClk = clk;
  const di = at('din');
  const next = termStep(comp, {
    rst: bit('rst') === 1,
    edge: prev === 0 && clk === 1,
    rx: bit('rx') === 0 ? 0 : 1,
    we: bit('we') === 1,
    din: di < 0 ? 0 : (bitsToNumber(ctx.readBits(di, 8)) ?? -1),
    re: bit('re') === 1,
  });
  if (next !== comp.state.part) comp.state.part = next;
  const out = termOutputs(comp);
  const o = (k: string) => comp.outputs.findIndex((p) => termPinKey(comp, p) === k);
  const tx = o('tx');
  if (tx >= 0) ctx.setOut(tx, out.tx);
  const dout = o('dout');
  if (dout >= 0) ctx.setBitsOut(dout, numberToBits(out.dout, 8));
  const av = o('av');
  if (av >= 0) ctx.setOut(av, out.av ? 1 : 0);
}

registerPart({
  id: PART_ID,
  category: 'outputs',
  group: 'displays',
  width: def.width,
  height: def.height,
  inputs: def.inputs,
  outputs: def.outputs,
  create: (comp) => configureTerm(comp, {}),
  size: termSize,
  pinPoints: termPinPoints,
  draw: drawTerminal,
  attributes: [
    choiceRow('mode', 'termMode', TERM_MODES, 'buttons'),
    {
      key: 'termDiv',
      kind: 'select',
      visible: (c) => getTermConfig(c).mode === 'serial',
      options: (comp, ctx) => {
        const cur = getTermConfig(comp).div;
        const list: number[] = UART_DIV_CHOICES.includes(cur as (typeof UART_DIV_CHOICES)[number]) ? [...UART_DIV_CHOICES] : [...UART_DIV_CHOICES, cur].sort((a, b) => a - b);
        return list.map((n) => ({ value: n, label: t('attributes.termDiv.option', { n, baud: Math.round(uartBaud(ctx.clockHz, n) * 100) / 100 }) }));
      },
      get: (c) => getTermConfig(c).div,
      set: (c, v) => {
        const div = Math.round(Number(v));
        return Number.isFinite(div) && div >= 1 && div <= UART_DIV_MAX ? reconfigure(c, { div }) : null;
      },
    },
    choiceRow('cols', 'termCols', TERM_COLS, 'select', false),
    choiceRow('rows', 'termRows', TERM_ROWS, 'select', false),
    {
      key: 'termEcho',
      kind: 'buttons',
      options: [
        { value: 'off', labelKey: 'attributes.termEcho.options.off' },
        { value: 'on', labelKey: 'attributes.termEcho.options.on' },
      ],
      get: (c) => (getTermConfig(c).echo ? 'on' : 'off'),
      set: (c, v) => reconfigure(c, { echo: v === 'on' }),
    },
    choiceRow('enter', 'termEnter', TERM_ENTERS, 'buttons'),
    choiceRow('lineEnd', 'termLineEnd', TERM_LINE_ENDS, 'select'),
    {
      key: 'termBs',
      kind: 'buttons',
      options: [
        { value: 'erase', labelKey: 'attributes.termBs.options.erase' },
        { value: 'move', labelKey: 'attributes.termBs.options.move' },
      ],
      get: (c) => (getTermConfig(c).bsErase ? 'erase' : 'move'),
      set: (c, v) => reconfigure(c, { bsErase: v === 'erase' }),
    },
    choiceRow('scrollback', 'termScrollback', TERM_SCROLLBACK, 'select', false),
    {
      key: 'termTheme',
      kind: 'buttons',
      options: (Object.keys(TERM_THEMES) as (keyof typeof TERM_THEMES)[]).map((k) => ({ value: k, labelKey: `attributes.termTheme.options.${k}`, swatch: TERM_THEMES[k].fg })),
      get: (c) => getTermConfig(c).theme,
      set: (c, v) => reconfigure(c, { theme: v as TermConfig['theme'] }),
    },
    { key: 'termWindow', kind: 'editor', singleOnly: true, editor: OpenTerminalWindowRow, get: () => '' },
  ],
  edge: edgeByKey({ rx: 'level', clk: 'clock', rst: 'async', din: 'level', we: 'level', re: 'level' }),
  simulate: simulateTerminal,
  kernel: { compile: compileSimulate(simulateTerminal, true) },
  // back to power-on: blank screen, idle link; what was typed before is not sent
  resetState(comp) {
    const end = inboxEnd(comp.id) ?? termPartOf(comp);
    comp.state.part = termPartState(getTermConfig(comp), undefined, end);
    delete comp.state.lastClk;
  },
  // No HDL: the screen and the keyboard are the outside world. At the top level the pins become ports (a real
  // terminal or a USB-serial adapter goes there); inside an IC the part reads nothing and drives idle levels.
  hdl(comp, ctx) {
    const label = comp.label || comp.type;
    const o = (k: string) => comp.outputs.findIndex((p) => termPinKey(comp, p) === k);
    const idle: Record<string, string> = { tx: ctx.one, av: ctx.zero };
    if (ctx.inIc) {
      ctx.comment(t('hdl.icComment', { label }));
      for (const [i, p] of comp.outputs.entries()) {
        const k = termPinKey(comp, p);
        ctx.assign(i, k === 'dout' ? ctx.concat(numberToBits(0, 8).map(() => ctx.bit(ctx.zero))) : idle[k] ?? ctx.zero);
      }
      return;
    }
    for (const [i, p] of comp.inputs.entries()) {
      const k = termPinKey(comp, p);
      const w = p.width ?? 1;
      const pn = ctx.topPort(`out_${label}_${k}`, 'out', w, { fallback: 'out_terminal', group: k, pins: [p.id] })!;
      ctx.assignTo(pn, w > 1 ? ctx.concat(ctx.inputBits(i, true)) : ctx.input(i, true));
    }
    for (const k of ['tx', 'dout', 'av']) {
      const i = o(k);
      if (i < 0) continue;
      const w = comp.outputs[i].width ?? 1;
      const pn = ctx.topPort(`in_${label}_${k}`, 'in', w, { fallback: 'in_terminal', group: k, pins: [comp.outputs[i].id] })!;
      ctx.assign(i, pn);
    }
    ctx.comment(t('hdl.comment', { label }));
    ctx.warn(t('hdl.warning', { label }), true);
  },
  chrono: {
    rows: (comp, name) =>
      [...comp.inputs, ...comp.outputs]
        .filter((p) => termPinKey(comp, p) !== 'clk')
        .map((p) => {
          const k = termPinKey(comp, p);
          const w = p.width ?? 1;
          const value = w > 1 ? (p.bits ? [...p.bits] : Array<SignalValue>(w).fill('X')) : (p.value ?? 'Z');
          return { key: `${comp.id}_${k}`, name: `${name} ${k.toUpperCase()}${w > 1 ? `[${w}]` : ''}`, kind: p.type === 'input' ? ('input' as const) : ('output' as const), width: w, value };
        }),
  },
  analysis: { role: 'output', noDelay: true },
  fpga: { noResource: true },
  test: { hasState: true },
});
