// Telnet: passes bytes between the circuit and a Telnet client. Bytes from the client wait
// in a buffer (AV = 1 while it holds any); with RD = 1, OUT shows the first byte and a rising clock edge takes it, with
// WR = 1 a clock edge sends the IN byte. Aşama 5c part, moved into the registry in Aşama 7e-10d. The network
// (WebSocket / TCP) and the terminal window stay in the canvas and use the helpers of model.ts.
import { registerNamespace } from '../../i18n';
import type { CircuitComponentInstance } from '../../types/circuit';
import { bitsToNumber, numberToBits, type SignalValue } from '../../types/logic';
import { partNamespace, registerPart, type PartAttrEdit, type SimContext } from '../registry';
import { compileSimulate } from '../shared/simKernel';
import { configureIo5cPins, defaultIo5c, getIo5cConfig, io5cPinKey, io5cPinPoints, io5cSize, type Io5cConfig } from '../shared/io5c';
import { PART_ID } from './id';
import en from './locales/en.json';
import tr from './locales/tr.json';
import { TELNET_TX_KEEP } from './model';
import { t } from './text';
import { edgeByKey } from '../shared/edgeRoles';

registerNamespace(partNamespace(PART_ID), { en, tr });

const def = defaultIo5c(PART_ID);

/** One evaluation (the comment on simulate below) */
function simulateTelnet(comp: CircuitComponentInstance, ctx: SimContext): void {
  const tcfg = getIo5cConfig(comp);
  const joinKey = `${comp.id}|${tcfg.telnetPort}`;
  const peers = ctx.components.filter(
    (c) => c !== comp && c.type === 'telnet' && c.state.telnetJoin === `${c.id}|${tcfg.telnetPort}` && getIo5cConfig(c).telnetPort === tcfg.telnetPort
  );
  const share = () => {
    for (const p of peers) {
      p.state.telnetRx = comp.state.telnetRx;
      p.state.telnetSrvBuf = comp.state.telnetSrvBuf;
      p.state.lastClk = comp.state.lastClk;
      p.state.telnetTx = comp.state.telnetTx;
      p.state.telnetTxCount = comp.state.telnetTxCount;
      p.state.telnetSrv = comp.state.telnetSrv;
    }
  };
  const at = (k: string) => comp.inputs.findIndex((p) => io5cPinKey(comp, p) === k);
  const inPin = comp.inputs[at('in')];
  const inBits = ctx.readBits(at('in'), 8);
  const open = !inPin || !ctx.isConnected(inPin.id);
  const clk = ctx.readBits(at('clk'), 1)[0];
  const wr = ctx.readBits(at('wr'), 1)[0];
  const rd = ctx.readBits(at('rd'), 1)[0];
  const sig = `${open ? 'N' : inBits.join('')}|${clk}|${wr}|${rd}`;
  const joined = comp.state.telnetJoin === joinKey;
  if (sig === comp.state.telnetSig && !comp.state.telnetDirty && joined) return;
  comp.state.telnetSig = sig;
  comp.state.telnetDirty = undefined;
  if (!joined) {
    comp.state.telnetJoin = joinKey;
    comp.state.telnetSrvBuf = tcfg.telnetBufLen;
    if (peers.length > 0) {
      const s = peers[0].state;
      comp.state.telnetRx = undefined;
      comp.state.lastClk = s.lastClk;
      comp.state.telnetTx = s.telnetTx;
      comp.state.telnetTxCount = s.telnetTxCount;
      comp.state.telnetSrv = s.telnetSrv;
    } else {
      comp.state.telnetSrv = `${joinKey}|${comp.state.telnetTxCount ?? 0}`;
    }
  }
  // Telnet.getData: a part whose buffer length differs from the server's gives the server a new, empty buffer (so
  // parts with different lengths on one port keep emptying it)
  if (comp.state.telnetSrvBuf !== tcfg.telnetBufLen) {
    comp.state.telnetSrvBuf = tcfg.telnetBufLen;
    comp.state.telnetRx = undefined;
  }
  const prev = comp.state.lastClk;
  comp.state.lastClk = clk;
  const rx = comp.state.telnetRx ?? '';
  comp.outputs.forEach((p, i) => {
    if (io5cPinKey(comp, p) === 'av') ctx.setOut(i, rx !== '' ? 1 : 0);
    else ctx.setBitsOut(i, rd === 1 ? numberToBits(rx === '' ? 0xff : rx.charCodeAt(0), 8) : new Array<SignalValue>(8).fill('X'));
  });
  if (prev === 0 && clk === 1) {
    if (wr === 1) {
      const v = open ? 0 : (bitsToNumber(inBits) ?? 0xff);
      const tx = (comp.state.telnetTx ?? '') + String.fromCharCode(v);
      comp.state.telnetTx = tx.length > TELNET_TX_KEEP ? tx.slice(tx.length - TELNET_TX_KEEP) : tx;
      comp.state.telnetTxCount = (comp.state.telnetTxCount ?? 0) + 1;
    }
    if (rd === 1 && rx !== '') comp.state.telnetRx = rx.slice(1);
  }
  share();
}

/** Its settings change no pins, only the contents (configureIo5cPins) */
function reconfigure(c: CircuitComponentInstance, patch: Partial<Io5cConfig>): PartAttrEdit | null {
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
  // Body (x2): box, "Telnet" and the port number, pin names inside
  draw(comp, { cadTheme, isSelected, components }) {
    const io5Stroke = cadTheme === 'dark' ? '#94a3b8' : '#1e293b';
    const cfg = getIo5cConfig(comp);
    const waiting = comp.state.telnetRx?.length ?? 0;
    // parts on the same port share one server (buffer, clock level, sent bytes)
    const samePort = components.filter((c) => c.type === 'telnet' && c.id !== comp.id && getIo5cConfig(c).telnetPort === cfg.telnetPort);
    const shareNote =
      samePort.length === 0
        ? ''
        : t('body.shared', { count: samePort.length }) + (samePort.some((c) => getIo5cConfig(c).telnetBufLen !== cfg.telnetBufLen) ? t('body.sharedMixed') : '');
    const pinText = (x: number, y: number, text: string, anchor: 'start' | 'end') => (
      <text x={x} y={y + 5} textAnchor={anchor} fill={io5Stroke} style={{ fontSize: 13, fontFamily: 'sans-serif' }} className="select-none">
        {text}
      </text>
    );
    return (
      <g>
        <rect x={0} y={0} width={80} height={120} fill={cadTheme === 'dark' ? '#0f172a' : '#ffffff'} stroke={isSelected ? '#3b82f6' : io5Stroke} strokeWidth={isSelected ? 3 : 2.5} />
        <text x={40} y={24} textAnchor="middle" fill={io5Stroke} style={{ fontSize: 16, fontWeight: 700, fontFamily: 'sans-serif' }} className="select-none">
          Telnet
        </text>
        <text x={40} y={42} textAnchor="middle" fill={io5Stroke} style={{ fontSize: 13, fontFamily: 'monospace' }} className="select-none">
          {cfg.telnetPort}
        </text>
        {pinText(6, 60, 'in', 'start')}
        <path d="M0 72L16 80L0 88" fill="none" stroke={io5Stroke} strokeWidth={2} />
        {pinText(6, 100, 'wr', 'start')}
        {pinText(74, 60, 'out', 'end')}
        {pinText(74, 80, 'av', 'end')}
        {pinText(74, 100, 'rd', 'end')}
        <title>{t('body.title', { port: cfg.telnetPort, waiting }) + (cfg.telnetMode ? t('body.mode') : '') + shareNote}</title>
      </g>
    );
  },
  // Telnet always acts on the rising edge, so no trigger is offered
  attributes: [
    {
      key: 'telnetPort',
      kind: 'int',
      get: (c) => getIo5cConfig(c).telnetPort,
      set: (c, v) => reconfigure(c, { telnetPort: Number(v) }),
    },
    {
      key: 'telnetBufLen',
      kind: 'int',
      get: (c) => getIo5cConfig(c).telnetBufLen,
      set: (c, v) => reconfigure(c, { telnetBufLen: Number(v) }),
    },
    {
      key: 'telnetMode',
      kind: 'buttons',
      options: (['off', 'on'] as const).map((value) => ({ value, labelKey: `attributes.telnetMode.options.${value}` })),
      get: (c) => (getIo5cConfig(c).telnetMode ? 'on' : 'off'),
      set: (c, v) => reconfigure(c, { telnetMode: v === 'on' }),
    },
  ],
  // It runs only when an input changes, a byte arrives or a setting changes, and sets the
  // outputs from the buffer BEFORE the clock edge acts, so after an edge they stay as they were until the next such
  // event (here: the input signature or telnetDirty). It reads its trigger from StdAttr.TRIGGER, which its attribute
  // set does not have (it has EDGE_TRIGGER), so it always acts on the rising edge.
  // OUT is x while RD is not 1 (a pin shows it unknown, while a
  // splitter would read bits 1-7 as errors). Sent: the input byte; 0 for an input wired to nothing (NIL), 255 for an
  // undefined one (toLongValue() = -1).
  // Parts on the same port share one TelnetServer (ServerHolder): its receive buffer, buffer length, previous clock
  // level and sent bytes. Here every part on the port in this circuit keeps an identical copy, written back to all of
  // them below. A part joins its port's server the first time it runs there (telnetJoin): joining a server other
  // parts already use empties its buffer and sets its length (getServer's deleteAll + setBufferSize); a part alone on
  // its port keeps its own copy (a fresh server). Not followed: keeping a server after its last
  // part left, with that part's last clock level, so a part coming to the port later can take the port change itself
  // as a clock edge; here a port change forgets the level. Only the parts of one circuit share (a global holder is
  // app-wide; parts inside an IC have no network).
  // Writes the state of the parts sharing its port (ctx.components)
  volatile: true,
  edge: edgeByKey({ in: 'level', clk: 'clock', wr: 'level', rd: 'level' }),
  simulate: simulateTelnet,
  // On the compiled kernel through the same simulate, in every wave as on the engine; it reads the other parts, so the
  // kernel gives up its warm starts. Bytes from the client come as a new part object (telnetReceive), which recompiles
  // the circuit
  kernel: { compile: compileSimulate(simulateTelnet, true) },
  // Telnet has no HDL (its contents live in the simulator). At the top level it is the outside world's:
  // what the part outputs comes in through input ports, what it reads goes out through output ports (a network
  // interface is attached there). Inside an IC (no pins of its own) it is constant, as the simulator sees it there.
  hdl(comp, ctx) {
    const label = comp.label || comp.type;
    const inIdx = (k: string) => comp.inputs.findIndex((p) => io5cPinKey(comp, p) === k);
    const outIdx = (k: string) => comp.outputs.findIndex((p) => io5cPinKey(comp, p) === k);
    const lit = (v: number, w: number) => ctx.concat(numberToBits(v, w).map((b) => ctx.bit(b === 1 ? ctx.one : ctx.zero)));
    // An open control input reads what the simulator does with it: WR, RD open = not active, an open clock never
    // makes an edge
    const ctrl = (k: string, open: string) => {
      const i = inIdx(k);
      return i < 0 ? open : ctx.input(i, false, open);
    };
    if (ctx.inIc) {
      const avI = outIdx('av');
      const oI = outIdx('out');
      // Telnet inside an IC has no network: its buffer stays empty, so AV = 0 and OUT = 255 while RD = 1 (x otherwise)
      if (avI >= 0) ctx.assign(avI, ctx.zero);
      if (oI >= 0) ctx.assign(oI, ctx.mux(ctrl('rd', ctx.zero), lit(255, 8), lit(0, 8)));
      ctx.comment(t('hdl.icComment', { label }));
      if ((comp.state.telnetRx ?? '') !== '') ctx.warn(t('hdl.icWarning', { label }), true);
      return;
    }
    // Data input: Telnet sends 0 for an input wired to nothing and 255 for an undefined one (both exact, no note)
    const dataIn = (w: number): string => {
      const i = inIdx('in');
      if (i < 0 || !ctx.defined(i)) {
        const v = i < 0 || !ctx.attached(i) ? 0 : 255;
        ctx.comment(t(v ? 'hdl.inUndefined' : 'hdl.inOpen', { label }));
        return lit(v, w);
      }
      return ctx.concat(ctx.inputBits(i, true));
    };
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
    inPort('out', 8);
    inPort('av', 1);
    outPort('in', 'in', 8, dataIn(8));
    outPort('wr', 'wr', 1, ctrl('wr', ctx.zero));
    outPort('rd', 'rd', 1, ctrl('rd', ctx.zero));
    outPort('clk', 'clk', 1, ctrl('clk', ctx.zero));
    ctx.comment(t('hdl.comment', { label }));
    ctx.warn(t('hdl.warning', { label }), true);
  },
  chrono: {
    // the data and strobe lines the circuit exchanges with it: its outputs read like a DIP switch, its inputs like an
    // LED bar (OUT is 8 x while RD is not 1: shown as the x box, not as 0)
    rows: (comp, name) =>
      ([['out', 'OUT', 'input'], ['av', 'AV', 'input'], ['in', 'IN', 'output'], ['wr', 'WR', 'output'], ['rd', 'RD', 'output']] as const).map(([k, port, kind]) => {
        const p = [...comp.inputs, ...comp.outputs].find((q) => io5cPinKey(comp, q) === k);
        const w = p?.width ?? 1;
        const value = w > 1 ? (p?.bits ? [...p.bits] : Array<SignalValue>(w).fill('X')) : p?.value ?? 'Z';
        return { key: `${comp.id}_${k}`, name: `${name} ${port}${w > 1 ? `[${w}]` : ''}`, kind, width: w, value };
      }),
  },
  // The outside world's in the HDL too: an input with no transistors for its buffer
  analysis: { role: 'input', noDelay: true },
  // Outputs from its buffer: no formula, never an observable output
  boolean: { hidden: true },
  test: {
    unsupportedInput: () => t('test.unsupported'),
  },
  fpga: { noResource: true },
});
