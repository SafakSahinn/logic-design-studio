// Binary to BCD converter: splits a 4-13 bit binary number into its decimal digits, one 4-bit BCD output per digit
// (Aşama 5b part, moved into the registry in Aşama 7e-9c; shared with the BCD to 7-segment decoder:
// shared/bcd.ts).
import i18n, { registerNamespace } from '../../i18n';
import { bitsToNumber, numberToBits } from '../../types/logic';
import { partNamespace, registerPart, type HdlBit } from '../registry';
import {
  BIN_TO_BCD_MAX_BITS,
  BIN_TO_BCD_MIN_BITS,
  bfhPinPoints,
  bfhSize,
  binToBcdAdd3Cells,
  binToBcdBits,
  binToBcdValues,
  configureBfhPins,
  defaultBfhPins,
  placeBfhPins,
  reconfigureBinBits,
} from '../shared/bcd';
import { PART_ID } from './id';
import en from './locales/en.json';
import tr from './locales/tr.json';

registerNamespace(partNamespace(PART_ID), { en, tr });

const t = (key: string, params: Record<string, unknown> = {}): string => i18n.t(`${partNamespace(PART_ID)}:${key}`, params);

const BITS_OPTIONS = Array.from({ length: BIN_TO_BCD_MAX_BITS - BIN_TO_BCD_MIN_BITS + 1 }, (_, i) => ({
  value: BIN_TO_BCD_MIN_BITS + i,
  label: String(BIN_TO_BCD_MIN_BITS + i),
}));

registerPart({
  id: PART_ID,
  category: 'combinational',
  group: 'plexers',
  width: 360,
  height: 80,
  ...defaultBfhPins(PART_ID),
  create: (comp) => placeBfhPins(configureBfhPins(comp, {})),
  size: bfhSize,
  pinPoints: bfhPinPoints,
  pure: true,
  simulate: (comp, { setBitsOut, readBits }) => {
    binToBcdValues(readBits(0, binToBcdBits(comp)), comp.outputs.length).forEach((v, i) => setBitsOut(i, numberToBits(v, 4)));
  },
  // The input width; digit outputs that go away leave their wires as open ends (the top-left corner stays)
  attributes: [
    {
      key: 'binBits',
      kind: 'select',
      options: BITS_OPTIONS,
      get: (c) => binToBcdBits(c),
      set: (c, v) => reconfigureBinBits(c, Number(v)),
    },
  ],
  /**
   * Combinational shift-and-add-3 (double dabble), as the reference library's HDL: the input bits are shifted in MSB
   * first; before each shift a digit that can be 5 or more goes through an add-3 cell (0-4 stay, 5-9 get +3). The
   * reference writes this part only in VHDL; here both languages
   */
  hdl: (comp, ctx) => {
    const bits = binToBcdBits(comp);
    if (!ctx.defined(0)) {
      // An input that is not fully defined is -1 in the simulator: ones 1111, upper digits 0 (Java division)
      ctx.comment(t('hdl.undefined'));
      const lit = (v: 0 | 1) => ctx.bit(v ? ctx.one : ctx.zero);
      comp.outputs.forEach((_, k) => ctx.assign(k, ctx.concat(k === 0 ? [lit(1), lit(1), lit(1), lit(1)] : [lit(0), lit(0), lit(0), lit(0)])));
      return;
    }
    const fn = ctx.declareShared('bfh_add3', 'f', (f) => {
      // 0-4 unchanged, 5-9 -> 8-12; 10-15 never occur in the chain and pass unchanged
      const rows = [5, 6, 7, 8, 9].map((v) => [v, v + 3]);
      const nib = (v: number) => v.toString(2).padStart(4, '0');
      return ctx.lang === 'verilog'
        ? [
            `  function [3:0] ${f};`,
            '    input [3:0] v;',
            '    begin',
            '      case (v)',
            ...rows.map(([a, b]) => `        4'd${a}: ${f} = 4'd${b};`),
            `        default: ${f} = v;`,
            '      endcase',
            '    end',
            '  endfunction',
          ]
        : [
            `  function ${f}(v : std_logic_vector(3 downto 0)) return std_logic_vector is`,
            '  begin',
            '    case v is',
            ...rows.map(([a, b]) => `      when "${nib(a)}" => return "${nib(b)}";`),
            '      when others => return v;',
            '    end case;',
            `  end function ${f};`,
          ];
    });
    const input = ctx.inputBits(0, true);
    const digits = comp.outputs.length;
    let shifted = bits;
    const shiftIn = (now: HdlBit[], b: HdlBit): HdlBit[] => [b, ...now.slice(0, -1)];
    let reg: HdlBit[] = Array.from({ length: 4 * digits }, () => ctx.bit(ctx.zero));
    const cells = binToBcdAdd3Cells(bits);
    ctx.comment(t('hdl.cells', { bits, digits, cells: cells.length }));
    cells.forEach((cell, n) => {
      // Shift in the input bits above this cell's bit first
      while (shifted > cell.bit + 1) reg = shiftIn(reg, input[--shifted]);
      const cs = ctx.reserve(`c${n}`, 'c');
      ctx.declareSignal(cs, 4);
      ctx.assignTo(cs, `${fn}(${ctx.concat(reg.slice(4 * cell.digit, 4 * cell.digit + 4))})`);
      for (let b = 0; b < 4; b++) reg[4 * cell.digit + b] = ctx.signalBit(cs, b);
    });
    while (shifted > 0) reg = shiftIn(reg, input[--shifted]);
    comp.outputs.forEach((_, k) => ctx.assign(k, ctx.concat(reg.slice(4 * k, 4 * k + 4))));
  },
  analysis: {
    // Shift-and-add-3 array: one add-3 cell per binToBcdAdd3Cells entry. A cell is two-level NAND logic over the 4
    // bits with 10-15 as don't cares (S3 = A3 + A2A0 + A2A1, S2 = A3A0 + A2A1'A0', S1 = A2'A1 + A1A0 + A3A0',
    // S0 = A3'A2'A0 + A2A1A0' + A3A0'): 4 inverters 8 + S3 14 + S2 14 + S1 18 + S0 22 = 76
    transistors: (c) => 76 * binToBcdAdd3Cells(binToBcdBits(c)).length,
    groupName: (c) => `BINTOBCD (${binToBcdBits(c)} bit)`,
  },
  // A plain box, "Bin" inside the left input, each digit's weight under its output on the top edge and the digit's
  // current value under the weight
  draw: (comp, { cadTheme, isSelected }) => {
    const stroke = cadTheme === 'dark' ? '#94a3b8' : '#1e293b';
    const n = comp.outputs.length;
    const bits = binToBcdBits(comp);
    const digitText = (i: number) => {
      const v = comp.outputs[i]?.bits ? bitsToNumber(comp.outputs[i].bits!) : undefined;
      return v === undefined ? '?' : v > 9 ? v.toString(16).toUpperCase() : String(v);
    };
    return (
      <g>
        <rect x={0} y={0} width={n * 120} height={80} fill={cadTheme === 'dark' ? '#0f172a' : '#ffffff'} stroke={isSelected ? '#3b82f6' : stroke} strokeWidth={isSelected ? 3 : 2.5} />
        <text x={6} y={45} fill={stroke} style={{ fontSize: 13, fontFamily: 'sans-serif' }} className="select-none">
          Bin
        </text>
        {Array.from({ length: n }, (_, k) => {
          const x = (n - 1 - k) * 120 + 60;
          return (
            <g key={k}>
              <text x={x} y={18} textAnchor="middle" fill={stroke} style={{ fontSize: 13, fontFamily: 'sans-serif' }} className="select-none">
                {10 ** k}
              </text>
              <text x={x} y={46} textAnchor="middle" className="select-none fill-indigo-500" style={{ fontSize: 20, fontWeight: 700, fontFamily: 'monospace' }}>
                {digitText(k)}
              </text>
            </g>
          );
        })}
        <text x={n * 120 - 6} y={72} textAnchor="end" fill={stroke} style={{ fontSize: 10, fontFamily: 'monospace' }} className="select-none">
          {`${bits} bit → BCD`}
        </text>
      </g>
    );
  },
});
