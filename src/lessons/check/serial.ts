// The `serial` check: a UART built from standard parts, against the 8N1 frame model (docs/uart-from-gates.md). The
// line ends are the circuit's Terminal: in a copy of the circuit the check takes the Terminal's place, a line driver
// on its TX pin (what the receiver hears) and a line reader on its RX pin (what the transmitter sends), and runs the
// clock cycle by cycle (every clock part ticks; inputs change while the clock is low, as a test vector's do).
//
//   tx    each byte is set on the DATA role and the SEND role is held for `hold` cycles; the line must then carry one
//         frame: start 0, data bits 0..7, stop 1, each held exactly `bitCycles` cycles, and rest at 1 until the next
//   rx    each byte's frame is driven on the line; a bit time after its stop bit DOUT must hold the byte and AVAIL be 1;
//         READ is pulsed for a cycle (when the lesson names it) and AVAIL must fall
//   echo  frames driven on the line must come back on the transmitter's line, byte for byte
//
// A difference names the byte and the bit where it is: "byte 1 (0x41): bit d3 is 0 in its cycle 2, expected 1".
// The same circuit with the UART part in place of the gates gives the same waveform (tests/terminal checks the gate
// UART of the presets against it bit for bit).
import type { CircuitComponentInstance, CircuitWire } from '../../types/circuit';
import type { SignalValue } from '../../types/logic';
import { simulateCircuit, tickClocks } from '../../utils/circuitEngine';
import { createComponentInstance, updatePinPositions } from '../../utils/componentModel';
import { resetCircuitState } from '../../utils/testVectorRunner';
import { getPart } from '../../parts';
import { termPinKey } from '../../parts/terminal/model';
import type { Check, SerialSpec } from '../types';
import type { Binding, Candidate } from './binder';
import type { CheckResult, Finding } from './report';
import type { LessonWorkspace } from './workspace';

type C = CircuitComponentInstance;

const DRIVER = 'lesson_serial_line_in';
const READER = 'lesson_serial_line_out';

const fail = (check: Check, kind: CheckResult['kind'], findings: Finding[]): CheckResult => ({ check, status: 'fail', kind, findings });
const hex2 = (b: number) => `0x${b.toString(16).toUpperCase().padStart(2, '0')}`;
const show = (b: number) => (b >= 0x20 && b < 0x7f ? `${hex2(b)} '${String.fromCharCode(b)}'` : hex2(b));
/** The bit names of a frame: start, d0..d7, stop */
const BIT_NAMES = ['start', 'd0', 'd1', 'd2', 'd3', 'd4', 'd5', 'd6', 'd7', 'stop'];
const frameBits = (b: number): (0 | 1)[] => [0, ...Array.from({ length: 8 }, (_, i) => ((b >> i) & 1) as 0 | 1), 1];

/** The roles a serial check reads or drives */
export function serialRoles(s: SerialSpec): string[] {
  return [s.data, s.send, s.dout, s.avail, s.read].filter((r): r is string => !!r);
}

/** The circuit with the Terminal replaced by a line driver (its TX) and a line reader (its RX) */
export function withLineEnds(components: C[], wires: CircuitWire[], term: C): { components: C[]; wires: CircuitWire[] } {
  const pin = (key: string) => [...term.inputs, ...term.outputs].find((p) => termPinKey(term, p) === key);
  const tx = pin('tx');
  const rx = pin('rx');
  // each line end's pin sits where the Terminal's was: routed wires end at points, and a point joins the pin there
  const at = <P extends { x: number; y: number }>(p: P, q?: { x: number; y: number }): P => (q ? { ...p, x: q.x, y: q.y } : p);
  const drv0 = updatePinPositions(createComponentInstance('switch', term.x, term.y, 'RX line', DRIVER));
  const rd0 = updatePinPositions(createComponentInstance('led', term.x, term.y + 80, 'TX line', READER));
  const drv = { ...drv0, outputs: drv0.outputs.map((p, i) => (i ? p : at(p, tx))) };
  const rd = { ...rd0, inputs: rd0.inputs.map((p, i) => (i ? p : at(p, rx))) };
  const drvOut = drv.outputs[0].id;
  const rdIn = rd.inputs[0].id;
  const out = wires.map((w) => {
    let n = w;
    if (n.fromCompId === term.id) n = { ...n, fromCompId: n.fromPinId === tx?.id ? DRIVER : n.fromPinId === rx?.id ? READER : n.fromCompId, fromPinId: n.fromPinId === tx?.id ? drvOut : n.fromPinId === rx?.id ? rdIn : n.fromPinId };
    if (n.toCompId === term.id) n = { ...n, toCompId: n.toPinId === tx?.id ? DRIVER : n.toPinId === rx?.id ? READER : n.toCompId, toPinId: n.toPinId === tx?.id ? drvOut : n.toPinId === rx?.id ? rdIn : n.toPinId };
    return n;
  });
  // the Terminal's clock and other pins lose their wires with it
  const kept = out.filter((w) => w.fromCompId !== term.id && w.toCompId !== term.id);
  return { components: [...components.filter((c) => c.id !== term.id), { ...drv, state: { ...drv.state, inputValue: 1, on: true } }, rd], wires: kept };
}

/** Sets a part (by the candidate) to a value, as a test drives it */
function drive(comps: C[], cand: Candidate, v: number): C[] {
  const per = cand.compIds.length > 1;
  return comps.map((c) => {
    const k = cand.compIds.indexOf(c.id);
    if (k < 0) return c;
    const fn = getPart(c.type)?.test?.drive;
    if (!fn) return c;
    const copy = { ...c, state: { ...c.state } };
    const bits = per ? [((v >> k) & 1) as 0 | 1] : Array.from({ length: cand.width }, (_, b) => ((v >> b) & 1) as 0 | 1);
    fn(copy, bits, cand.label);
    return copy;
  });
}

/** A candidate's value in the simulated parts (bits that are not 0 or 1 give NaN) */
function read(comps: readonly C[], cand: Candidate): number {
  let v = 0;
  let bit = 0;
  for (const sig of cand.bits) {
    const c = comps.find((x) => x.id === sig.compId);
    const pins = sig.pins.map((id) => c?.inputs.find((p) => p.id === id) ?? c?.outputs.find((p) => p.id === id));
    const bits: SignalValue[] = pins.length === 1 && sig.width > 1 ? (pins[0]?.bits ?? []) : pins.map((p) => p?.value ?? 'X');
    for (let k = 0; k < sig.width; k++) {
      const b = bits[k];
      if (b === 1) v += 2 ** bit;
      else if (b !== 0) return NaN;
      bit++;
    }
  }
  return v;
}

const lineOf = (comps: readonly C[]): SignalValue => comps.find((c) => c.id === READER)?.inputs[0]?.value ?? 'X';

/** Runs a `serial` check (roles bound by the step's binding) */
export function runSerial(check: Extract<Check, { kind: 'serial' }>, ws: LessonWorkspace, binding: Binding): CheckResult {
  const terms = ws.components.filter((c) => c.type === 'terminal');
  if (terms.length !== 1) return fail(check, 'programSetup', [{ key: terms.length ? 'serial.manyTerminals' : 'serial.noTerminal' }]);
  const cand = (role?: string) => (role ? binding.bound.get(role)?.candidate : undefined);
  const lineEnds = withLineEnds(resetCircuitState(ws.components), ws.wires, terms[0]);
  let comps = lineEnds.components;
  const wires = lineEnds.wires;
  const n = check.bitCycles;
  let line = 1;
  const pending: { cand: Candidate; v: number }[] = [];
  /** One clock cycle: the inputs set while the clock is low, the rising edge, the falling edge; the line as it rose */
  const step = (): SignalValue => {
    for (const p of pending.splice(0)) comps = drive(comps, p.cand, p.v);
    comps = comps.map((c) => (c.id === DRIVER ? { ...c, state: { ...c.state, on: line === 1, inputValue: line } } : c));
    // the new inputs settle while the clock is low, then the edge sees them
    comps = simulateCircuit(comps, wires).components;
    comps = simulateCircuit(tickClocks(comps), wires).components;
    const seen = lineOf(comps);
    comps = simulateCircuit(tickClocks(comps), wires).components;
    return seen;
  };
  const set = (c: Candidate | undefined, v: number) => c && pending.push({ cand: c, v });
  // settle at rest, the line idle
  for (let i = 0; i < 2 * n; i++) step();

  if (check.mode === 'tx') {
    const data = cand(check.data);
    const send = cand(check.send);
    for (let k = 0; k < check.bytes.length; k++) {
      const b = check.bytes[k];
      // the line rests at 1 before a byte is sent (a transmitter that idles at 0 sends a start bit all the time)
      if (lineOf(comps) !== 1) return fail(check, 'serialFrame', [{ key: 'serial.notIdle', params: { byte: k + 1, value: show(b), got: String(lineOf(comps)) } }]);
      set(data, b);
      set(send, 1);
      const trace: SignalValue[] = [];
      const hold = Math.max(1, check.hold ?? 2);
      for (let i = 0; i < hold; i++) trace.push(step());
      set(send, 0);
      const r = expectFrame(check, k, b, n, trace, step);
      if (r) return r;
      // the button let go for a bit time before the next press (a long press is all in the trace)
      for (let i = 0; i < n; i++) step();
    }
    return { check, status: 'pass', findings: [], note: { key: 'serial.passed', params: { count: check.bytes.length } } };
  }

  if (check.mode === 'rx') {
    const dout = cand(check.dout);
    const avail = cand(check.avail);
    const rd = cand(check.read);
    if (!dout || !avail) return fail(check, 'roleMissing', [{ key: 'binder.missing', params: { role: check.dout ?? '', roles: check.dout ?? '', found: 0 } }]);
    for (let k = 0; k < check.bytes.length; k++) {
      const b = check.bytes[k];
      for (const bit of frameBits(b)) {
        line = bit;
        for (let i = 0; i < n; i++) step();
      }
      line = 1;
      for (let i = 0; i < n; i++) step();
      const got = read(comps, dout);
      const av = read(comps, avail);
      if (av !== 1) return fail(check, 'serialFrame', [{ key: 'serial.noAvail', params: { byte: k + 1, value: show(b), role: check.avail ?? '' }, targets: avail.compIds }]);
      if (got !== b) return fail(check, 'serialFrame', [{ key: 'serial.wrongByte', params: { byte: k + 1, value: show(b), got: Number.isNaN(got) ? '?' : show(got), role: check.dout ?? '' }, targets: dout.compIds }]);
      if (rd) {
        set(rd, 1);
        step();
        set(rd, 0);
        step();
        if (read(comps, avail) !== 0) return fail(check, 'serialFrame', [{ key: 'serial.availStays', params: { byte: k + 1, role: check.avail ?? '', read: check.read ?? '' }, targets: avail.compIds }]);
      }
      for (let i = 0; i < 2 * n; i++) step();
    }
    return { check, status: 'pass', findings: [], note: { key: 'serial.passed', params: { count: check.bytes.length } } };
  }

  // echo: each frame driven in must come back out; the reply is watched while the frame goes in
  for (let k = 0; k < check.bytes.length; k++) {
    const b = check.bytes[k];
    const trace: SignalValue[] = [];
    for (const bit of frameBits(b)) {
      line = bit;
      for (let i = 0; i < n; i++) trace.push(step());
    }
    line = 1;
    // the reply starts once the byte is in (after the stop bit's sample)
    const start = trace.findIndex((v) => v !== 1);
    if (start >= 0 && start < 9 * n) return fail(check, 'serialFrame', [{ key: 'serial.early', params: { byte: k + 1, value: show(b) } }]);
    const r = expectFrame(check, k, b, n, start < 0 ? [] : trace.slice(start), step);
    if (r) return r;
  }
  return { check, status: 'pass', findings: [], note: { key: 'serial.passed', params: { count: check.bytes.length } } };
}

/**
 * The frame of byte `b` on the line: `trace` holds the cycles seen so far (from the send, or from the reply's start),
 * `step` gives the next ones. Waits up to 3 bit times for the start bit
 */
function expectFrame(check: Extract<Check, { kind: 'serial' }>, k: number, b: number, n: number, trace: SignalValue[], step: () => SignalValue): CheckResult | undefined {
  const t = [...trace];
  const next = (i: number) => {
    while (t.length <= i) t.push(step());
    return t[i];
  };
  let s = 0;
  while (next(s) === 1) {
    s++;
    if (s > 3 * n + 4) return fail(check, 'serialFrame', [{ key: 'serial.noStart', params: { byte: k + 1, value: show(b) } }]);
  }
  const want = frameBits(b);
  for (let bit = 0; bit < 10; bit++)
    for (let c = 0; c < n; c++) {
      const got = next(s + bit * n + c);
      if (got !== want[bit]) {
        return fail(check, 'serialFrame', [
          { key: 'serial.wrongBit', params: { byte: k + 1, value: show(b), bit: BIT_NAMES[bit], cycle: c + 1, got: String(got), want: want[bit], cycles: n } },
        ]);
      }
    }
  // the line rests at 1 for two bit times: one frame per byte
  for (let c = 0; c < 2 * n; c++) {
    const got = next(s + 10 * n + c);
    if (got !== 1) return fail(check, 'serialFrame', [{ key: 'serial.extra', params: { byte: k + 1, value: show(b) } }]);
  }
  return undefined;
}
