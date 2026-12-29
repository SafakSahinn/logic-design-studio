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
  /** Memory parts the circuit must hold (milestone M3) */
  memories?: number;
  /** The generator must give this note (a memory built as flip-flops) */
  note?: string;
  /** Too big for one sheet: it must come out as a tree of ICs (milestone M4) */
  tree?: boolean;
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

  // ---- memories (milestone M3) ----
  {
    // a register file: one write port, two asynchronous reads (two dual-port RAMs written alike)
    circuit: 'regfile',
    style: 'behavioural',
    clock: 'clk',
    memories: 2,
    source: `
module regfile(input clk, input we, input [2:0] wa, input [3:0] wd, input [2:0] ra, input [2:0] rb, output [3:0] qa, output [3:0] qb);
  reg [3:0] regs [0:7];
  always @(posedge clk) if (we) regs[wa] <= wd;
  assign qa = regs[ra];
  assign qb = regs[rb];
endmodule`,
  },
  {
    circuit: 'regfile',
    style: 'vhdl',
    clock: 'clk',
    memories: 2,
    source: `
library ieee;
use ieee.std_logic_1164.all;
use ieee.numeric_std.all;
entity regfile is
  port (clk, we : in std_logic; wa : in std_logic_vector(2 downto 0); wd : in std_logic_vector(3 downto 0);
        ra, rb : in std_logic_vector(2 downto 0); qa, qb : out std_logic_vector(3 downto 0));
end entity;
architecture rtl of regfile is
  type mem_t is array (0 to 7) of std_logic_vector(3 downto 0);
  signal regs : mem_t;
begin
  process (clk) begin
    if rising_edge(clk) then
      if we = '1' then regs(to_integer(unsigned(wa))) <= wd; end if;
    end if;
  end process;
  qa <= regs(to_integer(unsigned(ra)));
  qb <= regs(to_integer(unsigned(rb)));
end architecture;`,
  },
  {
    // read and write at one address: a RAM with an asynchronous read; the read word also goes through logic
    circuit: 'ram16',
    style: 'behavioural',
    clock: 'clk',
    memories: 1,
    source: `
module ram16(input clk, input we, input [3:0] a, input [7:0] wd, output [7:0] q, output [7:0] q1);
  reg [7:0] m [0:15];
  always @(posedge clk) if (we) m[a] <= wd;
  assign q = m[a];
  assign q1 = m[a] + 8'd1;
endmodule`,
  },
  {
    // a clocked read (read before write): the register comes out of the memory as flip-flops
    circuit: 'syncram',
    style: 'behavioural',
    clock: 'clk',
    memories: 1,
    source: `
module syncram(input clk, input we, input [3:0] a, input [7:0] wd, output reg [7:0] q);
  reg [7:0] m [0:15];
  always @(posedge clk) begin
    if (we) m[a] <= wd;
    q <= m[a];
  end
endmodule`,
  },
  {
    // a clocked read that sees the word written at the same edge (write first), with a read enable
    circuit: 'wfram',
    style: 'behavioural',
    clock: 'clk',
    memories: 1,
    source: `
module wfram(input clk, input we, input re, input [2:0] wa, input [2:0] ra, input [3:0] wd, output [3:0] q);
  reg [3:0] m [0:7];
  reg [2:0] ra_q;
  always @(posedge clk) begin
    if (we) m[wa] <= wd;
    if (re) ra_q <= ra;
  end
  assign q = m[ra_q];
endmodule`,
  },
  {
    // byte enables: two bytes of a 16-bit word written apart
    circuit: 'byteram',
    style: 'behavioural',
    clock: 'clk',
    memories: 1,
    source: `
module byteram(input clk, input [1:0] we, input [3:0] a, input [15:0] wd, output [15:0] q);
  reg [15:0] m [0:15];
  always @(posedge clk) begin
    if (we[0]) m[a][7:0] <= wd[7:0];
    if (we[1]) m[a][15:8] <= wd[15:8];
  end
  assign q = m[a];
endmodule`,
  },
  {
    // one bit wide, one address bit (the library's shortest address is two: padded with 0)
    circuit: 'tinyram',
    style: 'behavioural',
    clock: 'clk',
    memories: 1,
    source: `
module tinyram(input clk, input we, input a, input d, output q);
  reg m [0:1];
  always @(posedge clk) if (we) m[a] <= d;
  assign q = m[a];
endmodule`,
  },
  {
    // a ROM from initial contents, read asynchronously on two ports (one ROM each)
    circuit: 'rom8',
    style: 'behavioural',
    memories: 2,
    source: `
module rom8(input [2:0] a, input [2:0] b, output [7:0] d, output [7:0] e);
  reg [7:0] m [0:7];
  initial begin
    m[0] = 8'h11; m[1] = 8'h2f; m[2] = 8'h30; m[3] = 8'h4c;
    m[4] = 8'h5a; m[5] = 8'h6e; m[6] = 8'h77; m[7] = 8'h8d;
  end
  assign d = m[a];
  assign e = m[b];
endmodule`,
  },
  {
    // a ROM read on the clock
    circuit: 'syncrom',
    style: 'behavioural',
    clock: 'clk',
    source: `
module syncrom(input clk, input [3:0] a, output reg [7:0] d);
  reg [7:0] m [0:15];
  integer i;
  initial for (i = 0; i < 16; i = i + 1) m[i] = i * 37 + 5;
  always @(posedge clk) d <= m[a];
endmodule`,
  },
  {
    // two write ports: no library part takes it, so it is built as flip-flops with a note
    circuit: 'dualwrite',
    style: 'behavioural',
    clock: 'clk',
    note: 'memoryFlipFlops',
    memories: 0,
    source: `
module dualwrite(input clk, input we0, input we1, input [1:0] a0, input [1:0] a1, input [1:0] d0, input [1:0] d1, input [1:0] ra, output [1:0] q);
  reg [1:0] m [0:3];
  always @(posedge clk) begin
    if (we0) m[a0] <= d0;
    if (we1) m[a1] <= d1;
  end
  assign q = m[ra];
endmodule`,
  },
  {
    circuit: 'negram',
    style: 'behavioural',
    error: 'fallingEdgeClock',
    source: `
module negram(input clk, input we, input [2:0] a, input [3:0] d, output [3:0] q);
  reg [3:0] m [0:7];
  always @(negedge clk) if (we) m[a] <= d;
  assign q = m[a];
endmodule`,
  },
  {
    circuit: 'gatedram',
    style: 'behavioural',
    error: 'clockFromLogic',
    source: `
module gatedram(input clk, input en, input we, input [2:0] a, input [3:0] d, output [3:0] q);
  wire g = clk & en;
  reg [3:0] m [0:7];
  always @(posedge g) if (we) m[a] <= d;
  assign q = m[a];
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
  // ---- milestone M4: designs too big for one sheet, cut into a tree of ICs ----
  {
    circuit: 'alu32',
    style: 'behavioural',
    tree: true,
    source: `
module alu32(input [31:0] a, input [31:0] b, input [2:0] op, output reg [31:0] y, output zero);
  always @* begin
    case (op)
      3'd0: y = a + b;
      3'd1: y = a - b;
      3'd2: y = a & b;
      3'd3: y = a | b;
      3'd4: y = a ^ b;
      3'd5: y = {31'b0, $signed(a) < $signed(b)};
      3'd6: y = a << b[4:0];
      default: y = a >> b[4:0];
    endcase
  end
  assign zero = (y == 32'd0);
endmodule`,
  },
  {
    // an 8-bit accumulator machine: 4 registers, an ALU, a program counter with jumps; the reset is also read as data
    // (a data port), one output is an input bit straight through, another a constant
    circuit: 'cpu8',
    style: 'behavioural',
    clock: 'clk',
    tree: true,
    source: `
module cpu8(input clk, input rst, input [15:0] instr, input [7:0] din,
            output [7:0] pc, output [7:0] acc, output reg [7:0] dout, output zero, output alive, output echo, output one);
  reg [7:0] pc_r, acc_r, r0, r1, r2, r3;
  wire [3:0] op = instr[15:12];
  wire [1:0] rd = instr[11:10];
  wire [1:0] rs = instr[9:8];
  wire [7:0] imm = instr[7:0];
  reg [7:0] a, b, res;
  always @* begin
    case (rd) 2'd0: a = r0; 2'd1: a = r1; 2'd2: a = r2; default: a = r3; endcase
    case (rs) 2'd0: b = r0; 2'd1: b = r1; 2'd2: b = r2; default: b = r3; endcase
    case (op)
      4'd1: res = imm;
      4'd2: res = a + b;
      4'd3: res = a - b;
      4'd4: res = a & b;
      4'd5: res = a | b;
      4'd6: res = a ^ b;
      4'd7: res = a << 1;
      4'd8: res = a >> 1;
      4'd11: res = din;
      4'd13: res = a + imm;
      4'd14: res = a * b;
      default: res = a;
    endcase
  end
  wire writes = (op >= 4'd1 && op <= 4'd8) || op == 4'd11 || op == 4'd13 || op == 4'd14;
  always @(posedge clk or posedge rst) begin
    if (rst) begin
      pc_r <= 8'd0; acc_r <= 8'd0; r0 <= 8'd0; r1 <= 8'd0; r2 <= 8'd0; r3 <= 8'd0; dout <= 8'd0;
    end else begin
      if (op == 4'd9 || (op == 4'd10 && a == 8'd0)) pc_r <= imm;
      else pc_r <= pc_r + 8'd1;
      if (writes) begin
        case (rd) 2'd0: r0 <= res; 2'd1: r1 <= res; 2'd2: r2 <= res; default: r3 <= res; endcase
      end
      if (op == 4'd12) dout <= a;
      if (op == 4'd15) acc_r <= acc_r + a;
    end
  end
  assign pc = pc_r;
  assign acc = acc_r;
  assign zero = (acc_r == 8'd0);
  assign alive = ~rst & instr[0];
  assign echo = din[3];
  assign one = 1'b1;
endmodule`,
  },
  {
    // a register file in a dual-port RAM (two read ports) feeding a 32-bit ALU
    circuit: 'rfalu',
    style: 'behavioural',
    clock: 'clk',
    tree: true,
    memories: 2,
    source: `
module rfalu(input clk, input we, input [3:0] wa, input [3:0] ra, input [3:0] rb, input [1:0] op, input [31:0] wd,
             output [31:0] y, output neg);
  reg [31:0] rf [0:15];
  always @(posedge clk) if (we) rf[wa] <= wd;
  wire [31:0] x = rf[ra];
  wire [31:0] z = rf[rb];
  assign y = op == 2'd0 ? x + z : op == 2'd1 ? x - z : op == 2'd2 ? x & z : x ^ z;
  assign neg = y[31];
endmodule`,
  },
];
