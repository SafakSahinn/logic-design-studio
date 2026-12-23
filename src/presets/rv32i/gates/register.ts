// Registers of the gate library: 8- and 32-bit registers of D flip-flops (the flip-flop's own enable holds the bit,
// its clear resets it). CLK and RST go straight from the ports to every flip-flop (never through a gate), so the
// kernel flattens the registers with the circuit around them.
import type { CustomSubcircuit } from '../../../types/circuit';
import type { Pin, Sheet } from '../sheet';
import { bitsOf, busOf, GATE_COLORS, gateIc } from './lib';

/** The flip-flops of an n-bit register on a sheet: bit i takes D's bit i, shares CLK, RST and EN; Q joins them back */
function registerBits(s: Sheet, n: number): void {
  const D = s.input('D', n);
  const clk = s.input('CLK');
  const rst = s.input('RST');
  const en = s.input('EN');
  s.col(1);
  const d = bitsOf(s, D, n, 'D bits');
  s.col(2);
  const q: Pin[] = d.map((di, i) => {
    const ff = s.add('flipFlopD', { id: `b${i}`, label: `Q${i}` });
    s.link(di, [ff, 'd']);
    s.link(clk, [ff, 'clk']);
    s.link(rst, [ff, 'clr']);
    s.link(en, [ff, 'en']);
    return [ff, 'q'];
  });
  s.col(3);
  s.output('Q', busOf(s, q, 'Q'), n, 4);
}

/** REG8: Q <- D on the rising edge of CLK while EN = 1; RST = 1 clears it */
export function register8(): CustomSubcircuit {
  return gateIc(
    {
      name: 'reg8',
      title: '8-bit Register',
      chipCode: 'REG8',
      description: '8-bit register: eight D flip-flops that take D on the rising edge of CLK while EN = 1 and keep their bit otherwise; RST = 1 clears them.',
      color: GATE_COLORS.store,
    },
    (s) => registerBits(s, 8),
  );
}

/**
 * REG32: 32 D flip-flops side by side (not four REG8: every bus between two ICs is split and joined again, which costs
 * the kernel a net resolution per bit and level; a register file has 31 of them)
 */
export function register32(): CustomSubcircuit {
  return gateIc(
    {
      name: 'reg32',
      title: '32-bit Register',
      chipCode: 'REG32',
      description: '32-bit register: 32 D flip-flops that take D on the rising edge of CLK while EN = 1 and keep their bit otherwise; RST = 1 clears them.',
      color: GATE_COLORS.store,
    },
    (s) => registerBits(s, 32),
  );
}
