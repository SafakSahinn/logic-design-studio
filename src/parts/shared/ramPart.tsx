// The RAM, ROM and dual-port RAM (Memory) as registry parts
// (Aşama 7e-8). They share the settings, pins and simulation (src/parts/shared/ram.ts), the attribute rows, the
// Verilog / VHDL block, the painter on the classic memory frame and the circuit report entry; each part module
// (src/parts/<id>) gives only its id and its texts.
import type React from 'react';
import i18n from '../../i18n';
import type { CircuitComponentInstance } from '../../types/circuit';
import type { SignalValue } from '../../types/logic';
import type { PartId } from '../ids';
import { partNamespace, type DrawContext, type HdlContext, type PartAttrEdit, type PartAttribute, type PartDefinition } from '../registry';
import { isHdlSignalName as isSignalName, vPowerUpGuard } from './hdlText';
import { getTrigger, memPinKey } from './memory';
import { drawMemory } from './memoryDraw';
import {
  configureRamPins,
  getRamConfig,
  MEM_PAGE_SIZE,
  memRead,
  placeRamPins,
  RAM_ADDR_MAX,
  RAM_ADDR_MIN,
  ramByteEnableCount,
  ramDefaults,
  ramLayout,
  ramPinKeys,
  ramPinLabel,
  ramPinPoints,
  ramSizeText,
  stepRam,
  type RamConfig,
  type RamType,
} from './ram';
import { edgeByKey, family } from './edgeRoles';
import { compileRam } from './ramKernel';
import { WIDTH_OPTIONS } from './widePin';

const text = (id: string, key: string, params: Record<string, unknown> = {}): string => i18n.t(`${partNamespace(id as PartId)}:${key}`, params);

// ---- Settings: the box never changes size, so pins keep their places; pins a setting removes are named null
// (their wires stay as open ends)

const snap10 = (v: number) => Math.round(v / 10) * 10;

/** A RAM-family settings edit (the random generator's width row too) */
export function reconfigureRam(c: CircuitComponentInstance, patch: Partial<RamConfig>): PartAttrEdit | null {
  const cur = getRamConfig(c);
  if ((Object.keys(patch) as (keyof RamConfig)[]).every((k) => cur[k] === patch[k])) return null;
  const next = configureRamPins(c, patch);
  const kept = new Set([...next.inputs, ...next.outputs].map((p) => p.id));
  const remap = new Map<string, string | null>();
  for (const p of [...c.outputs, ...c.inputs]) {
    // 'd' and 'dio' share a point: the output's id names the point when it stays
    const key = `${snap10(p.x)},${snap10(p.y)}`;
    if (remap.get(key)) continue;
    remap.set(key, kept.has(p.id) ? p.id : null);
  }
  return { comp: next, remap };
}

const stateEdit = (c: CircuitComponentInstance, patch: Partial<CircuitComponentInstance['state']>): PartAttrEdit => ({
  comp: { ...c, state: { ...c.state, ...patch } },
  stateOnly: true,
});

const isEdge = (c: CircuitComponentInstance) => {
  const t = c.state.trigger ?? 'rising';
  return t === 'rising' || t === 'falling';
};

const range = (from: number, to: number) => Array.from({ length: to - from + 1 }, (_, i) => from + i);
const opt = (key: string, value: string, title = true) => ({
  value,
  labelKey: `attributes.${key}.options.${value}`,
  ...(title ? { titleKey: `attributes.${key}.options.${value}Title` } : {}),
});

const ramAddrRow: PartAttribute = {
  key: 'ramAddr',
  kind: 'select',
  options: range(RAM_ADDR_MIN, RAM_ADDR_MAX).map((n) => ({ value: n, label: `${n}  (${ramSizeText(n)})` })),
  get: (c) => getRamConfig(c).addrWidth,
  set: (c, v) => reconfigureRam(c, { addrWidth: Number(v) }),
};

const ramDataRow: PartAttribute = {
  key: 'ramData',
  kind: 'select',
  options: WIDTH_OPTIONS,
  get: (c) => getRamConfig(c).dataWidth,
  set: (c, v) => reconfigureRam(c, { dataWidth: Number(v) }),
};

const ramDataBusRow: PartAttribute = {
  key: 'ramDataBus',
  kind: 'select',
  options: ['separate', 'controlled', 'bidir'].map((v) => opt('ramDataBus', v)),
  get: (c) => getRamConfig(c).dataBus,
  set: (c, v) => reconfigureRam(c, { dataBus: v as RamConfig['dataBus'] }),
};

const ramTriggerRow: PartAttribute = {
  key: 'ramTrigger',
  kind: 'select',
  options: ['rising', 'falling', 'high', 'low'].map((v) => opt('ramTrigger', v)),
  get: (c) => getRamConfig(c).trigger,
  set: (c, v) => reconfigureRam(c, { trigger: v as RamConfig['trigger'] }),
};

const ramAsyncReadRow: PartAttribute = {
  key: 'ramAsyncRead',
  kind: 'buttons',
  options: ['off', 'on'].map((v) => opt('ramAsyncRead', v)),
  visible: isEdge,
  get: (c) => (c.state.ramAsyncRead ? 'on' : 'off'),
  set: (c, v) => ((c.state.ramAsyncRead ? 'on' : 'off') === v ? null : stateEdit(c, { ramAsyncRead: v === 'on' })),
};

const ramReadBehaviorRow: PartAttribute = {
  key: 'ramReadBehavior',
  kind: 'buttons',
  options: ['raw', 'war'].map((v) => opt('ramReadBehavior', v)),
  visible: (c) => isEdge(c) && !c.state.ramAsyncRead,
  get: (c) => c.state.ramReadBehavior ?? 'raw',
  set: (c, v) => ((c.state.ramReadBehavior ?? 'raw') === v ? null : stateEdit(c, { ramReadBehavior: v as 'raw' | 'war' })),
};

const ramByteEnablesRow: PartAttribute = {
  key: 'ramByteEnables',
  kind: 'buttons',
  options: ['on', 'off'].map((v) => opt('ramByteEnables', v, false)),
  visible: (c) => isEdge(c) && getRamConfig(c).dataWidth > 8,
  get: (c) => (getRamConfig(c).byteEnables ? 'on' : 'off'),
  set: (c, v) => reconfigureRam(c, { byteEnables: v === 'on' }),
};

const ramClearPinRow: PartAttribute = {
  key: 'ramClearPin',
  kind: 'buttons',
  options: ['on', 'off'].map((v) => opt('ramClearPin', v, false)),
  get: (c) => (getRamConfig(c).clearPin ? 'on' : 'off'),
  set: (c, v) => reconfigureRam(c, { clearPin: v === 'on' }),
};

const RAM_ROWS = [ramAddrRow, ramDataRow, ramDataBusRow, ramTriggerRow, ramAsyncReadRow, ramReadBehaviorRow, ramByteEnablesRow, ramClearPinRow];
const ROWS: Record<RamType, PartAttribute[]> = {
  ram: RAM_ROWS,
  dualRam: RAM_ROWS,
  rom: [ramAddrRow, ramDataRow],
};

// ---- Verilog / VHDL

// Parenthesise anything that is not a plain identifier / literal / index
const wrap = (e: string): string => (/^[A-Za-z0-9_'\\[\]().]+$/.test(e) && !/\s/.test(e) ? e : `(${e})`);

/**
 * As stepRam. Controls read like the simulator: open OE counts as on, open clear / WE / byte enables as off. An open
 * address bit never addresses a word (the output floats, nothing is written); open data bits make the stored word
 * all ones, as there
 */
function ramHdl(c: CircuitComponentInstance, ctx: HdlContext): void {
  const id = c.type;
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
  const zeros = lit(0, w);
  const ones = lit(2 ** w - 1, w);
  const allZ = ctx.highZ(w);
  const ind = (ls: string[]) => ls.map((l) => `  ${l}`);
  const isOpen = (k: string) => at(k) < 0 || !ctx.defined(at(k));
  // 1-bit control: a constant, or a plain signal (edge lists and VHDL sensitivity lists need names)
  const ctl = (k: string, open: string): string => {
    const i = at(k);
    if (i < 0) return open;
    const e = ctx.input(i, false, open);
    if (e === ONE || e === ZERO) return e;
    return ctx.named(e, 1, k);
  };
  const vec = (k: string, width: number): string => {
    const e = ctx.input(at(k));
    return e === ONE || e === ZERO ? e : ctx.named(e, width, k);
  };
  // Conditions ('true' / 'false' fold away)
  const is1c = (x: string) => (x === ONE ? T : x === ZERO ? F : v ? x : `${x} = '1'`);
  const is0c = (x: string) => (x === ZERO ? T : x === ONE ? F : v ? `!${x}` : `${x} = '0'`);
  const cJoin = (op: 'and' | 'or', xs: string[]) => {
    const unit = op === 'and' ? T : F;
    const absorb = op === 'and' ? F : T;
    const ys = xs.filter((x) => x !== unit);
    if (ys.includes(absorb)) return absorb;
    if (ys.length === 0) return unit;
    if (ys.length === 1) return ys[0];
    return ys.map((y) => `(${y})`).join(v ? (op === 'and' ? ' && ' : ' || ') : ` ${op} `);
  };
  const cAnd = (...xs: string[]) => cJoin('and', xs);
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
  // A clocked / level process: Verilog always block, VHDL process with its sensitivity list
  // `clocked`: the first Verilog event is the clock (power-up guard), else all are asynchronous controls
  const proc = (sens: string[], lines: string[], vEvents?: string, clocked = true) => {
    if (!lines.length) return;
    if (v) ctx.lines(`  always @(${vEvents ?? '*'}) begin`, ...ind(ind(vEvents && clocked ? vPowerUpGuard(vEvents, lines) : lines)), '  end');
    else ctx.lines(`  process (${[...new Set(sens.map((s) => s.replace(/[[(].*$/, '')))].join(', ')})`, '  begin', ...ind(ind(lines)), '  end process;');
  };
  const sigs = (...xs: string[]) => xs.filter((x) => x !== ONE && x !== ZERO && x !== T && x !== F && /^[a-z]/.test(x));
  const note = (key: string, params: Record<string, unknown> = {}) => notes.push(text(id, `hdl.${key}`, params));

  const N = 2 ** cfg.addrWidth;
  const aOpen = isOpen('a');
  // Stored words (RAM: its current contents, the simulator's starting point)
  const words: [number, number][] = [];
  for (const [k, page] of Object.entries(c.state.memPages ?? {})) {
    page.forEach((val, i) => {
      const addr = Number(k) * MEM_PAGE_SIZE + i;
      if (val && addr < N) words.push([addr, val]);
    });
  }
  words.sort((x, y) => x[0] - y[0]);
  // RAM: memory array starting at the contents (the simulator's starting point)
  const mem = ctx.reserve('mem', 'mem');
  const ii = v && c.type !== 'rom' ? ctx.reserve('i', 'i') : '';
  const declareMem = () => {
    if (v) {
      ctx.declarations(
        `  reg ${w > 1 ? `[${w - 1}:0] ` : ''}${mem} [0:${N - 1}];`,
        `  integer ${ii};`,
        '  initial begin',
        `    for (${ii} = 0; ${ii} < ${N}; ${ii} = ${ii} + 1) ${mem}[${ii}] = ${zeros};`,
        ...words.map(([k, val]) => `    ${mem}[${k}] = ${lit(val, w)};`),
        '  end'
      );
    } else {
      const typ = ctx.reserve('mem_t', 'mem_t');
      const el = w > 1 ? `std_logic_vector(${w - 1} downto 0)` : 'std_logic';
      const zero = w > 1 ? "(others => '0')" : "'0'";
      ctx.declarations(
        `  type ${typ} is array (0 to ${N - 1}) of ${el};`,
        `  signal ${mem} : ${typ} := (${[...words.map(([k, val]) => `${k} => ${lit(val, w)}`), `others => ${zero}`].join(', ')});`
      );
    }
  };
  const clearAll = v
    ? (blocking: boolean) => {
        return [`for (${ii} = 0; ${ii} < ${N}; ${ii} = ${ii} + 1) ${mem}[${ii}] ${blocking ? '=' : '<='} ${zeros};`];
      }
    : () => [`${mem} <= (others => ${w > 1 ? "(others => '0')" : "'0'"});`];
  // if / else that never folds the else part into an else-if chain (it may hold several statements)
  const ifElse = (cond: string, then: string[], els: string[]): string[] => {
    if (cond === T) return then;
    if (cond === F) return els;
    if (!els.length) return ifs(cond, then);
    return v ? [`if (${cond}) begin`, ...ind(then), 'end else begin', ...ind(els), 'end'] : [`if ${cond} then`, ...ind(then), 'else', ...ind(els), 'end if;'];
  };

  if (c.type === 'dualRam') {
    // Two RAM ports on one memory array (as stepDualRam): the shared clear pin, each port's own
    // address, data, OE, WE, clock and byte enables. Writes: one process for both ports when they share the
    // clock (port 1 after port 0, so it wins on the same word); else Verilog has one always block per
    // port and VHDL one process with both edges (a signal has one driver). Reads per port like the single
    // RAM; a clocked read with a shared clock sees the other port's write of the same edge too
    declareMem();
    const trig = cfg.trigger;
    const level = trig === 'high' || trig === 'low';
    const falling = trig === 'falling';
    const sepData = cfg.dataBus !== 'bidir';
    const floatsOff = cfg.dataBus !== 'separate';
    const clrVal = sepData ? zeros : allZ;
    const clr = cfg.clearPin ? ctl('clr', ZERO) : ZERO;
    const nBE = ramByteEnableCount(cfg);
    const ports = [0, 1].map((p) => {
      const sfx = p ? '1' : '';
      const open = isOpen('a' + sfx);
      if (open) {
        note('portAddrOpen', { p });
        return { p, sfx, open, a: '', word: '', din: '', we: ZERO, oe: ONE, clk: ZERO, weOn: F, rd: '', writeLines: [] as string[], applyTo: (_q: string) => [] as string[] };
      }
      const a = vec('a' + sfx, cfg.addrWidth);
      const word = v ? `${mem}[${a}]` : `${mem}(to_integer(unsigned(${a})))`;
      let din: string;
      if (sepData) {
        if (at('din' + sfx) < 0 || !ctx.defined(at('din' + sfx)) || ctx.floats(at('din' + sfx))) {
          note('portDataOpen', { p });
          din = ones;
        } else din = vec('din' + sfx, w);
      } else {
        const bus = vec('dio' + sfx, w);
        din = ctx.reserve(`wdata${p}`, 'wdata');
        ctx.declareSignal(din, w);
        if (v) ctx.assignTo(din, `(^${wrap(bus)} === 1'bx) ? ${ones} : ${bus}`);
        else ctx.lines(`  ${din} <= ${ones} when is_x(${bus}) else ${bus};`);
      }
      const we = ctl('we' + sfx, ZERO);
      const oe = ctl('oe' + sfx, ONE);
      const clk = level || isOpen('clk' + sfx) ? ZERO : ctl('clk' + sfx, ZERO);
      const weOn = level ? (trig === 'high' ? is1c(we) : isOpen('we' + sfx) ? F : is0c(we)) : is1c(we);
      const bytes = Array.from({ length: nBE }, (_, i) => {
        const lo = 8 * i;
        const hi = Math.min(w - 1, lo + 7);
        const sl = (x: string) => (hi === lo ? (v ? `${x}[${lo}]` : `${x}(${lo})`) : v ? `${x}[${hi}:${lo}]` : `${x}(${hi} downto ${lo})`);
        const src = din === ones ? lit(2 ** (hi - lo + 1) - 1, hi - lo + 1) : sl(din);
        return { sl, src, be: is1c(ctl(`be${p * nBE + i}`, ZERO)) };
      });
      // This port's write into a word (memory or the captured output): the whole word or each enabled byte
      const applyTo = (x: string, blocking = false) =>
        nBE === 0 ? [`${x} ${blocking && v ? '=' : '<='} ${din};`] : bytes.flatMap((b) => ifs(b.be, [`${b.sl(x)} ${blocking && v ? '=' : '<='} ${b.src};`]));
      const rd = ctx.reserve(`rdata${p}`, 'rdata');
      ctx.declareSignal(rd, w);
      if (v) ctx.assignTo(rd, word);
      else ctx.lines(`  ${rd} <= ${word};`);
      return { p, sfx, open, a, word, din, we, oe, clk, weOn, rd, writeLines: applyTo(word), applyTo };
    });
    if (!sepData) note('busUndefined');
    if (cfg.clearPin && clr !== ZERO && !level) note('clearEdge');
    if (level && !sepData) note('levelBidir');
    const live = ports.filter((q) => !q.open && q.weOn !== F && (level || isSignalName(q.clk)));
    const shared = !level && live.length === 2 && live[0].clk === live[1].clk;
    const evOf = (clk: string) => (v ? `${falling ? 'negedge' : 'posedge'} ${clk}` : `${falling ? 'falling_edge' : 'rising_edge'}(${clk})`);
    if (clr === ONE) note('clearAlways');
    else if (level) {
      const ws = live.flatMap((q) => ifs(q.weOn, ports[q.p].applyTo(q.word, true)));
      proc(sigs(clr, ...live.flatMap((q) => [q.we, q.a, q.din])), ifElse(is1c(clr), clearAll(true), ws));
    } else if (live.length) {
      if (live.length === 2 && !shared) note('portClocks');
      if (v) {
        const groups = shared ? [live] : live.map((q) => [q]);
        for (const g of groups) {
          const ws = g.flatMap((q) => ifs(q.weOn, q.writeLines));
          proc([], ifElse(is1c(clr), clearAll(false), ws), `${evOf(g[0].clk)}${clr === ZERO ? '' : ` or posedge ${clr}`}`);
        }
      } else {
        const ws = (shared ? [live] : live.map((q) => [q])).flatMap((g) => [`if ${evOf(g[0].clk)} then`, ...ind(g.flatMap((q) => ifs(q.weOn, q.writeLines))), 'end if;']);
        proc(sigs(...live.map((q) => q.clk), clr), ifElse(is1c(clr), clearAll(false), ws));
      }
    } else if (clr !== ZERO) {
      if (v) proc([], clearAll(false), `posedge ${clr}`, false);
      else proc([clr], ifs(is1c(clr), clearAll(false)));
    }
    // Outputs: q holds what the simulator's output shows (starts floating)
    for (const q of ports) {
      if (!ctx.output(q.p)) continue;
      if (q.open) {
        ctx.assign(q.p, allZ);
        continue;
      }
      if (clr === ONE) {
        ctx.assign(q.p, clrVal);
        continue;
      }
      const qs = ctx.reserve(`dout${q.p}`, 'dout');
      ctx.declareSignal(qs, w, 'Z'.repeat(w));
      if (level || c.state.ramAsyncRead) {
        const set = (x: string) => `${qs} ${v ? '=' : '<='} ${x};`;
        proc(sigs(clr, q.oe, q.rd), ifs(is1c(clr), [set(clrVal)], ifs(is0c(q.oe), floatsOff ? [set(allZ)] : v ? [] : ['null;'], [set(q.rd)])));
        ctx.assign(q.p, qs);
        continue;
      }
      // Captured at this port's edge: the word before the edge's writes ('war'), or after them ('raw': this
      // port's write; with a shared clock also the other one's when it writes the same word, port 1 last)
      const capture = (): string[] => {
        const lines = [`${qs} <= ${q.word};`];
        if (c.state.ramReadBehavior === 'war' || !isSignalName(q.clk)) return lines;
        for (const o of ports) {
          if (o.open || o.weOn === F) continue;
          if (o.p !== q.p && !(shared || (o.clk === q.clk && isSignalName(o.clk)))) continue;
          const same = o.p === q.p ? T : v ? `${o.a} == ${q.a}` : `${o.a} = ${q.a}`;
          lines.push(...ifs(cAnd(o.weOn, same), o.applyTo(qs)));
        }
        return lines;
      };
      if (v) {
        const evs = [
          ...(isSignalName(q.clk) ? [evOf(q.clk)] : []),
          ...(clr !== ZERO ? [`posedge ${clr}`] : []),
          ...(floatsOff && isSignalName(q.oe) ? [`negedge ${q.oe}`] : []),
        ];
        if (evs.length) {
          proc([], ifs(is1c(clr), [`${qs} <= ${clrVal};`], ifs(is0c(q.oe), floatsOff ? [`${qs} <= ${allZ};`] : [], isSignalName(q.clk) ? capture() : [])), evs.join(' or '), isSignalName(q.clk));
          if (cfg.clearPin && floatsOff) note('portClearOeRelease', { p: q.p });
        }
      } else {
        const chain = ifs(is1c(clr), [`${qs} <= ${clrVal};`], ifs(is0c(q.oe), [floatsOff ? `${qs} <= ${allZ};` : 'null;'], isSignalName(q.clk) ? ifs(evOf(q.clk), capture()) : []));
        if (isSignalName(q.clk) || clr !== ZERO || (floatsOff && isSignalName(q.oe))) proc(sigs(q.clk, clr, q.oe), chain);
      }
      ctx.assign(q.p, qs);
    }
    for (const n of notes) ctx.comment(n);
    return;
  }
  if (aOpen) {
    ctx.comment(text(id, 'hdl.addrOpen'));
    ctx.assign(0, allZ);
    return;
  }
  const a = vec('a', cfg.addrWidth);
  const idx = (m: string) => (v ? `${m}[${a}]` : `${m}(to_integer(unsigned(${a})))`);
  const rd = ctx.reserve('rdata', 'rdata');

  if (c.type === 'rom') {
    // Contents as a case table (only the words that are not 0)
    if (!words.length) {
      ctx.declareSignal(rd, w);
      ctx.assignTo(rd, zeros);
    } else if (v) {
      ctx.declareSignal(rd, w, '0'.repeat(w));
      ctx.lines(
        '  always @(*) begin',
        `    case (${a})`,
        ...words.map(([k, val]) => `      ${cfg.addrWidth}'d${k}: ${rd} = ${lit(val, w)};`),
        `      default: ${rd} = ${zeros};`,
        '    endcase',
        '  end'
      );
    } else {
      ctx.declareSignal(rd, w);
      ctx.lines(`  with ${a} select ${rd} <=`, ...words.map(([k, val]) => `    ${lit(val, w)} when ${lit(k, cfg.addrWidth)},`), `    ${zeros} when others;`);
    }
    ctx.assign(0, rd);
    return;
  }

  // RAM
  declareMem();
  ctx.declareSignal(rd, w);
  if (v) ctx.assignTo(rd, idx(mem));
  else ctx.lines(`  ${rd} <= ${idx(mem)};`);
  // Data to store: a separate input with open bits stores all ones; a bus word with an undefined bit too
  const sepData = cfg.dataBus !== 'bidir';
  let din: string;
  if (sepData) {
    if (at('din') < 0 || !ctx.defined(at('din')) || ctx.floats(at('din'))) {
      note('dataOpen');
      din = ones;
    } else din = vec('din', w);
  } else {
    const bus = vec('dio', w);
    din = ctx.reserve('wdata', 'wdata');
    ctx.declareSignal(din, w);
    if (v) ctx.assignTo(din, `(^${wrap(bus)} === 1'bx) ? ${ones} : ${bus}`);
    else ctx.lines(`  ${din} <= ${ones} when is_x(${bus}) else ${bus};`);
    note('busUndefined');
  }
  const store = (blocking: boolean, value: string) => `${idx(mem)} ${blocking && v ? '=' : '<='} ${value};`;

  // RAM: the clear pin (1) clears and drives 0 (separate) or floats (bidir); a write needs WE = 1 at
  // the clock edge, or WE at the trigger level (high: 1, low: 0); byte enables pick the bytes. OE = 0 floats
  // a bidir / controlled bus and keeps a plain separate one; an asynchronous read (or a level trigger)
  // shows the word at once, a clocked read takes it at the edge (after the write, or before it with 'war')
  const trig = cfg.trigger;
  const level = trig === 'high' || trig === 'low';
  const falling = trig === 'falling';
  const clr = cfg.clearPin ? ctl('clr', ZERO) : ZERO;
  const oe = ctl('oe', ONE);
  const we = ctl('we', ZERO);
  const floatsOff = cfg.dataBus !== 'separate';
  const clrVal = sepData ? zeros : allZ;
  const clk = level || isOpen('clk') ? ZERO : ctl('clk', ZERO);
  // Clocked processes read the stored word by its address (not through rdata, which follows a delta later)
  const word = idx(mem);
  const nBE = ramByteEnableCount(cfg);
  const bytes = Array.from({ length: nBE }, (_, i) => {
    const lo = 8 * i;
    const hi = Math.min(w - 1, lo + 7);
    const sl = (x: string) => (hi === lo ? (v ? `${x}[${lo}]` : `${x}(${lo})`) : v ? `${x}[${hi}:${lo}]` : `${x}(${hi} downto ${lo})`);
    const src = din === ones ? lit(2 ** (hi - lo + 1) - 1, hi - lo + 1) : sl(din);
    return { sl, src, be: is1c(ctl(`be${i}`, ZERO)) };
  });
  // Write at the edge: the whole word, or each enabled byte
  const writeLines = (): string[] => (nBE === 0 ? [store(false, din)] : bytes.flatMap((b) => ifs(b.be, [`${b.sl(word)} <= ${b.src};`])));
  const weOn = level ? (trig === 'high' ? is1c(we) : isOpen('we') ? F : is0c(we)) : is1c(we);
  if (cfg.clearPin && clr !== ZERO && !level) note('clearEdge');
  if (level && !sepData) note('levelBidir');
  if (clr === ONE) note('clearAlways');
  else if (level) {
    proc(sigs(clr, we, a, din), ifs(is1c(clr), clearAll(true), ifs(weOn, [store(true, din)])));
  } else if (isSignalName(clk) && weOn !== F) {
    if (v) proc([], ifs(is1c(clr), clearAll(false), ifs(weOn, writeLines())), `${falling ? 'negedge' : 'posedge'} ${clk}${clr === ZERO ? '' : ` or posedge ${clr}`}`);
    else {
      const ev = `${falling ? 'falling_edge' : 'rising_edge'}(${clk})`;
      const lines =
        clr === ZERO
          ? [`if ${ev} then`, ...ind(ifs(weOn, writeLines())), 'end if;']
          : [`if ${clr} = '1' then`, ...ind(clearAll(false)), `elsif ${ev} then`, ...ind(ifs(weOn, writeLines())), 'end if;'];
      proc(sigs(clk, clr), lines);
    }
  } else if (clr !== ZERO) {
    if (v) proc([], clearAll(false), `posedge ${clr}`, false);
    else proc([clr], ifs(is1c(clr), clearAll(false)));
  }
  // Output: q holds what the simulator's output shows (starts floating)
  const q = ctx.reserve('dout', 'dout');
  ctx.declareSignal(q, w, 'Z'.repeat(w));
  const oeArm = (blocking: boolean, capture: string[]): string[] => {
    const set = (x: string) => `${q} ${blocking && v ? '=' : '<='} ${x};`;
    return ifs(is1c(clr), [set(clrVal)], ifs(is0c(oe), floatsOff ? [set(allZ)] : v ? [] : ['null;'], capture.map((x) => set(x))));
  };
  if (clr === ONE) {
    ctx.assign(0, clrVal);
  } else if (level || c.state.ramAsyncRead) {
    // The output follows the word at once while OE allows it
    proc(sigs(clr, oe, rd), oeArm(true, [rd]));
    ctx.assign(0, q);
  } else {
    // Captured at the edge: the stored word, after this edge's write ('raw') or before it ('war')
    const capIf = (): string[] => {
      const keep = [`${q} <= ${word};`];
      if (c.state.ramReadBehavior === 'war') return keep;
      const written = nBE === 0 ? [`${q} <= ${din};`] : bytes.flatMap((b) => ifs(b.be, [`${b.sl(q)} <= ${b.src};`], [`${b.sl(q)} <= ${b.sl(word)};`]));
      return ifs(weOn, written, keep);
    };
    if (v) {
      const evs = [
        ...(isSignalName(clk) ? [`${falling ? 'negedge' : 'posedge'} ${clk}`] : []),
        ...(clr !== ZERO ? [`posedge ${clr}`] : []),
        ...(floatsOff && isSignalName(oe) ? [`negedge ${oe}`] : []),
      ];
      if (evs.length) {
        const chain = ifs(is1c(clr), [`${q} <= ${clrVal};`], ifs(is0c(oe), floatsOff ? [`${q} <= ${allZ};`] : [], isSignalName(clk) ? capIf() : []));
        // a negedge-only event list never reaches the capture branch; an 'else' with nothing to do drops out
        proc([], chain, evs.join(' or '), isSignalName(clk));
        if (cfg.clearPin && floatsOff) note('clearOeRelease');
      }
    } else {
      const ev = `${falling ? 'falling_edge' : 'rising_edge'}(${clk})`;
      const chain = ifs(is1c(clr), [`${q} <= ${clrVal};`], ifs(is0c(oe), [floatsOff ? `${q} <= ${allZ};` : 'null;'], isSignalName(clk) ? ifs(ev, capIf()) : []));
      if (isSignalName(clk) || clr !== ZERO || (floatsOff && isSignalName(oe))) proc(sigs(clk, clr, oe), chain);
    }
    ctx.assign(0, q);
  }
  for (const n of notes) ctx.comment(n);
}

// ---- Circuit report

/** RAM with a clocked read: its output changes only at the clock edge, so it starts a new path */
function ramSyncRead(c: CircuitComponentInstance): boolean {
  if (c.type !== 'ram' && c.type !== 'dualRam') return false;
  const cfg = getRamConfig(c);
  return (cfg.trigger === 'rising' || cfg.trigger === 'falling') && !c.state.ramAsyncRead;
}
// The data output can float: a bidirectional or OE-controlled RAM bus
function ramTriState(c: CircuitComponentInstance): boolean {
  const cfg = getRamConfig(c);
  return (c.type === 'ram' || c.type === 'dualRam') && cfg.dataBus !== 'separate';
}
function ramClearWired(c: CircuitComponentInstance, wired: ReadonlySet<string>): boolean {
  const clr = c.inputs.find((p) => memPinKey(c, p) === 'clr');
  return !!clr && wired.has(clr.id);
}
/** Breakdown row detail: size and the settings the count depends on */
function ramGroupDetail(c: CircuitComponentInstance, wired: ReadonlySet<string>): string {
  const id = c.type;
  const cfg = getRamConfig(c);
  const parts = [`${2 ** cfg.addrWidth}×${cfg.dataWidth}`];
  if (id === 'dualRam') parts.push(text(id, 'analysis.twoPorts'));
  if (ramTriState(c)) parts.push(text(id, 'analysis.triState'));
  if (ramSyncRead(c)) parts.push(text(id, 'analysis.syncRead'));
  if ((id === 'ram' || id === 'dualRam') && ramClearWired(c, wired)) parts.push('CLR');
  const nBE = id === 'ram' ? ramByteEnableCount(cfg) : id === 'dualRam' ? 2 * ramByteEnableCount(cfg) : 0;
  if (nBE) parts.push(text(id, 'analysis.bytes', { n: nBE }));
  return parts.join(', ');
}

function ramTransistors(c: CircuitComponentInstance, wired: ReadonlySet<string>): number {
  const cfg = getRamConfig(c);
  const N = 2 ** cfg.addrWidth;
  const w = cfg.dataWidth;
  if (c.type === 'dualRam') {
    // Dual-port SRAM: the standard 8T cell (6T + a second pair of access transistors), and per port its own
    // row decoder, sense amplifier / write driver / precharge column circuit, control, output buffers and
    // registers and byte-enable gates as in the single RAM; one clear transistor per cell for the shared pin
    const perPort = 7 * N - 4 + 14 * w + 20 + (ramTriState(c) ? 6 * w : 0) + (ramSyncRead(c) ? 28 * w : 0) + 6 * ramByteEnableCount(cfg);
    return 8 * N * w + 2 * perPort + (ramClearWired(c, wired) ? N * w : 0);
  }
  // N = 2^n words of w bits. RAM: 6T SRAM cell per bit, n -> 2^n row decoder (7N - 4, as the decoder part),
  // sense amplifier + write driver + precharge per bit 14, control 20; a floating output adds a three-state
  // buffer per bit (6), a clocked read an output register (28 per bit), a wired clear a reset
  // transistor per cell, byte enables a write gate (AND, 6) each. ROM: NOR ROM, one transistor per bit
  // position, decoder, pull-up + inverter per bit 3
  const tri = ramTriState(c) ? 6 * w : 0;
  if (c.type === 'rom') return N * w + 7 * N - 4 + 3 * w + tri;
  return 6 * N * w + 7 * N - 4 + 14 * w + 20 + tri + (ramSyncRead(c) ? 28 * w : 0) + (ramClearWired(c, wired) ? N * w : 0) + 6 * ramByteEnableCount(cfg);
}

// ---- Painter

/**
 * Classic memory painters on the memory frame: port labels just inside the pins and, as a hex editor shows a
 * running memory, rows of words with the current address highlighted (a dual-port RAM: one two-row table per port).
 * Memories never turn their text; the tables stay upright, and a quarter-turned (tall) body shows a short summary
 */
function drawRam(comp: CircuitComponentInstance, ctx: DrawContext): React.ReactNode {
  const { cadTheme, strokeColor, gateTextClass } = ctx;
  const ramCfg = getRamConfig(comp);
  const w = ramCfg.dataWidth;
  const trig = comp.type === 'ram' || comp.type === 'dualRam' ? ramCfg.trigger : getTrigger(comp);
  const edge = trig === 'rising' || trig === 'falling';
  return drawMemory(comp, ctx, {
    layout: ramLayout(comp),
    clockKeys: comp.type === 'dualRam' ? ['clk', 'clk1'] : ['clk'],
    trigger: trig,
    decorate: ({ W, H, rot, grey, portLabel, textAt, has }) => {
      const labels: React.ReactNode[] = [];
      // Text drawn in the screen frame (the group turns back the body's rotation)
      const screenText = (x: number, y: number, t: string, size: number, k: string, extra: React.SVGProps<SVGTextElement> = {}) => (
        <text key={k} x={x} y={y} textAnchor="middle" dominantBaseline="central" fontSize={size} fontFamily="monospace" className={`${gateTextClass} select-none`} {...extra}>
          {t}
        </text>
      );
      const unturn = rot ? `rotate(${-rot}, ${W / 2}, ${H / 2})` : undefined;
      // Screen-frame size of the body (a quarter turn swaps the sides)
      const quarter = rot === 90 || rot === 270;
      const SW = quarter ? H : W;
      const SH = quarter ? W : H;
      const sx0 = (W - SW) / 2;
      const sy0 = (H - SH) / 2;
      const addrBits = ramCfg.addrWidth;
      const words = 2 ** addrBits;
      const hexDigits = (n: number, bits: number) => (n >>> 0).toString(16).toUpperCase().padStart(Math.ceil(bits / 4), '0');
      const mask = w >= 32 ? 0xffffffff : 2 ** w - 1;
      const cells: React.ReactNode[] = [];
      if (comp.type === 'dualRam') {
        // Dual-port RAM: port labels A0 / A1, D0 / D1, ... (classic names) and one two-row word
        // table per port, each following its port's address (both addresses marked in both: own port filled,
        // the other one dashed). Turned 180 degrees port 1 is on top, so the upper table shows it
        for (const k of ['a', 'din', 'oe', 'we', 'd', 'a1', 'din1', 'oe1', 'we1', 'd1', 'clr']) labels.push(portLabel(k, ramPinLabel(k, 'dualRam'), false));
        const nBE = ramByteEnableCount(ramCfg);
        for (let i = 0; i < 2 * nBE; i++) labels.push(portLabel(`be${i}`, `BE${i}`, true));
        if (!edge) labels.push(<g key="lvl">{textAt(50, 8, trig === 'high' ? 'C=1' : 'C=0', 5.5, 'lv0')}{textAt(50, 152, trig === 'high' ? 'C=1' : 'C=0', 5.5, 'lv1')}</g>);
        const curs = [comp.state.memCurrent ?? -1, comp.state.memCurrentB ?? -1];
        const ink = cadTheme === 'dark' ? '#e2e8f0' : '#1e293b';
        if (quarter) {
          const cx = sx0 + SW / 2;
          const cy = sy0 + SH / 2;
          cells.push(screenText(cx, cy - 30, 'RAM ×2', 8, 'k', { fontWeight: 'bold' }), screenText(cx, cy - 18, `${ramSizeText(addrBits)}×${w}`, 6.5, 's', { fill: grey, className: 'select-none' }));
          curs.forEach((cur, p) => {
            if (cur < 0 || cur >= words) return;
            cells.push(screenText(cx, cy + 22 * p, `${p}: @${hexDigits(cur, addrBits)}`, 6.5, `ca${p}`, { fill: grey, className: 'select-none' }));
            cells.push(screenText(cx, cy + 22 * p + 10, hexDigits((memRead(comp, cur) & mask) >>> 0, w), 7.5, `cv${p}`, { fontWeight: 'bold' }));
          });
        } else {
          const cols = addrBits <= 12 ? (w <= 4 ? 8 : w <= 8 ? 4 : w <= 16 ? 2 : 1) : w <= 8 ? 2 : 1;
          const boxX = addrBits <= 12 ? 50 : 65;
          const boxW = addrBits <= 12 ? 90 : 75;
          const rowH = 14;
          const rows = Math.ceil(words / cols);
          const entryW = boxW / cols;
          [0, 1].forEach((half) => {
            const port = rot === 180 ? 1 - half : half;
            const own = curs[port];
            const boxY = half === 0 ? 24 : 108;
            const top = own < 0 ? 0 : Math.max(0, Math.min(Math.floor(own / cols) - 1, rows - 2));
            cells.push(<rect key={`tbl${half}`} x={boxX} y={boxY} width={boxW} height={rowH * 2} fill="none" stroke={strokeColor} strokeWidth={0.8} />);
            cells.push(screenText(boxX + boxW + 4, boxY + rowH, String(port), 6, `pn${half}`, { textAnchor: 'start', fill: grey, className: 'select-none' }));
            for (let r = 0; r < 2 && top + r < rows; r++) {
              const rowAddr = (top + r) * cols;
              const y = boxY + rowH * r + rowH / 2;
              cells.push(screenText(boxX - 2, y, hexDigits(rowAddr, addrBits), 6, `a${half}${r}`, { textAnchor: 'end', fill: grey, className: 'select-none' }));
              for (let c = 0; c < cols && rowAddr + c < words; c++) {
                const addr = rowAddr + c;
                const x = boxX + entryW * c;
                const filled = addr === own;
                if (filled) cells.push(<rect key={`h${half}${addr}`} x={x} y={boxY + rowH * r} width={entryW} height={rowH} fill={ink} />);
                else if (addr === curs[1 - port])
                  cells.push(<rect key={`o${half}${addr}`} x={x + 0.8} y={boxY + rowH * r + 0.8} width={entryW - 1.6} height={rowH - 1.6} fill="none" stroke={ink} strokeWidth={0.9} strokeDasharray="2 1.5" />);
                cells.push(
                  screenText(x + entryW / 2, y, hexDigits((memRead(comp, addr) & mask) >>> 0, w), w > 24 && cols === 1 ? 6.5 : 7, `v${half}${addr}`, {
                    fill: filled ? (cadTheme === 'dark' ? '#0f172a' : '#ffffff') : undefined,
                    className: `${filled ? '' : gateTextClass} select-none`,
                  })
                );
              }
            }
          });
        }
        const inside = (
          <g key="mem" transform={unturn}>
            {!quarter && <line x1={sx0 + 28} y1={sy0 + SH / 2} x2={sx0 + SW - 28} y2={sy0 + SH / 2} stroke={grey} strokeWidth={0.6} strokeDasharray="3 3" opacity={0.7} />}
            {cells}
            <title>{text(comp.type, 'draw.dualRamTitle', { size: ramSizeText(addrBits), w })}</title>
          </g>
        );
        return { labels, inside };
      }
      // RAM / ROM: port labels (OE, WE, CLR, BE) and four rows of words
      labels.push(portLabel('a', 'A', false), portLabel('d', 'D', false), portLabel('din', 'DIN', false));
      labels.push(portLabel('oe', 'OE', false), portLabel('clr', 'CLR', false), portLabel('we', 'WE', false));
      for (let i = 0; i < 4; i++) labels.push(portLabel(`be${i}`, `BE${i}`, true));
      if (!edge && comp.type === 'ram') labels.push(<g key="lvl">{textAt(70, 72, trig === 'high' ? 'C=1' : 'C=0', 5.5, 'lv')}</g>);
      const cur = comp.state.memCurrent ?? -1;
      const kind = comp.type === 'rom' ? 'ROM' : 'RAM';
      if (quarter) {
        const cx = sx0 + SW / 2;
        const cy = sy0 + SH / 2;
        cells.push(screenText(cx, cy - 20, kind, 8, 'k', { fontWeight: 'bold' }), screenText(cx, cy - 8, `${ramSizeText(addrBits)}×${w}`, 6.5, 's', { fill: grey, className: 'select-none' }));
        if (cur >= 0 && cur < words) {
          cells.push(screenText(cx, cy + 8, `@${hexDigits(cur, addrBits)}`, 6.5, 'ca', { fill: grey, className: 'select-none' }));
          cells.push(screenText(cx, cy + 19, hexDigits((memRead(comp, cur) & mask) >>> 0, w), 7.5, 'cv', { fontWeight: 'bold' }));
        }
      } else {
        const cols = addrBits <= 12 ? (w <= 4 ? 8 : w <= 8 ? 4 : w <= 16 ? 2 : 1) : w <= 8 ? 2 : 1;
        const boxX = addrBits <= 12 ? 40 : 60;
        const boxW = addrBits <= 12 ? 80 : 65;
        // Port labels on the screen's top / bottom edge push the table; both there make it shorter
        const sideHas = (keys: string[]) => keys.some((k) => has(k));
        const controls = sideHas(['we', 'clk', 'oe', 'clr']) || (!edge && comp.type === 'ram');
        const bytes = sideHas(['be0']);
        const topBusy = rot === 180 ? controls : bytes;
        const bottomBusy = rot === 180 ? bytes : controls;
        const rowH = topBusy && bottomBusy ? 12 : 15;
        const boxY = topBusy ? 13 : 5;
        const rows = Math.ceil(words / cols);
        // the current word stays in view; walking forward it sits on the bottom row
        const top = cur < 0 ? 0 : Math.max(0, Math.min(Math.floor(cur / cols) - 3, rows - 4));
        const entryW = boxW / cols;
        cells.push(<rect key="tbl" x={boxX} y={boxY} width={boxW} height={rowH * 4} fill="none" stroke={strokeColor} strokeWidth={0.8} />);
        for (let r = 0; r < 4 && top + r < rows; r++) {
          const rowAddr = (top + r) * cols;
          const y = boxY + rowH * r + rowH / 2;
          cells.push(screenText(boxX - 2, y, hexDigits(rowAddr, addrBits), 6, `a${r}`, { textAnchor: 'end', fill: grey, className: 'select-none' }));
          for (let c = 0; c < cols && rowAddr + c < words; c++) {
            const addr = rowAddr + c;
            const x = boxX + entryW * c;
            const isCur = addr === cur;
            if (isCur) cells.push(<rect key={`h${addr}`} x={x} y={boxY + rowH * r} width={entryW} height={rowH} fill={cadTheme === 'dark' ? '#e2e8f0' : '#1e293b'} />);
            cells.push(
              screenText(x + entryW / 2, y, hexDigits((memRead(comp, addr) & mask) >>> 0, w), w > 24 && cols === 1 ? 6.5 : 7, `v${addr}`, {
                fill: isCur ? (cadTheme === 'dark' ? '#0f172a' : '#ffffff') : undefined,
                className: `${isCur ? '' : gateTextClass} select-none`,
              })
            );
          }
        }
      }
      const inside = (
        <g key="mem" transform={unturn}>
          {cells}
          <title>{`${kind} ${ramSizeText(addrBits)} × ${w} bit`}</title>
        </g>
      );
      return { labels, inside };
    },
  });
}

// ---- The part

/** A RAM, ROM or dual-port RAM: `id` is one of the three */
/**
 * The roles of a memory's inputs (stepRam): the clocks, the clear acting at any time; the address, data, enables
 * and byte enables reach the outputs or the words at any time on some setting (an asynchronous read or write), so
 * they count as level. A ROM, and a RAM or dual-port RAM with an edge trigger and no bidirectional bus, flattens with
 * its level pins as a gate's inputs (PartEdge.levelAsGate): they reach the outputs at once (the read, the output
 * enable) and the words only at a clock's edge (v6, docs/design/v6-hdl-to-gates.md section 6.3)
 */
const RAM_EDGE = edgeByKey(
  { clk: 'clock', clk1: 'clock', clr: 'async' },
  (k) => (['a', 'a1', 'din', 'din1', 'dio', 'dio1', 'oe', 'oe1', 'we', 'we1'].includes(k) || family(k, 'be') ? 'level' : undefined),
  (c) => {
    if (c.type === 'rom') return true;
    const cfg = getRamConfig(c);
    return (cfg.trigger === 'rising' || cfg.trigger === 'falling') && cfg.dataBus !== 'bidir';
  },
  true,
);

export function ramPartOf(id: PartId & RamType): PartDefinition {
  const writable = id !== 'rom';
  return {
    id,
    category: 'sequential',
    group: 'memory',
    ...ramDefaults(id),
    create: (comp) => placeRamPins(configureRamPins(comp, {})),
    size: (comp) => {
      const l = ramLayout(comp);
      return { width: l.width, height: l.height };
    },
    pinPoints: ramPinPoints,
    attributes: ROWS[id],
    // memory delay
    delay: () => 10,
    kernel: { compile: compileRam },
    edge: RAM_EDGE,
    simulate: (comp, ctx) => {
      stepRam(comp, comp.inputs.map((p, i) => ctx.readBits(i, p.width ?? 1))).forEach((bits, i) => ctx.setBitsOut(i, bits));
    },
    hdl: ramHdl,
    hdlIo: { canFloat: () => true },
    // RAM / ROM: D; dual-port RAM: D0 and D1
    chrono: {
      rows: (c, name) =>
        (id === 'dualRam' ? [0, 1] : [0]).map((oi) => {
          const o = c.outputs[oi];
          const w = o?.width ?? 1;
          const value: SignalValue | SignalValue[] = w > 1 ? (o?.bits ? [...o.bits] : Array<SignalValue>(w).fill('X')) : o?.value ?? 0;
          return { key: `${c.id}_q${oi ? oi : ''}`, name: `${name} ${oi ? 'D1' : id === 'dualRam' ? 'D0' : 'D'}${w > 1 ? `[${w}]` : ''}`, kind: 'state', width: w, value };
        }),
    },
    analysis: {
      // A ROM is other logic; a RAM holds state, and starts a new timing path only with a clocked read
      ...(writable ? { role: 'sequential' as const } : {}),
      breaksPath: ramSyncRead,
      transistors: (c, ctx) => ramTransistors(c, ctx.wired),
      groupName: (c, ctx) => {
        const detail = ramGroupDetail(c, ctx.wired);
        return detail ? `${c.type.toUpperCase()} (${detail})` : c.type.toUpperCase();
      },
    },
    test: { hasState: true },
    draw: drawRam,
  };
}
