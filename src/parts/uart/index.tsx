// UART (universal asynchronous receiver-transmitter): sends and receives bytes one bit at a time on a single wire
// each way, 8N1 (a start bit 0, 8 data bits LSB first, a stop bit 1), N clock cycles a bit, with a FIFO on each
// side so a processor can write and read whole bytes (core.ts). The serial lines and the receiver's sampling
// strobe are pins, so they can be watched on the chronogram or the oscilloscope.
import { registerNamespace } from '../../i18n';
import type { CircuitComponentInstance } from '../../types/circuit';
import { bitsToNumber, numberToBits, type SignalValue } from '../../types/logic';
import { TERM_CLEAR, inboxNext } from '../../terminal/inbox';
import { OpenTerminalWindowRow } from '../../terminal/ui/OpenWindowRow';
import { partNamespace, registerPart, type PartAttrEdit, type SimContext } from '../registry';
import { compileSimulate } from '../shared/simKernel';
import { UART_DIV_MAX, UART_FIFO_DEPTHS, UART_POWER_ON, uartBaud, uartEdge, uartHostByte, uartOutputs } from './core';
import { drawUart } from './draw';
import { renderUartModule, UART_HDL_PORTS } from './hdl';
import { PART_ID } from './id';
import en from './locales/en.json';
import tr from './locales/tr.json';
import {
  UART_DEFAULT_INPUTS,
  UART_DEFAULT_OUTPUTS,
  UART_DIV_CHOICES,
  UART_HEIGHT,
  UART_WIDTH,
  configureUart,
  getUartConfig,
  uartPartOf,
  uartPartState,
  uartPinKey,
  uartPinPoints,
  uartRunOf,
} from './model';
import { t } from './text';
import { edgeByKey } from '../shared/edgeRoles';

registerNamespace(partNamespace(PART_ID), { en, tr });

const stateEdit = (c: CircuitComponentInstance, next: CircuitComponentInstance): PartAttrEdit | null =>
  next.state.part === c.state.part || JSON.stringify(next.state.part) === JSON.stringify(c.state.part) ? null : { comp: next, stateOnly: true };

/**
 * One evaluation. RST = 1 goes back to power-on at once (both FIFOs emptied, TX idle at 1). Otherwise on a rising
 * CLK edge (from 0 to 1) the UART reads RD, WR, DIN and RX and steps (core.ts uartEdge), then takes one byte a
 * terminal window typed for it into the RX FIFO when there is room. An undefined DIN writes '?' (63), an undefined or
 * unwired RX reads as the idle 1, an undefined WR / RD as 0.
 */
export function simulateUart(comp: CircuitComponentInstance, ctx: SimContext): void {
  const at = (k: string) => comp.inputs.findIndex((p) => uartPinKey(comp, p) === k);
  const bit = (k: string): SignalValue => {
    const i = at(k);
    return i < 0 ? 'X' : ctx.readBits(i, 1)[0];
  };
  const cfg = getUartConfig(comp);
  const part = uartPartOf(comp);
  const was = part.run ?? UART_POWER_ON;
  let run = was;
  let cursor = { inSes: part.inSes, inSeq: part.inSeq };
  const clk = bit('clk');
  const prev = comp.state.lastClk;
  comp.state.lastClk = clk;
  if (bit('rst') === 1) run = UART_POWER_ON;
  else if (prev === 0 && clk === 1) {
    const di = at('din');
    const din = di < 0 ? 0 : (bitsToNumber(ctx.readBits(di, 8)) ?? 63);
    run = uartEdge(run, cfg, { rx: bit('rx') === 0 ? 0 : 1, wr: bit('wr') === 1, din, rd: bit('rd') === 1 });
    const next = inboxNext(comp.id, cursor);
    if (next) {
      const r = next.byte === TERM_CLEAR ? run : uartHostByte(run, cfg, next.byte);
      if (r) {
        run = r;
        cursor = next.next;
      }
    }
  }
  if (run !== was || cursor.inSes !== part.inSes || cursor.inSeq !== part.inSeq || !comp.state.part) comp.state.part = uartPartState(cfg, run, cursor);
  const out = uartOutputs(run, cfg);
  const o = (k: string) => comp.outputs.findIndex((p) => uartPinKey(comp, p) === k);
  const level = (b: boolean): SignalValue => (b ? 1 : 0);
  ctx.setBitsOut(o('dout'), numberToBits(out.dout, 8));
  ctx.setOut(o('rxav'), level(out.rxav));
  ctx.setOut(o('txrdy'), level(out.txrdy));
  ctx.setOut(o('txbusy'), level(out.txbusy));
  ctx.setOut(o('ovr'), level(out.ovr));
  ctx.setOut(o('ferr'), level(out.ferr));
  ctx.setOut(o('tx'), out.tx);
  ctx.setOut(o('smp'), level(out.smp));
}

registerPart({
  id: PART_ID,
  category: 'sequential',
  group: 'wiring',
  width: UART_WIDTH,
  height: UART_HEIGHT,
  inputs: UART_DEFAULT_INPUTS,
  outputs: UART_DEFAULT_OUTPUTS,
  create: (comp) => configureUart(comp, {}),
  pinPoints: uartPinPoints,
  draw: drawUart,
  attributes: [
    {
      key: 'uartDiv',
      kind: 'select',
      // the baud rate each divisor gives at the run loop's clock rate
      options: (comp, ctx) => {
        const cur = getUartConfig(comp).div;
        const list: number[] = UART_DIV_CHOICES.includes(cur as (typeof UART_DIV_CHOICES)[number]) ? [...UART_DIV_CHOICES] : [...UART_DIV_CHOICES, cur].sort((a, b) => a - b);
        return list.map((n) => ({ value: n, label: t('attributes.uartDiv.option', { n, baud: Math.round(uartBaud(ctx.clockHz, n) * 100) / 100 }) }));
      },
      get: (c) => getUartConfig(c).div,
      set: (c, v) => {
        const div = Math.round(Number(v));
        return Number.isFinite(div) && div >= 1 && div <= UART_DIV_MAX ? stateEdit(c, configureUart(c, { div })) : null;
      },
    },
    {
      key: 'uartDepth',
      kind: 'select',
      options: UART_FIFO_DEPTHS.map((n) => ({ value: n, label: String(n) })),
      get: (c) => getUartConfig(c).depth,
      set: (c, v) => stateEdit(c, configureUart(c, { depth: Number(v) })),
    },
    {
      key: 'uartStatus',
      kind: 'info',
      get: (c) => {
        const run = uartRunOf(c);
        const cfg = getUartConfig(c);
        return t('status', { txq: run.txq.length, rxq: run.rxq.length, depth: cfg.depth, tx: run.txTotal, rx: run.rxTotal });
      },
    },
    { key: 'uartWindow', kind: 'editor', singleOnly: true, editor: OpenTerminalWindowRow, get: () => '' },
  ],
  edge: edgeByKey({ din: 'level', wr: 'level', rd: 'level', clk: 'clock', rst: 'async', rx: 'level' }),
  simulate: simulateUart,
  kernel: { compile: compileSimulate(simulateUart, true) },
  resetState(comp) {
    const part = uartPartOf(comp);
    comp.state.part = uartPartState(getUartConfig(comp), undefined, part);
    delete comp.state.lastClk;
  },
  chrono: {
    // the serial lines and the receiver's sampling strobe, then the processor side
    rows: (comp, name) => {
      const pin = (k: string) => [...comp.inputs, ...comp.outputs].find((q) => uartPinKey(comp, q) === k);
      return (['tx', 'rx', 'smp', 'rxav', 'txbusy', 'dout'] as const).map((k) => {
        const p = pin(k);
        const w = p?.width ?? 1;
        const value = w > 1 ? (p?.bits ? [...p.bits] : Array<SignalValue>(w).fill('X')) : (p?.value ?? 'Z');
        return { key: `${comp.id}_${k}`, name: `${name} ${k.toUpperCase()}${w > 1 ? `[${w}]` : ''}`, kind: k === 'rx' ? ('input' as const) : ('output' as const), width: w, value };
      });
    },
  },
  // One module per divisor and FIFO depth (hdl.ts); an open RX reads the idle 1, open strobes 0
  hdl(comp, ctx) {
    const cfg = getUartConfig(comp);
    const mod = ctx.module(`d${cfg.div}f${cfg.depth}`, `lds_uart_d${cfg.div}_f${cfg.depth}`, (lang, name) => renderUartModule(lang, name, cfg.div, cfg.depth));
    const inAt = (k: string) => comp.inputs.findIndex((p) => uartPinKey(comp, p) === k);
    const outAt = (k: string) => comp.outputs.findIndex((p) => uartPinKey(comp, p) === k);
    ctx.comment(t('hdl.comment', { label: comp.label || comp.type, div: cfg.div, depth: cfg.depth }));
    ctx.instance(
      mod,
      '',
      UART_HDL_PORTS.map(([name, dir, w]): [string, string] => {
        if (dir === 'out') {
          const i = outAt(name);
          return [name, i < 0 ? '' : ctx.output(i)];
        }
        const i = inAt(name);
        if (i < 0) return [name, w > 1 ? ctx.concat(Array.from({ length: w }, () => ctx.bit(ctx.zero))) : name === 'rx' ? ctx.one : ctx.zero];
        return [name, ctx.input(i, false, name === 'rx' ? ctx.one : undefined)];
      }),
    );
  },
  analysis: { role: 'sequential' },
  test: { hasState: true },
});
