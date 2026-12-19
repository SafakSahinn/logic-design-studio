// Hex to 7-segment decoder: inputs A-D (A = bit 0) give the segments a-g of a common-cathode display, 0-9 and A b C d
// E F for 10-15 (Aşama 0 part, moved into the registry in Aşama 7e-9c). It has no counterpart in the reference
// library; the decoder that takes only 0-9 is the BCD to 7-segment decoder (src/parts/bcdToSevenSegment).
import { registerNamespace } from '../../i18n';
import type { CircuitComponentInstance } from '../../types/circuit';
import { partNamespace, registerPart, type SimContext } from '../registry';
import { compileSimulate } from '../shared/simKernel';
import { PART_ID } from './id';
import en from './locales/en.json';
import tr from './locales/tr.json';
import { HEX_7SEG_CODES, SEGMENT_NAMES, hexSegments } from './model';

registerNamespace(partNamespace(PART_ID), { en, tr });

const simulateHex = (_comp: CircuitComponentInstance, { raw, setOut }: SimContext) => hexSegments(raw).forEach((v, i) => setOut(i, v));

registerPart({
  id: PART_ID,
  category: 'combinational',
  group: 'plexers',
  width: 96,
  height: 104,
  inputs: [
    { id: 'inA', name: 'A', type: 'input', relX: 0, relY: 20 },
    { id: 'inB', name: 'B', type: 'input', relX: 0, relY: 40 },
    { id: 'inC', name: 'C', type: 'input', relX: 0, relY: 60 },
    { id: 'inD', name: 'D', type: 'input', relX: 0, relY: 80 },
  ],
  outputs: [
    { id: 'outA', name: 'a', type: 'output', relX: 96, relY: 20 },
    { id: 'outB', name: 'b', type: 'output', relX: 96, relY: 30 },
    { id: 'outC', name: 'c', type: 'output', relX: 96, relY: 40 },
    { id: 'outD', name: 'd', type: 'output', relX: 96, relY: 50 },
    { id: 'outE', name: 'e', type: 'output', relX: 96, relY: 60 },
    { id: 'outF', name: 'f', type: 'output', relX: 96, relY: 70 },
    { id: 'outG', name: 'g', type: 'output', relX: 96, relY: 80 },
  ],
  pure: true,
  simulate: simulateHex,
  kernel: { compile: compileSimulate(simulateHex) },
  // Constant lookup table as a sum of minterms over the 4 inputs (bit 0 = A) for each segment
  hdl: (_comp, ctx) => {
    const addr = [ctx.input(0), ctx.input(1), ctx.input(2), ctx.input(3)];
    for (let bit = 0; bit < 7; bit++) {
      if (!ctx.output(bit)) continue;
      const terms: string[] = [];
      for (let k = 0; k < 16; k++) {
        if ((HEX_7SEG_CODES[k] >> bit) & 1) terms.push(ctx.and(addr.map((a, i) => ((k >> i) & 1 ? a : ctx.not(a)))));
      }
      ctx.assign(bit, terms.length === 0 ? ctx.zero : terms.length === 16 ? ctx.one : ctx.or(terms));
    }
  },
  // CMOS estimate of a 4 -> 7 decoder
  analysis: { transistors: () => 110 },
  // A DIP chip with the inputs on the left, the segment names on the right (lit ones green) and the value shown
  draw: (comp, { strokeColor, strokeWidth }) => {
    const num = comp.inputs.slice(0, 4).reduce((acc, p, i) => acc | ((p?.value === 1 ? 1 : 0) << i), 0);
    return (
      <g filter="url(#gateShadow)">
        {[0, 1, 2, 3, 4, 5].map((i) => (
          <g key={i}>
            <rect x={14 + i * 14} y={-4} width={5} height={6} rx={1} fill="url(#icPin)" stroke="#64748b" strokeWidth={0.5} />
            <rect x={14 + i * 14} y={102} width={5} height={6} rx={1} fill="url(#icPin)" stroke="#64748b" strokeWidth={0.5} />
          </g>
        ))}
        <rect x={0} y={2} width={96} height={100} rx={6} fill="url(#icBody)" stroke={strokeColor} strokeWidth={strokeWidth} />
        <path d="M 0,44 A 6,6 0 0,0 0,56 Z" fill="#020617" stroke="#334155" strokeWidth={1} />
        <circle cx={10} cy={10} r={2} fill="#020617" stroke="#1e293b" strokeWidth={0.8} />

        <text x={12} y={21} className="text-[8.5px] font-mono font-bold fill-slate-300 select-none">A</text>
        <text x={12} y={41} className="text-[8.5px] font-mono font-bold fill-slate-300 select-none">B</text>
        <text x={12} y={61} className="text-[8.5px] font-mono font-bold fill-slate-300 select-none">C</text>
        <text x={12} y={81} className="text-[8.5px] font-mono font-bold fill-slate-300 select-none">D</text>

        {SEGMENT_NAMES.map((seg, idx) => {
          const segVal = comp.outputs[idx]?.value === 1;
          return (
            <text
              key={seg}
              x={84}
              y={19 + idx * 12}
              textAnchor="end"
              className={`text-[8.5px] font-mono font-extrabold select-none ${
                segVal ? 'fill-emerald-400' : 'fill-slate-500'
              }`}
            >
              {seg}
            </text>
          );
        })}

        <text x={48} y={48} textAnchor="middle" className="text-[9.5px] font-mono font-extrabold fill-indigo-300 select-none">
          HEX→7SEG
        </text>
        <text x={48} y={60} textAnchor="middle" className="text-[7.5px] font-mono font-bold fill-amber-300 select-none">
          HEX={(num % 16).toString(16).toUpperCase()}
        </text>
      </g>
    );
  },
});
