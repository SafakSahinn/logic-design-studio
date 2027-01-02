// The expansion bus example (expansion.ts): the RV32I template with a small peripheral of the kind a user builds,
// made of standard parts and packaged as an IC ("My IC"), plugged into slot 0 of the expansion connector through
// tunnels of the connector's names. The "Expansion Bus" C sample drives it.
//
// The peripheral (RV32I_EXPANSION_DEMO in memoryMap.ts), at EXP_CS(0) = 0xF000_1000:
//   +0 LEDS   write: bits 7:0 light the 8 LEDs; read: them back
//   +4 TIMER  an 8-bit counter that counts every clock cycle; write: load it with bits 7:0; read: its count
// Register = EXP_A bit 0 (the other bits of EXP_A are not decoded: the two registers repeat over the slot).
// Inside: a register and a counter, an AND gate per write strobe, a multiplexer for the read, a bit extender.
import type { CircuitComponentInstance, CustomSubcircuit } from '../../types/circuit';
import { configureMem } from '../../utils/componentModel';
import { configureDisplayPins } from '../../parts/shared/ioDisplay';
import { Sheet, type Pin } from './sheet';
import { buildRv32iTemplate, type Rv32iTemplate } from './template';
import { EXP_TUNNEL } from './expansion';
import { RV32I_DEMO_WORDS } from './demo';
import { RV32I_EXPANSION, RV32I_EXPANSION_DEMO } from './memoryMap';

export const RV32I_EXPANSION_DEMO_IC_ID = 'sub_rv32i_expdemo_v1';

/** The peripheral's inputs (connector signals) */
export interface ExpDemoIn {
  clk: Pin;
  rst: Pin;
  cs: Pin;
  wr: Pin;
  /** EXP_A (RV32I_EXPANSION.regBits wide) */
  a: Pin;
  /** EXP_WD (32 bits) */
  wd: Pin;
}

/** The peripheral's logic on sheet `s` from column `col`: the word it gives a load (Q) and the LED register (8 bits) */
export function expDemoDevice(s: Sheet, io: ExpDemoIn, col: number): { q: Pin; leds: Pin } {
  s.col(col);
  const [reg] = s.slice(io.a, RV32I_EXPANSION.regBits, [[0, 0]], 'A[0]');
  const [data8] = s.slice(io.wd, 32, [[0, 7]], 'WD[7:0]');
  const write = s.gate('and', [io.cs, io.wr], 1, [], 'write');
  const ledWe = s.gate('and', [write, reg], 1, [1], 'LEDS write');
  const timerLd = s.gate('and', [write, reg], 1, [], 'TIMER write');
  s.col(col + 1);
  const leds = s.add('register', { label: 'LEDS', id: 'expdemo_leds', configure: (c) => configureMem(c, { width: 8 }) });
  s.link(data8, [leds, 'd']);
  s.link(io.clk, [leds, 'clk']);
  s.link(io.rst, [leds, 'clr']);
  s.link(ledWe, [leds, 'en']);
  const timer = s.add('counter', { label: 'TIMER', id: 'expdemo_timer', configure: (c) => configureMem(c, { width: 8 }) });
  s.link(data8, [timer, 'd']);
  s.link(io.clk, [timer, 'clk']);
  s.link(io.rst, [timer, 'clr']);
  s.link(timerLd, [timer, 'ld']);
  s.link(s.constant(1, 1, '1'), [timer, 'ct']);
  s.link(s.constant(1, 1, '1'), [timer, 'ud']);
  s.col(col + 2);
  const q8 = s.mux(reg, 1, [[leds, 'q'], [timer, 'q']], 8, 'read');
  const q = s.extend(q8, 8, 32, 'zero', 'Q');
  return { q, leds: [leds, 'q'] };
}

/** The peripheral as an IC: in CLK, RST, CS, WR, A, WD; out Q (to EXP_Qn) and LEDS (to an LED bar) */
export function expDemoIc(): CustomSubcircuit {
  const s = new Sheet('expdemo');
  const io: ExpDemoIn = {
    clk: s.input('CLK'),
    rst: s.input('RST'),
    cs: s.input('CS'),
    wr: s.input('WR'),
    a: s.input('A', RV32I_EXPANSION.regBits),
    wd: s.input('WD', 32),
  };
  const { q, leds } = expDemoDevice(s, io, 1);
  s.output('Q', q, 32);
  s.output('LEDS', leds, 8);
  return s.toSubcircuit(
    RV32I_EXPANSION_DEMO_IC_ID,
    'Expansion Demo: LEDs + Timer',
    'EXP-DEMO',
    'A peripheral for the RV32I expansion bus: +0 LEDS (write bits 7:0, read back), +4 TIMER (an 8-bit counter of clock cycles; write loads it). Wire CS to EXP_CSn and Q to EXP_Qn.',
    '#0ea5e9',
  );
}

/**
 * How the example peripheral is put on the sheet: 'ic' (the preset: expDemoIc), 'flat' (its parts on the top sheet),
 * or an IC instance a user made, at (x, y): one with the ports of expDemoIc (CLK, RST, CS, WR, A, WD; Q, LEDS)
 */
export type ExpDemoPeripheral = 'ic' | 'flat' | ((x: number, y: number) => CircuitComponentInstance);

/** The template with the example peripheral on slot RV32I_EXPANSION_DEMO.slot (the tests compare the three ways) */
export function rv32iExpansionDemo(program: readonly number[] = RV32I_DEMO_WORDS, data: readonly number[] = [], peripheral: ExpDemoPeripheral = 'ic'): Rv32iTemplate {
  const ic = expDemoIc();
  const n = RV32I_EXPANSION_DEMO.slot;
  const t = buildRv32iTemplate(
    program,
    data,
    (s) => {
      // the device side of the connector: tunnels with the connector's names
      s.col(18);
      const tunnel = (name: string, id: string): Pin => [s.add('tunnel', { label: name, id }), 'out'];
      const io: ExpDemoIn = {
        clk: tunnel(EXP_TUNNEL.clk, 'dev_clk'),
        rst: tunnel(EXP_TUNNEL.rst, 'dev_rst'),
        cs: tunnel(EXP_TUNNEL.cs(n), `dev_cs${n}`),
        wr: tunnel(EXP_TUNNEL.wr, 'dev_wr'),
        a: tunnel(EXP_TUNNEL.a, 'dev_a'),
        wd: tunnel(EXP_TUNNEL.wd, 'dev_wd'),
      };
      let q: Pin;
      let leds: Pin;
      if (peripheral === 'flat') ({ q, leds } = expDemoDevice(s, io, 19));
      else {
        s.col(19);
        const dev = peripheral === 'ic' ? s.ic(ic, RV32I_EXPANSION_DEMO.label, 'expdemo') : s.placeIc(peripheral);
        const pin = 'pin' in dev ? dev.pin : (name: string) => (name === 'Q' || name === 'LEDS' ? dev.out(name) : dev.in(name));
        s.link(io.clk, pin('CLK'));
        s.link(io.rst, pin('RST'));
        s.link(io.cs, pin('CS'));
        s.link(io.wr, pin('WR'));
        s.link(io.a, pin('A'));
        s.link(io.wd, pin('WD'));
        q = pin('Q');
        leds = pin('LEDS');
      }
      s.col(22);
      s.link(q, [s.add('tunnel', { label: EXP_TUNNEL.q(n), id: `dev_q${n}` }), 'in']);
      const bar = s.add('ledBar', { label: RV32I_EXPANSION_DEMO.ledsLabel, id: 'expdemo_bar', configure: (c) => configureDisplayPins(c, { size: 8, ledBarMode: 'oneWire' }) });
      s.link(leds, [bar, 'in']);
    },
    { expansionDriven: [n] },
  );
  return peripheral === 'ic' ? { ...t, subcircuits: [...t.subcircuits, ic] } : t;
}
