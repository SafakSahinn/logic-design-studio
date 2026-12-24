// ASCII keyboard (an older part of this program, kept for older files): the 7-bit ASCII code of the last key
// pressed on D0-D6 and a data-ready strobe on ST, which CLR clears. Keys come from its quick keys or from typing
// while it is selected (moved into the registry in Aşama 7e-10c; not listed in the desktop toolbox).
import { registerNamespace } from '../../i18n';
import type { CircuitComponentInstance } from '../../types/circuit';
import type { SignalValue } from '../../types/logic';
import { partNamespace, registerPart, type SimContext } from '../registry';
import { compileSimulate } from '../shared/simKernel';
import { PART_ID } from './id';
import en from './locales/en.json';
import tr from './locales/tr.json';
import { t } from './text';
import { edgeByKey } from '../shared/edgeRoles';

registerNamespace(partNamespace(PART_ID), { en, tr });

const QUICK_KEYS = ['A', 'B', 'C', '0', '1', '␣', '↵'];

registerPart({
  id: PART_ID,
  category: 'inputs',
  group: 'wiring',
  toolboxHidden: true,
  width: 140,
  height: 96,
  inputs: [{ id: 'inClr', name: 'CLR', type: 'input', relX: 0, relY: 50 }],
  outputs: [
    ...Array.from({ length: 7 }, (_, i) => ({ id: `outD${i}`, name: `D${i}`, type: 'output' as const, relX: 140, relY: 20 + 10 * i })),
    { id: 'outStrobe', name: 'ST', type: 'output', relX: 70, relY: 96 },
  ],
  create: (comp) => ({ ...comp, state: { ...comp.state, asciiChar: 'A', asciiCode: 65, strobe: false } }),
  // The quick keys and typing work the part: a double-click does not open the rename box
  clickControl: true,
  draw(comp, { strokeColor, strokeWidth, actions }) {
    const char = comp.state.asciiChar ?? 'A';
    const code = comp.state.asciiCode ?? 65;
    const strobe = !!comp.state.strobe;
    return (
      <g filter="url(#gateShadow)">
        {/* Terminal enclosure */}
        <rect x={0} y={0} width={140} height={96} rx={8} fill="#1e1b4b" stroke={strokeColor} strokeWidth={strokeWidth} />

        {/* Title */}
        <text x={70} y={11} textAnchor="middle" className="text-[7.5px] font-mono font-bold fill-indigo-200 select-none tracking-wider">
          {t('body.title')}
        </text>

        {/* Main key display box */}
        <rect x={14} y={16} width={38} height={42} rx={6} fill="#0f172a" stroke="#3730a3" strokeWidth={1.5} />
        <text x={33} y={44} textAnchor="middle" className="text-xl font-mono font-black fill-emerald-400 select-none">
          {char}
        </text>

        {/* ASCII code panel */}
        <text x={58} y={26} className="text-[8px] font-mono font-bold fill-amber-300 select-none">
          HEX: 0x{code.toString(16).toUpperCase().padStart(2, '0')}
        </text>
        <text x={58} y={38} className="text-[7.5px] font-mono font-bold fill-indigo-200 select-none">
          DEC: {code}
        </text>
        <text x={58} y={50} className="text-[7px] font-mono font-extrabold fill-cyan-300 select-none">
          BIN: {code.toString(2).padStart(7, '0')}
        </text>

        {/* Strobe status LED */}
        <circle cx={14} cy={48} r={3.5} fill={strobe ? '#22c55e' : '#334155'} stroke={strobe ? '#86efac' : '#1e293b'} strokeWidth={1} filter={strobe ? 'drop-shadow(0 0 3px #22c55e)' : undefined} />

        {/* Quick-type keycaps row */}
        <g transform="translate(10, 64)">
          {QUICK_KEYS.map((k, kIdx) => {
            const kx = kIdx * 17;
            return (
              <g
                key={k}
                transform={`translate(${kx}, 0)`}
                className="cursor-pointer group hover:scale-105 transition-transform"
                onClick={(e) => actions.keyboardChar(e, comp.id, k === '␣' ? ' ' : k === '↵' ? '\n' : k)}
              >
                <rect x={0} y={0} width={15} height={15} rx={3} fill="#312e81" stroke="#4338ca" strokeWidth={1} className="group-hover:fill-indigo-600" />
                <text x={7.5} y={10.5} textAnchor="middle" className="text-[8px] font-mono font-bold fill-slate-100 select-none pointer-events-none">
                  {k}
                </text>
              </g>
            );
          })}
        </g>

        {/* Pin labels */}
        <text x={4} y={51} className="text-[6.5px] font-mono font-bold fill-rose-300 select-none">CLR</text>
        <text x={70} y={93} textAnchor="middle" className="text-[6.5px] font-mono font-bold fill-emerald-300 select-none">ST: {strobe ? '1' : '0'}</text>
        <text x={136} y={16} textAnchor="end" className="text-[6px] font-mono font-bold fill-slate-400 select-none">D0-D6</text>
      </g>
    );
  },
  // The code of the last key and the strobe, before the nets carry values (as switches do)
  drive(comp, ctx) {
    const code = comp.state.asciiCode ?? 65;
    for (let i = 0; i < 7; i++) ctx.setOut(i, code & (1 << i) ? 1 : 0);
    ctx.setOut(7, comp.state.strobe ? 1 : 0);
  },
  // Timed simulation: as the keyboard (code after 9 time units, strobe after 11)
  delay: (_comp, i) => (i === 7 ? 11 : 9),
  edge: edgeByKey({ inClr: 'async' }),
  simulate: simulateAsciiKeyboard,
  // A steady source (a typed key is an edit, which starts the kernel again) whose own simulate clears the strobe
  kernel: { compile: compileSimulate(simulateAsciiKeyboard, true), source: true, steady: true },
  // A key typed sets the strobe again, even when the page's copy has not shown the circuit clearing it yet
  inputKeys: ['strobe'],
  hdlIo: {
    role: 'input',
    // The data and the strobe come from outside: a 7-bit and a 1-bit input port
    ports(comp, ctx) {
      const label = comp.label || comp.type;
      const pd = ctx.name(`kbd_${label}_data`, 'kbd_data');
      const ps = ctx.name(`kbd_${label}_strobe`, 'kbd_strobe');
      ctx.port(pd, 'in', 7, { group: 'data', pins: comp.outputs.slice(0, 7).map((p) => p.id) });
      ctx.port(ps, 'in', 1, { group: 'strobe', pins: comp.outputs.slice(7, 8).map((p) => p.id) });
      comp.outputs.slice(0, 7).forEach((p, i) => ctx.drive(p.id, ctx.bit(pd, i)));
      if (comp.outputs[7]) ctx.drive(comp.outputs[7].id, ps);
    },
  },
  chrono: {
    rows: (comp, name) => [
      { key: `${comp.id}_st`, name: `${name} (ST Strobe)`, kind: 'input', width: 1, value: comp.outputs[7]?.value ?? (0 as SignalValue), color: '#22c55e' },
      { key: `${comp.id}_d0`, name: `${name} (D0 LSB)`, kind: 'input', width: 1, value: comp.outputs[0]?.value ?? (0 as SignalValue) },
    ],
  },
  analysis: { role: 'input', noDelay: true, transistors: () => 140 },
  // Outputs from outside: no formula, never an observable output
  boolean: { hidden: true },
  test: {
    unsupportedInput: () => t('test.unsupported'),
  },
  fpga: { noResource: true },
});

// CLR = 1 clears the strobe
function simulateAsciiKeyboard(comp: CircuitComponentInstance, ctx: SimContext): void {
  if (ctx.raw[0] === 1 && comp.state.strobe) {
    comp.state.strobe = false;
    if (comp.outputs[7]) ctx.setOut(7, 0);
  }
}
