// v6 test designs (docs/design/v6-hdl-to-gates.md section 10, "style suite"): the same circuits written in the three
// Verilog styles, behavioural (always blocks), dataflow (assign) and structural (module and gate instances), and some
// in VHDL (through ghdl, skipped when ghdl is not installed). Every style of one circuit must give the same outputs.

export interface Design {
  /** Circuit name; the styles of one circuit share it */
  circuit: string;
  style: 'behavioural' | 'dataflow' | 'structural' | 'mixed' | 'vhdl';
  source: string;
  /** Sequential: the clock input, toggled 0 -> 1 every cycle (the other inputs change while it is 0) */
  clock?: string;
  /** The generator must refuse the design with this GateSynthError code */
  error?: string;
}

export const DESIGNS: Design[] = [
  // ---- 4-bit adder with carry in and out ----
  {
    circuit: 'add4',
    style: 'behavioural',
    source: `
module add4(input [3:0] a, input [3:0] b, input cin, output reg [3:0] s, output reg cout);
  always @* begin
    {cout, s} = a + b + cin;
  end
endmodule`,
  },
  {
    circuit: 'add4',
    style: 'dataflow',
    source: `
module add4(input [3:0] a, input [3:0] b, input cin, output [3:0] s, output cout);
  wire [4:0] c;
  assign c[0] = cin;
  assign s = a ^ b ^ c[3:0];
  assign c[4:1] = (a & b) | (a & c[3:0]) | (b & c[3:0]);
  assign cout = c[4];
endmodule`,
  },
  {
    circuit: 'add4',
    style: 'structural',
    source: `
module fa(input x, input y, input ci, output sum, output co);
  wire t, u, v;
  xor g1(t, x, y);
  xor g2(sum, t, ci);
  and g3(u, x, y);
  and g4(v, t, ci);
  or  g5(co, u, v);
endmodule
module add4(input [3:0] a, input [3:0] b, input cin, output [3:0] s, output cout);
  wire c1, c2, c3;
  fa f0(a[0], b[0], cin, s[0], c1);
  fa f1(a[1], b[1], c1,  s[1], c2);
  fa f2(a[2], b[2], c2,  s[2], c3);
  fa f3(a[3], b[3], c3,  s[3], cout);
endmodule`,
  },

  // ---- 4:1 multiplexer of 3-bit words ----
  {
    circuit: 'mux4',
    style: 'behavioural',
    source: `
module mux4(input [2:0] d0, input [2:0] d1, input [2:0] d2, input [2:0] d3, input [1:0] sel, output reg [2:0] y);
  always @* begin
    case (sel)
      2'd0: y = d0;
      2'd1: y = d1;
      2'd2: y = d2;
      default: y = d3;
    endcase
  end
endmodule`,
  },
  {
    circuit: 'mux4',
    style: 'dataflow',
    source: `
module mux4(input [2:0] d0, input [2:0] d1, input [2:0] d2, input [2:0] d3, input [1:0] sel, output [2:0] y);
  assign y = sel[1] ? (sel[0] ? d3 : d2) : (sel[0] ? d1 : d0);
endmodule`,
  },
  {
    circuit: 'mux4',
    style: 'structural',
    source: `
module mux4bit(input a, input b, input c, input d, input s0, input s1, output y);
  wire n0, n1, ta, tb, tc, td;
  not i0(n0, s0);
  not i1(n1, s1);
  and ga(ta, a, n1, n0);
  and gb(tb, b, n1, s0);
  and gc(tc, c, s1, n0);
  and gd(td, d, s1, s0);
  or  go(y, ta, tb, tc, td);
endmodule
module mux4(input [2:0] d0, input [2:0] d1, input [2:0] d2, input [2:0] d3, input [1:0] sel, output [2:0] y);
  genvar i;
  generate for (i = 0; i < 3; i = i + 1) begin : g
    mux4bit m(d0[i], d1[i], d2[i], d3[i], sel[0], sel[1], y[i]);
  end endgenerate
endmodule`,
  },

  // ---- 4-bit ALU slice: AND, OR, XOR, ADD with zero flag ----
  {
    circuit: 'alu4',
    style: 'behavioural',
    source: `
module alu4(input [3:0] a, input [3:0] b, input [1:0] op, output reg [3:0] y, output zero);
  always @* begin
    case (op)
      2'b00: y = a & b;
      2'b01: y = a | b;
      2'b10: y = a ^ b;
      2'b11: y = a + b;
    endcase
  end
  assign zero = (y == 4'd0);
endmodule`,
  },
  {
    circuit: 'alu4',
    style: 'dataflow',
    source: `
module alu4(input [3:0] a, input [3:0] b, input [1:0] op, output [3:0] y, output zero);
  wire [3:0] sum = a + b;
  assign y = op == 2'b00 ? a & b : op == 2'b01 ? a | b : op == 2'b10 ? a ^ b : sum;
  assign zero = ~|y;
endmodule`,
  },
  {
    circuit: 'alu4',
    style: 'structural',
    source: `
module ha(input x, input y, output s, output c);
  xor (s, x, y);
  and (c, x, y);
endmodule
module fa(input x, input y, input ci, output s, output co);
  wire s1, c1, c2;
  ha h1(x, y, s1, c1);
  ha h2(s1, ci, s, c2);
  or (co, c1, c2);
endmodule
module alu4(input [3:0] a, input [3:0] b, input [1:0] op, output [3:0] y, output zero);
  wire [3:0] andv, orv, xorv, sum;
  wire [4:0] c;
  assign c[0] = 1'b0;
  genvar i;
  generate for (i = 0; i < 4; i = i + 1) begin : g
    and (andv[i], a[i], b[i]);
    or  (orv[i], a[i], b[i]);
    xor (xorv[i], a[i], b[i]);
    fa f(a[i], b[i], c[i], sum[i], c[i+1]);
    wire lo = op[0] ? orv[i] : andv[i];
    wire hi = op[0] ? sum[i] : xorv[i];
    assign y[i] = op[1] ? hi : lo;
  end endgenerate
  nor (zero, y[0], y[1], y[2], y[3]);
endmodule`,
  },

  // ---- constants: fixed bits in the logic and on the outputs (the ONE / ZERO ports) ----
  {
    circuit: 'consts',
    style: 'mixed',
    source: `
module consts(input [3:0] a, input en, output [3:0] y, output [3:0] k, output z);
  assign y = en ? a ^ 4'b1010 : 4'b0110;
  assign k = 4'b1001;
  assign z = 1'b0;
endmodule`,
  },

  // ---- wires only: outputs straight on inputs, one signal on two outputs ----
  {
    circuit: 'pass',
    style: 'dataflow',
    source: `
module pass(input [3:0] a, input c, input d, output [3:0] y, output c1, output c2, output e1, output e2, output [1:0] w);
  assign y = a;
  assign c1 = c;
  assign c2 = c;
  wire e = c & d;
  assign e1 = e;
  assign e2 = e;
  assign w = {c, c};
endmodule`,
  },

  // ---- 3 to 8 decoder with enable ----
  {
    circuit: 'dec3',
    style: 'behavioural',
    source: `
module dec3(input [2:0] a, input en, output reg [7:0] y);
  always @* begin
    y = 8'b0;
    if (en) y[a] = 1'b1;
  end
endmodule`,
  },
  {
    circuit: 'dec3',
    style: 'dataflow',
    source: `
module dec3(input [2:0] a, input en, output [7:0] y);
  assign y = {7'b0, en} << a;
endmodule`,
  },

  // ---- an 8-bit comparator: wider than exhaustive, checked on random vectors ----
  {
    circuit: 'cmp8',
    style: 'dataflow',
    source: `
module cmp8(input [7:0] a, input [7:0] b, output lt, output eq, output gt, output [7:0] mx);
  assign lt = a < b;
  assign eq = a == b;
  assign gt = a > b;
  assign mx = gt ? a : b;
endmodule`,
  },
  // ---- the same circuits in VHDL ----
  {
    circuit: 'add4',
    style: 'vhdl',
    source: `
library ieee;
use ieee.std_logic_1164.all;
use ieee.numeric_std.all;
entity add4 is
  port (a, b : in std_logic_vector(3 downto 0); cin : in std_logic;
        s : out std_logic_vector(3 downto 0); cout : out std_logic);
end entity;
architecture rtl of add4 is
  signal t : unsigned(4 downto 0);
begin
  t <= ('0' & unsigned(a)) + ('0' & unsigned(b)) + ("0000" & cin);
  s <= std_logic_vector(t(3 downto 0));
  cout <= t(4);
end architecture;`,
  },
  {
    circuit: 'mux4',
    style: 'vhdl',
    source: `
library ieee;
use ieee.std_logic_1164.all;
entity mux4 is
  port (d0, d1, d2, d3 : in std_logic_vector(2 downto 0); sel : in std_logic_vector(1 downto 0);
        y : out std_logic_vector(2 downto 0));
end entity;
architecture rtl of mux4 is
begin
  with sel select y <= d0 when "00", d1 when "01", d2 when "10", d3 when others;
end architecture;`,
  },
  {
    circuit: 'alu4',
    style: 'vhdl',
    source: `
library ieee;
use ieee.std_logic_1164.all;
use ieee.numeric_std.all;
entity alu4 is
  port (a, b : in std_logic_vector(3 downto 0); op : in std_logic_vector(1 downto 0);
        y : out std_logic_vector(3 downto 0); zero : out std_logic);
end entity;
architecture rtl of alu4 is
  signal r : std_logic_vector(3 downto 0);
begin
  process (a, b, op)
  begin
    case op is
      when "00" => r <= a and b;
      when "01" => r <= a or b;
      when "10" => r <= a xor b;
      when others => r <= std_logic_vector(unsigned(a) + unsigned(b));
    end case;
  end process;
  y <= r;
  zero <= '1' when r = "0000" else '0';
end architecture;`,
  },
  // ---- sequential (milestone M2) ----
  {
    circuit: 'count8',
    style: 'behavioural',
    clock: 'clk',
    source: `
module count8(input clk, input rst, input en, output reg [7:0] q, output wrap);
  always @(posedge clk) begin
    if (rst) q <= 8'd0;
    else if (en) q <= q + 8'd1;
  end
  assign wrap = en & (q == 8'hff);
endmodule`,
  },
  {
    circuit: 'count8',
    style: 'structural',
    clock: 'clk',
    source: `
module dffe(input clk, input d, output reg q);
  always @(posedge clk) q <= d;
endmodule
module count8(input clk, input rst, input en, output [7:0] q, output wrap);
  wire [7:0] nx = rst ? 8'd0 : en ? q + 8'd1 : q;
  genvar i;
  generate for (i = 0; i < 8; i = i + 1) begin : g
    dffe r(clk, nx[i], q[i]);
  end endgenerate
  assign wrap = en & (&q);
endmodule`,
  },
  {
    circuit: 'count8',
    style: 'vhdl',
    clock: 'clk',
    source: `
library ieee;
use ieee.std_logic_1164.all;
use ieee.numeric_std.all;
entity count8 is
  port (clk, rst, en : in std_logic; q : out std_logic_vector(7 downto 0); wrap : out std_logic);
end entity;
architecture rtl of count8 is
  signal r : unsigned(7 downto 0) := (others => '0');
begin
  process (clk)
  begin
    if rising_edge(clk) then
      if rst = '1' then r <= (others => '0');
      elsif en = '1' then r <= r + 1;
      end if;
    end if;
  end process;
  q <= std_logic_vector(r);
  wrap <= '1' when en = '1' and r = x"ff" else '0';
end architecture;`,
  },
  {
    circuit: 'acount4',
    style: 'behavioural',
    clock: 'clk',
    source: `
module acount4(input clk, input rst, input en, output reg [3:0] q, output busy);
  always @(posedge clk or posedge rst) begin
    if (rst) q <= 4'd0;
    else if (en) q <= q + 4'd1;
  end
  assign busy = ~rst & en;
endmodule`,
  },
  {
    circuit: 'seq1011',
    style: 'behavioural',
    clock: 'clk',
    source: `
module seq1011(input clk, input rst, input x, output found, output [2:0] st);
  localparam S0 = 3'd0, S1 = 3'd1, S10 = 3'd2, S101 = 3'd3, S1011 = 3'd4;
  reg [2:0] s;
  always @(posedge clk or posedge rst) begin
    if (rst) s <= S0;
    else case (s)
      S0:    s <= x ? S1 : S0;
      S1:    s <= x ? S1 : S10;
      S10:   s <= x ? S101 : S0;
      S101:  s <= x ? S1011 : S10;
      S1011: s <= x ? S1 : S10;
      default: s <= S0;
    endcase
  end
  assign found = s == S1011;
  assign st = s;
endmodule`,
  },
  {
    circuit: 'shift4',
    style: 'structural',
    clock: 'clk',
    source: `
module dff(input clk, input d, output reg q);
  always @(posedge clk) q <= d;
endmodule
module shift4(input clk, input din, output [3:0] q, output dout);
  dff a(clk, din, q[0]);
  dff b(clk, q[0], q[1]);
  dff c(clk, q[1], q[2]);
  dff d(clk, q[2], q[3]);
  assign dout = q[3];
endmodule`,
  },
  {
    circuit: 'preset2',
    style: 'behavioural',
    clock: 'clk',
    source: `
module preset2(input clk, input set, input clr, input [1:0] d, output reg [1:0] q);
  always @(posedge clk or posedge set) if (set) q[0] <= 1'b1; else q[0] <= d[0];
  always @(posedge clk or posedge clr) if (clr) q[1] <= 1'b0; else q[1] <= d[1];
endmodule`,
  },

  // ---- designs the rules refuse ----
  {
    circuit: 'gatedclk',
    style: 'behavioural',
    error: 'clockFromLogic',
    source: `
module gatedclk(input clk, input en, input d, output reg q);
  wire g = clk & en;
  always @(posedge g) q <= d;
endmodule`,
  },
  {
    circuit: 'divclk',
    style: 'behavioural',
    error: 'clockFromLogic',
    source: `
module divclk(input clk, input d, output reg q);
  reg c2 = 1'b0;
  always @(posedge clk) c2 <= ~c2;
  always @(posedge c2) q <= d;
endmodule`,
  },
  {
    circuit: 'negclk',
    style: 'behavioural',
    error: 'fallingEdgeClock',
    source: `
module negclk(input clk, input d, output reg q);
  always @(negedge clk) q <= d;
endmodule`,
  },
  {
    circuit: 'lowreset',
    style: 'behavioural',
    error: 'activeLowReset',
    source: `
module lowreset(input clk, input rst_n, input d, output reg q);
  always @(posedge clk or negedge rst_n) if (!rst_n) q <= 1'b0; else q <= d;
endmodule`,
  },
  {
    circuit: 'latch',
    style: 'behavioural',
    error: 'latch',
    source: `
module latch(input en, input d, output reg q);
  always @* if (en) q = d;
endmodule`,
  },
  {
    circuit: 'clkdata',
    style: 'behavioural',
    error: 'clockAsData',
    source: `
module clkdata(input clk, input a, output y, output reg q);
  assign y = clk & a;
  always @(posedge clk) q <= a;
endmodule`,
  },
];