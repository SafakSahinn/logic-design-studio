// Text terminal (TTY): a rows x columns text screen; with WE on, each clock edge writes the 7-bit
// ASCII character on IN; newline (10/13) starts a new row, backspace (8) deletes the last character, form feed (12)
// and CLR clear the screen, at the bottom the rows scroll up (Aşama 5c part, moved into the registry in Aşama 7e-10c).
import { registerNamespace } from '../../i18n';
import type { CircuitComponentInstance } from '../../types/circuit';
import { bitsToNumber, numberToBits, type SignalValue } from '../../types/logic';
import { partNamespace, registerPart, type PartAttrEdit, type PartAttrOption, type SimContext } from '../registry';
import { compileSimulate } from '../shared/simKernel';
import {
  TTY_COLS_MAX,
  TTY_DEFAULT_BG,
  TTY_DEFAULT_COLOR,
  TTY_ROWS_MAX,
  configureIo5cPins,
  defaultIo5c,
  getIo5cConfig,
  io5cGeometry,
  io5cPinKey,
  io5cPinPoints,
  io5cSize,
  io5cTriggerRow,
  ttyStateOf,
  type Io5cConfig,
} from '../shared/io5c';
import { PART_ID } from './id';
import en from './locales/en.json';
import tr from './locales/tr.json';
import { ttyAdd, ttyScreen } from './model';
import { t } from './text';
import { edgeByKey } from '../shared/edgeRoles';

registerNamespace(partNamespace(PART_ID), { en, tr });

const def = defaultIo5c(PART_ID);

/**
 * A new size moves the pins (the top-left corner stays, the pins along its bottom edge keep their ids, so their
 * wires follow); the contents follow the size (configureIo5cPins)
 */
function reconfigure(c: CircuitComponentInstance, patch: Partial<Io5cConfig>): PartAttrEdit | null {
  const cur = getIo5cConfig(c);
  if ((Object.keys(patch) as (keyof Io5cConfig)[]).every((k) => cur[k] === patch[k])) return null;
  const remap = new Map<string, string | null>();
  for (const p of [...c.outputs, ...c.inputs]) remap.set(`${Math.round(p.x / 10) * 10},${Math.round(p.y / 10) * 10}`, p.id);
  return { comp: configureIo5cPins(c, patch), remap };
}

const numbers = (n: number) => Array.from({ length: n }, (_, i) => ({ value: i + 1, label: String(i + 1) }));

/** Colour choices of a terminal; a colour from a .circ file is kept and listed */
const colorChoices = (row: string, list: string[], cur: string | undefined): PartAttrOption[] => {
  const opts: PartAttrOption[] = list.map((value, i) => ({ value, labelKey: `attributes.${row}.options.c${i}`, swatch: value }));
  return cur && !list.includes(cur) ? [...opts, { value: cur, label: cur, swatch: cur }] : opts;
};
const TEXT_COLORS = [TTY_DEFAULT_COLOR, '#00ff00', '#ffb000', '#ffffff', '#1d4ed8'];
const BG_COLORS = [TTY_DEFAULT_BG, '#ffffff', '#000000', '#002b36', '#fef3c7'];

registerPart({
  id: PART_ID,
  category: 'outputs',
  group: 'displays',
  width: def.width,
  height: def.height,
  inputs: def.inputs,
  outputs: def.outputs,
  create: (comp) => configureIo5cPins(comp, {}),
  size: io5cSize,
  pinPoints: io5cPinPoints,
  // Body (x2): background colour in a rounded box, clock triangle, the rows in a
  // monospaced font of the text colour and the cursor line. The canvas under the translucent default
  // background is white, so a white layer goes first and the colours look the same on the dark canvas.
  draw(comp, { cadTheme, isSelected }) {
    const io5Stroke = cadTheme === 'dark' ? '#94a3b8' : '#1e293b';
    const cfg = getIo5cConfig(comp);
    const scr = ttyScreen(comp);
    const { width: W, height: H } = io5cGeometry('tty', cfg);
    const color = comp.state.ttyColor ?? TTY_DEFAULT_COLOR;
    const bg = comp.state.ttyBg ?? TTY_DEFAULT_BG;
    const B = 12;
    const RH = 30;
    const CW = 14;
    return (
      <g>
        <rect x={0} y={0} width={W} height={H} rx={12} fill="#ffffff" />
        <rect x={0} y={0} width={W} height={H} rx={12} fill={bg} stroke={isSelected ? '#3b82f6' : io5Stroke} strokeWidth={isSelected ? 3 : 2.5} />
        <path d={`M0 ${H - 28}L16 ${H - 20}L0 ${H - 12}`} fill="none" stroke={io5Stroke} strokeWidth={2} />
        {scr.rows.map((row, i) => (
          <text
            key={i}
            x={B}
            y={B + i * RH + 22}
            fill={color}
            textLength={row.length > 0 ? row.length * CW : undefined}
            lengthAdjust="spacingAndGlyphs"
            style={{ fontSize: 22, fontFamily: 'monospace', whiteSpace: 'pre' }}
            className="select-none"
          >
            {row.replace(/ /g, ' ')}
          </text>
        ))}
        <line x1={B + scr.cursorCol * CW} y1={B + scr.cursorRow * RH + 5} x2={B + scr.cursorCol * CW} y2={B + scr.cursorRow * RH + 25} stroke={color} strokeWidth={2} />
        <title>{t('body.title', { rows: cfg.ttyRows, cols: cfg.ttyCols, row: scr.cursorRow + 1, col: scr.cursorCol + 1 })}</title>
      </g>
    );
  },
  attributes: [
    {
      key: 'ttyRows',
      kind: 'select',
      options: numbers(TTY_ROWS_MAX),
      get: (c) => getIo5cConfig(c).ttyRows,
      set: (c, v) => reconfigure(c, { ttyRows: Number(v) }),
    },
    {
      key: 'ttyCols',
      kind: 'select',
      options: numbers(TTY_COLS_MAX),
      get: (c) => getIo5cConfig(c).ttyCols,
      set: (c, v) => reconfigure(c, { ttyCols: Number(v) }),
    },
    io5cTriggerRow,
    {
      key: 'ttyColor',
      kind: 'buttons',
      options: (c) => colorChoices('ttyColor', TEXT_COLORS, c.state.ttyColor),
      get: (c) => c.state.ttyColor ?? TTY_DEFAULT_COLOR,
      set: (c, v) =>
        (c.state.ttyColor ?? TTY_DEFAULT_COLOR) === v
          ? null
          : { comp: { ...c, state: { ...c.state, ttyColor: v === TTY_DEFAULT_COLOR ? undefined : String(v) } }, stateOnly: true },
    },
    {
      key: 'ttyBg',
      kind: 'buttons',
      options: (c) => colorChoices('ttyBg', BG_COLORS, c.state.ttyBg),
      get: (c) => c.state.ttyBg ?? TTY_DEFAULT_BG,
      set: (c, v) =>
        (c.state.ttyBg ?? TTY_DEFAULT_BG) === v ? null : { comp: { ...c, state: { ...c.state, ttyBg: v === TTY_DEFAULT_BG ? undefined : String(v) } }, stateOnly: true },
    },
  ],
  edge: edgeByKey({ clr: 'async', clk: 'clock', we: 'level', in: 'level' }),
  // Tty.propagate: CLR = 1 clears the screen, otherwise an edge (WE not 0) writes the input character, '?' when the
  // input is not fully defined
  simulate: simulateTty,
  kernel: { compile: compileSimulate(simulateTty, true) },
  // The terminal has no HDL (its screen lives in the simulator). At the top level it is the outside
  // world's: what it reads goes out through output ports (a UART transmitter or a VGA text controller is attached
  // there). Inside an IC (no pins of its own) its inputs are not used.
  hdl(comp, ctx) {
    const label = comp.label || comp.type;
    if (ctx.inIc) {
      ctx.comment(t('hdl.icComment', { label }));
      return;
    }
    const inIdx = (k: string) => comp.inputs.findIndex((p) => io5cPinKey(comp, p) === k);
    const lit = (v: number, w: number) => ctx.concat(numberToBits(v, w).map((b) => ctx.bit(b === 1 ? ctx.one : ctx.zero)));
    // An open control input reads what the simulator does with it: WE open = enabled (only 0 stops it), CLR open =
    // not active, an open clock never makes an edge
    const ctrl = (k: string, open: string) => {
      const i = inIdx(k);
      return i < 0 ? open : ctx.input(i, false, open);
    };
    // Data input: the terminal writes '?' for a word with any undefined bit (exact, no note)
    const dataIn = (): string => {
      const i = inIdx('in');
      if (i < 0 || !ctx.defined(i)) {
        ctx.comment(t('hdl.inUndefined', { label }));
        return lit(63, 7);
      }
      return ctx.input(i, true);
    };
    const outPort = (k: string, name: string, w: number, rhs: string) => {
      const i = inIdx(k);
      const pn = ctx.topPort(`out_${label}_${name}`, 'out', w, { fallback: `out_${comp.type}`, group: name, pins: i < 0 ? [] : [comp.inputs[i].id] })!;
      ctx.assignTo(pn, rhs);
    };
    outPort('in', 'in', 7, dataIn());
    outPort('we', 'we', 1, ctrl('we', ctx.one));
    outPort('clk', 'clk', 1, ctrl('clk', ctx.zero));
    outPort('clr', 'clr', 1, ctrl('clr', ctx.zero));
    ctx.comment(t('hdl.comment', { label, edge: t(comp.state.trigger === 'falling' ? 'hdl.falling' : 'hdl.rising') }));
    ctx.warn(t('hdl.warning', { label }), true);
  },
  chrono: {
    // the data and strobe lines the circuit gives it, read like an LED bar
    rows: (comp, name) =>
      (['in', 'we'] as const).map((k) => {
        const p = comp.inputs.find((q) => io5cPinKey(comp, q) === k);
        const w = p?.width ?? 1;
        const value = w > 1 ? (p?.bits ? [...p.bits] : Array<SignalValue>(w).fill('X')) : p?.value ?? 'Z';
        return { key: `${comp.id}_${k}`, name: `${name} ${k.toUpperCase()}${w > 1 ? `[${w}]` : ''}`, kind: 'output' as const, width: w, value };
      }),
  },
  // A display: no logic (the screen is the outside world's in the HDL)
  analysis: { role: 'output', noDelay: true },
  fpga: { noResource: true },
});

function simulateTty(comp: CircuitComponentInstance, ctx: SimContext): void {
  const at = (k: string) => comp.inputs.findIndex((p) => io5cPinKey(comp, p) === k);
  const cfg = getIo5cConfig(comp);
  const clk = ctx.readBits(at('clk'), 1)[0];
  const prev = comp.state.lastClk;
  comp.state.lastClk = clk;
  if (ctx.readBits(at('clr'), 1)[0] === 1) {
    const st = ttyStateOf(comp.state, cfg);
    if (st.ttyRow !== 0 || st.ttyLast !== '' || st.ttyLines.some((l) => l !== '')) {
      comp.state.ttyLines = st.ttyLines.map(() => '');
      comp.state.ttyRow = 0;
      comp.state.ttyLast = '';
    }
  } else if (ctx.readBits(at('we'), 1)[0] !== 0) {
    const go = comp.state.trigger === 'falling' ? prev === 1 && clk === 0 : prev === 0 && clk === 1;
    if (go) {
      const code = bitsToNumber(ctx.readBits(at('in'), 7)) ?? 63;
      const st = ttyAdd(ttyStateOf(comp.state, cfg), cfg.ttyCols, code);
      comp.state.ttyLines = st.ttyLines;
      comp.state.ttyRow = st.ttyRow;
      comp.state.ttyLast = st.ttyLast;
    }
  }
}
