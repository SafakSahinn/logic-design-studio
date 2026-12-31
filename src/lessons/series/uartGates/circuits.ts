// Circuits of the "UART from gates" series (docs/uart-from-gates.md): the starters keep the line ends and the
// controls of the step presets (src/parts/terminal/demo.ts) and drop the UART the student builds; the reference
// solutions are the presets themselves, with the role labels the lessons use.
import type { CircuitComponentInstance, CircuitWire } from '../../../types/circuit';
import { GATE_UART_DIV, uartGatesEchoPreset, uartGatesRxPreset, uartGatesTxPreset } from '../../../parts/terminal/demo';
import type { RoleSpec, StarterCircuit } from '../../types';

export const SERIES_ID = 'uartGates';
export const SERIES_NAMESPACE = `lesson.${SERIES_ID}`;

/** Clock cycles a bit: the presets' and the Terminal's divider */
export const BIT_CYCLES = GATE_UART_DIV;

export const TX_PORTS: RoleSpec[] = [
  { role: 'DIN', dir: 'in', width: 8, aliases: ['DATA', 'BYTE'] },
  { role: 'SEND', dir: 'in', width: 1, aliases: ['WR', 'BUTTON'] },
];
export const RX_PORTS: RoleSpec[] = [
  { role: 'DOUT', dir: 'out', width: 8, aliases: ['DATA', 'BYTE'] },
  { role: 'RXAV', dir: 'out', width: 1, aliases: ['AVAIL', 'READY'] },
  { role: 'RD', dir: 'in', width: 1, aliases: ['READ'] },
];

/** The preset's parts with these labels (by part id) */
function labelled(c: { components: CircuitComponentInstance[]; wires: CircuitWire[] }, labels: Record<string, string>) {
  return { components: c.components.map((p) => (labels[p.id] ? { ...p, label: labels[p.id] } : p)), wires: c.wires };
}

/** `keep` of the circuit's parts, with only the wires between them */
function only(c: { components: CircuitComponentInstance[]; wires: CircuitWire[] }, keep: readonly string[]): StarterCircuit {
  const ids = new Set(keep);
  return { components: c.components.filter((p) => ids.has(p.id)), wires: c.wires.filter((w) => ids.has(w.fromCompId) && ids.has(w.toCompId)) };
}

const TX_LABELS = { gt_byte: 'DIN', gt_send: 'SEND', gt_ready: 'READY', gt_clk: 'CLK' };
const RX_LABELS = { gr_read: 'RD', gr_dout: 'DOUT', gr_rxav: 'RXAV', gr_clk: 'CLK' };

export const txSolution = () => labelled(uartGatesTxPreset(), TX_LABELS);
export const rxSolution = () => labelled(uartGatesRxPreset(), RX_LABELS);
export const echoSolution = () => uartGatesEchoPreset();

/** Step 1: the clock, the byte switches, the button, READY and the Terminal (its clock wired) */
export const txStarter = (): StarterCircuit => only(txSolution(), ['gt_clk', 'gt_byte', 'gt_send', 'gt_ready', 'gt_term']);
/** Step 2: the clock, the Terminal (local echo on), RD, the DOUT probe and the RXAV LED */
export const rxStarter = (): StarterCircuit => only(rxSolution(), ['gr_clk', 'gr_term', 'gr_read', 'gr_dout', 'gr_rxav']);
/** Step 3: the receiver and the transmitter of the echo preset, not joined: no ECHO gate, the transmitter's DIN open */
export function echoStarter(): StarterCircuit {
  const c = echoSolution();
  const comps = c.components.filter((p) => p.id !== 'ge_echo');
  const ids = new Set(comps.map((p) => p.id));
  return { components: comps, wires: c.wires.filter((w) => ids.has(w.fromCompId) && ids.has(w.toCompId) && !(w.fromCompId === 'ge_rx_data' && w.toCompId === 'ge_tx_dsplit')) };
}
