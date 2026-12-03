// Square root model: the integer square root of (upper:X) and its remainder (evolution's Square Root); its HDL
// function, symbol and labels.
import { allX, badOf, bigToBits, bitsToBig, definedBits, fillBits, getArithConfig } from '../shared/arith';
import { arithHdlTools, type ArithSpec } from '../shared/arithPart';

/** Integer square root of n >= 0 */
export const isqrtBig = (n: bigint): bigint => {
  if (n < 2n) return n;
  let x = BigInt(Math.floor(Math.sqrt(Number(n))));
  while (x * x > n) x--;
  while ((x + 1n) * (x + 1n) <= n) x++;
  return x;
};

export const squareRootSpec: ArithSpec = {
  // An open or all-x upper half counts as 0; an undefined bit makes both outputs all E (an E bit somewhere) or all x
  compute: (comp, ins) => {
    const { width: w } = getArithConfig(comp);
    const a = ins[0];
    const up = allX(ins[1]) ? fillBits(w, 0) : ins[1];
    if (definedBits(a) && definedBits(up)) {
      const num = (bitsToBig(up) << BigInt(w)) | bitsToBig(a);
      const root = isqrtBig(num);
      return [bigToBits(root, w), bigToBits(num - root * root, w)];
    }
    const bad = badOf(a, up);
    return [fillBits(w, bad), fillBits(w, bad)];
  },
  // Bit by bit from the top: keep each root bit whose square still fits; remainder = (upper:A) - root^2
  hdl: ({ lang, w }) => {
    const { vec } = arithHdlTools(lang, w);
    const W2 = 2 * w;
    return {
      params: [w, w],
      outWidths: [w, w],
      vLocals: [`reg [${W2 - 1}:0] n, r, t`, 'integer i'],
      vBody: [
        'n = {p1, p0};',
        'r = 0;',
        `for (i = ${w - 1}; i >= 0; i = i - 1) begin`,
        '  t = r | (1 << i);',
        '  if (t * t <= n) r = t;',
        'end',
        't = n - r * r;',
        `$R = {t[${w - 1}:0], r[${w - 1}:0]};`,
      ],
      hLocals: [`n, r, t : ${vec(W2)}`],
      hBody: [
        'n := unsigned(p1 & p0);',
        "r := (others => '0');",
        `for i in ${w - 1} downto 0 loop`,
        '  t := r;',
        "  t(i) := '1';",
        `  if resize(t * t, ${W2}) <= n then r := t; end if;`,
        'end loop;',
        `t := n - resize(r * r, ${W2});`,
        `return std_logic_vector(t(${w - 1} downto 0)) & std_logic_vector(r(${w - 1} downto 0));`,
      ],
    };
  },
  decorate: ({ sx, sy, strokeColor, portLabel }) => ({
    symbol: (
      <polyline
        points={`${sx - 5},${sy} ${sx - 2},${sy + 5} ${sx + 1},${sy - 5} ${sx + 5},${sy - 5}`}
        fill="none"
        stroke={strokeColor}
        strokeWidth={2}
        strokeLinejoin="round"
        strokeLinecap="round"
      />
    ),
    labels: [portLabel('upper', 'upper', true), portLabel('rem', 'rem', true)],
  }),
  transistors: (c) => 23 * getArithConfig(c).width * getArithConfig(c).width,
};
