// Min / max model: the smaller and the larger of A and B, unsigned or signed (evolution's Min/Max); its HDL function
// (the comparator's ordered compare) and labels.
import { orderFunction } from '../comparator/model';
import { bitsToBig, bitsToSignedBig, definedBits, fillBits, getArithConfig, getArithMode } from '../shared/arith';
import { arithModeRow, type ArithSpec } from '../shared/arithPart';

export const minMaxSpec: ArithSpec = {
  // Any undefined operand bit makes both outputs all E
  compute: (comp, ins) => {
    const { width: w } = getArithConfig(comp);
    const [a, b] = ins;
    if (!definedBits(a) || !definedBits(b)) return [fillBits(w, 'E'), fillBits(w, 'E')];
    const unsigned = getArithMode(comp) === 'unsigned';
    const av = unsigned ? bitsToBig(a) : bitsToSignedBig(a);
    const bv = unsigned ? bitsToBig(b) : bitsToSignedBig(b);
    return av <= bv ? [a, b] : [b, a];
  },
  // Min (low part) = A when A <= B
  hdl: (info) =>
    orderFunction(info, [info.w, info.w], ['$R = (x <= y) ? {p1, p0} : {p0, p1};'], [], ['if x <= y then return p1 & p0; else return p0 & p1; end if;']),
  decorate: ({ portLabel }) => ({ labels: [portLabel('min', 'Min', false), portLabel('max', 'Max', false)] }),
  transistors: (c) => 44 * getArithConfig(c).width,
  rows: [arithModeRow()],
};
