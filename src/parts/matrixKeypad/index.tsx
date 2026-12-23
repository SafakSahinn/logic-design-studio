// Matrix keypad: 4 x 4 keys; a pressed key passes the row input below it to the
// column output on the right (raw), or the keypad acts as a Digilent PmodKYPD (columns 1, 0 when a pressed key's row
// is 0) (Aşama 5a part, moved into the registry in Aşama 7e-10a).
import { registerNamespace } from '../../i18n';
import type { CircuitComponentInstance } from '../../types/circuit';
import { partNamespace, registerPart, type PartAttribute, type SimContext } from '../registry';
import { KEYPAD_DEFAULT_CUSTOM, configureIo5Pins, defaultIo5Pins, getIo5Config, io5PinKey, io5PinPoints, io5Size, reconfigureIo5, type Io5Config } from '../shared/io5';
import { compileSimulate } from '../shared/simKernel';
import { PART_ID } from './id';
import en from './locales/en.json';
import tr from './locales/tr.json';
import { keypadColumns, keypadLabels } from './model';
import { t } from './text';
import { EDGE_ALL_LEVEL } from '../shared/edgeRoles';

registerNamespace(partNamespace(PART_ID), { en, tr });

const pins = defaultIo5Pins(PART_ID);

/** Labels of the A, B, C, D, *, # keys, raw mode only; one character is drawn */
const KEY_LABEL_ROWS: PartAttribute[] = KEYPAD_DEFAULT_CUSTOM.map((def, i) => ({
  key: `keypadKey${i}`,
  kind: 'text',
  maxLength: 1,
  visible: (c) => getIo5Config(c).keypadMode === 'raw',
  get: (c) => c.state.keypadKeys?.[i] || def,
  set: (c, v) => {
    const text = String(v).trim().slice(0, 1);
    const label = text === '' || text === def ? '' : text;
    const keys = [...(c.state.keypadKeys ?? [])];
    while (keys.length < KEYPAD_DEFAULT_CUSTOM.length) keys.push('');
    if (keys[i] === label) return null;
    keys[i] = label;
    return { comp: { ...c, state: { ...c.state, keypadKeys: keys.some((k) => k !== '') ? keys : undefined } }, stateOnly: true };
  },
}));

/** Indices of the row inputs r0..r3 and the column outputs c0..c3 (-1 when missing) */
const rowIndices = (c: CircuitComponentInstance) => [0, 1, 2, 3].map((r) => c.inputs.findIndex((p) => io5PinKey(c, p) === `r${r}`));
const colIndices = (c: CircuitComponentInstance) => [0, 1, 2, 3].map((k) => c.outputs.findIndex((p) => io5PinKey(c, p) === `c${k}`));

/** The columns from the rows through the pressed keys */
function simulateKeypad(comp: CircuitComponentInstance, ctx: SimContext): void {
  const cols = keypadColumns(comp.state.keypadPressed ?? 0, getIo5Config(comp).keypadMode, comp.inputs.map((_p, i) => ctx.readBits(i, 1)[0]));
  cols.forEach((v, i) => ctx.setOut(i, v));
}

// Key colours (raw: blue, A-D / * / # red; PmodKYPD: navy), pressed keys darker
const RED_KEYS = [3, 7, 11, 12, 14, 15];
const shade = (rgb: number[], d: number) => `rgb(${rgb.map((v) => Math.max(0, Math.min(255, v + d))).join(',')})`;

registerPart({
  id: PART_ID,
  category: 'inputs',
  group: 'wiring',
  width: 120,
  height: 120,
  inputs: pins.inputs,
  outputs: pins.outputs,
  create: (comp) => configureIo5Pins(comp, {}),
  size: io5Size,
  pinPoints: io5PinPoints,
  // Body: dark body, 4 x 4 keys
  draw(comp, { cadTheme, isSelected, actions }) {
    const stroke = cadTheme === 'dark' ? '#94a3b8' : '#1e293b';
    const cfg = getIo5Config(comp);
    const sc = cfg.keypadSize === 'large' ? 2 : 1;
    const s = 120 * sc;
    const key = 24 * sc;
    const step = 28 * sc;
    const start = 6 * sc;
    const labels = keypadLabels(comp);
    const pressed = comp.state.keypadPressed ?? 0;
    const pmod = cfg.keypadMode === 'pmod';
    return (
      <g>
        <rect x={0} y={0} width={s} height={s} rx={8} fill="rgb(50,50,50)" stroke={isSelected ? '#3b82f6' : stroke} strokeWidth={isSelected ? 2.5 : 1.5} />
        {labels.map((lbl, k) => {
          const row = Math.floor(k / 4);
          const col = k % 4;
          const on = ((pressed >>> k) & 1) === 1;
          const base = pmod ? (on ? [15, 45, 85] : [30, 80, 140]) : RED_KEYS.includes(k) ? (on ? [170, 30, 30] : [220, 40, 40]) : on ? [0, 120, 170] : [0, 170, 220];
          const x = start + col * step;
          const y = start + row * step;
          const hi = shade(base, 40);
          const lo = shade(base, -40);
          return (
            <g key={k} onMouseDown={(e) => actions.keypadDown(e, comp.id, row, col)} className={isSelected ? 'cursor-pointer' : undefined}>
              <rect x={x} y={y} width={key} height={key} rx={2 * sc} fill={`rgb(${base.join(',')})`} />
              <path d={`M ${x + 0.5} ${y + key - 0.5} V ${y + 0.5} H ${x + key - 0.5}`} fill="none" stroke={on ? lo : hi} strokeWidth={1.5} />
              <path d={`M ${x + 1} ${y + key - 0.5} H ${x + key - 0.5} V ${y + 1}`} fill="none" stroke={on ? hi : lo} strokeWidth={1.5} />
              <text
                x={x + key / 2}
                y={y + key / 2 + (lbl === '*' ? 9 : 6) * sc}
                textAnchor="middle"
                fill="#ffffff"
                style={{ fontSize: 17 * sc, fontWeight: 700, fontFamily: 'sans-serif' }}
                className="select-none pointer-events-none"
              >
                {lbl}
              </text>
            </g>
          );
        })}
      </g>
    );
  },
  attributes: [
    {
      key: 'keypadMode',
      kind: 'buttons',
      options: [
        { value: 'raw', labelKey: 'attributes.keypadMode.options.raw' },
        { value: 'pmod', labelKey: 'attributes.keypadMode.options.pmod' },
      ],
      get: (c) => getIo5Config(c).keypadMode,
      set: (c, v) => reconfigureIo5(c, { keypadMode: v as Io5Config['keypadMode'] }),
    },
    {
      key: 'keypadSize',
      kind: 'buttons',
      options: [
        { value: 'normal', labelKey: 'attributes.keypadSize.options.normal' },
        { value: 'large', labelKey: 'attributes.keypadSize.options.large' },
      ],
      get: (c) => getIo5Config(c).keypadSize,
      set: (c, v) => reconfigureIo5(c, { keypadSize: v as Io5Config['keypadSize'] }),
    },
    ...KEY_LABEL_ROWS,
  ],
  edge: EDGE_ALL_LEVEL,
  simulate: simulateKeypad,
  // On the compiled kernel through the same simulate: a pressed or released key is a new part object, which recompiles
  // the circuit
  kernel: { compile: compileSimulate(simulateKeypad) },
  // Pressing a key works the part: a double-click does not open the rename box
  clickControl: true,
  hdl(comp, ctx) {
    const label = comp.label || comp.type;
    const rowIdx = rowIndices(comp);
    const colIdx = colIndices(comp);
    // The keypad is the board's (a PmodKYPD): the rows leave as an output port the circuit
    // drives, the columns come back as an input port (bit i = row / column i + 1)
    const rows = ctx.topPort(`out_${label}_rows`, 'out', 4, { fallback: 'out_kp', group: 'rows', pins: rowIdx.filter((i) => i >= 0).map((i) => comp.inputs[i].id) });
    if (rows !== null) {
      rowIdx.forEach((i, r) => ctx.assignTo(ctx.index(rows, r), i >= 0 ? ctx.input(i) : ctx.zero));
      const cols = ctx.topPort(`in_${label}_cols`, 'in', 4, { fallback: 'in_kp', group: 'cols', pins: colIdx.filter((i) => i >= 0).map((i) => comp.outputs[i].id) })!;
      colIdx.forEach((i, k) => i >= 0 && ctx.assign(i, ctx.index(cols, k)));
      ctx.comment(t('hdl.board', { label }));
      if (getIo5Config(comp).keypadMode === 'raw') ctx.warn(t('hdl.raw'));
      return;
    }
    // Inside an IC (no pins of its own): the columns from the rows through the keys held now, as in the simulator.
    // PmodKYPD: 1 unless a held key's row is 0; raw: a held key passes its row, none floats. An open row is unknown
    // there and changes no column, so it is left out.
    const pressed = comp.state.keypadPressed ?? 0;
    const pmod = getIo5Config(comp).keypadMode === 'pmod';
    const rowOpen = rowIdx.map((i) => i < 0 || ctx.isOpen(i));
    colIdx.forEach((i, k) => {
      if (i < 0) return;
      const held = [0, 1, 2, 3].filter((r) => (pressed >>> (r * 4 + k)) & 1 && !rowOpen[r]).map((r) => ctx.input(rowIdx[r]));
      if (pmod) ctx.assign(i, held.length ? ctx.and(held) : ctx.one);
      else {
        if (held.length > 1) ctx.warn(t('hdl.multiKey', { col: k + 1 }));
        ctx.assign(i, held.length ? held[0] : ctx.highZ(1));
      }
    });
  },
  // A raw keypad leaves a column floating while none of its keys is pressed
  hdlIo: { canFloat: (comp) => getIo5Config(comp).keypadMode === 'raw' },
  analysis: { role: 'input', noDelay: true },
  // The columns are named after the part in the formulas; they come from outside, so they are no observable outputs
  boolean: { hidden: true },
  // chronogram signal: one bit, 1 while any key is down
  chrono: {
    rows: (comp, name) => [{ key: comp.id, name: `${name} (KYPD)`, kind: 'input', width: 1, value: comp.state.keypadPressed ? 1 : 0 }],
  },
  test: { unsupportedInput: () => t('test.unsupported') },
  fpga: { noResource: true },
});
