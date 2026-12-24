// Keyboard: typed characters wait in a 1-256 character buffer; OUT is the 7-bit code of
// the first one, AV 1 while it is not empty; a clock edge with RE on takes the first one, CLR empties the buffer. The
// canvas types into it while it is selected (Aşama 5c part, moved into the registry in Aşama 7e-10c).
import { registerNamespace } from '../../i18n';
import { numberToBits, type SignalValue } from '../../types/logic';
import type { CircuitComponentInstance } from '../../types/circuit';
import { partNamespace, registerPart, type PartAttrEdit, type SimContext } from '../registry';
import { compileSimulate } from '../shared/simKernel';
import { KEYBOARD_BUFFER_MAX, configureIo5cPins, defaultIo5c, getIo5cConfig, io5cPinKey, io5cPinPoints, io5cSize, io5cTriggerRow, type Io5cConfig } from '../shared/io5c';
import { PART_ID } from './id';
import en from './locales/en.json';
import tr from './locales/tr.json';
import { keyboardRebase, keyboardText, keyboardView } from './model';
import { t } from './text';
import { edgeByKey } from '../shared/edgeRoles';

registerNamespace(partNamespace(PART_ID), { en, tr });

const def = defaultIo5c(PART_ID);

/** A new buffer length: the contents follow (configureIo5cPins); the pins stay as they are */
function reconfigure(c: Parameters<typeof getIo5cConfig>[0], patch: Partial<Io5cConfig>): PartAttrEdit | null {
  const cur = getIo5cConfig(c);
  if ((Object.keys(patch) as (keyof Io5cConfig)[]).every((k) => cur[k] === patch[k])) return null;
  return { comp: configureIo5cPins(c, patch), stateOnly: true };
}

registerPart({
  id: PART_ID,
  category: 'inputs',
  group: 'wiring',
  width: def.width,
  height: def.height,
  inputs: def.inputs,
  outputs: def.outputs,
  create: (comp) => configureIo5cPins(comp, {}),
  size: io5cSize,
  pinPoints: io5cPinPoints,
  // Typing goes into the selected keyboard: a double-click does not open the rename box
  clickControl: true,
  rebaseInput: keyboardRebase,
  // Body (x2): box, clock triangle, the buffer in a monospaced font with glyphs for
  // backspace / newline / form feed (drawSpecials) and dots where it is cut off; the cursor only while the part is
  // selected (drawn while typing goes to the part), "Keyboard (n)" when empty
  draw(comp, { cadTheme, isSelected }) {
    const io5Stroke = cadTheme === 'dark' ? '#94a3b8' : '#1e293b';
    const { text, cursor, specials } = keyboardText(comp);
    const FS = 22;
    const CW = FS * 0.6;
    // the text starts just after the clock triangle's tip, with a small gap
    const X0 = 22;
    const max = Math.floor((290 - X0 - 8) / CW);
    const { start, end } = keyboardView(text, cursor, max);
    // characters shown and their column: the first one stays when the front is cut, then an ellipsis column
    const cells: { i: number; col: number }[] = [];
    if (start > 0) cells.push({ i: 0, col: 0 });
    const off = start > 0 ? 2 : 0;
    for (let i = start; i < end; i++) cells.push({ i, col: off + i - start });
    const colOf = (i: number) => (i === 0 && start > 0 ? 0 : off + i - start);
    const base = 33;
    const glyph = (code: number, col: number, key: number) => {
      const w0 = X0 + col * CW + 1;
      const w1 = X0 + (col + 1) * CW - 1;
      const asc = 16;
      if (code === 8) {
        const y1 = base - asc / 2;
        return <path key={key} d={`M${w0} ${y1}H${w1}M${w0 + 5} ${y1 - 5}L${w0} ${y1}L${w0 + 5} ${y1 + 5}`} fill="none" stroke={io5Stroke} strokeWidth={1.5} />;
      }
      if (code === 10) {
        const y1 = base - 5;
        return <path key={key} d={`M${w1} ${base - asc}V${y1}H${w0}M${w0 + 5} ${y1 - 5}L${w0} ${y1}L${w0 + 5} ${y1 + 5}`} fill="none" stroke={io5Stroke} strokeWidth={1.5} />;
      }
      if (code === 12) return <rect key={key} x={w0} y={base - asc} width={w1 - w0} height={asc} fill="none" stroke={io5Stroke} strokeWidth={1.5} />;
      return null;
    };
    const dots = (col: number, key: string) => (
      <g key={key} fill={io5Stroke}>
        {[0, 1, 2].map((k) => (
          <circle key={k} cx={X0 + col * CW + 2 + k * 4} cy={base - 2} r={1.5} />
        ))}
      </g>
    );
    const cursorCol = cursor === 0 || text.length === 0 ? 0 : colOf(cursor - 1) + 1;
    const cap = getIo5cConfig(comp).kbdBufLen;
    return (
      <g>
        <rect x={0} y={0} width={290} height={50} fill={cadTheme === 'dark' ? '#0f172a' : '#ffffff'} stroke={isSelected ? '#3b82f6' : io5Stroke} strokeWidth={isSelected ? 3 : 2.5} />
        <path d="M0 22L16 30L0 38" fill="none" stroke={io5Stroke} strokeWidth={2} />
        {text.length === 0 ? (
          !isSelected && (
            <text x={145} y={32} textAnchor="middle" fill={io5Stroke} style={{ fontSize: 15, fontFamily: 'sans-serif' }} className="select-none">
              {t('body.empty', { size: cap })}
            </text>
          )
        ) : (
          <g>
            {cells.map(({ i, col }) => (
              <text key={i} x={X0 + col * CW} y={base} fill={cadTheme === 'dark' ? '#e2e8f0' : '#0f172a'} style={{ fontSize: FS, fontFamily: 'monospace' }} className="select-none">
                {text[i] === ' ' ? ' ' : text[i]}
              </text>
            ))}
            {specials.filter((sp) => sp.at === 0 || (sp.at >= start && sp.at < end)).map((sp) => glyph(sp.code, colOf(sp.at), sp.at))}
            {start > 0 && dots(1, 'front')}
            {end < text.length && dots(off + end - start, 'end')}
          </g>
        )}
        {isSelected && <line x1={X0 + cursorCol * CW} y1={base - 17} x2={X0 + cursorCol * CW} y2={base + 3} stroke="#3b82f6" strokeWidth={2} className="animate-pulse" />}
        <title>{t('body.title', { used: comp.state.kbdBuf?.length ?? 0, size: cap })}</title>
      </g>
    );
  },
  attributes: [
    {
      key: 'kbdBufLen',
      kind: 'select',
      options: Array.from({ length: KEYBOARD_BUFFER_MAX }, (_, i) => ({ value: i + 1, label: String(i + 1) })),
      get: (c) => getIo5cConfig(c).kbdBufLen,
      set: (c, v) => reconfigure(c, { kbdBufLen: Number(v) }),
    },
    io5cTriggerRow,
  ],
  // OUT after 9 time units, AV after 11
  delay: (comp, i) => (comp.outputs[i] && io5cPinKey(comp, comp.outputs[i]) === 'avl' ? 11 : 9),
  edge: edgeByKey({ clr: 'async', clk: 'clock', en: 'level' }),
  // Keyboard.propagate: the clock level is always recorded; CLR = 1 empties the buffer, otherwise an edge (RE not 0)
  // takes the first character; OUT = its low 7 bits, AV = 1 unless it is NUL (or the buffer is empty)
  simulate: simulateKeyboard,
  kernel: { compile: compileSimulate(simulateKeyboard, true) },
  // The keyboard has no HDL (its buffer lives in the simulator). At the top level it is the outside
  // world's: OUT and AV come in through input ports, RE / CK / CLR go out through output ports (a UART / PS/2 receiver
  // is attached there). Inside an IC (no pins of its own) nobody types into it: its buffer counts as empty.
  hdl(comp, ctx) {
    const label = comp.label || comp.type;
    const inIdx = (k: string) => comp.inputs.findIndex((p) => io5cPinKey(comp, p) === k);
    const outIdx = (k: string) => comp.outputs.findIndex((p) => io5cPinKey(comp, p) === k);
    // An open control input reads what the simulator does with it: RE open = enabled (only 0 stops it), CLR open = not
    // active, an open clock never makes an edge
    const ctrl = (k: string, open: string) => {
      const i = inIdx(k);
      return i < 0 ? open : ctx.input(i, false, open);
    };
    if (ctx.inIc) {
      const avI = outIdx('avl');
      const oI = outIdx('out');
      if (avI >= 0) ctx.assign(avI, ctx.zero);
      if (oI >= 0) ctx.assign(oI, ctx.concat(Array.from({ length: 7 }, () => ctx.bit(ctx.zero))));
      ctx.comment(t('hdl.icComment', { label }));
      if ((comp.state.kbdBuf ?? '') !== '') ctx.warn(t('hdl.icWarning', { label, n: (comp.state.kbdBuf ?? '').length }), true);
      return;
    }
    const inPort = (k: string, w: number) => {
      const i = outIdx(k);
      if (i < 0) return;
      const pn = ctx.topPort(`in_${label}_${k}`, 'in', w, { fallback: `in_${comp.type}`, group: k, pins: [comp.outputs[i].id] })!;
      ctx.assign(i, pn);
    };
    const outPort = (k: string, name: string, w: number, rhs: string) => {
      const i = inIdx(k);
      const pn = ctx.topPort(`out_${label}_${name}`, 'out', w, { fallback: `out_${comp.type}`, group: name, pins: i < 0 ? [] : [comp.inputs[i].id] })!;
      ctx.assignTo(pn, rhs);
    };
    inPort('out', 7);
    inPort('avl', 1);
    outPort('en', 're', 1, ctrl('en', ctx.one));
    outPort('clk', 'clk', 1, ctrl('clk', ctx.zero));
    outPort('clr', 'clr', 1, ctrl('clr', ctx.zero));
    ctx.comment(t('hdl.comment', { label, edge: t(comp.state.trigger === 'falling' ? 'hdl.falling' : 'hdl.rising') }));
    ctx.warn(t('hdl.warning', { label }), true);
  },
  chrono: {
    // the data and strobe lines the circuit takes from it, read like a DIP switch
    rows: (comp, name) =>
      (['out', 'avl'] as const).map((k) => {
        const p = comp.outputs.find((q) => io5cPinKey(comp, q) === k);
        const w = p?.width ?? 1;
        const value = w > 1 ? (p?.bits ? [...p.bits] : Array<SignalValue>(w).fill('X')) : p?.value ?? 'Z';
        return { key: `${comp.id}_${k}`, name: `${name} ${k === 'out' ? 'OUT' : 'AV'}${w > 1 ? `[${w}]` : ''}`, kind: 'input' as const, width: w, value };
      }),
  },
  // The keyboard and Telnet are the outside world's in the HDL too: an input with no transistors for its buffer
  analysis: { role: 'input', noDelay: true },
  // Outputs from its buffer: no formula, never an observable output
  boolean: { hidden: true },
  test: {
    unsupportedInput: () => t('test.unsupported'),
  },
  fpga: { noResource: true },
});

function simulateKeyboard(comp: CircuitComponentInstance, ctx: SimContext): void {
  const level = (k: string): SignalValue => {
    const i = comp.inputs.findIndex((p) => io5cPinKey(comp, p) === k);
    return ctx.readBits(i, 1)[0];
  };
  const clk = level('clk');
  const prev = comp.state.lastClk;
  comp.state.lastClk = clk;
  let buf = comp.state.kbdBuf ?? '';
  if (level('clr') === 1) {
    if (buf !== '' || comp.state.kbdCursor) {
      comp.state.kbdBuf = '';
      comp.state.kbdCursor = 0;
    }
    buf = '';
  } else if (level('en') !== 0 && buf !== '') {
    const go = comp.state.trigger === 'falling' ? prev === 1 && clk === 0 : prev === 0 && clk === 1;
    if (go) {
      buf = buf.slice(1);
      comp.state.kbdBuf = buf;
      if ((comp.state.kbdCursor ?? 0) > 0) comp.state.kbdCursor = (comp.state.kbdCursor ?? 0) - 1;
    }
  }
  const c = buf === '' ? 0 : buf.charCodeAt(0);
  comp.outputs.forEach((p, i) => {
    if (io5cPinKey(comp, p) === 'avl') ctx.setOut(i, c !== 0 ? 1 : 0);
    else ctx.setBitsOut(i, numberToBits(c & 0x7f, 7));
  });
}
