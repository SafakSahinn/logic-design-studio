// Verilog / VHDL of the S-R latch: a level-sensitive process that sets on S = 1, R = 0 and resets on S = 0, R = 1
// (open inputs read 0, so they hold), starting at 0 like the simulator
import type { CircuitComponentInstance } from '../../types/circuit';
import type { HdlContext } from '../registry';
import { isHdlSignalName } from '../shared/hdlText';

// VHDL condition "x = '1'" / "x = '0'"; constants fold to true / false (comparing two literals is ambiguous in VHDL)
const is1 = (x: string): string => (x === "'1'" ? 'true' : x === "'0'" ? 'false' : `${x} = '1'`);
const is0 = (x: string): string => (x === "'0'" ? 'true' : x === "'1'" ? 'false' : `${x} = '0'`);

export function srLatchHdl(_c: CircuitComponentInstance, ctx: HdlContext): void {
  const q = ctx.reserve('q_reg', 'q_reg');
  ctx.declareSignal(q, 1, '0');
  const [s, r] = [ctx.input(0, false, ctx.zero), ctx.input(1, false, ctx.zero)];
  if (ctx.lang === 'verilog') {
    ctx.lines(`  always @(*) begin`, `    if (${s} && !${r}) ${q} = 1'b1;`, `    else if (!${s} && ${r}) ${q} = 1'b0;`, `  end`);
  } else if (![s, r].some(isHdlSignalName)) {
    // Both inputs constant: the latch never changes from set / its initial 0 (no empty process, VHDL-93)
    ctx.lines(`  ${q} <= ${s === ctx.one && r === ctx.zero ? "'1'" : "'0'"};`);
  } else {
    ctx.lines(
      `  process (${[s, r].filter(isHdlSignalName).join(', ')})`,
      `  begin`,
      `    if ${is1(s)} and ${is0(r)} then ${q} <= '1';`,
      `    elsif ${is0(s)} and ${is1(r)} then ${q} <= '0';`,
      `    end if;`,
      `  end process;`
    );
  }
  ctx.assign(0, q);
  ctx.assign(1, ctx.not(q));
}
