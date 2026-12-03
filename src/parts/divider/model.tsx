// Divider model: (upper:A) / B, its quotient and remainder truncated toward zero, unsigned or signed (evolution's
// mode); its HDL function, symbol and labels.
import i18n from '../../i18n';
import { allX, badOf, bigToBits, bitsToBig, bitsToSignedBig, definedBits, fillBits, getArithConfig, getArithMode } from '../shared/arith';
import { arithHdlTools, arithModeRow, type ArithSpec } from '../shared/arithPart';
import { partNamespace } from '../registry';
import { PART_ID } from './id';

export const dividerSpec: ArithSpec = {
  // An open or all-x upper half counts as 0, a divisor of 0 counts as 1; any undefined operand bit makes both outputs
  // all E (an E bit somewhere) or all x
  compute: (comp, ins) => {
    const { width: w } = getArithConfig(comp);
    const [a, b] = ins;
    const hasUpper = !allX(ins[2]);
    const up = hasUpper ? ins[2] : fillBits(w, 0);
    if (definedBits(a) && definedBits(b) && definedBits(up)) {
      const W = BigInt(w);
      let q: bigint;
      let r: bigint;
      if (getArithMode(comp) === 'unsigned') {
        const den = bitsToBig(b) || 1n;
        const num = hasUpper ? (bitsToBig(up) << W) | bitsToBig(a) : bitsToBig(a);
        q = num / den;
        r = num % den;
      } else {
        const bb = bitsToSignedBig(b);
        const den = bb === 0n ? 1n : bb;
        const num = hasUpper ? (bitsToSignedBig(up) << W) | bitsToBig(a) : bitsToSignedBig(a);
        q = num / den;
        r = num % den;
      }
      return [bigToBits(q, w), bigToBits(r, w)];
    }
    const bad = badOf(a, b, up);
    return [fillBits(w, bad), fillBits(w, bad)];
  },
  // (upper:A) / B and its remainder, a divisor of 0 counts as 1. Signed: divide the magnitudes, the quotient negative
  // when the signs differ, the remainder takes the dividend's sign (both truncate toward zero like the simulator); an
  // open upper half sign-extends A
  hdl: ({ lang, w, mode, hasUpper }) => {
    const { sx, ext, vec } = arithHdlTools(lang, w);
    const W2 = 2 * w;
    const sg = mode !== 'unsigned';
    const v = lang === 'verilog';
    const num = v ? (sg && !hasUpper ? sx('p0', w, W2) : '{p2, p0}') : sg && !hasUpper ? sx('p0', w, W2) : 'unsigned(p2 & p0)';
    const den = ext(sg, 'p1', W2);
    const vSign = sg ? ['sn = n[' + (W2 - 1) + '];', `sd = d[${W2 - 1}];`, 'if (sn) n = -n;', 'if (sd) d = -d;'] : [];
    const vFix = sg ? ['if (sn ^ sd) q = -q;', 'if (sn) r = -r;'] : [];
    const hSign = sg
      ? [`sn := n(${W2 - 1});`, `sd := d(${W2 - 1});`, "if sn = '1' then n := 0 - n; end if;", "if sd = '1' then d := 0 - d; end if;"]
      : [];
    const hFix = sg ? ["if (sn xor sd) = '1' then q := 0 - q; end if;", "if sn = '1' then r := 0 - r; end if;"] : [];
    return {
      params: [w, w, w],
      outWidths: [w, w],
      vLocals: [`reg [${W2 - 1}:0] n, d, q, r`, ...(sg ? ['reg sn, sd'] : [])],
      vBody: [`n = ${num};`, `d = ${den};`, 'if (d == 0) d = 1;', ...vSign, 'q = n / d;', 'r = n % d;', ...vFix, `$R = {r[${w - 1}:0], q[${w - 1}:0]};`],
      hLocals: [`n, d, q, r : ${vec(W2)}`, ...(sg ? ['sn, sd : std_logic'] : [])],
      hBody: [
        `n := ${num};`,
        `d := ${den};`,
        `if d = 0 then d := to_unsigned(1, ${W2}); end if;`,
        ...hSign,
        'q := n / d;',
        'r := n rem d;',
        ...hFix,
        `return std_logic_vector(r(${w - 1} downto 0)) & std_logic_vector(q(${w - 1} downto 0));`,
      ],
    };
  },
  hdlComment: () => i18n.t(`${partNamespace(PART_ID)}:hdl.divideByZero`),
  decorate: ({ sx, sy, strokeColor, ln, portLabel }) => ({
    symbol: [ln(-5, 0, 5, 0, 'h'), <circle key="d1" cx={sx} cy={sy - 5} r={2} fill={strokeColor} />, <circle key="d2" cx={sx} cy={sy + 5} r={2} fill={strokeColor} />],
    labels: [portLabel('upper', 'upper', true), portLabel('rem', 'rem', true)],
  }),
  // Restoring array divider: w^2 subtract + select cells; signed: conditional negation of 2 inputs + 2 outputs
  transistors: (c) => {
    const { width: w } = getArithConfig(c);
    return 46 * w * w + (getArithMode(c) !== 'unsigned' ? 80 * w : 0);
  },
  rows: [arithModeRow()],
  groupKey: (c) => (getArithMode(c) !== 'unsigned' ? 'analysis.groupSigned' : 'analysis.group'),
};
