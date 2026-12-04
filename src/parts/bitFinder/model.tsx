// Bit finder model: the index of the lowest or highest 1 (or 0) bit and whether there is one (Logisim's BitFinder);
// its HDL function, the find type row and the "find low 1" text.
import type { SignalValue } from '../../types/logic';
import { bigToBits, bitFinderOutBits, fillBits, getArithConfig } from '../shared/arith';
import { arithHdlTools, type ArithSpec } from '../shared/arithPart';
import type { PartAttribute } from '../registry';

type FindType = 'low1' | 'high1' | 'low0' | 'high0';
const FIND_TYPES: FindType[] = ['low1', 'high1', 'low0', 'high0'];

const findTypeRow: PartAttribute = {
  key: 'findType',
  kind: 'select',
  options: FIND_TYPES.map((value) => ({ value, labelKey: `attributes.findType.options.${value}` })),
  get: (c) => c.state.findType ?? 'low1',
  set: (c, v) => ((c.state.findType ?? 'low1') === v ? null : { comp: { ...c, state: { ...c.state, findType: v as FindType } }, stateOnly: true }),
};

export const bitFinderSpec: ArithSpec = {
  // Scans from the low (or high) end past the bits that are not wanted; the first other bit is the wanted one (index,
  // present 1), x or E (both outputs E), or none left (index 0, present 0)
  compute: (comp, ins) => {
    const { width: w } = getArithConfig(comp);
    const x = ins[0];
    const t = comp.state.findType ?? 'low1';
    const want: SignalValue = t === 'low1' || t === 'high1' ? 1 : 0;
    const skip: SignalValue = want === 1 ? 0 : 1;
    const high = t === 'high1' || t === 'high0';
    let i = high ? w - 1 : 0;
    while (i >= 0 && i < w && x[i] === skip) i += high ? -1 : 1;
    const ow = bitFinderOutBits(w);
    if (i < 0 || i >= w) return [fillBits(ow, 0), [0]];
    if (x[i] === want) return [bigToBits(BigInt(i), ow), [1]];
    return [fillBits(ow, 'E'), ['E']];
  },
  // Index of the lowest / highest bit at the wanted value (the last match of the scan wins); none: 0, present 0
  hdl: ({ comp, lang, w }) => {
    const { vec } = arithHdlTools(lang, w);
    const ow = bitFinderOutBits(w);
    const t = comp.state.findType ?? 'low1';
    const want = t === 'low1' || t === 'high1' ? 1 : 0;
    const high = t === 'high1' || t === 'high0';
    return {
      params: [w],
      outWidths: [ow, 1],
      vLocals: [`reg [${ow - 1}:0] k`, 'reg f', 'integer i'],
      vBody: [
        'k = 0;',
        'f = 0;',
        high ? `for (i = 0; i < ${w}; i = i + 1)` : `for (i = ${w - 1}; i >= 0; i = i - 1)`,
        `  if (p0[i] == 1'b${want}) begin k = i; f = 1; end`,
        '$R = {f, k};',
      ],
      hLocals: [`k : ${vec(ow)}`, 'f : std_logic'],
      hBody: [
        "k := (others => '0');",
        "f := '0';",
        `for i in ${high ? `0 to ${w - 1}` : `${w - 1} downto 0`} loop`,
        `  if p0(i) = '${want}' then k := to_unsigned(i, ${ow}); f := '1'; end if;`,
        'end loop;',
        'return f & std_logic_vector(k);',
      ],
    };
  },
  decorate: ({ comp, W, H, upright, gateTextClass }) => {
    const t = comp.state.findType ?? 'low1';
    const lines = ['find', t.startsWith('high') ? 'high' : 'low', t.endsWith('0') ? '0' : '1'];
    return {
      free: true,
      symbol: (
        <g transform={upright(W / 2, H / 2)}>
          {lines.map((s, i) => (
            <text key={i} x={W / 2} y={H / 2 - 12 + i * 12} textAnchor="middle" dominantBaseline="central" fontSize={8} fontFamily="monospace" className={`${gateTextClass} select-none`}>
              {s}
            </text>
          ))}
        </g>
      ),
    };
  },
  // Priority scan, 12 per bit; looking for a 0 inverts every bit first (2 each)
  transistors: (c) => {
    const w = getArithConfig(c).width;
    const t = c.state.findType ?? 'low1';
    return 12 * w + (t === 'low0' || t === 'high0' ? 2 * w : 0);
  },
  rows: [findTypeRow],
  groupKey: () => 'analysis.groupDetail',
  groupParams: (c) => ({ find: c.state.findType ?? 'low1' }),
};
