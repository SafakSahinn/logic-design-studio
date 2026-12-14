// BCD to 7-segment decoder: a 4-bit BCD input (0-9) gives the a-g segment signals (active high); 10-15 or an undefined
// input makes every segment x (Aşama 5b part, moved into the registry in Aşama 7e-9c; shared with the binary to BCD
// converter: shared/bcd.ts).
import i18n, { registerNamespace } from '../../i18n';
import { bitsToNumber } from '../../types/logic';
import { partNamespace, registerPart } from '../registry';
import { BCD_7SEG_CODES, BCD_SEGMENTS, bcdSegmentValues, bfhPinPoints, bfhSize, configureBfhPins, defaultBfhPins, placeBfhPins } from '../shared/bcd';
import { PART_ID } from './id';
import en from './locales/en.json';
import tr from './locales/tr.json';

registerNamespace(partNamespace(PART_ID), { en, tr });

const t = (key: string, params: Record<string, unknown> = {}): string => i18n.t(`${partNamespace(PART_ID)}:${key}`, params);

registerPart({
  id: PART_ID,
  category: 'combinational',
  group: 'plexers',
  width: 100,
  height: 200,
  ...defaultBfhPins(PART_ID),
  create: (comp) => placeBfhPins(configureBfhPins(comp, {})),
  size: bfhSize,
  pinPoints: bfhPinPoints,
  pure: true,
  simulate: (_comp, { readBits, setOut }) => bcdSegmentValues(readBits(0, 4)).forEach((v, i) => setOut(i, v)),
  // A case table of the 0-9 patterns (bit 0 = segment a), as the reference library's HDL
  hdl: (comp, ctx) => {
    ctx.comment(t('hdl.xNote'));
    if (!ctx.defined(0)) {
      ctx.comment(t('hdl.undefined'));
      comp.outputs.forEach((_, i) => ctx.assign(i, ctx.zero));
      return;
    }
    const fn = ctx.declareShared('bfh_bcd_7seg', 'f', (f) => {
      const nib = (v: number) => v.toString(2).padStart(4, '0');
      const seg = (v: number) => v.toString(2).padStart(7, '0');
      return ctx.lang === 'verilog'
        ? [
            `  function [6:0] ${f};`,
            '    input [3:0] v;',
            '    begin',
            '      case (v)',
            ...BCD_7SEG_CODES.map((code, v) => `        4'd${v}: ${f} = 7'b${seg(code)};`),
            `        default: ${f} = 7'b0000000;`,
            '      endcase',
            '    end',
            '  endfunction',
          ]
        : [
            `  function ${f}(v : std_logic_vector(3 downto 0)) return std_logic_vector is`,
            '  begin',
            '    case v is',
            ...BCD_7SEG_CODES.map((code, v) => `      when "${nib(v)}" => return "${seg(code)}";`),
            '      when others => return "0000000";',
            '    end case;',
            `  end function ${f};`,
          ];
    });
    const segs = ctx.reserve('segs', 'segs');
    ctx.declareSignal(segs, 7);
    ctx.assignTo(segs, `${fn}(${ctx.concat(ctx.inputBits(0, true))})`);
    comp.outputs.forEach((_, i) => ctx.assign(i, ctx.index(segs, i)));
  },
  // CMOS estimate: the same 4 -> 7 decoder scale as the hex decoder
  analysis: { transistors: () => 110 },
  // Outer box, inner box whose top and bottom edges carry the segment pins, "BCD" over the input; lit segment letters
  // green, the decoded digit inside
  draw: (comp, { cadTheme, isSelected }) => {
    const stroke = cadTheme === 'dark' ? '#94a3b8' : '#1e293b';
    const bcd = comp.inputs[0]?.bits ? bitsToNumber(comp.inputs[0].bits!) : undefined;
    const letterAt: Record<string, [number, number]> = { g: [20, 56], f: [40, 56], a: [60, 56], b: [80, 56], e: [20, 152], d: [40, 152], c: [60, 152] };
    return (
      <g>
        <rect x={0} y={0} width={100} height={200} fill={cadTheme === 'dark' ? '#0f172a' : '#ffffff'} stroke={isSelected ? '#3b82f6' : stroke} strokeWidth={isSelected ? 3 : 2.5} />
        <rect x={10} y={40} width={80} height={120} fill="none" stroke={stroke} strokeWidth={2} />
        {comp.outputs.map((p, i) => {
          const key = BCD_SEGMENTS[i];
          const [x, y] = letterAt[key];
          return (
            <text key={key} x={x} y={y} textAnchor="middle" className={`select-none ${p.value === 1 ? 'fill-emerald-500' : 'fill-slate-400'}`} style={{ fontSize: 12, fontWeight: 700, fontFamily: 'monospace' }}>
              {key}
            </text>
          );
        })}
        <text x={50} y={110} textAnchor="middle" className="select-none fill-indigo-500" style={{ fontSize: 30, fontWeight: 700, fontFamily: 'monospace' }}>
          {bcd === undefined ? '?' : bcd > 9 ? 'x' : bcd}
        </text>
        <text x={40} y={190} textAnchor="middle" fill={stroke} style={{ fontSize: 12, fontFamily: 'sans-serif' }} className="select-none">
          BCD
        </text>
        <title>{bcd === undefined ? t('draw.undefined') : bcd > 9 ? t('draw.invalid', { value: bcd }) : t('draw.value', { value: bcd })}</title>
      </g>
    );
  },
});
