// The circuit of the dragged-input GUI test (drag.mjs): the continuous and held inputs, each read twice, straight
// (a probe on the input, the page's own run of it) and through a part the 1 kHz clock or the input's own edges drive
// (a register, a counter: the simulation worker's run of it when the worker is on). Printed as the autosave the page
// restores (logic_workspace_autosave), so the test needs no preset of its own.
//   joystick X / Y   -> probes jx, jy; registers on CLK -> probes rjx, rjy
//   slider (8 bits)  -> probe sl; register on CLK -> probe rsl
//   DIP switch       -> its 8 bits joined -> register on CLK -> probe rdip
//   pushbutton       -> probe bt; register on CLK -> probe rbt; counter on its rising edges -> probe cbt
//   ASCII keyboard   -> its 7 code bits joined -> register on CLK -> probe rak; its strobe (cleared by CLR from a
//                       register on CLK) -> counter -> probe cak; both into a second IC -> probes kic, nkic
//   an IC (dragIc)   -> the slider into a register on CLK, the pushbutton's edges into a counter -> probes ric, cic
//   matrix keypad    -> PmodKYPD mode, row 0 low: key 0 / key 1 pull column 0 / 1 low; NOT -> counters -> ck0, ck1
import '../../src/parts';
import { configureMem } from '../../src/utils/componentModel';
import { configureIo5Pins } from '../../src/parts/shared/io5';
import { joystickValue } from '../../src/parts/joystick/model';
import { Sheet, type Pin } from '../../src/presets/rv32i/sheet';
import type { CircuitComponentInstance } from '../../src/types/circuit';

/** The IC: a register on its clk input and a counter of its pulse input's rising edges, both 8 bits */
export function dragIc() {
  const s = new Sheet('dgic');
  const clk = s.input('clk');
  const d = s.input('d', 8);
  const pulse = s.input('pulse');
  const r = s.add('register', { col: 1, id: 'reg', configure: (c) => configureMem(c, { width: 8 }) });
  s.link(d, [r, 'd']);
  s.link(clk, [r, 'clk']);
  const n = s.add('counter', { col: 1, id: 'cnt', configure: (c) => configureMem(c, { width: 8 }) });
  s.link(pulse, [n, 'clk']);
  s.output('q', [r, 'q'], 8, 2);
  s.output('n', [n, 'q'], 8, 2);
  return s.toSubcircuit('dg_test_ic', 'DRAGIC', 'DRAG-IC', 'drag test IC', '#64748b');
}

export function dragCircuit() {
  const s = new Sheet('dg');
  const dec = { radix: '10u' as const };
  s.col(0);
  const clk = s.add('clock', { id: 'clk', label: 'CLK' });
  const joy = s.add('joystick', { id: 'joy', label: 'JOY', configure: (c) => configureIo5Pins(c, { joyBits: 4 }) });
  const sld = s.add('slider', { id: 'sld', label: 'SLD' });
  const dip = s.add('dipSwitch', { id: 'dip', label: 'DIP' });
  s.col(1);
  const btn = s.add('pushbutton', { id: 'btn', label: 'BTN' });
  const kp = s.add('matrixKeypad', { id: 'kp', label: 'KP', state: { keypadMode: 'pmod' } });
  const ak = s.add('asciiKeyboard', { id: 'ak', label: 'AK' });
  const low = s.constant(0, 1, 'ROW0');
  s.link(low, [kp, 'r0']);

  // (the probes in two columns, so the whole circuit fits a 1500 x 900 window at zoom 1)
  let probes = 0;
  const probe = (id: string, src: Pin, width: number) => {
    const p = s.add('probe', { col: 4 + (probes++ >= 9 ? 1 : 0), id, label: id.toUpperCase(), width, state: dec });
    s.link(src, [p, 'in']);
  };
  const reg = (id: string, d: Pin, width: number, clock: Pin = [clk, 'out']): CircuitComponentInstance => {
    const r = s.add('register', { col: 2 + (s.comps.filter((c) => c.type === 'register' || c.type === 'counter').length >= 5 ? 1 : 0), id, label: id.toUpperCase(), configure: (c) => configureMem(c, { width }) });
    s.link(d, [r, 'd']);
    s.link(clock, [r, 'clk']);
    return r;
  };
  const counter = (id: string, clock: Pin): CircuitComponentInstance => {
    const c = s.add('counter', { col: 3, id, label: id.toUpperCase(), configure: (c) => configureMem(c, { width: 8 }) });
    s.link(clock, [c, 'clk']);
    return c;
  };

  probe('jx', [joy, 'x'], 4);
  probe('jy', [joy, 'y'], 4);
  probe('rjx', [reg('regjx', [joy, 'x'], 4), 'q'], 4);
  probe('rjy', [reg('regjy', [joy, 'y'], 4), 'q'], 4);
  probe('sl', [sld, 'out'], 8);
  probe('rsl', [reg('regsl', [sld, 'out'], 8), 'q'], 8);
  const dipBus = s.concat(
    Array.from({ length: 8 }, (_, i) => [[dip, `out${i}`] as Pin, 1] as const),
    'DIPBUS',
  );
  probe('rdip', [reg('regdip', dipBus, 8), 'q'], 8);
  probe('bt', [btn, 'out'], 1);
  probe('rbt', [reg('regbt', [btn, 'out'], 1), 'q'], 1);
  probe('cbt', [counter('cntbt', [btn, 'out']), 'q'], 8);
  probe('ck0', [counter('cntk0', s.not([kp, 'c0'])), 'q'], 8);
  probe('ck1', [counter('cntk1', s.not([kp, 'c1'])), 'q'], 8);
  const akBus = s.concat(
    Array.from({ length: 7 }, (_, i) => [[ak, `outD${i}`] as Pin, 1] as const),
    'AKBUS',
  );
  probe('rak', [reg('regak', akBus, 7), 'q'], 7);
  // (the strobe cleared on the next clock edge, so each key is one pulse: the counter counts the keys)
  s.link([reg('regakclr', [ak, 'outStrobe'], 1), 'q'], [ak, 'inClr']);
  probe('cak', [counter('cntak', [ak, 'outStrobe']), 'q'], 8);
  // the slider and the pushbutton into the IC as well: its inside is the worker's run too
  s.col(3);
  const ic = s.ic(dragIc(), 'DRAGIC', 'ic');
  s.link([clk, 'out'], ic.in('clk'));
  s.link([sld, 'out'], ic.in('d'));
  s.link([btn, 'out'], ic.in('pulse'));
  probe('ric', ic.out('q'), 8);
  probe('cic', ic.out('n'), 8);
  // and the ASCII keyboard into another: its code (8 bits, the top one 0) and its strobe
  const akIc = s.ic(dragIc(), 'AKIC', 'akic');
  s.link([clk, 'out'], akIc.in('clk'));
  s.link(s.concat([[akBus, 7], [s.constant(0, 1, 'B7'), 1]], 'AK8'), akIc.in('d'));
  s.link([ak, 'outStrobe'], akIc.in('pulse'));
  probe('kic', akIc.out('q'), 8);
  probe('nkic', akIc.out('n'), 8);
  s.finish();
  return { components: s.comps, wires: s.wires };
}

/** The autosave the page restores: the circuit on one sheet, fast mode, the global clock at 1 kHz */
export function dragAutosave() {
  const { components, wires } = dragCircuit();
  return {
    components,
    wires,
    annotations: [],
    sheets: [{ id: 'sheet_1', name: 'Main', components, wires, annotations: [] }],
    activeSheetId: 'sheet_1',
    simulation: { timing: 'fast' },
    clockHz: 1000,
    timestamp: Date.now(),
  };
}

/** The joystick's value (4 bits) for each stick offset -14 ... 14, by offset */
export const joyValues = (): Record<number, number> => Object.fromEntries(Array.from({ length: 29 }, (_, i) => [i - 14, joystickValue(i - 14, 4)]));

if (process.argv[2] === '--print') console.log(JSON.stringify({ autosave: dragAutosave(), subcircuits: [dragIc()], joy: joyValues() }));
