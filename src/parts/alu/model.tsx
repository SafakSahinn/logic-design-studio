// ALU model: 8 operations picked by a 3-bit select, with zero / sign / carry / overflow flags (no Logisim
// counterpart); its HDL function, the "ALU" text and the port labels.
import { bitsToNumber, type SignalValue } from '../../types/logic';
import { ALU_OP_BITS, bitsToSignedBig, definedBits, fillBits, getArithConfig, isLevel, logisimDiff, logisimSum, sigNot } from '../shared/arith';
import type { ArithSpec } from '../shared/arithPart';

// Bit by bit like the gates: 0 AND x = 0, 1 OR x = 1, anything else undefined is E
const sigAnd = (a: SignalValue, b: SignalValue): SignalValue => (a === 0 || b === 0 ? 0 : a === 1 && b === 1 ? 1 : 'E');
const sigOr = (a: SignalValue, b: SignalValue): SignalValue => (a === 1 || b === 1 ? 1 : a === 0 && b === 0 ? 0 : 'E');
const sigXor = (a: SignalValue, b: SignalValue): SignalValue => (isLevel(a) && isLevel(b) ? ((a ^ b) as 0 | 1) : 'E');

export const aluSpec: ArithSpec = {
  // An E bit in the operation select makes every output E, an x / open bit x. ADD / SUB follow the adder /
  // subtractor (an open or x carry in is 0, C = carry / borrow), the logic operations go bit by bit like the gates,
  // SLT is a signed A < B (any undefined operand bit leaves its bit 0 undefined), PASS-B copies B. Z and N always
  // describe Y; C and V are 0 outside ADD / SUB
  compute: (comp, ins) => {
    const { width: w } = getArithConfig(comp);
    const [a, b, opBits, cinBits] = ins;
    const op = bitsToNumber(opBits);
    if (op === undefined) {
      const bad: SignalValue = opBits.includes('E') ? 'E' : 'X';
      return [fillBits(w, bad), [bad], [bad], [bad], [bad]];
    }
    const lvl = (v: SignalValue): SignalValue => (v === 'Z' ? 'X' : v);
    let y: SignalValue[];
    let c: SignalValue = 0;
    let v: SignalValue = 0;
    // Signed overflow from the sign bits: ADD when A and B agree and Y differs, SUB when A and B differ and Y
    // differs from A
    const overflow = (sub: boolean): SignalValue => {
      const sa = a[w - 1];
      const sb = b[w - 1];
      const sy = y[w - 1];
      if ([sa, sb, sy].includes('E')) return 'E';
      if (!isLevel(sa) || !isLevel(sb) || !isLevel(sy)) return 'X';
      return (sub ? sa !== sb : sa === sb) && sy !== sa ? 1 : 0;
    };
    switch (op) {
      case 0: {
        const r = logisimSum(a, b, cinBits[0]);
        y = r.sum;
        c = r.carry;
        v = overflow(false);
        break;
      }
      case 1: {
        const r = logisimDiff(a, b, cinBits[0]);
        y = r.diff;
        c = r.borrow;
        v = overflow(true);
        break;
      }
      case 2:
        y = a.map((ai, i) => sigAnd(ai, b[i]));
        break;
      case 3:
        y = a.map((ai, i) => sigOr(ai, b[i]));
        break;
      case 4:
        y = a.map((ai, i) => sigXor(ai, b[i]));
        break;
      case 5:
        y = a.map((ai, i) => sigNot(sigOr(ai, b[i])));
        break;
      case 6: {
        y = fillBits(w, 0);
        if (definedBits(a) && definedBits(b)) y[0] = bitsToSignedBig(a) < bitsToSignedBig(b) ? 1 : 0;
        else y[0] = a.includes('E') || b.includes('E') ? 'E' : 'X';
        break;
      }
      default:
        y = b.map(lvl);
        break;
    }
    y = y.map(lvl);
    const z: SignalValue = y.includes(1) ? 0 : y.every((bit) => bit === 0) ? 1 : y.includes('E') ? 'E' : 'X';
    return [y, [z], [y[w - 1]], [lvl(c)], [lvl(v)]];
  },
  // p0 = A, p1 = B, p2 = op, p3 = carry in; packed {V, C, N, Z, Y}. ADD / SUB over w+1 bits (the top bit is the
  // carry, or the borrow of A - B - Cin), V from the sign bits; C and V are 0 for the other operations
  hdl: ({ w }) => {
    const t = w - 1;
    const vec = (n: number) => `unsigned(${n - 1} downto 0)`;
    const r = (p: string) => `resize(unsigned(${p}), ${w + 1})`;
    const vOvf = (eq: string) => `v = (p0[${t}] ${eq} p1[${t}]) && (y[${t}] != p0[${t}]);`;
    const hOvf = (eq: string) => `if p0(${t}) ${eq} p1(${t}) and y(${t}) /= p0(${t}) then v := '1'; end if;`;
    return {
      params: [w, w, ALU_OP_BITS, 1],
      outWidths: [w, 1, 1, 1, 1],
      vLocals: [`reg [${w}:0] s`, `reg [${t}:0] y`, 'reg c, v'],
      vBody: [
        'c = 0;',
        'v = 0;',
        'case (p2)',
        `  3'd0: begin s = p0 + p1 + p3; y = s[${t}:0]; c = s[${w}]; ${vOvf('==')} end`,
        `  3'd1: begin s = p0 - p1 - p3; y = s[${t}:0]; c = s[${w}]; ${vOvf('!=')} end`,
        "  3'd2: y = p0 & p1;",
        "  3'd3: y = p0 | p1;",
        "  3'd4: y = p0 ^ p1;",
        "  3'd5: y = ~(p0 | p1);",
        "  3'd6: y = ($signed(p0) < $signed(p1)) ? 1 : 0;",
        '  default: y = p1;',
        'endcase',
        `$R = {v, c, y[${t}], y == 0, y};`,
      ],
      hLocals: [`s : ${vec(w + 1)}`, `y : ${vec(w)}`, 'c, v, z : std_logic'],
      hBody: [
        "c := '0';",
        "v := '0';",
        'case p2 is',
        `  when "000" => s := ${r('p0')} + ${r('p1')} + ${r('p3')}; y := s(${t} downto 0); c := s(${w}); ${hOvf('=')}`,
        `  when "001" => s := ${r('p0')} - ${r('p1')} - ${r('p3')}; y := s(${t} downto 0); c := s(${w}); ${hOvf('/=')}`,
        '  when "010" => y := unsigned(p0 and p1);',
        '  when "011" => y := unsigned(p0 or p1);',
        '  when "100" => y := unsigned(p0 xor p1);',
        '  when "101" => y := unsigned(p0 nor p1);',
        `  when "110" => y := (others => '0'); if signed(p0) < signed(p1) then y(0) := '1'; end if;`,
        '  when others => y := unsigned(p1);',
        'end case;',
        "if y = 0 then z := '1'; else z := '0'; end if;",
        `return v & c & y(${t}) & z & std_logic_vector(y);`,
      ],
    };
  },
  // "ALU" in the middle, the select / carry in and flag pins labelled
  decorate: ({ W, H, upright, portLabel, gateTextClass }) => ({
    free: true,
    symbol: (
      <text x={W / 2} y={H / 2} transform={upright(W / 2, H / 2)} textAnchor="middle" dominantBaseline="central" fontSize={10} fontWeight="bold" fontFamily="monospace" className={`${gateTextClass} select-none`}>
        ALU
      </text>
    ),
    labels: [
      portLabel('op', 'op', true),
      portLabel('cin', 'c in', true),
      portLabel('z', 'Z', false),
      portLabel('n', 'N', false),
      portLabel('c', 'C', false),
      portLabel('v', 'V', false),
    ],
  }),
  // One ripple adder shared by ADD / SUB with an XOR inverting B (28w + 8w), AND 6w, XOR 8w, NOR 4w with OR as NOR +
  // inverter (2w), an 8:1 MUX per bit (7 x 14), the w-input NOR for Z (2w); V, SLT, the C select and the op decoder
  // about 40
  transistors: (c) => 156 * getArithConfig(c).width + 40,
};
