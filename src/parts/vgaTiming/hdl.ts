// The VGA timing generator in Verilog / VHDL: synthesizable, two counters and comparators, as on the simulator.
// The counters step on the rising clock edge (RST at 1 sets them to 0 on that edge, a synchronous reset); every
// output is decoded from them. Behind a power-up guard in Verilog simulation (as the counter's), the time-0 event
// of the clock is no edge, as in the simulator.
import type { CircuitComponentInstance } from '../../types/circuit';
import type { HdlContext } from '../registry';
import { vPowerUpGuard } from '../shared/hdlText';
import { hTotalOf, vTotalOf } from './modes';
import { genPinKey, genPinWidth, genTiming, getGenConfig } from './model';
import { t } from './text';

export function genHdl(comp: CircuitComponentInstance, ctx: HdlContext): void {
  const v = ctx.lang === 'verilog';
  const label = comp.label || comp.type;
  const cfg = getGenConfig(comp);
  const tm = genTiming(cfg);
  const ht = hTotalOf(tm);
  const vt = vTotalOf(tm);
  const xw = genPinWidth('x', tm);
  const yw = genPinWidth('y', tm);
  const inAt = (k: string) => comp.inputs.findIndex((p) => genPinKey(comp, p) === k);
  const outAt = (k: string) => comp.outputs.findIndex((p) => genPinKey(comp, p) === k);

  const num = (n: number, w: number) => (v ? `${w}'d${n}` : `std_logic_vector(to_unsigned(${n}, ${w}))`);
  // the counters: plain 1-bit signals for the clock and reset (edge lists need names)
  const ci = inAt('clk');
  const clkOpen = ci < 0 || !ctx.defined(ci);
  const clkExpr = clkOpen ? ctx.zero : ctx.input(ci, true, ctx.zero);
  const clk = clkExpr === ctx.zero || clkExpr === ctx.one ? null : ctx.named(clkExpr, 1, 'clk');
  const ri = inAt('rst');
  const rstExpr = ri < 0 || !ctx.attached(ri) ? ctx.zero : ctx.input(ri, true, ctx.zero);
  const rst = rstExpr === ctx.zero ? null : rstExpr === ctx.one ? ctx.one : ctx.named(rstExpr, 1, 'rst');

  const xr = ctx.reserve('hcount', 'hcount');
  const yr = ctx.reserve('vcount', 'vcount');
  ctx.declareSignal(xr, xw, '0'.repeat(xw));
  ctx.declareSignal(yr, yw, '0'.repeat(yw));
  ctx.comment(t('hdl.comment', { label, width: tm.width, height: tm.height, hTotal: ht, vTotal: vt }));

  const eq = (r: string, n: number, w: number) => (v ? `${r} == ${num(n, w)}` : `unsigned(${r}) = ${n}`);
  const inc = (r: string) => (v ? `${r} + 1'b1` : `std_logic_vector(unsigned(${r}) + 1)`);
  const zero = (w: number) => num(0, w);
  if (!clk) ctx.comment(t('hdl.clockOpen', { label }));
  else if (v) {
    const step = [
      `if (${eq(xr, ht - 1, xw)}) begin`,
      `  ${xr} <= ${zero(xw)};`,
      `  if (${eq(yr, vt - 1, yw)}) ${yr} <= ${zero(yw)};`,
      `  else ${yr} <= ${inc(yr)};`,
      'end else',
      `  ${xr} <= ${inc(xr)};`,
    ];
    const body = rst === null ? step : rst === ctx.one ? [`${xr} <= ${zero(xw)};`, `${yr} <= ${zero(yw)};`] : [`if (${rst}) begin`, `  ${xr} <= ${zero(xw)};`, `  ${yr} <= ${zero(yw)};`, 'end else begin', ...step.map((l) => `  ${l}`), 'end'];
    ctx.lines(`  always @(posedge ${clk}) begin`, ...vPowerUpGuard(`posedge ${clk}`, body).map((l) => `    ${l}`), '  end');
  } else {
    const step = [
      `if ${eq(xr, ht - 1, xw)} then`,
      `  ${xr} <= ${zero(xw)};`,
      `  if ${eq(yr, vt - 1, yw)} then`,
      `    ${yr} <= ${zero(yw)};`,
      '  else',
      `    ${yr} <= ${inc(yr)};`,
      '  end if;',
      'else',
      `  ${xr} <= ${inc(xr)};`,
      'end if;',
    ];
    const body = rst === null ? step : rst === ctx.one ? [`${xr} <= ${zero(xw)};`, `${yr} <= ${zero(yw)};`] : [`if ${rst} = '1' then`, `  ${xr} <= ${zero(xw)};`, `  ${yr} <= ${zero(yw)};`, 'else', ...step.map((l) => `  ${l}`), 'end if;'];
    ctx.lines(`  process (${clk.replace(/\(.*$/, '')})`, '  begin', `    if rising_edge(${clk}) then`, ...body.map((l) => `      ${l}`), '    end if;', '  end process;');
  }

  // Decoders: a comparison as a 1-bit value, the level when it holds and the other level when not
  const range = (r: string, lo: number, hi: number, w: number) =>
    v ? `(${r} >= ${num(lo, w)} && ${r} < ${num(hi, w)})` : `unsigned(${r}) >= ${lo} and unsigned(${r}) < ${hi}`;
  const below = (r: string, n: number, w: number) => (v ? `(${r} < ${num(n, w)})` : `unsigned(${r}) < ${n}`);
  const drive = (k: string, cond: string, level: 0 | 1) => {
    const o = outAt(k);
    if (o < 0) return;
    if (v) ctx.assign(o, level ? cond : `!${cond}`);
    else ctx.lines(`  ${ctx.output(o)} <= '${level}' when ${cond} else '${1 - level}';`);
  };
  const hStart = tm.width + tm.hfp;
  const vStart = tm.height + tm.vfp;
  drive('hs', range(xr, hStart, hStart + tm.hs, xw), tm.hPol);
  drive('vs', range(yr, vStart, vStart + tm.vs, yw), tm.vPol);
  drive('de', v ? `${below(xr, tm.width, xw)} && ${below(yr, tm.height, yw)}` : `${below(xr, tm.width, xw)} and ${below(yr, tm.height, yw)}`, 1);
  drive('fs', v ? `(${eq(xr, 0, xw)}) && (${eq(yr, 0, yw)})` : `${eq(xr, 0, xw)} and ${eq(yr, 0, yw)}`, 1);
  const xo = outAt('x');
  if (xo >= 0) ctx.assign(xo, xr);
  const yo = outAt('y');
  if (yo >= 0) ctx.assign(yo, yr);
}
