import type { CircuitComponentInstance, CircuitWire } from '../types/circuit';
import { EXTRA_SWITCH_TYPES, clockLevelAt, getClockConfig, getPorConfig, pgTick, portPokeOf, resetPgState, simulateCircuit } from './circuitEngine';
import { getTopLevelPorts, getTopModuleName, type PortDecl } from './hdlGenerator';
import { cellText, circuitHasState, parseTestVector, type TvRow, type TvSignal } from './testVectorRunner';
import { getPart } from '../parts';

/*
 * HDL testbenches from test vectors (Aşama 3i). The testbench instantiates the module that generateVerilog /
 * generateVHDL write for the same circuit and runs the test vector the way the in-app runner and
 * Logisim-evolution do (testVectorRunner):
 *
 * - every step: on a step that continues a sequence every clock toggles first and the circuit settles, then the
 *   step's inputs are applied, the circuit settles again and the output and clock columns are checked;
 * - a reset (new <set>, or a combinational row) puts the circuit back in its power-up state. HDL cannot reset a
 *   module that has no reset port, so a circuit with memory gets a fresh instance of the module per reset (its
 *   own stimulus signals; the others stay untouched). Up to MAX_INSTANCES; beyond that one instance runs all
 *   steps and the state is not reset between them (noted in the file). A circuit without memory needs only
 *   the inputs and clocks put back.
 *
 * The power-up state is the generated HDL's: memory parts at 0, RAM / ROM at their contents, inputs that have
 * no column at their canvas values, clocks at their tick-0 level (0 unless a phase offset makes it 1), which is
 * the runner's reset state too.
 */

export const MAX_INSTANCES = 128;
const STEP_NS = 10;

type Bit = 0 | 1 | 'X' | 'Z';

export interface TestbenchOutput {
  /** The testbench source (empty when the vector could not be read) */
  code: string;
  /** Name of the testbench module / entity */
  name: string;
  errors: string[];
  notes: string[];
}

interface TbPlan {
  top: string;
  name: string;
  ports: PortDecl[];
  columns: TvSignal[];
  rows: TvRow[];
  /** Rows of each module instance, in order */
  groups: number[][];
  /** Power-up value of every input port (LSB first) */
  held: Map<string, Bit[]>;
  /** Port names that are clocks */
  clocks: string[];
  /** Per clock: does its level change on the tick before a row? (indexed like rows; false on reset rows).
   *  A clock with high / low durations or a phase keeps its level over some ticks, as in the runner. */
  clockFlips: Map<string, boolean[]>;
  /** Is a row a reset (start of a sequence / combinational row)? */
  resets: boolean[];
  /** One instance runs everything although the circuit has memory */
  merged: boolean;
  notes: string[];
}

function plan(
  circuitName: string,
  components: CircuitComponentInstance[],
  wires: CircuitWire[],
  text: string
): { plan?: TbPlan; errors: string[] } {
  const tv = parseTestVector(components, wires, text);
  if (tv.errors.length > 0) return { errors: tv.errors };
  const bad = tv.rows.flatMap((r) => [
    ...r.errors.map((e) => `Satır ${r.line}: ${e}`),
    ...r.cells.flatMap((c) => (c.kind === 'bad' ? [`Satır ${r.line}: ${c.msg}`] : [])),
  ]);
  if (bad.length > 0) return { errors: bad };
  if (tv.rows.length === 0) return { errors: ['Test vektöründe satır yok.'] };

  const top = getTopModuleName(circuitName);
  const ports = getTopLevelPorts(circuitName, components, wires);
  const notes: string[] = [];

  // Power-up input values: the canvas values (settled), clocks 0, a three-state input pin floating (as the
  // runner's reset leaves it)
  const canvas = simulateCircuit(components.map((c) => ({ ...c, inputs: c.inputs.map((p) => ({ ...p })), outputs: c.outputs.map((p) => ({ ...p })), state: { ...c.state } })), wires).components;
  const held = new Map<string, Bit[]>();
  const clocks: string[] = [];
  const clockCfg = new Map<string, ReturnType<typeof getClockConfig>>();
  const generators: string[] = [];
  for (const p of ports) {
    if (p.dir !== 'in') continue;
    if (p.source?.type === 'clock') {
      clocks.push(p.name);
      const src = components.find((c) => c.id === p.source?.compId);
      clockCfg.set(p.name, getClockConfig(src ?? ({ state: {} } as CircuitComponentInstance)));
      held.set(p.name, [clockLevelAt(0, clockCfg.get(p.name)!) ? 1 : 0]);
      continue;
    }
    if (p.source?.type === 'programmableGenerator') {
      // Driven like a clock: 0 at power-up, then the level each tick of the runner gives it (flips below)
      generators.push(p.name);
      held.set(p.name, [0]);
      continue;
    }
    const comp = canvas.find((c) => c.id === p.source?.compId);
    const pins = p.source?.pins ?? [];
    const pinOf = (id: string) => comp?.outputs.find((q) => q.id === id) ?? comp?.inputs.find((q) => q.id === id);
    let bits: Bit[];
    const ownHeld = comp && getPart(comp.type)?.test?.held;
    // A part of the component registry says what its port holds
    if (comp && ownHeld) bits = ownHeld(comp, p.width);
    else if (comp?.type === 'switch' && comp.state.pinTristate) bits = Array<Bit>(p.width).fill('Z');
    // A power-on reset is held at the level of its pulse, as the test runner's reset leaves it
    else if (comp?.type === 'powerOnReset') bits = [getPorConfig(comp).startHigh ? 1 : 0];
    // A pass / two-way switch's lever is held where it is on the canvas (a test vector cannot move it)
    else if (comp && EXTRA_SWITCH_TYPES.has(comp.type)) bits = [comp.state.switchClosed ? 1 : 0];
    else if (comp?.type === 'portIo') bits = Array.from({ length: p.width }, (_, k) => portPokeOf(comp, k) as Bit);
    // A real-time clock's one port is its outputs side by side (T[31:0], then T[63:32])
    else if (comp?.type === 'realTimeClock')
      bits = pins.flatMap((id) => {
        const q = pinOf(id);
        return Array.from({ length: q?.width ?? 1 }, (_, k): Bit => (q?.bits?.[k] === 1 ? 1 : 0));
      });
    else if (pins.length === 1 && p.width > 1) {
      const q = pinOf(pins[0]);
      bits = Array.from({ length: p.width }, (_, k) => (q?.bits?.[k] === 1 ? 1 : 0));
    } else bits = Array.from({ length: p.width }, (_, k) => (pins[k] && pinOf(pins[k])?.value === 1 ? 1 : 0));
    held.set(p.name, bits);
  }

  // Resets and module instances
  const resets: boolean[] = [];
  let curSet = -1;
  let curSeq = 0;
  for (const r of tv.rows) {
    resets.push(r.seq === 0 || curSeq === 0 || r.set !== curSet);
    curSet = r.set;
    curSeq = r.seq;
  }
  // The runner gives every clock one tick before each row that is no reset; a reset is tick 0
  const clockFlips = new Map<string, boolean[]>();
  for (const name of clocks) {
    const cfg = clockCfg.get(name)!;
    let tick = 0;
    clockFlips.set(
      name,
      resets.map((reset) => {
        if (reset) {
          tick = 0;
          return false;
        }
        tick += 1;
        return clockLevelAt(tick, cfg) !== clockLevelAt(tick - 1, cfg);
      })
    );
  }
  // A programmable generator starts over at a reset and takes one tick before each other row, as in the runner
  for (const name of generators) {
    const src = components.find((c) => c.id === ports.find((p) => p.name === name)?.source?.compId);
    const fresh = () => {
      const st = { ...(src?.state ?? {}) };
      resetPgState(st);
      return { ...(src as CircuitComponentInstance), state: st };
    };
    let g = fresh();
    clockFlips.set(
      name,
      resets.map((reset) => {
        if (reset) {
          g = fresh();
          return false;
        }
        const before = !!g.state.on;
        g = pgTick(g);
        return !!g.state.on !== before;
      })
    );
    clocks.push(name);
  }
  if (generators.length > 0)
    notes.push(`Programlanabilir üreteç portları (${generators.join(', ')}) saat gibi sürülür: sıfırlamada 0, sonraki her satırdan önce bir tik.`);
  const stateful = circuitHasState(components.filter((c) => c.type !== 'clock'));
  let groups: number[][] = [];
  if (stateful) {
    tv.rows.forEach((_, i) => {
      if (resets[i] || groups.length === 0) groups.push([]);
      groups[groups.length - 1].push(i);
    });
  } else groups = [tv.rows.map((_, i) => i)];
  let merged = false;
  if (groups.length > MAX_INSTANCES) {
    merged = true;
    groups = [tv.rows.map((_, i) => i)];
    notes.push(
      `Devrede bellek var ve test ${resets.filter(Boolean).length} kez sıfırlanıyor; ${MAX_INSTANCES} örnekten fazlası yerine tek modül örneği kullanıldı, sıfırlamalar arasında durum korunur (uygulama içi koşturucudan farklı olabilir).`
    );
  }
  const drivesUnknown = tv.rows.some((r) =>
    r.cells.some((c, i) => tv.columns[i].role === 'in' && (c.kind === 'float' || (c.kind === 'val' && c.bits.some((b) => b !== 0 && b !== 1))))
  );
  if (drivesUnknown) {
    notes.push("Bazı girişler x ya da <float> ile sürülüyor: HDL'de E (kısa devre) değeri yok, simülatörün E verdiği yerde HDL x verir; bu satırların sonucu farklı olabilir.");
  }
  if (components.some((c) => c.type === 'asciiKeyboard')) {
    notes.push("ASCII klavye HDL'de giriş portudur (veri ve strobe tuvaldeki değerinde tutulur); klavyenin CLR ile strobe'u temizlemesi modellenmez.");
  }
  if (components.some((c) => c.type === 'keyboard' || c.type === 'telnet')) {
    notes.push(
      "Klavye / Telnet HDL'de giriş portudur (OUT ve AV tuvaldeki değerinde tutulur); tamponun okundukça ilerlemesi modellenmez, uygulama içi koşturucudan farklı olabilir."
    );
  }
  if (components.some((c) => c.type === 'random' && !(c.state.randomSeed ?? 0))) {
    notes.push('Tohumu 0 olan rastgele sayı üreteci simülatörde her açılışta farklı başlar; beklenen değerleri tutmayabilir.');
  }
  // Notes of component-registry parts, once per part type, in the order the types first appear
  for (const type of new Set(components.map((c) => c.type))) {
    const note = getPart(type)?.test?.benchNote;
    if (note) notes.push(note());
  }
  const name = `${top}_tb`;
  return { plan: { top, name, ports, columns: tv.columns, rows: tv.rows, groups, held, clocks, clockFlips, resets, merged, notes }, errors: [] };
}

const msbText = (bits: Bit[]) =>
  bits
    .slice()
    .reverse()
    .map((b) => (b === 0 || b === 1 ? String(b) : b === 'Z' ? 'z' : 'x'))
    .join('');

// An input bit given as x is Logisim's unknown, i.e. floating: drive it as z (a pull on the net then wins)
const driven = (bits: Bit[]): Bit[] => bits.map((b) => (b === 'X' ? 'Z' : b));

// ---------------------------------------------------------------------------------------------------------
// Verilog

const vLit = (bits: Bit[]) => `${bits.length}'b${msbText(bits)}`;

/** A Verilog-2001 testbench for the module generateVerilog writes for this circuit */
export function generateVerilogTestbench(
  circuitName: string,
  components: CircuitComponentInstance[],
  wires: CircuitWire[],
  vectorText: string
): TestbenchOutput {
  const { plan: P, errors } = plan(circuitName, components, wires, vectorText);
  if (!P) return { code: '', name: '', errors, notes: [] };
  const L: string[] = [];
  const sig = (g: number, port: string) => `g${g}_${port}`;
  const decl = (w: number) => (w > 1 ? `[${w - 1}:0] ` : '');

  L.push('// =============================================================================');
  L.push('// Generated by LogicDesign Studio: test vector testbench');
  L.push(`// Testbench of module ${P.top} (simulate together with the generated design file)`);
  L.push(`// Date: ${new Date().toISOString()}`);
  L.push('// Standard: IEEE 1364-2001 (Verilog HDL)');
  L.push('// =============================================================================');
  L.push('// Her adım: sıralı bir testin devamıysa önce tüm saatler terslenir ve devre oturur, sonra adımın');
  L.push('// girişleri verilir, devre yine oturur ve çıkış / saat sütunları denetlenir. Sıfırlama (yeni <set> ya da');
  L.push(P.groups.length > 1 ? '// kombinasyonel satır) yeni bir modül örneğiyle yapılır: her örnek açılış durumundan başlar.' : '// kombinasyonel satır) girişleri ve saatleri açılış değerine döndürür.');
  for (const n of P.notes) L.push(`// NOT: ${n}`);
  L.push('`timescale 1ns / 1ps');
  L.push('');
  L.push(`module ${P.name};`);
  L.push('  integer n_pass, n_fail;');
  L.push('  reg row_ok;');
  L.push('');
  // Every bit of a value unknown or floating (expected <float>)
  L.push('  function all_unknown;');
  L.push('    input [31:0] v;');
  L.push('    input integer w;');
  L.push('    integer k;');
  L.push('    begin');
  L.push('      all_unknown = 1\'b1;');
  L.push("      for (k = 0; k < w; k = k + 1) if (v[k] === 1'b0 || v[k] === 1'b1) all_unknown = 1'b0;");
  L.push('    end');
  L.push('  endfunction');
  L.push('');

  P.groups.forEach((_, g) => {
    L.push(`  // Modül örneği ${g}`);
    for (const p of P.ports) {
      if (p.dir === 'in') L.push(`  reg ${decl(p.width)}${sig(g, p.name)} = ${vLit(P.held.get(p.name)!)};`);
      else L.push(`  wire ${decl(p.width)}${sig(g, p.name)};`);
    }
    L.push(`  ${P.top} dut${g} (`);
    L.push(P.ports.map((p) => `    .${p.name}(${sig(g, p.name)})`).join(',\n'));
    L.push('  );');
    L.push('');
  });

  L.push('  initial begin');
  L.push('    n_pass = 0;');
  L.push('    n_fail = 0;');
  L.push(`    #${STEP_NS}; // açılış: devre oturur (t = 0'daki x -> 0/1 geçişleri kenar sayılmaz)`);
  P.groups.forEach((rows, g) => {
    rows.forEach((ri, k) => {
      const row = P.rows[ri];
      L.push(`    // satır ${row.line}${row.set ? ` (set ${row.set}, seq ${row.seq})` : ''}`);
      if (P.resets[ri] && k > 0) {
        // Same instance (no memory, or merged): inputs and clocks back to their power-up values
        for (const p of P.ports) if (p.dir === 'in') L.push(`    ${sig(g, p.name)} = ${vLit(P.held.get(p.name)!)};`);
        L.push(`    #${STEP_NS};`);
      } else if (!P.resets[ri]) {
        for (const c of P.clocks) if (P.clockFlips.get(c)![ri]) L.push(`    ${sig(g, c)} = ~${sig(g, c)};`);
        L.push(`    #${STEP_NS};`);
      }
      P.columns.forEach((col, i) => {
        if (col.role !== 'in') return;
        const cell = row.cells[i];
        if (cell.kind === 'val') L.push(`    ${sig(g, col.name)} = ${vLit(driven(cell.bits))};`);
        else if (cell.kind === 'float') L.push(`    ${sig(g, col.name)} = ${col.width}'b${'z'.repeat(col.width)};`);
      });
      L.push(`    #${STEP_NS};`);
      L.push("    row_ok = 1'b1;");
      P.columns.forEach((col, i) => {
        if (col.role === 'in') return;
        const cell = row.cells[i];
        const s = sig(g, col.name);
        const show = `$display("HATA satır %0d: ${col.name} = %b, beklenen ${cellText(cell, col.width)}", ${row.line}, ${s});`;
        if (cell.kind === 'float') L.push(`    if (!all_unknown(${s}, ${col.width})) begin ${show} row_ok = 1'b0; end`);
        else if (cell.kind === 'val') {
          const mask = cell.bits.map((b): Bit => (b === 'X' ? 0 : 1));
          const exp = cell.bits.map((b): Bit => (b === 1 ? 1 : 0));
          const cond = mask.every((b) => b === 1) ? `${s} !== ${vLit(exp)}` : `(${s} & ${vLit(mask)}) !== ${vLit(exp)}`;
          if (mask.some((b) => b === 1)) L.push(`    if (${cond}) begin ${show} row_ok = 1'b0; end`);
        }
      });
      L.push('    if (row_ok) n_pass = n_pass + 1; else n_fail = n_fail + 1;');
    });
  });
  L.push('    $display("Geçen: %0d, Hatalı: %0d", n_pass, n_fail);');
  L.push('    $finish;');
  L.push('  end');
  L.push('endmodule');
  return { code: L.join('\n') + '\n', name: P.name, errors: [], notes: P.notes };
}

// ---------------------------------------------------------------------------------------------------------
// VHDL

// Literal of LSB-first bits: '0' for one bit, "01XZ" for a vector; `dc` writes don't care bits as '-'
const hLit = (bits: Bit[], dc = false) => {
  const t = bits
    .slice()
    .reverse()
    .map((b) => (b === 0 || b === 1 ? String(b) : b === 'Z' ? 'Z' : dc ? '-' : 'X'))
    .join('');
  return bits.length === 1 ? `'${t}'` : `"${t}"`;
};

/**
 * A VHDL testbench (VHDL-93 and VHDL-2008) for the entity generateVHDL writes for this circuit. Report strings
 * are ASCII: VHDL string literals are Latin-1.
 */
export function generateVhdlTestbench(
  circuitName: string,
  components: CircuitComponentInstance[],
  wires: CircuitWire[],
  vectorText: string
): TestbenchOutput {
  const { plan: P, errors } = plan(circuitName, components, wires, vectorText);
  if (!P) return { code: '', name: '', errors, notes: [] };
  const L: string[] = [];
  const sig = (g: number, port: string) => `g${g}_${port}`;
  const typ = (w: number) => (w > 1 ? `std_logic_vector(${w - 1} downto 0)` : 'std_logic');
  const ascii = (t: string) => t.normalize('NFKD').replace(/ı/g, 'i').replace(/[^\x20-\x7e]/g, '').replace(/"/g, "'");

  L.push('-- =============================================================================');
  L.push('-- Generated by LogicDesign Studio: test vector testbench');
  L.push(`-- Testbench of entity ${P.top} (simulate together with the generated design file)`);
  L.push(`-- Date: ${new Date().toISOString()}`);
  L.push('-- Standard: IEEE 1076-1993 / 1076-2008 (VHDL)');
  L.push('-- =============================================================================');
  L.push('-- Her adım: sıralı bir testin devamıysa önce tüm saatler terslenir ve devre oturur, sonra adımın');
  L.push('-- girişleri verilir, devre yine oturur ve çıkış / saat sütunları denetlenir. Sıfırlama (yeni <set> ya da');
  L.push(P.groups.length > 1 ? '-- kombinasyonel satır) yeni bir entity örneğiyle yapılır: her örnek açılış durumundan başlar.' : '-- kombinasyonel satır) girişleri ve saatleri açılış değerine döndürür.');
  for (const n of P.notes) L.push(`-- NOT: ${n}`);
  L.push('');
  L.push('library IEEE;');
  L.push('use IEEE.STD_LOGIC_1164.ALL;');
  L.push('use IEEE.NUMERIC_STD.ALL;');
  L.push('');
  L.push(`entity ${P.name} is`);
  L.push(`end entity ${P.name};`);
  L.push('');
  L.push(`architecture sim of ${P.name} is`);
  // Every bit unknown or floating (expected <float>); bits as text for the reports
  L.push('  function all_unknown(v : std_logic_vector) return boolean is');
  L.push('  begin');
  L.push("    for k in v'range loop");
  L.push("      if to_X01(v(k)) /= 'X' then return false; end if;");
  L.push('    end loop;');
  L.push('    return true;');
  L.push('  end function;');
  L.push('  function all_unknown(v : std_logic) return boolean is');
  L.push('  begin');
  L.push("    return to_X01(v) = 'X';");
  L.push('  end function;');
  L.push('  function img(v : std_logic_vector) return string is');
  L.push("    variable s : string(1 to v'length);");
  L.push('    variable k : integer := 1;');
  L.push('  begin');
  L.push("    for i in v'range loop");
  L.push("      s(k) := std_logic'image(v(i))(2);");
  L.push('      k := k + 1;');
  L.push('    end loop;');
  L.push('    return s;');
  L.push('  end function;');
  L.push('  function img(v : std_logic) return string is');
  L.push('  begin');
  L.push("    return std_logic'image(v)(2 to 2);");
  L.push('  end function;');
  P.groups.forEach((_, g) => {
    L.push(`  -- entity örneği ${g}`);
    for (const p of P.ports) {
      const init = p.dir === 'in' ? ` := ${hLit(P.held.get(p.name)!)}` : '';
      L.push(`  signal ${sig(g, p.name)} : ${typ(p.width)}${init};`);
    }
  });
  L.push('begin');
  P.groups.forEach((_, g) => {
    L.push(`  dut${g}: entity work.${P.top} port map (`);
    L.push(P.ports.map((p) => `    ${p.name} => ${sig(g, p.name)}`).join(',\n'));
    L.push('  );');
  });
  L.push('');
  L.push('  stim: process');
  L.push('    variable n_pass, n_fail : integer := 0;');
  L.push('    variable row_ok : boolean;');
  L.push('  begin');
  L.push(`    wait for ${STEP_NS} ns; -- açılış: devre oturur`);
  P.groups.forEach((rows, g) => {
    rows.forEach((ri, k) => {
      const row = P.rows[ri];
      L.push(`    -- satır ${row.line}${row.set ? ` (set ${row.set}, seq ${row.seq})` : ''}`);
      if (P.resets[ri] && k > 0) {
        for (const p of P.ports) if (p.dir === 'in') L.push(`    ${sig(g, p.name)} <= ${hLit(P.held.get(p.name)!)};`);
        L.push(`    wait for ${STEP_NS} ns;`);
      } else if (!P.resets[ri]) {
        for (const c of P.clocks) if (P.clockFlips.get(c)![ri]) L.push(`    ${sig(g, c)} <= not ${sig(g, c)};`);
        L.push(`    wait for ${STEP_NS} ns;`);
      }
      P.columns.forEach((col, i) => {
        if (col.role !== 'in') return;
        const cell = row.cells[i];
        if (cell.kind === 'val') L.push(`    ${sig(g, col.name)} <= ${hLit(driven(cell.bits))};`);
        else if (cell.kind === 'float') L.push(`    ${sig(g, col.name)} <= ${hLit(Array<Bit>(col.width).fill('Z'))};`);
      });
      L.push(`    wait for ${STEP_NS} ns;`);
      L.push('    row_ok := true;');
      P.columns.forEach((col, i) => {
        if (col.role === 'in') return;
        const cell = row.cells[i];
        const s = sig(g, col.name);
        const show = `report "HATA satir ${row.line}: ${col.name} = " & img(${s}) & ", beklenen ${ascii(cellText(cell, col.width))}" severity error; row_ok := false;`;
        if (cell.kind === 'float') L.push(`    if not all_unknown(${s}) then ${show} end if;`);
        else if (cell.kind === 'val' && cell.bits.some((b) => b !== 'X')) L.push(`    if not std_match(${s}, ${hLit(cell.bits, true)}) then ${show} end if;`);
      });
      L.push('    if row_ok then n_pass := n_pass + 1; else n_fail := n_fail + 1; end if;');
    });
  });
  L.push('    report "Gecen: " & integer\'image(n_pass) & ", Hatali: " & integer\'image(n_fail);');
  L.push('    wait;');
  L.push('  end process;');
  L.push('end architecture sim;');
  return { code: L.join('\n') + '\n', name: P.name, errors: [], notes: P.notes };
}

