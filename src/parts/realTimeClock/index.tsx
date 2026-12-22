// Real-time clock: the computer's clock as a 64-bit value, milliseconds or seconds
// since 1970; the low 32 bits on T[31:0], the high 32 bits on T[63:32] (our widest wire is 32 bits) (Aşama 5a part,
// 64 bits in Aşama 7c-1, moved into the registry in Aşama 7e-10b).
import { registerNamespace } from '../../i18n';
import type { CircuitComponentInstance } from '../../types/circuit';
import { bitsToNumber, numberToBits } from '../../types/logic';
import { partNamespace, registerPart, type PartTestBit, type SimContext } from '../registry';
import { compileSimulate } from '../shared/simKernel';
import { configureIo5Pins, defaultIo5Config, defaultIo5Pins, getIo5Config, io5Geometry, io5PinPoints, io5Size, reconfigureIo5, type Io5Config } from '../shared/io5';
import { PART_ID } from './id';
import en from './locales/en.json';
import tr from './locales/tr.json';
import { rtcNextWake, rtcWordsAt } from './model';
import { t } from './text';

registerNamespace(partNamespace(PART_ID), { en, tr });

const pins = defaultIo5Pins(PART_ID);
const geo = io5Geometry(PART_ID, defaultIo5Config());

// one 64-bit value as two 32-bit outputs (a clock of an older file may still have only the low one); the time is read
// once per simulation run
function simulateRtc(comp: CircuitComponentInstance, ctx: SimContext): void {
  const [lo, hi] = rtcWordsAt(ctx.now, getIo5Config(comp).rtcType);
  ctx.setBitsOut(0, numberToBits(lo, 32));
  if (comp.outputs.length > 1) ctx.setBitsOut(1, numberToBits(hi, 32));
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
  // Body: white box, clock face, "Time" (drawn at x2)
  draw(comp, { cadTheme, isSelected }) {
    const io5Stroke = cadTheme === 'dark' ? '#94a3b8' : '#1e293b';
    const cfg = getIo5Config(comp);
    const narrow = cfg.rtcSize === 'narrow';
    const eh = narrow ? 20 : 40;
    const off = narrow ? 7 : 15;
    const d = eh - 4 - off;
    const cx = Math.floor((eh - d) / 2) + d / 2;
    const cy = off + 1 + d / 2;
    const word = (i: number) => (comp.outputs[i]?.bits ? bitsToNumber(comp.outputs[i].bits!) : undefined);
    const lo = word(0);
    const v = lo === undefined ? undefined : (word(1) ?? 0) * 2 ** 32 + lo;
    return (
      <g>
        <rect x={0} y={0} width={2 * eh} height={2 * eh} fill="#ffffff" stroke={isSelected ? '#3b82f6' : io5Stroke} strokeWidth={isSelected ? 3 : 2.5} />
        <circle cx={2 * cx} cy={2 * cy} r={d} fill="none" stroke="#404040" strokeWidth={3} />
        <line x1={2 * cx} y1={2 * cy} x2={2 * (cx - Math.trunc(d * 0.24))} y2={2 * (cy - Math.trunc(d * 0.24))} stroke="#404040" strokeWidth={2} />
        <line x1={2 * cx} y1={2 * cy} x2={2 * (cx + Math.trunc(d * 0.18))} y2={2 * (cy - Math.trunc(d * 0.18))} stroke="#404040" strokeWidth={2} />
        <text x={4} y={2 * (off - 1)} fill="#000000" style={{ fontSize: narrow ? 12 : 26, fontWeight: 700, fontFamily: 'sans-serif' }} className="select-none">
          Time
        </text>
        <title>{t(cfg.rtcType === 's' ? 'body.seconds' : 'body.milliseconds', { value: v ?? '?' })}</title>
      </g>
    );
  },
  attributes: [
    {
      key: 'rtcType',
      kind: 'buttons',
      options: [
        { value: 'ms', labelKey: 'attributes.rtcType.options.ms' },
        { value: 's', labelKey: 'attributes.rtcType.options.s' },
      ],
      get: (c) => getIo5Config(c).rtcType,
      set: (c, v) => reconfigureIo5(c, { rtcType: v as Io5Config['rtcType'] }),
    },
    {
      key: 'rtcSize',
      kind: 'buttons',
      options: [
        { value: 'medium', labelKey: 'attributes.rtcSize.options.medium' },
        { value: 'narrow', labelKey: 'attributes.rtcSize.options.narrow' },
      ],
      get: (c) => getIo5Config(c).rtcSize,
      set: (c, v) => reconfigureIo5(c, { rtcSize: v as Io5Config['rtcSize'] }),
    },
  ],
  simulate: simulateRtc,
  // On the compiled kernel through the same simulate: it reads the run's time from the kernel, so every warm start
  // evaluates it again (as the engine does)
  kernel: { compile: compileSimulate(simulateRtc) },
  // The canvas runs the circuit again when the time shown changes (inside ICs too)
  wakeAt: (comp, _top, now) => rtcNextWake(now, getIo5Config(comp).rtcType),
  hdlIo: {
    role: 'input',
    // The 64-bit time from outside, one port (an FPGA has no wall clock). The
    // T[31:0] / T[63:32] outputs read its halves through a signal each (a wide pin's bits index a plain name). Inside
    // an IC (no pins of its own) a constant at the time read now
    ports(comp, ctx) {
      const outs = comp.outputs.slice(0, 2);
      if (ctx.inIc) {
        const words = rtcWordsAt(ctx.now, getIo5Config(comp).rtcType);
        outs.forEach((p, i) => ctx.driven(p.id) || ctx.constant(p.id, words[i], 32));
        return;
      }
      const label = comp.label || comp.type;
      const pn = ctx.name(`in_${label}`, 'in_rtc');
      ctx.port(pn, 'in', 32 * Math.max(1, outs.length), { pins: outs.map((p) => p.id) });
      if (outs.length === 1) ctx.drive(outs[0].id, pn);
      else
        outs.forEach((p, i) => {
          const s = ctx.name(`${pn}_${i ? 'hi' : 'lo'}`, 'rtc_word');
          ctx.declare(s, 32);
          ctx.assign(s, ctx.lang === 'verilog' ? `${pn}[${32 * i + 31}:${32 * i}]` : `${pn}(${32 * i + 31} downto ${32 * i})`);
          ctx.drive(p.id, s);
        });
    },
  },
  analysis: { role: 'input', noDelay: true },
  // Wide outputs from outside: no formula, never an observable output
  boolean: { hidden: true },
  test: {
    unsupportedInput: () => t('test.unsupported'),
    // HDL testbench: the port is the outputs side by side (T[31:0], then T[63:32]) as the canvas shows them
    held: (comp) =>
      comp.outputs.slice(0, 2).flatMap((q) => Array.from({ length: q.width ?? 1 }, (_, k): PartTestBit => (q.bits?.[k] === 1 ? 1 : 0))),
  },
  fpga: { noResource: true },
});
