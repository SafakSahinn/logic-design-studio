// DIP switch: 1-32 on/off switches in one package, each with its own 1-bit output; a
// click on a switch flips it (Aşama 3g part, moved into the registry in Aşama 7e-10a).
import { registerNamespace } from '../../i18n';
import type { SignalValue } from '../../types/logic';
import { partNamespace, registerPart } from '../registry';
import { IO_MAX_SIZE, getIoConfig } from '../shared/ioDisplay';
import { PART_ID } from './id';
import en from './locales/en.json';
import tr from './locales/tr.json';
import { configureDipSwitchPins, defaultDipPins, dipPinPoints, dipSize, reconfigureDipSwitch } from './model';
import { t } from './text';

registerNamespace(partNamespace(PART_ID), { en, tr });

registerPart({
  id: PART_ID,
  category: 'inputs',
  group: 'wiring',
  width: 60,
  height: 180,
  inputs: [],
  outputs: defaultDipPins(),
  create: (comp) => configureDipSwitchPins(comp, {}),
  size: dipSize,
  pinPoints: dipPinPoints,
  // DIP switch facing east: switch i+1 on row i, its output on the right
  draw(comp, { isSelected, strokeWidth, actions }) {
    const n = getIoConfig(comp).size;
    const bits = comp.state.dipBits ?? 0;
    const h = 20 * (n + 1);
    return (
      <g filter="url(#gateShadow)">
        <rect x={0} y={0} width={60} height={h} rx={4} fill="#b91c1c" stroke={isSelected ? '#3b82f6' : '#7f1d1d'} strokeWidth={strokeWidth} />
        <text x={30} y={11} textAnchor="middle" className="text-[7px] font-mono font-bold fill-amber-300 select-none tracking-widest">
          {t('body.on')}
        </text>
        {Array.from({ length: n }, (_, i) => {
          const on = ((bits >>> i) & 1) === 1;
          const cy = 20 * (i + 1);
          return (
            <g key={i} onClick={(e) => actions.dipSwitch(e, comp.id, i)} className="cursor-pointer">
              <rect x={0} y={cy - 10} width={60} height={20} fill="transparent" />
              <text x={8} y={cy + 3} textAnchor="middle" className="text-[7.5px] font-mono font-bold fill-white select-none">
                {i + 1}
              </text>
              <rect x={16} y={cy - 6} width={28} height={12} rx={2} fill="#0f172a" stroke="#450a0a" strokeWidth={1} />
              <rect x={on ? 30 : 18} y={cy - 4} width={12} height={8} rx={1.5} fill={on ? '#f8fafc' : '#94a3b8'} stroke="#475569" strokeWidth={0.8} />
              <circle cx={52} cy={cy} r={2.5} fill={on ? '#22c55e' : '#7f1d1d'} />
            </g>
          );
        })}
      </g>
    );
  },
  attributes: [
    {
      key: 'dipSize',
      kind: 'select',
      options: Array.from({ length: IO_MAX_SIZE }, (_, i) => ({ value: i + 1, label: String(i + 1) })),
      get: (c) => getIoConfig(c).size,
      set: (c, v) => reconfigureDipSwitch(c, Number(v)),
    },
  ],
  // Driven in the source phase, as switches are: bit i of the switch positions on output i
  // The compiled kernel drives it with drive() once after each full start (a click starts a new run from new parts)
  kernel: { source: true, steady: true },
  drive(comp, ctx) {
    const bits = comp.state.dipBits ?? 0;
    comp.outputs.forEach((_p, i) => ctx.setOut(i, (bits >>> i) & 1 ? 1 : 0));
  },
  // A click on a switch flips it: a double-click does not open the rename box
  clickControl: true,
  hdlIo: {
    role: 'input',
    // One input port, bit i = switch i+1; inside an IC (no pins of its own) a constant at the current switch positions
    ports(comp, ctx) {
      if (ctx.inIc) {
        const bits = comp.state.dipBits ?? 0;
        comp.outputs.forEach((p, i) => ctx.driven(p.id) || ctx.constant(p.id, (bits >>> i) & 1, 1));
        return;
      }
      const pn = ctx.name(`in_${comp.label || comp.type}`, 'in_dip');
      ctx.port(pn, 'in', comp.outputs.length, { pins: comp.outputs.map((p) => p.id) });
      comp.outputs.forEach((p, i) => ctx.drive(p.id, comp.outputs.length === 1 ? pn : ctx.bit(pn, i)));
    },
  },
  analysis: { role: 'input', noDelay: true },
  // Not an input variable of the truth table: its outputs are named after the part in the formulas
  boolean: { kind: 'source', source: (comp) => comp.label || comp.type },
  // One bus trace: the switches (bit i = switch i+1)
  chrono: {
    rows(comp, name) {
      const w = getIoConfig(comp).size;
      const bits: SignalValue[] = comp.outputs.map((p) => p.value);
      return [{ key: `${comp.id}_io`, name: `${name} Q${w > 1 ? `[${w}]` : ''}`, kind: 'input', width: w, value: bits.length > 1 ? bits : bits[0] ?? 0 }];
    },
  },
  test: {
    // The test row's bits become the switch positions (bit i = switch i+1)
    drive(comp, bits, signal) {
      if (!bits.every((b) => b === 0 || b === 1)) return t('test.onlyBinary', { signal });
      comp.state.dipBits = bits.reduce<number>((n, b, k) => n + (b as number) * 2 ** k, 0);
      return null;
    },
  },
  fpga: { kinds: ['dipSwitch', 'button', 'pin', 'portIo'] },
});
