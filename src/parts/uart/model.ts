// UART part: settings, pins, layout and one evaluation (simulate and the kernel share it through compileSimulate).
//
// Body 180 x 220. The processor side on the left (DIN, WR, RD in; DOUT and the status out), the serial side on the
// right (TX out, RX in, SMP out), CLK and RST along the bottom.
import type { CircuitComponentInstance, CircuitPin } from '../../types/circuit';
import { pinWithWidth } from '../shared/widePin';
import { UART_DIV_MAX, UART_FIFO_DEPTHS, UART_POWER_ON, type UartConfig, type UartRun } from './core';

export const UART_DEFAULT_DIV = 4;
export const UART_DEFAULT_DEPTH = 16;
/** Divisors offered in the attribute panel (a file may hold any other within 1..UART_DIV_MAX) */
export const UART_DIV_CHOICES = [1, 2, 3, 4, 5, 6, 8, 10, 12, 16, 20, 25, 32, 50, 64, 100, 128, 250, 256, 1000] as const;

export const UART_WIDTH = 180;
export const UART_HEIGHT = 220;

/** What the part keeps in comp.state.part: its settings, the run (undefined: power-on) and its inbox cursor */
export interface UartPartState extends UartConfig {
  run?: UartRun;
  /** Inbox cursor (src/terminal/inbox.ts): bytes a terminal window typed into the RX FIFO */
  inSes?: number;
  inSeq?: number;
}

const clampInt = (n: unknown, lo: number, hi: number, dflt: number): number => {
  const v = Math.round(Number(n));
  return Number.isFinite(v) ? Math.max(lo, Math.min(hi, v)) : dflt;
};

export function getUartConfig(comp: CircuitComponentInstance): UartConfig {
  const s = (comp.state.part ?? {}) as Partial<UartPartState>;
  const depth = UART_FIFO_DEPTHS.includes(s.depth as (typeof UART_FIFO_DEPTHS)[number]) ? s.depth! : UART_DEFAULT_DEPTH;
  return { div: clampInt(s.div ?? UART_DEFAULT_DIV, 1, UART_DIV_MAX, UART_DEFAULT_DIV), depth };
}

export const uartPartOf = (comp: CircuitComponentInstance): UartPartState => (comp.state.part ?? {}) as UartPartState;

/** The run of a part (power-on when it has none) */
export const uartRunOf = (comp: CircuitComponentInstance): UartRun => uartPartOf(comp).run ?? UART_POWER_ON;

/** The part state for settings, a run and an inbox cursor, its keys always in this order */
export function uartPartState(cfg: UartConfig, run: UartRun | undefined, cursor: { inSes?: number; inSeq?: number }): UartPartState {
  const s: UartPartState = { div: cfg.div, depth: cfg.depth };
  if (run && run !== UART_POWER_ON) s.run = run;
  if (cursor.inSes !== undefined) {
    s.inSes = cursor.inSes;
    s.inSeq = cursor.inSeq;
  }
  return s;
}

// ---- Pins

/** Key of a pin inside its part ('clk', 'din', ...): the pin id without the part id prefix */
export const uartPinKey = (comp: CircuitComponentInstance, pin: CircuitPin): string =>
  pin.id.startsWith(`${comp.id}_`) ? pin.id.slice(comp.id.length + 1) : pin.id;

export const UART_INPUT_KEYS = ['din', 'wr', 'rd', 'clk', 'rst', 'rx'] as const;
export const UART_OUTPUT_KEYS = ['dout', 'rxav', 'txrdy', 'txbusy', 'ovr', 'ferr', 'tx', 'smp'] as const;
export const UART_PIN_LABELS: Record<string, string> = {
  din: 'DIN',
  wr: 'WR',
  rd: 'RD',
  clk: 'CLK',
  rst: 'RST',
  rx: 'RX',
  dout: 'DOUT',
  rxav: 'RXAV',
  txrdy: 'TXRDY',
  txbusy: 'TXBUSY',
  ovr: 'OVR',
  ferr: 'FERR',
  tx: 'TX',
  smp: 'SMP',
};
const PIN_WIDTHS: Record<string, number> = { din: 8, dout: 8 };

export const UART_PINS: Record<string, { x: number; y: number }> = {
  din: { x: 0, y: 20 },
  wr: { x: 0, y: 40 },
  rd: { x: 0, y: 60 },
  dout: { x: 0, y: 100 },
  rxav: { x: 0, y: 120 },
  txrdy: { x: 0, y: 140 },
  txbusy: { x: 0, y: 160 },
  ovr: { x: 0, y: 180 },
  ferr: { x: 0, y: 200 },
  tx: { x: UART_WIDTH, y: 40 },
  rx: { x: UART_WIDTH, y: 80 },
  smp: { x: UART_WIDTH, y: 120 },
  clk: { x: 60, y: UART_HEIGHT },
  rst: { x: 120, y: UART_HEIGHT },
};

type DefaultPin = { id: string; name: string; type: 'input' | 'output'; relX: number; relY: number; width?: number };

const defaultPin = (key: string, type: 'input' | 'output'): DefaultPin => ({
  id: key,
  name: UART_PIN_LABELS[key],
  type,
  relX: UART_PINS[key].x,
  relY: UART_PINS[key].y,
  ...(PIN_WIDTHS[key] ? { width: PIN_WIDTHS[key] } : {}),
});

export const UART_DEFAULT_INPUTS = UART_INPUT_KEYS.map((k) => defaultPin(k, 'input'));
export const UART_DEFAULT_OUTPUTS = UART_OUTPUT_KEYS.map((k) => defaultPin(k, 'output'));

export function uartPinPoints(comp: CircuitComponentInstance): { inputs: { x: number; y: number }[]; outputs: { x: number; y: number }[] } {
  const at = (p: CircuitPin) => UART_PINS[uartPinKey(comp, p)] ?? { x: 0, y: 0 };
  return { inputs: comp.inputs.map(at), outputs: comp.outputs.map(at) };
}

/** New settings; the pins keep their ids, the run and the FIFOs stay (a smaller FIFO keeps its oldest bytes) */
export function configureUart(comp: CircuitComponentInstance, patch: Partial<UartConfig>): CircuitComponentInstance {
  const old = getUartConfig(comp);
  const cfg = getUartConfig({ state: { part: { ...old, ...patch } } } as unknown as CircuitComponentInstance);
  const part = uartPartOf(comp);
  let run = part.run;
  if (run && cfg.depth < old.depth) run = { ...run, txq: run.txq.slice(0, cfg.depth), rxq: run.rxq.slice(0, cfg.depth) };
  const pins = (list: CircuitPin[], keys: readonly string[], type: 'input' | 'output') => {
    const old = new Map(list.map((p) => [uartPinKey(comp, p), p]));
    return keys.map((key): CircuitPin => {
      const base: CircuitPin = old.get(key) ?? { id: `${comp.id}_${key}`, name: UART_PIN_LABELS[key], type, value: 'X', x: comp.x, y: comp.y };
      return { ...pinWithWidth(base, PIN_WIDTHS[key] ?? 1), name: UART_PIN_LABELS[key] };
    });
  };
  return {
    ...comp,
    inputs: pins(comp.inputs, UART_INPUT_KEYS, 'input'),
    outputs: pins(comp.outputs, UART_OUTPUT_KEYS, 'output'),
    state: { ...comp.state, part: uartPartState(cfg, run, part) },
  };
}
