// Random generator (Memory; an xoshiro256++ generator).
// Moved into the registry in Aşama 7e-8. Its pins and layout are the RAM family's (src/parts/shared/ram.ts).
import type React from 'react';
import i18n from '../../i18n';
import type { CircuitComponentInstance } from '../../types/circuit';
import type { SignalValue } from '../../types/logic';
import { partNamespace, registerPart, type DrawContext, type HdlContext, type PartAttribute } from '../registry';
import { registerMemoryTexts, triggerRow } from '../shared/flipFlop';
import { isHdlSignalName as isSignalName, vPowerUpGuard } from '../shared/hdlText';
import { clockActs, getTrigger } from '../shared/memory';
import { drawMemory } from '../shared/memoryDraw';
import { configureRamPins, getRamConfig, numBits, placeRamPins, ramDefaults, ramLayout, ramPinKeys, ramPinPoints } from '../shared/ram';
import { reconfigureRam } from '../shared/ramPart';
import { compileRandom } from '../shared/ramKernel';
import { WIDTH_OPTIONS } from '../shared/widePin';
import { XOSHIRO_HDL_DEFAULT_SEED, xoshiroBumpSeed, xoshiroInitialState, xoshiroStep, xoshiroValue } from '../shared/xoshiro';
import { PART_ID } from './id';
import en from './locales/en.json';
import tr from './locales/tr.json';
import { edgeByKey } from '../shared/edgeRoles';

registerMemoryTexts(PART_ID, { en, tr });

const text = (key: string, params: Record<string, unknown> = {}): string => i18n.t(`${partNamespace(PART_ID)}:${key}`, params);

// ---- Simulation (Random.java): xoshiro256++ (shared/xoshiro)

/** The seed a (re)start uses (Random.StateData.getRandomSeed): the unsigned 32-bit seed, 0 = from the time */
function randomSeedValue(comp: CircuitComponentInstance): bigint {
  const seed = BigInt((comp.state.randomSeed ?? 0) >>> 0);
  if (seed !== 0n) return seed;
  const now = BigInt(Date.now());
  const last = comp.state.randomStart;
  return last !== undefined && now === BigInt(last) ? xoshiroBumpSeed(now) : now;
}

const putRandomState = (comp: CircuitComponentInstance, s: bigint[]): void => {
  comp.state.randomState = s.map((x) => x.toString(16));
  comp.state.randomValue = Number(BigInt.asUintN(32, xoshiroValue(s)));
};

/** Start again from the seed picked last (Random.StateData.reset) */
function randomReset(comp: CircuitComponentInstance): void {
  const st = comp.state;
  // a part of an older file holds the old generator's state: drop it
  delete st.randomCur;
  delete st.randomInit;
  if (st.randomStart === undefined) st.randomStart = randomSeedValue(comp).toString();
  putRandomState(comp, xoshiroInitialState(BigInt(st.randomStart)));
}

function randomStep(comp: CircuitComponentInstance): void {
  putRandomState(comp, xoshiroStep((comp.state.randomState ?? []).map((x) => BigInt(`0x${x}`))));
}

/**
 * One evaluation of the random generator: RST = 1 restarts from the seed, else the clock
 * edge with NXT not 0 steps the xoshiro256++ generator; the output is the low bits of its 64-bit value. The seed is
 * read again only when RST goes from 0 to 1 (a seed of 0 then picks a new time seed).
 */
export function stepRandom(comp: CircuitComponentInstance, ins: SignalValue[][]): SignalValue[][] {
  const cfg = getRamConfig(comp);
  const keys = ramPinKeys(comp.type, cfg).inputs;
  const st = comp.state;
  const one = (k: string): SignalValue => ins[keys.indexOf(k)]?.[0] ?? 'X';
  if (st.randomState?.length !== 4) randomReset(comp);
  const acts = clockActs(comp, one('ck'), getTrigger(comp));
  const rst = one('rst');
  if (st.randomLastRst === 0 && rst === 1) st.randomStart = randomSeedValue(comp).toString();
  st.randomLastRst = rst;
  if (rst === 1) randomReset(comp);
  else if (acts && one('nxt') !== 0) randomStep(comp);
  return [numBits(st.randomValue ?? 0, cfg.dataWidth)];
}

// ---- Settings: the box never changes size, so the output keeps its place

const widthRow: PartAttribute = {
  key: 'randomWidth',
  kind: 'select',
  options: WIDTH_OPTIONS,
  get: (c) => getRamConfig(c).dataWidth,
  set: (c, v) => reconfigureRam(c, { dataWidth: Number(v) }),
};

const seedRow: PartAttribute = {
  key: 'randomSeed',
  kind: 'int',
  get: (c) => c.state.randomSeed ?? 0,
  set: (c, v) => {
    const n = Number(v) | 0;
    return n === (c.state.randomSeed ?? 0) ? null : { comp: { ...c, state: { ...c.state, randomSeed: n } }, stateOnly: true };
  },
};

// ---- Verilog / VHDL: four 64-bit state registers starting from the seed's
// SplitMix64 state; the output is the low bits of rotl(s0 + s3, 23) + s0. Controls read like the simulator: open
// NXT counts as on, open reset as off

function randomHdl(c: CircuitComponentInstance, ctx: HdlContext): void {
  const v = ctx.lang === 'verilog';
  const ZERO = ctx.zero;
  const ONE = ctx.one;
  const cfg = getRamConfig(c);
  const keys = ramPinKeys(c.type, cfg).inputs;
  const at = (k: string) => keys.indexOf(k);
  const w = cfg.dataWidth;
  const notes: string[] = [];
  const T = 'true';
  const F = 'false';
  const lit = (n: number | bigint, k: number) =>
    ctx.concat(Array.from({ length: k }, (_, i) => ctx.bit((BigInt(n) >> BigInt(i)) & 1n ? ONE : ZERO)));
  const ind = (ls: string[]) => ls.map((l) => `  ${l}`);
  // 1-bit control: a constant, or a plain signal (edge lists and VHDL sensitivity lists need names)
  const ctl = (k: string, open: string): string => {
    const i = at(k);
    if (i < 0) return open;
    const e = ctx.input(i, false, open);
    if (e === ONE || e === ZERO) return e;
    return ctx.named(e, 1, k);
  };
  // Conditions ('true' / 'false' fold away)
  const is1c = (x: string) => (x === ONE ? T : x === ZERO ? F : v ? x : `${x} = '1'`);
  const ifs = (cond: string, then: string[], els: string[] = []): string[] => {
    if (cond === T) return then;
    if (cond === F) return els;
    const chained = els.length > 0 && els[0].startsWith('if ');
    if (v) {
      if (!els.length) return [`if (${cond}) begin`, ...ind(then), 'end'];
      return [`if (${cond}) begin`, ...ind(then), ...(chained ? [`end else ${els[0]}`, ...els.slice(1)] : ['end else begin', ...ind(els), 'end'])];
    }
    if (chained) return [`if ${cond} then`, ...ind(then), `els${els[0]}`, ...els.slice(1)];
    return [`if ${cond} then`, ...ind(then), ...(els.length ? ['else', ...ind(els)] : []), 'end if;'];
  };
  // A clocked process: Verilog always block, VHDL process with its sensitivity list
  // `clocked`: the first Verilog event is the clock (power-up guard), else all are asynchronous controls
  const proc = (sens: string[], lines: string[], vEvents?: string, clocked = true) => {
    if (!lines.length) return;
    if (v) ctx.lines(`  always @(${vEvents ?? '*'}) begin`, ...ind(ind(vEvents && clocked ? vPowerUpGuard(vEvents, lines) : lines)), '  end');
    else ctx.lines(`  process (${[...new Set(sens.map((s) => s.replace(/[[(].*$/, '')))].join(', ')})`, '  begin', ...ind(ind(lines)), '  end process;');
  };
  const sigs = (...xs: string[]) => xs.filter((x) => x !== ONE && x !== ZERO && x !== T && x !== F && /^[a-z]/.test(x));
  const note = (key: string) => notes.push(text(`hdl.${key}`));
  const trig = getTrigger(c);
  const clk = at('ck') < 0 || !ctx.defined(at('ck')) ? ZERO : ctl('ck', ZERO);
  const nxt = ctl('nxt', ONE);
  const rst = ctl('rst', ZERO);
  const seed = (c.state.randomSeed ?? 0) >>> 0;
  if (seed === 0) note('seedZero');
  const start = xoshiroInitialState(seed ? BigInt(seed) : XOSHIRO_HDL_DEFAULT_SEED);
  const s = start.map((x, i) => {
    const n = ctx.reserve(`s${i}`, `s${i}`);
    ctx.declareSignal(n, 64, x.toString(2).padStart(64, '0'));
    return n;
  });
  const wire = (hint: string, rhs: string) => {
    const n = ctx.reserve(hint, hint);
    ctx.declareSignal(n, 64);
    ctx.assignTo(n, rhs);
    return n;
  };
  const sl = (x: string, hi: number, lo: number) => (v ? `${x}[${hi}:${lo}]` : `${x}(${hi} downto ${lo})`);
  const cat = (a: string, b: string) => (v ? `{${a}, ${b}}` : `${a} & ${b}`);
  const add = (a: string, b: string) => (v ? `${a} + ${b}` : `std_logic_vector(unsigned(${a}) + unsigned(${b}))`);
  const xor = (...xs: string[]) => xs.join(v ? ' ^ ' : ' xor ');
  const sum = wire('sum', add(s[0], s[3]));
  const rot = wire('rot', cat(sl(sum, 40, 0), sl(sum, 63, 41)));
  const res = wire('res', add(rot, s[0]));
  const mix = wire('s31', xor(s[3], s[1]));
  const shifted = v ? `{${sl(s[1], 46, 0)}, 17'b0}` : `(${sl(s[1], 46, 0)} & "${'0'.repeat(17)}")`;
  const reset = s.map((n, i) => `${n} <= ${lit(start[i], 64)};`);
  const step = ifs(is1c(nxt), [
    `${s[0]} <= ${xor(s[0], mix)};`,
    `${s[1]} <= ${xor(s[1], s[2], s[0])};`,
    `${s[2]} <= ${xor(s[2], s[0], shifted)};`,
    `${s[3]} <= ${cat(sl(mix, 18, 0), sl(mix, 63, 19))};`,
  ]);
  if (trig === 'high' || trig === 'low') note('levelTrigger');
  const falling = trig === 'falling' || trig === 'low';
  if (rst === ONE) note('rstAlways');
  else if (isSignalName(clk)) {
    const edge = `${falling ? 'negedge' : 'posedge'} ${clk}`;
    if (v) proc([], ifs(is1c(rst), reset, step), rst === ZERO ? edge : `${edge} or posedge ${rst}`);
    else {
      const ev = `${falling ? 'falling_edge' : 'rising_edge'}(${clk})`;
      const lines = rst === ZERO ? [`if ${ev} then`, ...ind(step), 'end if;'] : [`if ${rst} = '1' then`, ...ind(reset), `elsif ${ev} then`, ...ind(step), 'end if;'];
      proc(sigs(clk, rst), lines);
    }
  } else if (rst !== ZERO) {
    note('clockOpenRst');
    if (v) proc([], reset, `posedge ${rst}`, false);
    else proc([rst], ifs(is1c(rst), reset));
  } else note('clockOpen');
  ctx.assign(0, w === 1 ? ctx.index(res, 0) : sl(res, w - 1, 0));
  for (const n of notes) ctx.comment(n);
}

// ---- Painter: the classic memory frame: Q at the output, the value in hex (two lines past 4
// digits), kept upright in the middle so no turn puts it on the clock mark

function drawRandom(comp: CircuitComponentInstance, ctx: DrawContext): React.ReactNode {
  const { gateTextClass } = ctx;
  const w = getRamConfig(comp).dataWidth;
  return drawMemory(comp, ctx, {
    layout: ramLayout(comp),
    clockKeys: ['ck'],
    trigger: getTrigger(comp),
    decorate: ({ W, H, rot, portLabel }) => {
      // Text drawn in the screen frame (the group turns back the body's rotation)
      const screenText = (x: number, y: number, t: string, size: number, k: string) => (
        <text key={k} x={x} y={y} textAnchor="middle" dominantBaseline="central" fontSize={size} fontFamily="monospace" className={`${gateTextClass} select-none`}>
          {t}
        </text>
      );
      const unturn = rot ? `rotate(${-rot}, ${W / 2}, ${H / 2})` : undefined;
      const s = (comp.state.randomValue ?? 0) % 2 ** w;
      const t = s.toString(16).toUpperCase().padStart(Math.ceil(w / 4), '0');
      const inside = (
        <g key="v" transform={unturn}>
          {t.length <= 4
            ? screenText(W / 2, H / 2, t, 7, 'v')
            : [screenText(W / 2, H / 2 - 5, t.slice(0, t.length - 4), 7, 'v1'), screenText(W / 2, H / 2 + 5, t.slice(-4), 7, 'v2')]}
        </g>
      );
      return { inside, labels: [portLabel('out', 'Q', false)] };
    },
  });
}

registerPart({
  id: PART_ID,
  category: 'sequential',
  group: 'memory',
  ...ramDefaults(PART_ID),
  create: (comp) => placeRamPins(configureRamPins(comp, {})),
  size: (comp) => {
    const l = ramLayout(comp);
    return { width: l.width, height: l.height };
  },
  pinPoints: ramPinPoints,
  attributes: [widthRow, seedRow, triggerRow],
  // 4 time units
  delay: () => 4,
  kernel: { compile: (comp, k, io) => compileRandom(comp, k, io, stepRandom) },
  edge: edgeByKey({ ck: 'clock', nxt: 'sampled', rst: 'async' }),
  simulate: (comp, ctx) => {
    stepRandom(comp, comp.inputs.map((p, i) => ctx.readBits(i, p.width ?? 1))).forEach((bits, i) => ctx.setBitsOut(i, bits));
  },
  hdl: randomHdl,
  // the random generator counts as an input of the circuit
  chrono: {
    input: true,
    rows: (c, name) => {
      const o = c.outputs[0];
      const w = o?.width ?? 1;
      const value: SignalValue | SignalValue[] = w > 1 ? (o?.bits ? [...o.bits] : Array<SignalValue>(w).fill('X')) : o?.value ?? 0;
      return [{ key: `${c.id}_q`, name: `${name} Q${w > 1 ? `[${w}]` : ''}`, kind: 'state', width: w, value }];
    },
  },
  analysis: {
    role: 'sequential',
    breaksPath: () => true,
    // xoshiro256++ (as the HDL): state registers 4 x 64 x 28, seed load + next hold MUXes
    // 2 x 256 x 14, the next state's XOR2s (s3 ^ s1, s0 ^ that, s2 ^ s0, s1 ^ that, ^ s1 << 17 on 47 bits: 303 x 8)
    // and the output adders, cut to the bits the output needs: s0 + s3 up to bit 40 + w (rotated by 23, its
    // bits 41 .. 40 + w are the low w), then + s0 on w bits (full adders 28)
    transistors: (c) => {
      const w = getRamConfig(c).dataWidth;
      return 256 * 28 + 2 * 256 * 14 + 303 * 8 + (41 + w) * 28 + w * 28;
    },
  },
  test: { hasState: true },
  // Test vectors start from power-on: the generator picks its seed again
  resetState: (comp) => {
    const st = comp.state;
    delete st.randomCur;
    delete st.randomInit;
    delete st.randomState;
    delete st.randomStart;
    delete st.randomLastRst;
    delete st.randomValue;
  },
  draw: drawRandom,
});
