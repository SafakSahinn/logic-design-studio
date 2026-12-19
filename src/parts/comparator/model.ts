// Comparator model: A > B, A = B, A < B from the most significant bit down (signed by default), and
// the ordered compare the min / max shares in HDL; its HDL function and labels.
import type { SignalValue } from '../../types/logic';
import { widthMask } from '../../kernel/types';
import { getArithConfig, getArithMode, isLevel } from '../shared/arith';
import { arithHdlTools, arithModeRow, type ArithFunction, type ArithHdlInfo, type ArithSpec } from '../shared/arithPart';

/**
 * A function body comparing x = p0 and y = p1 in the part's mode, `vEnd` / `hEnd` its Verilog / VHDL ending. Signed:
 * inverting both sign bits turns the signed order into the unsigned one
 */
export function orderFunction(
  { lang, w, mode }: ArithHdlInfo,
  outWidths: number[],
  vEnd: string[],
  hLocals: string[],
  hEnd: string[],
): ArithFunction {
  const { vec } = arithHdlTools(lang, w);
  const sg = mode !== 'unsigned';
  const vFlip = sg ? [`x[${w - 1}] = ~x[${w - 1}];`, `y[${w - 1}] = ~y[${w - 1}];`] : [];
  const hFlip = sg ? [`x(${w - 1}) := not x(${w - 1});`, `y(${w - 1}) := not y(${w - 1});`] : [];
  return {
    params: [w, w],
    outWidths,
    vLocals: [`reg [${w - 1}:0] x, y`],
    vBody: ['x = p0;', 'y = p1;', ...vFlip, ...vEnd],
    hLocals: [`x, y : ${vec(w)}`, ...hLocals],
    hBody: ['x := unsigned(p0);', 'y := unsigned(p1);', ...hFlip, ...hEnd],
  };
}

export const comparatorSpec: ArithSpec = {
  // From the MSB down, the first differing pair decides (signed: the sign bits count the other way round); an E or
  // undefined bit met first gives E or x on all three outputs
  compute: (comp, ins) => {
    const { width: w } = getArithConfig(comp);
    const mode = getArithMode(comp);
    let res: SignalValue[] = [0, 1, 0];
    for (let pos = w - 1; pos >= 0; pos--) {
      let ab = ins[0][pos];
      let bb = ins[1][pos];
      if (pos === w - 1 && ab !== bb && mode !== 'unsigned') [ab, bb] = [bb, ab];
      if (ab === 'E' || bb === 'E') {
        res = ['E', 'E', 'E'];
        break;
      }
      if (!isLevel(ab) || !isLevel(bb)) {
        res = ['X', 'X', 'X'];
        break;
      }
      if (ab !== bb) {
        res = ab === 1 ? [1, 0, 0] : [0, 0, 1];
        break;
      }
    }
    return res.map((v) => [v]);
  },
  // Kernel: fully defined operands compared as numbers (signed: sign-extended from the top bit)
  kernelFast: (comp, k, [aNet, bNet], [gtSlot, eqSlot, ltSlot]) => {
    const w = getArithConfig(comp).width;
    const mask = widthMask(w);
    const sh = 32 - w;
    const signed = getArithMode(comp) !== 'unsigned';
    return () => {
      if (aNet < 0 || bNet < 0 || (k.d[aNet] & mask) !== mask || (k.d[bNet] & mask) !== mask) return false;
      const a = signed ? (k.v[aNet] << sh) >> sh : (k.v[aNet] & mask) >>> 0;
      const b = signed ? (k.v[bNet] << sh) >> sh : (k.v[bNet] & mask) >>> 0;
      k.out(gtSlot, 1, a > b ? 1 : 0, 0, 0);
      k.out(eqSlot, 1, a === b ? 1 : 0, 0, 0);
      k.out(ltSlot, 1, a < b ? 1 : 0, 0, 0);
      return true;
    };
  },
  hdl: (info) =>
    orderFunction(
      info,
      [1, 1, 1],
      ['$R = {x < y, x == y, x > y};'],
      ['r : std_logic_vector(2 downto 0)'],
      ['r := "000";', "if x > y then r(0) := '1'; elsif x = y then r(1) := '1'; else r(2) := '1'; end if;", 'return r;'],
    ),
  decorate: ({ portLabel }) => ({ labels: [portLabel('gt', '>', false), portLabel('eq', '=', false), portLabel('lt', '<', false)] }),
  transistors: (c) => 16 * getArithConfig(c).width,
  rows: [arithModeRow()],
};
