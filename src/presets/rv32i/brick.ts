// The Brick Game device: a classic monochrome handheld brick game (a 10 x 20 dot field, a 4 x 4 "next" matrix,
// segment digits, six buttons, a buzzer) around the RV32I CPU, built in six steps, one preset each. Every step is
// the one before it with more parts, and every part is one a student can place from the toolbox: the CPU IC, ROM,
// RAM, splitters, decoders, gates, multiplexers, registers, a counter, dot matrices, hex digits, buttons and a
// buzzer. The address decoding is plain logic on the sheet (no bus IC): memory map in brickMap.ts, the guide in
// docs/brick-game.md.
//
//   1  processor and memory: clock, RESET, HALTED, the CPU IC, ROM, RAM, the region decoder (address bits 31:28),
//      and one 10-bit output register that every store to the I/O region writes, shown on a 10-dot row
//   2  the play field: the slot decoder (address bits 6:2) and 20 row registers driving the 10 x 20 field
//   3  input and time: the six buttons (KEYS) and the cycle counter (TIMER), read through two multiplexers
//   4  numbers: SCORE, HI-SCORE, LEVEL and LINES registers on hex digits (the program writes BCD)
//   5  sound: the SOUND register and the buzzer
//   6  the complete device: the 4 x 4 "next" matrix
//
// The device clock has its own rate (BRICK_CLOCK_HZ, whatever the toolbar's clock is): the programs count their
// frames in cycles of it, so a game keeps its speed when the app reaches that rate and runs slower, never skipping,
// when it does not. The CPU, the memories and the I/O registers all take the "CPU clock" (the clock while not
// HALTED). The parts keep the template's labels (IMEM, DMEM, RESET, HALTED, CPU), so the program window loads and
// the debugger reads this circuit as it does the template.
import type { CircuitComponentInstance, CustomSubcircuit } from '../../types/circuit';
import { configureIo, configureMem, configureRam, getComponentSize } from '../../utils/componentModel';
import { Sheet, type Pin } from './sheet';
import { rv32iReferenceCpu } from './skeleton';
import { memPagesOf, type Rv32iTemplate } from './template';
import { RV32I_DEMO_WORDS } from './demo';
import type { BrickImage } from './brickImages';
import { RV32I_LABELS, RV32I_MEM_ADDR_BITS, RV32I_SKELETON_LABELS } from './memoryMap';
import { BRICK_CLOCK_HZ, BRICK_CPU_IC_ID, BRICK_DIGITS, BRICK_FIELD, BRICK_KEYS, BRICK_NEXT, BRICK_PART_IDS, BRICK_SLOT } from './brickMap';

type C = CircuitComponentInstance;

// (Only functions and imports at the top level: circuitEngine builds the presets while it loads, and imports this
// module in a cycle, so a top-level const here could still be uninitialised then.)

/** The working CPU IC under an id of its own (BRICK_CPU_IC_ID) */
function brickCpu(): CustomSubcircuit[] {
  const [cpu, ...units] = rv32iReferenceCpu();
  return [{ ...cpu, id: BRICK_CPU_IC_ID }, ...units];
}

function digitId(name: string, i: number): string {
  return `${name.toLowerCase()}${i}`;
}
function keyId(name: string): string {
  return `key_${name.toLowerCase()}`;
}

/**
 * The device after `step` (1-6) with `program` in the ROM, or with `image` loaded as the program window loads a
 * program (ROM and RAM contents kept for RESET, the symbols for the debugger)
 */
export function rv32iBrick(step: number, program: readonly number[] = RV32I_DEMO_WORDS, data: readonly number[] = [], image?: BrickImage): Rv32iTemplate {
  const [cpuDef, ...units] = brickCpu();
  const s = new Sheet('rv');

  // ---- clock, reset, halt: the CPU clock runs while HALTED is 0 ----
  s.col(0);
  const clkPart = s.add('clock', { label: 'CLK', id: 'clk', state: { clockRateHz: BRICK_CLOCK_HZ } });
  const rst: Pin = [s.add('pushbutton', { label: RV32I_LABELS.reset, id: 'reset' }), 'out'];
  const haltReg = s.add('register', { label: RV32I_LABELS.halt, id: 'halted', configure: (c) => configureMem(c, { width: 1 }) });
  const run = s.not([haltReg, 'q']);
  const clk = s.gate('and', [[clkPart, 'out'], run], 1, [], 'CPU clock');

  // ---- the CPU, the ROM ----
  s.col(1);
  const cpu = s.ic(cpuDef, RV32I_SKELETON_LABELS.cpu, 'cpu');
  s.link(clk, cpu.in('clk'));
  s.link(rst, cpu.in('rst'));
  s.col(0);
  s.link(s.constant(1, 1, '1'), [haltReg, 'd']);
  s.link(clk, [haltReg, 'clk']);
  s.link(rst, [haltReg, 'clr']);
  s.link(cpu.out('halt'), [haltReg, 'en']);

  s.col(2);
  const [iWord] = s.slice(cpu.out('iAddr'), 32, [[2, 2 + RV32I_MEM_ADDR_BITS - 1]], 'iAddr[15:2]');
  const rom = s.add('rom', {
    label: RV32I_LABELS.rom,
    id: 'imem',
    configure: (c) => configureRam(c, { addrWidth: RV32I_MEM_ADDR_BITS, dataWidth: 32 }),
    state: image ? { memPages: image.rom, loadedPages: image.rom, programSymbols: [...image.symbols] } : { memPages: memPagesOf(program) },
  });
  s.link(iWord, [rom, 'a']);
  s.link([rom, 'd'], cpu.in('iData'));

  // ---- address decoding: the region (bits 31:28) and, from step 2, the I/O slot (bits 6:2) ----
  s.col(3);
  const dAddr = cpu.out('dAddr');
  const we = cpu.out('we');
  const [dWord, region] = s.slice(dAddr, 32, [[2, 2 + RV32I_MEM_ADDR_BITS - 1], [28, 31]], 'word / region');
  const regions = s.decoder(region, 4, undefined, 'region');
  const ramSel = regions[1]; // 0x1xxx_xxxx
  const ioSel = regions[15]; // 0xFxxx_xxxx
  const ramWe = s.gate('and', [we, ramSel], 1, [], 'RAM write');
  const ioWe = s.gate('and', [we, ioSel], 1, [], 'I/O write');

  // ---- data RAM ----
  s.col(4);
  const ram = s.add('ram', {
    label: RV32I_LABELS.ram,
    id: 'dmem',
    configure: (c) => configureRam(c, { addrWidth: RV32I_MEM_ADDR_BITS, dataWidth: 32, byteEnables: true }),
    state: { ramAsyncRead: true, ...(image ? { memPages: image.ram, loadedPages: image.ram } : data.length ? { memPages: memPagesOf(data) } : {}) },
  });
  s.link(dWord, [ram, 'a']);
  s.link(cpu.out('dWrite'), [ram, 'din']);
  s.link(s.constant(1, 1, '1'), [ram, 'oe']);
  s.link(ramWe, [ram, 'we']);
  s.link(clk, [ram, 'clk']);
  s.slice(cpu.out('byteMask'), 4, [[0, 0], [1, 1], [2, 2], [3, 3]], 'byteMask').forEach((p, i) => s.link(p, [ram, `be${i}`]));

  // ---- the I/O registers ----
  const wdata = cpu.out('dWrite');
  /** A register of `width` bits taking the low bits of the store data on the CPU clock while `en` */
  const outReg = (label: string, id: string, width: number, en: Pin): Pin => {
    const [low] = s.slice(wdata, 32, [[0, width - 1]], `bits ${width - 1}:0`);
    const r = s.add('register', { label, id, configure: (c) => configureMem(c, { width }) });
    s.link(low, [r, 'd']);
    s.link(clk, [r, 'clk']);
    s.link(rst, [r, 'clr']);
    s.link(en, [r, 'en']);
    return [r, 'q'];
  };
  const panel: C[] = [];
  const show = (c: C): C => {
    panel.push(c);
    return c;
  };
  const LCD = { ioPanel: 'lcd' as const };

  if (step === 1) {
    // every store to the I/O region writes the one output register
    s.col(5);
    const q = outReg('LED ROW', 'ledrow_reg', BRICK_FIELD.cols, ioWe);
    s.col(9);
    const row = show(s.add('dotMatrix', { label: 'LED ROW', id: BRICK_PART_IDS.ledRow, configure: (c) => configureIo(c, { cols: BRICK_FIELD.cols, rows: 1, matrixInput: 'row' }), state: LCD }));
    s.link(q, [row, 'r0']);
  }

  let slots: Pin[] = [];
  if (step >= 2) {
    s.col(5);
    const [slot] = s.slice(dAddr, 32, [[2, 6]], 'slot = addr[6:2]');
    slots = s.decoder(slot, 5, ioWe, 'I/O slot');
    s.col(9);
    const field = show(
      s.add('dotMatrix', {
        label: 'FIELD',
        id: BRICK_PART_IDS.field,
        configure: (c) => configureIo(c, { cols: BRICK_FIELD.cols, rows: BRICK_FIELD.rows, matrixInput: 'row' }),
        state: LCD,
      })
    );
    for (let y = 0; y < BRICK_FIELD.rows; y++) {
      s.col(y < 10 ? 6 : 7);
      s.link(outReg(`ROW ${y}`, `row${y}`, BRICK_FIELD.cols, slots[BRICK_SLOT.FIELD + y]), [field, `r${y}`]);
    }
  }

  if (step >= 3) {
    // KEYS (an even slot) and TIMER (an odd one): address bit 2 picks; the RAM or the I/O by the region
    s.col(8);
    const keys = BRICK_KEYS.map((k): [Pin, number] => [[show(s.add('pushbutton', { label: k, id: keyId(k) })), 'out'], 1]);
    const keyBits = s.concat(keys, 'KEYS');
    const keyWord = s.extend(keyBits, BRICK_KEYS.length, 32, 'zero', 'KEYS');
    const timer = s.add('counter', { label: 'TIMER', id: 'timer', configure: (c) => configureMem(c, { width: 32 }) });
    s.link(clk, [timer, 'clk']);
    s.link(rst, [timer, 'clr']);
    s.link(s.constant(0, 1, '0'), [timer, 'ld']);
    s.link(s.constant(1, 1, '1'), [timer, 'ct']);
    s.link(s.constant(1, 1, '1'), [timer, 'ud']);
    s.col(4);
    const a2 = s.bit(dAddr, 32, 2);
    const ioRead = s.mux(a2, 1, [keyWord, [timer, 'q']], 32, 'I/O read');
    s.link(s.mux(ioSel, 1, [[ram, 'd'], ioRead], 32, 'load source'), cpu.in('dRead'));
  } else {
    // nothing to read but the RAM yet
    s.link([ram, 'd'], cpu.in('dRead'));
  }

  if (step >= 4) {
    for (const name of ['SCORE', 'HISCORE', 'LEVEL', 'LINES'] as const) {
      const digits = BRICK_DIGITS[name];
      s.col(8);
      const q = outReg(name, name.toLowerCase(), 4 * digits, slots[BRICK_SLOT[name]]);
      const nibbles = s.slice(q, 4 * digits, Array.from({ length: digits }, (_, i) => [4 * i, 4 * i + 3] as const), `${name} digits`);
      s.col(9);
      for (let i = digits - 1; i >= 0; i--) {
        // the group's name under its first digit only
        const first = i === digits - 1;
        const d = show(s.add('hexDigit', { label: first ? name : '', id: digitId(name, i), configure: (c) => configureIo(c, { dp: false }), state: first ? LCD : { ...LCD, labelPos: 'hidden' } }));
        s.link(nibbles[i], [d, 'in']);
      }
    }
  }

  if (step >= 5) {
    s.col(8);
    const q = outReg('SOUND', 'sound', 5, slots[BRICK_SLOT.SOUND]);
    const [n0, n1, n2, n3, on] = s.slice(q, 5, [[0, 0], [1, 1], [2, 2], [3, 3], [4, 4]], 'note / on');
    const buzzer = show(s.add('buzzer', { label: 'BUZZER', id: 'buzzer' }));
    s.link(on, [buzzer, 'in']);
    [n0, n1, n2, n3].forEach((p, i) => s.link(p, [buzzer, `pitch${i}`]));
  }

  if (step >= 6) {
    s.col(9);
    const next = show(
      s.add('dotMatrix', { label: 'NEXT', id: BRICK_PART_IDS.next, configure: (c) => configureIo(c, { cols: BRICK_NEXT.cols, rows: BRICK_NEXT.rows, matrixInput: 'row' }), state: LCD })
    );
    for (let y = 0; y < BRICK_NEXT.rows; y++) {
      s.col(7);
      s.link(outReg(`NEXT ${y}`, `next${y}`, BRICK_NEXT.cols, slots[BRICK_SLOT.NEXT + y]), [next, `r${y}`]);
    }
  }

  s.finish();
  const components = placePanel(s.comps, new Set(panel.map((c) => c.id)));
  return { components, wires: s.wires, subcircuits: [cpuDef, ...units] };
}

/** A part moved so its top-left corner is at (x, y), its pins with it */
function moveTo(c: C, x: number, y: number): C {
  const dx = x - c.x;
  const dy = y - c.y;
  const pin = (p: C['inputs'][number]) => ({ ...p, x: p.x + dx, y: p.y + dy });
  return { ...c, x, y, inputs: c.inputs.map(pin), outputs: c.outputs.map(pin) };
}

/**
 * The panel parts laid out as the device, right of the logic: the field on the left; the "next" matrix and the
 * number displays beside it; the buttons and the buzzer below
 */
function placePanel(comps: C[], panelIds: Set<string>): C[] {
  const logicRight = Math.max(...comps.filter((c) => !panelIds.has(c.id)).map((c) => Math.max(c.x + getComponentSize(c).width, ...[...c.inputs, ...c.outputs].map((p) => p.x))));
  const x0 = Math.ceil((logicRight + 160) / 10) * 10;
  const y0 = 40;
  const at = new Map<string, [number, number]>();
  const byId = new Map(comps.map((c) => [c.id.replace(/^rv_/, ''), c]));
  const size = (id: string) => getComponentSize(byId.get(id)!);
  // the field (or step 1's LED row)
  const main = byId.has(BRICK_PART_IDS.field) ? BRICK_PART_IDS.field : BRICK_PART_IDS.ledRow;
  at.set(main, [x0, y0]);
  const fieldH = size(main).height;
  // right of it: NEXT, then the numbers, a group under the other (LEVEL and LINES side by side)
  const rx = x0 + size(main).width + 80;
  let ry = y0;
  if (byId.has(BRICK_PART_IDS.next)) {
    at.set(BRICK_PART_IDS.next, [rx, ry]);
    ry += size(BRICK_PART_IDS.next).height + 50;
  }
  const digitW = byId.has(digitId('SCORE', 0)) ? size(digitId('SCORE', 0)).width : 0;
  const digitH = byId.has(digitId('SCORE', 0)) ? size(digitId('SCORE', 0)).height : 0;
  const group = (name: keyof typeof BRICK_DIGITS, gx: number, gy: number) => {
    const n = BRICK_DIGITS[name];
    for (let i = 0; i < n; i++) if (byId.has(digitId(name, i))) at.set(digitId(name, i), [gx + (n - 1 - i) * digitW, gy]);
  };
  if (digitW) {
    group('SCORE', rx, ry);
    ry += digitH + 40;
    group('HISCORE', rx, ry);
    ry += digitH + 40;
    group('LEVEL', rx, ry);
    group('LINES', rx + (BRICK_DIGITS.LEVEL + 1) * digitW, ry);
    ry += digitH + 40;
  }
  // below: the buttons in a row, the buzzer after them
  let bx = x0;
  const by = Math.max(y0 + fieldH, ry) + 60;
  for (const k of BRICK_KEYS)
    if (byId.has(keyId(k))) {
      at.set(keyId(k), [bx, by]);
      bx += Math.max(size(keyId(k)).width, 60) + 40;
    }
  if (byId.has('buzzer')) at.set('buzzer', [bx + 20, by]);
  return comps.map((c) => {
    const p = at.get(c.id.replace(/^rv_/, ''));
    return p ? moveTo(c, p[0], p[1]) : c;
  });
}
