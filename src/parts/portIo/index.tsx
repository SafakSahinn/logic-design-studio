// Port I/O: 1-64 pins, input-only (the pins are clicked floating / 0 / 1), output-only
// (the pins show the circuit's value) or in/out with one enable or one per pin; pins 32-63 take a second 32-bit bus
// (Aşama 5a part, 64 pins in Aşama 7c-1, moved into the registry in Aşama 7e-10b).
import { registerNamespace } from '../../i18n';
import type { SignalValue } from '../../types/logic';
import type { CircuitComponentInstance } from '../../types/circuit';
import { partNamespace, registerPart, type HdlBit, type PartTestBit, type SimContext } from '../registry';
import { compileSimulate } from '../shared/simKernel';
import { PORT_IO_BUS, PORT_IO_MAX, configureIo5Pins, defaultIo5Config, defaultIo5Pins, getIo5Config, io5Geometry, io5PinKey, io5PinPoints, io5Size, reconfigureIo5, type Io5Config } from '../shared/io5';
import { PART_ID } from './id';
import en from './locales/en.json';
import tr from './locales/tr.json';
import { portIoPins, portPokeOf, portPokeState } from './model';
import { t } from './text';
import { EDGE_ALL_LEVEL } from '../shared/edgeRoles';

registerNamespace(partNamespace(PART_ID), { en, tr });

const pins = defaultIo5Pins(PART_ID);
const geo = io5Geometry(PART_ID, defaultIo5Config());
const DIRS: Io5Config['portDir'][] = ['input', 'output', 'inoutSingle', 'inoutMulti'];

// The pins as the port shows them on OUT (pins 32-63 on OUT1). The simulation notes which data / enable inputs are
// wired to nothing, which portIoPins reads as E
function simulatePortIo(comp: CircuitComponentInstance, ctx: SimContext): void {
  const indexOf = (k: string) => comp.inputs.findIndex((p) => io5PinKey(comp, p) === k);
  const isOpen = (k: string) => {
    const p = comp.inputs[indexOf(k)];
    return !!p && !ctx.isConnected(p.id);
  };
  const open = (isOpen('en') ? 1 : 0) | (isOpen('in') ? 2 : 0) | (isOpen('en1') ? 4 : 0) | (isOpen('in1') ? 8 : 0);
  if ((comp.state.portOpen ?? 0) !== open) comp.state = { ...comp.state, portOpen: open || undefined };
  if (comp.outputs.length) {
    const bits = portIoPins(comp, (k, w) => ctx.readBits(indexOf(k), w));
    ctx.setBitsOut(0, bits.slice(0, PORT_IO_BUS));
    if (comp.outputs.length > 1) ctx.setBitsOut(1, bits.slice(PORT_IO_BUS));
  }
}

registerPart({
  id: PART_ID,
  category: 'inputs',
  group: 'wiring',
  width: geo.width,
  height: geo.height,
  inputs: pins.inputs,
  outputs: pins.outputs,
  create: (comp) => configureIo5Pins(comp, {}),
  size: io5Size,
  pinPoints: io5PinPoints,
  // Body: grey body under the bus arrows, 2 rows of pin squares (pin n = 2i + j);
  // a click on a square gives that pin floating -> 0 -> 1 (PortPoker)
  draw(comp, { cadTheme, isSelected, actions }) {
    const io5Stroke = cadTheme === 'dark' ? '#94a3b8' : '#1e293b';
    const cfg = getIo5Config(comp);
    const n = cfg.portSize;
    const W = 2 * (10 + Math.floor((Math.max(n, 8) + 1) / 2) * 10);
    const levels = portIoPins(comp);
    const pinColor = (v: SignalValue) => (v === 1 ? '#00d200' : v === 0 ? '#006400' : v === 'E' ? '#c00000' : '#c0c0c0');
    const dir = cfg.portDir;
    const level = (v: SignalValue) => (v === 'Z' ? t('body.floating') : v === 'E' ? t('body.error') : String(v));
    // one arrow per bus pin where the pin is: enables on the left side, the circuit's value coming in (pointing
    // into the port) and the port's value going out along the top (a second bus over 32 pins)
    const arrows = Object.entries(io5Geometry(PART_ID, cfg).pins).map(([k, { x: px, y: py }]) =>
      k.startsWith('en') ? (
        <line key={k} x1={px} y1={py} x2={px + 12} y2={py} stroke={io5Stroke} strokeWidth={6} />
      ) : k.startsWith('in') ? (
        <g key={k} stroke={io5Stroke} fill="none">
          <line x1={px} y1={0} x2={px} y2={8} strokeWidth={6} />
          <line x1={px} y1={30} x2={px} y2={40} strokeWidth={6} />
          <polyline points={`${px},30 ${px - 8},10 ${px + 8},10 ${px},30`} strokeWidth={3} />
        </g>
      ) : (
        <g key={k} stroke={io5Stroke} fill="none">
          <line x1={px} y1={0} x2={px} y2={10} strokeWidth={6} />
          <line x1={px} y1={32} x2={px} y2={40} strokeWidth={6} />
          <polyline points={`${px},12 ${px - 8},32 ${px + 8},32 ${px},12`} strokeWidth={3} />
        </g>
      )
    );
    return (
      <g>
        <polygon points={`2,40 2,84 10,92 ${W - 12},92 ${W - 4},84 ${W - 4},40`} fill="#404040" stroke={isSelected ? '#3b82f6' : io5Stroke} strokeWidth={isSelected ? 2.5 : 1.5} />
        {arrows}
        {levels.map((v, i) => {
          const x = 14 + Math.floor(i / 2) * 20;
          const y = 50 + (i % 2) * 20;
          const poke = portPokeOf(comp, i);
          return (
            <g key={i} onClick={(e) => actions.portPin(e, comp.id, i)} className="cursor-pointer">
              <rect x={x - 4} y={y - 4} width={20} height={20} fill="transparent" />
              <rect x={x} y={y} width={12} height={12} fill={pinColor(v)} />
              <title>{`${t('body.pin', { pin: i, level: level(v) })}${dir !== 'output' ? t('body.given', { level: level(poke) }) : ''}`}</title>
            </g>
          );
        })}
      </g>
    );
  },
  attributes: [
    {
      key: 'portSize',
      kind: 'select',
      options: Array.from({ length: PORT_IO_MAX }, (_, i) => ({ value: i + 1, label: String(i + 1) })),
      get: (c) => getIo5Config(c).portSize,
      set: (c, v) => reconfigureIo5(c, { portSize: Number(v) }),
    },
    {
      key: 'portDir',
      kind: 'select',
      options: DIRS.map((d) => ({ value: d, labelKey: `attributes.portDir.options.${d}` })),
      get: (c) => getIo5Config(c).portDir,
      set: (c, v) => reconfigureIo5(c, { portDir: v as Io5Config['portDir'] }),
    },
  ],
  edge: EDGE_ALL_LEVEL,
  simulate: simulatePortIo,
  // On the compiled kernel through the same simulate (its state: which inputs are open); a click on a pin square is
  // a new part object, which recompiles the circuit
  kernel: { compile: compileSimulate(simulatePortIo, true) },
  // A click on a pin square sets a level (the canvas's portPin action): a double-click does not open the rename box
  clickControl: true,
  // HDL: input-only = an input port, output-only = an output port, in/out = an FPGA
  // three-state pin the circuit drives while the enable is 1 (the read-back is the pin itself)
  hdl(comp, ctx) {
    const label = comp.label || comp.type;
    const cfg = getIo5Config(comp);
    const n = cfg.portSize;
    // Over 32 pins the port is two buses on our side (pins 0-31: en / in / out, pins 32-63: en1 / in1 / out1);
    // the HDL port is still one n-bit vector
    const idxOf = (k: string) => comp.inputs.findIndex((p) => io5PinKey(comp, p) === k);
    const buses = [
      { lo: 0, w: Math.min(n, PORT_IO_BUS), sfx: '' },
      { lo: PORT_IO_BUS, w: n - PORT_IO_BUS, sfx: '1' },
    ].filter((b) => b.w > 0);
    const enI = idxOf('en');
    const busIns = buses.map((b) => ({ ...b, inI: idxOf(`in${b.sfx}`), enI: cfg.portDir === 'inoutSingle' ? enI : idxOf(`en${b.sfx}`) }));
    const outs = buses.flatMap((b, k) => (comp.outputs[k] ? [{ ...b, k, pin: comp.outputs[k] }] : []));
    // bits lo .. lo + w - 1 of an n-bit vector (the whole vector, or one bit, as needed)
    const slice = (sig: string, lo: number, w: number) =>
      n === 1 ? sig : lo === 0 && w === n ? sig : w === 1 ? ctx.index(sig, lo) : ctx.lang === 'verilog' ? `${sig}[${lo + w - 1}:${lo}]` : `${sig}(${lo + w - 1} downto ${lo})`;
    const zeros = (w: number): HdlBit[] => Array.from({ length: w }, () => ctx.bit(ctx.zero));
    const wideOf = (i: number, w: number): HdlBit[] => (i >= 0 ? ctx.inputBits(i) : zeros(w));
    const bitExpr = (b: HdlBit) => ctx.concat([b]);
    const dataRaw = (): HdlBit[] => busIns.flatMap((b) => wideOf(b.inI, b.w));
    const dataBits = () => dataRaw().map(bitExpr);
    const enBits = (): string[] => {
      if (enI < 0) return [];
      if (cfg.portDir === 'inoutSingle' || n === 1) return Array<string>(n).fill(ctx.input(enI));
      return busIns.flatMap((b) => wideOf(b.enI, b.w)).map(bitExpr);
    };
    // drives output bit i (pin i of the port)
    const assignAt = (i: number, expr: string) => {
      const o = outs.find((b) => i >= b.lo && i < b.lo + b.w);
      if (!o) return;
      if (o.w === 1) ctx.assign(o.k, expr);
      else ctx.assignBit(o.k, i - o.lo, expr);
    };
    const outPins = { pins: outs.map((o) => o.pin.id) };
    const pn =
      cfg.portDir === 'input'
        ? ctx.topPort(`in_${label}`, 'in', n, { fallback: 'in_port', ...outPins })
        : cfg.portDir === 'output'
          ? ctx.topPort(`out_${label}`, 'out', n, { fallback: 'out_port', pins: busIns.filter((b) => b.inI >= 0).map((b) => comp.inputs[b.inI].id) })
          : ctx.topPort(`io_${label}`, 'inout', n, { fallback: 'io_port', ...outPins });
    if (pn !== null) {
      if (cfg.portDir === 'input') {
        outs.forEach((o) => ctx.assign(o.k, slice(pn, o.lo, o.w)));
      } else if (cfg.portDir === 'output') {
        const inI = busIns[0].inI;
        ctx.assignTo(pn, n === 1 ? (inI >= 0 ? ctx.input(inI) : ctx.zero) : ctx.concat(dataRaw()));
      } else {
        for (const b of busIns) {
          const enOpen = b.enI < 0 || !ctx.attached(b.enI);
          const inOpen = b.inI < 0 || !ctx.attached(b.inI);
          const part = slice(pn, b.lo, b.w);
          const where = buses.length > 1 ? t('hdl.pins', { lo: b.lo, hi: b.lo + b.w - 1 }) : '';
          if (enOpen || inOpen) {
            // no drive when the enable or the data is unconnected (the pins stay inputs)
            const what = enOpen ? `EN${b.enI === enI ? '' : b.sfx}` : t('hdl.dataInput');
            ctx.comment(t('hdl.openComment', { label, pins: where, what }));
            // VHDL: an inout port nothing assigns drives its default 'U' (Verilog: an undriven wire is z already,
            // and a constant z would let synthesis fold the read-back to z)
            if (ctx.lang === 'vhdl') ctx.assignTo(part, ctx.highZ(b.w));
            if (!enOpen) ctx.warn(t('hdl.openWarn', { label, pins: where }), true);
          } else if (cfg.portDir === 'inoutSingle' || n === 1) {
            const d = n === 1 ? ctx.input(b.inI) : ctx.named(ctx.concat(ctx.inputBits(b.inI)), b.w, `d${b.sfx}`);
            ctx.assignTo(part, ctx.mux(ctx.input(b.enI), d, ctx.highZ(b.w)));
          } else {
            const d = ctx.inputBits(b.inI).map(bitExpr);
            ctx
              .inputBits(b.enI)
              .map(bitExpr)
              .forEach((e, i) => ctx.assignTo(ctx.index(pn, b.lo + i), ctx.mux(e, d[i], ctx.highZ(1))));
          }
        }
        outs.forEach((o) => ctx.assign(o.k, slice(pn, o.lo, o.w)));
      }
      return;
    }
    // Inside an IC (no pins of its own): the levels set on the pins are constants (floating = z); in/out shows
    // the data while the enable is 1, else the set level, as in the simulator (an output-only port drives nothing)
    if (!outs.length) {
      ctx.comment(t('hdl.icOutputOnly', { label }));
      return;
    }
    const poke = Array.from({ length: n }, (_, i) => {
      const v = portPokeOf(comp, i);
      return v === 'Z' ? ctx.highZ(1) : v === 1 ? ctx.one : ctx.zero;
    });
    if (cfg.portDir === 'input') {
      poke.forEach((v, i) => assignAt(i, v));
      return;
    }
    const d = dataBits();
    const en = enBits();
    poke.forEach((v, i) => assignAt(i, ctx.mux(en[i], d[i], v)));
  },
  hdlIo: {
    // The pins can float (a level not set, an in/out port not driven)
    canFloat: () => true,
  },
  // A port's pins come from outside like a switch: a board input, no transistors
  analysis: { role: 'input', noDelay: true },
  // The pins come from outside: a formula names the port, and its pins are no observable output
  boolean: { hidden: true },
  // The pin row as the port shows it (bit i = pin i)
  chrono: {
    rows(comp, name) {
      const cfg = getIo5Config(comp);
      const w = cfg.portSize;
      const bits = portIoPins(comp);
      return [{ key: `${comp.id}_io`, name: `${name} PIO${w > 1 ? `[${w}]` : ''}`, kind: cfg.portDir === 'output' ? 'output' : 'input', width: w, value: bits.length > 1 ? bits : bits[0] ?? 'Z' }];
    },
  },
  test: {
    // An in/out port's direction follows its EN input: a test cannot drive it
    unsupportedInput: (comp) => (getIo5Config(comp).portDir.startsWith('inout') ? t('test.inout') : undefined),
    // An input-only port: the levels the user sets on its pins (floating = not set)
    drive(comp, bits, signal) {
      if (bits.some((b) => b !== 0 && b !== 1 && b !== 'Z')) return t('test.onlyLevels', { signal });
      Object.assign(comp.state, portPokeState(bits));
      return null;
    },
    // HDL testbench: the levels set on the pins
    held: (comp, width) => Array.from({ length: width }, (_, k) => portPokeOf(comp, k) as PartTestBit),
  },
});
