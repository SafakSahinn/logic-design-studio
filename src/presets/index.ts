// The built-in example circuits (the gallery's presets): the small ones are built here, the larger ones in the
// modules of this folder. CIRCUIT_PRESETS is the localized, sorted list the galleries show.
import type { ComponentType, CircuitComponentInstance, CircuitWire, CircuitPin, CircuitPreset } from '../types/circuit';
import { repairWires } from '../utils/wiringEngine';
import {
  configureBitExtender,
  configureBitSelector,
  configurePlexer,
  configureSplitter,
  MEM_PAGE_SIZE,
} from '../parts';
import { FROM_DICT, localizeParts, presetText } from '../utils/presetText';
import { currentLanguage, type Language } from '../i18n';
import { rv32iTemplate } from './rv32i/template';
import { rv32iGame } from './rv32i/game';
import { rv32iSkeleton } from './rv32i/skeleton';
import { rv32iExpansionDemo } from './rv32i/expansionDemo';
import { rv32iUartConsole } from './rv32i/uartConsole';
import { rv32iVgaTextConsole } from './rv32i/vgaTextConsole';
import { rv32iTileSpriteConsole } from './rv32i/tileSpriteConsole';
import { rv32iAllChipsConsole } from './rv32i/allChipsConsole';
import { rv32iPrivTemplate } from './rv32i/privTemplate';
import { rv32iPrivUartConsole } from './rv32i/privUartConsole';
import { rv32iPrivUartRomConsole, rv32iRomTemplate } from './rv32i/romPortPresets';
import { PERIPH_IMAGES } from './rv32i/periphImages';
import { withProgramImage } from './rv32i/programImage';
import { rv32iBrick } from './rv32i/brick';
import { BRICK_IMAGES } from './rv32i/brickImages';
import { rv32iColorBlocks } from './rv32i/colorBlocks';
import { rv32iColorSnake } from './rv32i/colorSnake';
import { rv32iColorBricks } from './rv32i/colorBricks';
import {
  gateAluBench,
  gateLibraryCatalog,
  RV32I_GATE_GAME_PRESET_ID,
  RV32I_GATE_TEMPLATE_PRESET_ID,
  rv32iGateGamePreset,
  rv32iGateTemplate,
} from './rv32i/gateTemplate';
import { RV32I_GATE_GPU2D_PRESET_ID, rv32iGateGpu2dPreset } from './rv32i/gpu2dConsole';
import {
  RV32I_GATE_PRIV_PRESET_ID,
  RV32I_GATE_PRIV_UART_PRESET_ID,
  rv32iGatePrivTemplate,
  rv32iGatePrivUartConsole,
} from './rv32i/gatePrivTemplate';
import { RV32I_HDL_SAMPLE_PRESET_IDS, rv32iHdlSample } from './rv32i/hdlSamples';
import { COLOR_BLOCKS_PRESET_ID, COLOR_BRICKS_PRESET_ID, COLOR_SNAKE_PRESET_ID } from './rv32i/memoryMap';
import { COLOR_BLOCKS_IMAGE } from './rv32i/colorBlocksImage';
import { COLOR_SNAKE_IMAGE } from './rv32i/colorSnakeImage';
import { COLOR_BRICKS_IMAGE } from './rv32i/colorBricksImage';
import { BRICK_STEPS, brickPresetId } from './rv32i/brickMap';
import { lds16Preset } from '../ownIsa/sample/preset';
import { configureG3d } from '../parts/graphics3d/model';
import { g3dDemoProgram } from '../parts/graphics3d/demo';
import { vgaTestPatternPreset, vgaTextDemoPreset, vgaTextGatesPreset, vgaTimingGatesPreset } from './vga';
import { OS_MACHINE_GPIO_PRESET_ID, osMachineGpioPreset } from './osMachine/gpioDemo';
import { OS_MACHINE_DOOM_PRESET_ID, osMachineDoomPreset } from './osMachine/doom';
import { presetCategoryRank } from './categories';
import { frameLatchPreset } from './frameLatch';
import {
  terminalEchoPreset,
  terminalHelloPreset,
  uartGatesEchoPreset,
  uartGatesRxPreset,
  uartGatesTxPreset,
} from '../parts/terminal/demo';
import { configureTs } from '../parts/tileSprite/model';
import { tsDemoMemory, tsDemoProgram } from '../parts/tileSprite/demo';
import { tsRefPreset } from './tileSpriteRef/preset';
import {
  configureArith,
  configureIo,
  configureMem,
  configureRam,
  configureVideo,
  createComponentInstance,
  pinKey,
  setBitWidth,
  updatePinPositions,
} from '../utils/componentModel';

/**
 * Preset builder: a part by type, position, label and id with its width / splitter / extender / selector /
 * parametric settings (multi-bit bus demos since Aşama 2l, every preset with a parametric part since 3h).
 */
type ExtenderPatch = Parameters<typeof configureBitExtender>[1];
/** A preset as the code builds it: its name, description and most labels come from presetLocales (presetText.ts) */
type RawPreset = Omit<CircuitPreset, 'name' | 'description' | 'wireCount'>;
type BusPartOptions = {
  width?: number;
  state?: Partial<CircuitComponentInstance['state']>;
  rotation?: CircuitComponentInstance['rotation'];
  splitter?: Parameters<typeof configureSplitter>[1];
  extender?: ExtenderPatch;
  selector?: Parameters<typeof configureBitSelector>[1];
  /** Parametric part settings (configureMem / configureRam / configurePlexer / ...) */
  configure?: (c: CircuitComponentInstance) => CircuitComponentInstance;
};

function busPart(
  type: ComponentType,
  x: number,
  y: number,
  label: string,
  id: string,
  opt: BusPartOptions = {}
): CircuitComponentInstance {
  let c = createComponentInstance(type, x, y, label, id);
  if (opt.rotation) c = { ...c, rotation: opt.rotation };
  if (opt.width && opt.width > 1) c = setBitWidth(c, opt.width);
  if (opt.splitter) c = configureSplitter(c, opt.splitter);
  if (opt.extender) c = configureBitExtender(c, opt.extender);
  if (opt.selector) c = configureBitSelector(c, opt.selector);
  if (opt.configure) c = opt.configure(c);
  if (opt.state) c = { ...c, state: { ...c.state, ...opt.state } };
  return updatePinPositions(c);
}

// Wire list builder: link(fromPart, fromPin, toPart, toPin) with pins as objects of the parts
function busWires() {
  const wires: CircuitWire[] = [];
  const link = (a: CircuitComponentInstance, ap: CircuitPin, b: CircuitComponentInstance, bp: CircuitPin) => {
    wires.push({ id: `w${wires.length + 1}`, fromCompId: a.id, fromPinId: ap.id, toCompId: b.id, toPinId: bp.id, value: 0 });
  };
  return { wires, link };
}

function busSplitJoinPreset(): RawPreset {
  const sw = busPart('switch', 40, 150, FROM_DICT, 'bsj_sw', { width: 8, state: { inputValue: 0xa5 } });
  const pIn = busPart('probe', 160, 60, FROM_DICT, 'bsj_pin', { state: { radix: '16' } });
  // 8 bits -> two 4-bit halves (end 1 = b3..b0, end 2 = b7..b4)
  const nib = busPart('splitter', 200, 150, FROM_DICT, 'bsj_nib', { splitter: { incoming: 8, fanout: 2 } });
  // each 4-bit half straight into its hex digit
  const hexHi = hexDigitPart(320, 30, FROM_DICT, 'bsj_hexhi');
  const hexLo = hexDigitPart(460, 30, FROM_DICT, 'bsj_hexlo');
  // the halves crossed over into a west-facing joining splitter: they swap places
  const join = busPart('splitter', 380, 250, FROM_DICT, 'bsj_join', { splitter: { incoming: 8, fanout: 2 }, rotation: 180 });
  const led = busPart('led', 450, 230, FROM_DICT, 'bsj_led', { width: 8 });
  const pOut = busPart('probe', 450, 300, FROM_DICT, 'bsj_pout', { state: { radix: '16' } });
  const { wires, link } = busWires();
  link(sw, sw.outputs[0], pIn, pIn.inputs[0]);
  link(sw, sw.outputs[0], nib, nib.inputs[0]);
  link(nib, nib.outputs[1], hexHi, pk(hexHi, 'in'));
  link(nib, nib.outputs[0], hexLo, pk(hexLo, 'in'));
  link(nib, nib.outputs[0], join, join.outputs[1]);
  link(nib, nib.outputs[1], join, join.outputs[0]);
  link(join, join.inputs[0], led, led.inputs[0]);
  link(join, join.inputs[0], pOut, pOut.inputs[0]);
  return {
    id: 'bus_split_join',
    category: 'bus',
    components: [sw, pIn, nib, hexHi, hexLo, join, led, pOut],
    wires,
  };
}

function busSignExtendPreset(): RawPreset {
  const x = busPart('switch', 40, 170, FROM_DICT, 'bse_x', { width: 4, state: { inputValue: 0xa } });
  const pu = busPart('probe', 40, 60, FROM_DICT, 'bse_pu', { state: { radix: '10u' } });
  const ps = busPart('probe', 40, 260, FROM_DICT, 'bse_ps', { state: { radix: '10s' } });
  const ez = busPart('bitExtender', 240, 90, FROM_DICT, 'bse_ez', { extender: { inWidth: 4, outWidth: 8, type: 'zero' } });
  const es = busPart('bitExtender', 240, 250, FROM_DICT, 'bse_es', { extender: { inWidth: 4, outWidth: 8, type: 'sign' } });
  const lz = busPart('led', 380, 80, FROM_DICT, 'bse_lz', { width: 8 });
  const pz = busPart('probe', 380, 150, FROM_DICT, 'bse_pz', { state: { radix: '10u' } });
  const ls = busPart('led', 380, 240, FROM_DICT, 'bse_ls', { width: 8 });
  const pss = busPart('probe', 380, 310, FROM_DICT, 'bse_pss', { state: { radix: '10s' } });
  const { wires, link } = busWires();
  link(x, x.outputs[0], pu, pu.inputs[0]);
  link(x, x.outputs[0], ps, ps.inputs[0]);
  link(x, x.outputs[0], ez, ez.inputs[0]);
  link(x, x.outputs[0], es, es.inputs[0]);
  link(ez, ez.outputs[0], lz, lz.inputs[0]);
  link(ez, ez.outputs[0], pz, pz.inputs[0]);
  link(es, es.outputs[0], ls, ls.inputs[0]);
  link(es, es.outputs[0], pss, pss.inputs[0]);
  return {
    id: 'bus_sign_extend',
    category: 'bus',
    components: [x, pu, ps, ez, es, lz, pz, ls, pss],
    wires,
  };
}

function busBitSelectorPreset(): RawPreset {
  const d = busPart('switch', 40, 180, FROM_DICT, 'bbs_d', { width: 8, state: { inputValue: 0x3c } });
  const pd = busPart('probe', 40, 90, FROM_DICT, 'bbs_pd', { state: { radix: '16' } });
  const half = busPart('switch', 60, 270, FROM_DICT, 'bbs_half');
  const selN = busPart('bitSelector', 220, 180, FROM_DICT, 'bbs_seln', { selector: { dataWidth: 8, groupWidth: 4 } });
  const hex = hexDigitPart(380, 170, FROM_DICT, 'bbs_hex');
  const pn = busPart('probe', 300, 100, FROM_DICT, 'bbs_pn');
  const idx = busPart('switch', 200, 460, FROM_DICT, 'bbs_idx', { width: 3, state: { inputValue: 2 } });
  const selB = busPart('bitSelector', 220, 380, FROM_DICT, 'bbs_selb', { selector: { dataWidth: 8, groupWidth: 1 } });
  const lb = busPart('led', 330, 370, FROM_DICT, 'bbs_lb');
  const { wires, link } = busWires();
  link(d, d.outputs[0], pd, pd.inputs[0]);
  link(d, d.outputs[0], selN, selN.inputs[0]);
  link(half, half.outputs[0], selN, selN.inputs[1]);
  link(selN, selN.outputs[0], hex, pk(hex, 'in'));
  link(selN, selN.outputs[0], pn, pn.inputs[0]);
  link(d, d.outputs[0], selB, selB.inputs[0]);
  link(idx, idx.outputs[0], selB, selB.inputs[1]);
  link(selB, selB.outputs[0], lb, lb.inputs[0]);
  return {
    id: 'bus_bit_selector',
    category: 'bus',
    components: [d, pd, half, selN, hex, pn, idx, selB, lb],
    wires,
  };
}

function busTriStatePreset(): RawPreset {
  const parts: CircuitComponentInstance[] = [];
  const { wires, link } = busWires();
  const side = (key: 'a' | 'b', y: number, value: number, enabled: boolean) => {
    const src = busPart('switch', 40, y + 30, FROM_DICT, `bts_${key}`, { width: 4, state: { inputValue: value } });
    const en = busPart('switch', 40, y + 130, FROM_DICT, `bts_en${key}`, { state: { on: enabled } });
    const sp = busPart('splitter', 160, y + 30, FROM_DICT, `bts_s${key}`, { splitter: { incoming: 4, fanout: 4 } });
    const bufs = [0, 1, 2, 3].map((i) => busPart('triState', 240, y + i * 70 - 20, FROM_DICT, `bts_t${key}${i}`));
    const jn = busPart('splitter', 400, y + 30, FROM_DICT, `bts_j${key}`, { splitter: { incoming: 4, fanout: 4 }, rotation: 180 });
    const tun = busPart('tunnel', 450, y + 20, FROM_DICT, `bts_tun${key}`);
    link(src, src.outputs[0], sp, sp.inputs[0]);
    bufs.forEach((t, i) => {
      link(sp, sp.outputs[i], t, t.inputs[0]);
      link(en, en.outputs[0], t, t.inputs[1]);
      link(t, t.outputs[0], jn, jn.outputs[i]);
    });
    link(jn, jn.inputs[0], tun, tun.inputs[0]);
    parts.push(src, en, sp, ...bufs, jn, tun);
  };
  side('a', 40, 0x3, true);
  side('b', 380, 0x5, false);
  const tunOut = busPart('tunnel', 600, 300, FROM_DICT, 'bts_tunout');
  const led = busPart('led', 720, 290, FROM_DICT, 'bts_led', { width: 4 });
  const probe = busPart('probe', 720, 360, FROM_DICT, 'bts_probe');
  link(tunOut, tunOut.outputs[0], led, led.inputs[0]);
  link(tunOut, tunOut.outputs[0], probe, probe.inputs[0]);
  parts.push(tunOut, led, probe);
  return {
    id: 'bus_tristate_shared',
    category: 'bus',
    components: parts,
    wires,
  };
}

// ---- Presets rebuilt with the parametric parts and multi-bit wires (Aşama 3h) --------------------------------

/** A part's pin by its key ('d', 'clk', 'out3', ...) */
function pk(c: CircuitComponentInstance, key: string): CircuitPin {
  const p = [...c.inputs, ...c.outputs].find((q) => pinKey(c, q) === key);
  if (!p) throw new Error(`preset pin ${c.id}.${key}`);
  return p;
}

type PresetLink = ReturnType<typeof busWires>['link'];

/** West-facing splitter that joins single lines (bit 0 first) into one bus; read the bus from inputs[0] */
function joinBits(
  link: PresetLink,
  id: string,
  label: string,
  x: number,
  y: number,
  sources: [CircuitComponentInstance, CircuitPin][]
): CircuitComponentInstance {
  const n = sources.length;
  const j = busPart('splitter', x, y, label, id, { splitter: { incoming: n, fanout: n }, rotation: 180 });
  sources.forEach(([c, p], i) => link(c, p, j, j.outputs[i]));
  return j;
}

/** Splitter that opens a bus into single lines (outputs[i] = bit i) */
function splitBits(
  link: PresetLink,
  id: string,
  label: string,
  x: number,
  y: number,
  n: number,
  source: [CircuitComponentInstance, CircuitPin]
): CircuitComponentInstance {
  const s = busPart('splitter', x, y, label, id, { splitter: { incoming: n, fanout: n, appear: 'right' } });
  link(source[0], source[1], s, s.inputs[0]);
  return s;
}

/** Contents for a RAM / ROM: the words from address 0 */
const memContents = (words: number[]): CircuitComponentInstance['state']['memPages'] => ({
  '0': Array.from({ length: MEM_PAGE_SIZE }, (_, i) => words[i] ?? 0),
});

/** Hex digit without the decimal point input */
const hexDigitPart = (x: number, y: number, label: string, id: string) =>
  busPart('hexDigit', x, y, label, id, { configure: (c) => configureIo(c, { dp: false }) });

function dFlipFlopPreset(): RawPreset {
  const d = busPart('switch', 60, 100, FROM_DICT, 'sw_d');
  const clk = busPart('clock', 60, 220, FROM_DICT, 'clk_1');
  const ff = busPart('flipFlopD', 280, 140, 'D Flip-Flop', 'dff_1');
  const q = busPart('led', 480, 100, FROM_DICT, 'led_q');
  const qn = busPart('led', 480, 220, FROM_DICT, 'led_q_bar');
  const { wires, link } = busWires();
  link(d, d.outputs[0], ff, pk(ff, 'd'));
  link(clk, clk.outputs[0], ff, pk(ff, 'clk'));
  link(ff, pk(ff, 'q'), q, q.inputs[0]);
  link(ff, pk(ff, 'qn'), qn, qn.inputs[0]);
  return {
    id: 'd_flip_flop_memory',
    category: 'sequential',
    components: [d, clk, ff, q, qn],
    wires,
  };
}

function tFlipFlopCounterPreset(): RawPreset {
  const vcc = busPart('vcc', 50, 70, '1 (High)', 'vcc_tff');
  const clk = busPart('clock', 50, 170, FROM_DICT, 'clk_tff');
  const t0 = busPart('flipFlopT', 190, 110, 'T-FF 0 (Bit 0)', 'tff_0');
  const t1 = busPart('flipFlopT', 370, 110, 'T-FF 1 (Bit 1)', 'tff_1');
  const l0 = busPart('led', 290, 260, FROM_DICT, 'led_tff_q0');
  const l1 = busPart('led', 470, 260, FROM_DICT, 'led_tff_q1');
  const { wires, link } = busWires();
  link(vcc, vcc.outputs[0], t0, pk(t0, 't'));
  link(clk, clk.outputs[0], t0, pk(t0, 'clk'));
  link(vcc, vcc.outputs[0], t1, pk(t1, 't'));
  // Rising-edge flip-flops: Q0' clocks bit 1 (Q0 there would make it count down 00, 11, 10, 01)
  link(t0, pk(t0, 'qn'), t1, pk(t1, 'clk'));
  link(t0, pk(t0, 'q'), l0, l0.inputs[0]);
  link(t1, pk(t1, 'q'), l1, l1.inputs[0]);
  return {
    id: 't_flip_flop_counter',
    category: 'sequential',
    components: [vcc, clk, t0, t1, l0, l1],
    wires,
  };
}

function decoder2to4Preset(): RawPreset {
  const en = busPart('vcc', 120, 300, FROM_DICT, 'vcc_dec');
  const a = busPart('switch', 50, 180, FROM_DICT, 'sw_dec_a', { width: 2 });
  const dec = busPart('decoder', 230, 110, FROM_DICT, 'dec_1', {
    configure: (c) => configurePlexer(c, { select: 2, enable: true }),
  });
  const leds = [0, 1, 2, 3].map((i) => busPart('led', 380, 40 + i * 90, FROM_DICT, `led_dec_${i}`));
  const { wires, link } = busWires();
  link(a, a.outputs[0], dec, pk(dec, 'sel'));
  link(en, en.outputs[0], dec, pk(dec, 'en'));
  leds.forEach((l, i) => link(dec, pk(dec, `out${i}`), l, l.inputs[0]));
  return {
    id: 'decoder_demo',
    category: 'basic',
    components: [en, a, dec, ...leds],
    wires,
  };
}

function hexDisplayPreset(): RawPreset {
  const v = busPart('switch', 60, 180, FROM_DICT, 'hex_sw', { width: 4 });
  const p = busPart('probe', 60, 70, FROM_DICT, 'hex_probe');
  const hex = hexDigitPart(300, 140, FROM_DICT, 'hex_disp');
  const { wires, link } = busWires();
  link(v, v.outputs[0], hex, pk(hex, 'in'));
  link(v, v.outputs[0], p, p.inputs[0]);
  return {
    id: 'hex_display_demo',
    category: 'basic',
    components: [v, p, hex],
    wires,
  };
}

function aluConstantsPreset(): RawPreset {
  const a = busPart('constant', 80, 100, 'A = 3', 'alu_const_a', { width: 4, state: { constValue: 3 } });
  const b = busPart('constant', 80, 160, 'B = 1', 'alu_const_b', { width: 4, state: { constValue: 1 } });
  const op = busPart('constant', 80, 220, FROM_DICT, 'alu_const_op', { width: 3, state: { constValue: 0 } });
  const cin = busPart('gnd', 80, 280, FROM_DICT, 'gnd_1');
  const alu = busPart('alu', 220, 120, '4-Bit ALU', 'alu_core', { configure: (c) => configureArith(c, { width: 4 }) });
  const hex = hexDigitPart(420, 100, FROM_DICT, 'alu_hex');
  const { wires, link } = busWires();
  link(a, a.outputs[0], alu, pk(alu, 'a'));
  link(b, b.outputs[0], alu, pk(alu, 'b'));
  link(op, op.outputs[0], alu, pk(alu, 'op'));
  link(cin, cin.outputs[0], alu, pk(alu, 'cin'));
  link(alu, pk(alu, 'out'), hex, pk(hex, 'in'));
  return {
    id: 'alu_bus_splitter',
    category: 'arithmetic',
    components: [a, b, op, cin, alu, hex],
    wires,
  };
}

function counterHexPreset(): RawPreset {
  const clk = busPart('clock', 60, 100, FROM_DICT, 'cnt_clk');
  const rst = busPart('pushbutton', 60, 180, FROM_DICT, 'cnt_rst');
  const cnt = busPart('counter', 200, 100, FROM_DICT, 'cnt_core', { configure: (c) => configureMem(c, { width: 4 }) });
  const hex = hexDigitPart(380, 80, FROM_DICT, 'cnt_hex');
  const led = busPart('led', 380, 230, FROM_DICT, 'cnt_led', { width: 4 });
  const { wires, link } = busWires();
  link(clk, clk.outputs[0], cnt, pk(cnt, 'clk'));
  link(rst, rst.outputs[0], cnt, pk(cnt, 'clr'));
  link(cnt, pk(cnt, 'q'), hex, pk(hex, 'in'));
  link(cnt, pk(cnt, 'q'), led, led.inputs[0]);
  return {
    id: 'counter_hex_demo',
    category: 'sequential',
    components: [clk, rst, cnt, hex, led],
    wires,
  };
}

function comparatorPreset(): RawPreset {
  // 7485 pins: A3 15, A2 13, A1 12, A0 10 / B3 1, B2 14, B1 11, B0 9 / I(A<B) 2, I(A=B) 3, I(A>B) 4 / A>B 5, A=B 6, A<B 7
  const a = busPart('switch', 40, 40, FROM_DICT, 'cmp_sw_a', { width: 4, state: { inputValue: 9 } });
  const b = busPart('switch', 40, 400, FROM_DICT, 'cmp_sw_b', { width: 4, state: { inputValue: 5 } });
  const sa = busPart('splitter', 160, 40, FROM_DICT, 'cmp_split_a', { splitter: { incoming: 4, fanout: 4 } });
  const sb = busPart('splitter', 160, 400, FROM_DICT, 'cmp_split_b', { splitter: { incoming: 4, fanout: 4 } });
  const pa = busPart('probe', 40, 140, 'A', 'cmp_probe_a', { state: { radix: '10u' } });
  const pb = busPart('probe', 40, 500, 'B', 'cmp_probe_b', { state: { radix: '10u' } });
  const cmp = busPart('ttl7485', 320, 230, '7485', 'cmp_core', { state: { ttlInternal: true } });
  const one = busPart('vcc', 200, 330, 'I(A=B)', 'cmp_vcc');
  const zero = busPart('gnd', 200, 160, 'I(A<B), I(A>B)', 'cmp_gnd');
  const gt = busPart('led', 620, 140, 'A > B', 'led_gt');
  const eq = busPart('led', 620, 250, 'A = B', 'led_eq');
  const lt = busPart('led', 620, 360, 'A < B', 'led_lt');
  const { wires, link } = busWires();
  link(a, a.outputs[0], sa, pk(sa, 'in0'));
  link(b, b.outputs[0], sb, pk(sb, 'in0'));
  link(a, a.outputs[0], pa, pa.inputs[0]);
  link(b, b.outputs[0], pb, pb.inputs[0]);
  [10, 12, 13, 15].forEach((pin, i) => link(sa, pk(sa, `out${i}`), cmp, pk(cmp, `p${pin}`)));
  [9, 11, 14, 1].forEach((pin, i) => link(sb, pk(sb, `out${i}`), cmp, pk(cmp, `p${pin}`)));
  link(one, one.outputs[0], cmp, pk(cmp, 'p3'));
  link(zero, zero.outputs[0], cmp, pk(cmp, 'p2'));
  link(zero, zero.outputs[0], cmp, pk(cmp, 'p4'));
  link(cmp, pk(cmp, 'p5'), gt, gt.inputs[0]);
  link(cmp, pk(cmp, 'p6'), eq, eq.inputs[0]);
  link(cmp, pk(cmp, 'p7'), lt, lt.inputs[0]);
  return {
    id: 'magnitude_comparator',
    category: 'arithmetic',
    components: [a, b, sa, sb, pa, pb, cmp, one, zero, gt, eq, lt],
    wires,
  };
}

function priorityEncoderPreset(): RawPreset {
  // 74148 pins: I0'..I3' 10-13, I4'..I7' 1-4, EI' 5 / A2' 6, A1' 7, A0' 9, GS' 14, EO' 15 (all active-low)
  const inPins = [10, 11, 12, 13, 1, 2, 3, 4];
  const sws = inPins.map((_, i) =>
    busPart('switch', 40, 20 + i * 90, `I${i}'`, `pri_sw${i}`, {
      state: { on: i !== 2 && i !== 5 },
    })
  );
  const en = busPart('gnd', 240, 480, "EI' = 0", 'pri_en');
  const enc = busPart('ttl74148', 320, 330, '74148', 'pri_core', { state: { ttlInternal: true } });
  const outs: [number, string, string][] = [
    [6, "A2'", 'pri_led_a2'],
    [7, "A1'", 'pri_led_a1'],
    [9, "A0'", 'pri_led_a0'],
    [14, "GS'", 'pri_led_gs'],
    [15, "EO'", 'pri_led_eo'],
  ];
  const leds = outs.map(([, label, id], i) => busPart('led', 640, 100 + i * 110, label, id));
  const { wires, link } = busWires();
  sws.forEach((s, i) => link(s, s.outputs[0], enc, pk(enc, `p${inPins[i]}`)));
  link(en, en.outputs[0], enc, pk(enc, 'p5'));
  outs.forEach(([pin], i) => link(enc, pk(enc, `p${pin}`), leds[i], leds[i].inputs[0]));
  return {
    id: 'priority_encoder_demo',
    category: 'basic',
    components: [...sws, en, enc, ...leds],
    wires,
  };
}

function universalShiftRegisterPreset(): RawPreset {
  // 74194 pins: MR' 1, DSR 2, D0..D3 3-6, DSL 7 / S0 9, S1 10, CLK 11 / Q3 12, Q2 13, Q1 14, Q0 15
  const clk = busPart('clock', 640, 20, FROM_DICT, 'sh_clk');
  const mode = busPart('switch', 640, 120, FROM_DICT, 'sh_mode', { width: 2, state: { inputValue: 1 } });
  const mr = busPart('switch', 200, 420, FROM_DICT, 'sh_clr', { state: { on: true } });
  const sr = busPart('switch', 200, 520, FROM_DICT, 'sh_sr', { state: { on: true } });
  const d = busPart('switch', 360, 520, FROM_DICT, 'sh_d', { width: 4, state: { inputValue: 0xa } });
  const sl = busPart('switch', 600, 420, FROM_DICT, 'sh_sl');
  const reg = busPart('ttl74194', 360, 240, '74194', 'sh_core', { state: { ttlInternal: true } });
  const led = busPart('led', 120, 100, 'Q (Q3..Q0)', 'sh_led', { width: 4 });
  const pq = busPart('probe', 120, 190, FROM_DICT, 'sh_probe');
  const { wires, link } = busWires();
  const m = splitBits(link, 'sh_modebits', 'S1 S0', 580, 160, 2, [mode, mode.outputs[0]]);
  const db = splitBits(link, 'sh_dbits', FROM_DICT, 400, 420, 4, [d, d.outputs[0]]);
  link(clk, clk.outputs[0], reg, pk(reg, 'p11'));
  link(m, m.outputs[0], reg, pk(reg, 'p9'));
  link(m, m.outputs[1], reg, pk(reg, 'p10'));
  link(mr, mr.outputs[0], reg, pk(reg, 'p1'));
  link(sr, sr.outputs[0], reg, pk(reg, 'p2'));
  [3, 4, 5, 6].forEach((pin, i) => link(db, db.outputs[i], reg, pk(reg, `p${pin}`)));
  link(sl, sl.outputs[0], reg, pk(reg, 'p7'));
  const q = busPart('splitter', 380, 110, FROM_DICT, 'sh_qbits', { splitter: { incoming: 4, fanout: 4 }, rotation: 90 });
  [15, 14, 13, 12].forEach((pin, i) => link(reg, pk(reg, `p${pin}`), q, q.outputs[i]));
  link(q, q.inputs[0], led, led.inputs[0]);
  link(q, q.inputs[0], pq, pq.inputs[0]);
  return {
    id: 'universal_shift_register_demo',
    category: 'sequential',
    components: [clk, mode, m, mr, sr, d, db, sl, reg, q, led, pq],
    wires,
  };
}

function ramMemoryPreset(): RawPreset {
  const a = busPart('switch', 60, 80, FROM_DICT, 'ram_sw_a', { width: 4 });
  const din = busPart('switch', 60, 180, FROM_DICT, 'ram_sw_d', { width: 4 });
  const clk = busPart('clock', 60, 280, FROM_DICT, 'ram_clk');
  const we = busPart('switch', 60, 360, FROM_DICT, 'ram_sw_we');
  const vcc = busPart('vcc', 140, 440, FROM_DICT, 'ram_vcc');
  const ram = busPart('ram', 240, 80, '16x4 RAM', 'ram_chip', {
    configure: (c) => configureRam(c, { addrWidth: 4, dataWidth: 4 }),
    state: { ramAsyncRead: true },
  });
  const hex = hexDigitPart(560, 100, FROM_DICT, 'ram_disp');
  const { wires, link } = busWires();
  link(a, a.outputs[0], ram, pk(ram, 'a'));
  link(din, din.outputs[0], ram, pk(ram, 'din'));
  link(clk, clk.outputs[0], ram, pk(ram, 'clk'));
  link(we, we.outputs[0], ram, pk(ram, 'we'));
  link(vcc, vcc.outputs[0], ram, pk(ram, 'oe'));
  link(ram, pk(ram, 'd'), hex, pk(hex, 'in'));
  return {
    id: 'ram_memory_demo',
    category: 'sequential',
    components: [a, din, clk, we, vcc, ram, hex],
    wires,
  };
}

function decoder3to8Preset(): RawPreset {
  // 74138 pins: A0 1, A1 2, A2 3, E1' 4, E2' 5, E3 6 / Y0'..Y6' 15-9, Y7' 7 (active-low outputs)
  const a = busPart('switch', 40, 330, FROM_DICT, 'dec_sw_a', { width: 3 });
  const split = busPart('splitter', 160, 330, FROM_DICT, 'dec_split', { splitter: { incoming: 3, fanout: 3 } });
  const en = busPart('switch', 40, 440, FROM_DICT, 'dec_sw_en', { state: { on: true } });
  const low = busPart('gnd', 200, 440, "E1' = E2' = 0", 'dec_gnd');
  const dec = busPart('ttl74138', 320, 220, '74138', 'dec_chip', { state: { ttlInternal: true } });
  const yPins = [15, 14, 13, 12, 11, 10, 9, 7];
  const leds = yPins.map((_, i) =>
    busPart('led', i < 4 ? 620 : 780, 30 + (i % 4) * 120, `Y${i}' (${i.toString(2).padStart(3, '0')})`, `dec_led_${i}`)
  );
  const { wires, link } = busWires();
  link(a, a.outputs[0], split, pk(split, 'in0'));
  [1, 2, 3].forEach((pin, i) => link(split, pk(split, `out${i}`), dec, pk(dec, `p${pin}`)));
  link(en, en.outputs[0], dec, pk(dec, 'p6'));
  link(low, low.outputs[0], dec, pk(dec, 'p4'));
  link(low, low.outputs[0], dec, pk(dec, 'p5'));
  yPins.forEach((pin, i) => link(dec, pk(dec, `p${pin}`), leds[i], leds[i].inputs[0]));
  return {
    id: 'decoder_3to8_minterm_demo',
    category: 'basic',
    components: [a, split, en, low, dec, ...leds],
    wires,
  };
}

function sap1Preset(): RawPreset {
  const clk = busPart('clock', 60, 60, FROM_DICT, 'cpu_clk');
  const rst = busPart('switch', 60, 140, FROM_DICT, 'cpu_rst');
  const pc = busPart('counter', 180, 60, FROM_DICT, 'cpu_pc', { configure: (c) => configureMem(c, { width: 4 }) });
  const ram = busPart('ram', 340, 60, FROM_DICT, 'cpu_ram', {
    configure: (c) => configureRam(c, { addrWidth: 4, dataWidth: 4 }),
    state: { ramAsyncRead: true, memPages: memContents([3, 7, 2, 9, 12, 5, 1, 14, 0, 4, 8, 11, 15, 6, 10, 13]) },
  });
  const we = busPart('switch', 200, 260, FROM_DICT, 'cpu_we');
  const vcc = busPart('vcc', 260, 360, FROM_DICT, 'cpu_vcc');
  const regA = busPart('register', 620, 60, FROM_DICT, 'cpu_reg_a', { configure: (c) => configureMem(c, { width: 4 }) });
  const regEn = busPart('switch', 500, 170, FROM_DICT, 'cpu_reg_we', { state: { on: true } });
  const disp = hexDigitPart(780, 60, FROM_DICT, 'cpu_disp');
  const alu = busPart('alu', 680, 260, '4-Bit ALU', 'cpu_alu', { configure: (c) => configureArith(c, { width: 4 }) });
  const zero = busPart('constant', 480, 300, 'B = 0', 'cpu_alu_b', { width: 4, state: { constValue: 0 } });
  const op = busPart('constant', 480, 360, FROM_DICT, 'cpu_alu_op', { width: 3, state: { constValue: 0 } });
  const gnd = busPart('gnd', 480, 420, FROM_DICT, 'cpu_alu_gnd');
  const { wires, link } = busWires();
  link(clk, clk.outputs[0], pc, pk(pc, 'clk'));
  link(rst, rst.outputs[0], pc, pk(pc, 'clr'));
  link(pc, pk(pc, 'q'), ram, pk(ram, 'a'));
  link(clk, clk.outputs[0], ram, pk(ram, 'clk'));
  link(we, we.outputs[0], ram, pk(ram, 'we'));
  link(vcc, vcc.outputs[0], ram, pk(ram, 'oe'));
  link(ram, pk(ram, 'd'), regA, pk(regA, 'd'));
  link(clk, clk.outputs[0], regA, pk(regA, 'clk'));
  link(regEn, regEn.outputs[0], regA, pk(regA, 'en'));
  link(regA, pk(regA, 'q'), disp, pk(disp, 'in'));
  link(regA, pk(regA, 'q'), alu, pk(alu, 'a'));
  link(zero, zero.outputs[0], alu, pk(alu, 'b'));
  link(op, op.outputs[0], alu, pk(alu, 'op'));
  link(gnd, gnd.outputs[0], alu, pk(alu, 'cin'));
  return {
    id: 'sap1_micro_cpu_demo',
    category: 'processor',
    components: [clk, rst, pc, ram, we, vcc, regA, regEn, disp, alu, zero, op, gnd],
    wires,
  };
}

/** Clock -> 4-bit counter -> 16x4 ROM; returns the parts and the ROM, the wires so far and the link */
function melodyCore(prefix: string, notes: number[]) {
  const vcc = busPart('vcc', 50, 40, FROM_DICT, `vcc_${prefix}`);
  const clk = busPart('clock', 50, 110, FROM_DICT, `clk_${prefix}`, {
    state: { frequencyHz: 4 },
  });
  const rst = busPart('pushbutton', 50, 180, FROM_DICT, `rst_${prefix}`);
  const cnt = busPart('counter', 180, 100, FROM_DICT, `cnt_${prefix}`, { configure: (c) => configureMem(c, { width: 4 }) });
  const rom = busPart('rom', 340, 100, FROM_DICT, `rom_${prefix}`, {
    configure: (c) => configureRam(c, { addrWidth: 4, dataWidth: 4 }),
    state: { memPages: memContents(notes) },
  });
  const { wires, link } = busWires();
  link(clk, clk.outputs[0], cnt, pk(cnt, 'clk'));
  link(rst, rst.outputs[0], cnt, pk(cnt, 'clr'));
  link(cnt, pk(cnt, 'q'), rom, pk(rom, 'a'));
  return { vcc, clk, rst, cnt, rom, wires, link };
}

function chiptuneMusicBoxPreset(): RawPreset {
  const m = melodyCore('mario', [9, 9, 15, 9, 15, 7, 9, 15, 11, 15, 15, 15, 4, 15, 15, 15]);
  const s = splitBits(m.link, 'split_mario', FROM_DICT, 520, 110, 4, [m.rom, pk(m.rom, 'd')]);
  const buzz = busPart('buzzer', 600, 100, 'Chiptune Piezo Buzzer', 'buzz_mario');
  for (let i = 0; i < 4; i++) m.link(s, s.outputs[i], buzz, pk(buzz, `pitch${i}`));
  m.link(m.vcc, m.vcc.outputs[0], buzz, pk(buzz, 'in'));
  return {
    id: 'chiptune_music_box',
    category: 'music_graphics',
    components: [m.vcc, m.clk, m.rst, m.cnt, m.rom, s, buzz],
    wires: m.wires,
  };
}

function chiptuneSynthPreset(): RawPreset {
  const m = melodyCore('ps', [4, 4, 4, 7, 7, 11, 11, 10, 9, 8, 14, 14, 11, 11, 15, 15]);
  const hex = hexDigitPart(540, 220, FROM_DICT, 'hex_note');
  const s = splitBits(m.link, 'split_ps', FROM_DICT, 540, 90, 4, [m.rom, pk(m.rom, 'd')]);
  const buzz = busPart('buzzer', 640, 80, 'Chiptune Synthesizer', 'buzz_ps');
  const led = busPart('led', 680, 220, FROM_DICT, 'led_ps');
  m.link(m.rom, pk(m.rom, 'd'), hex, pk(hex, 'in'));
  for (let i = 0; i < 4; i++) m.link(s, s.outputs[i], buzz, pk(buzz, `pitch${i}`));
  m.link(m.vcc, m.vcc.outputs[0], buzz, pk(buzz, 'in'));
  m.link(m.vcc, m.vcc.outputs[0], led, led.inputs[0]);
  return {
    id: 'chiptune_synth_station',
    category: 'music_graphics',
    components: [m.vcc, m.clk, m.rst, m.cnt, m.rom, hex, s, buzz, led],
    wires: m.wires,
  };
}

function dotMatrixPreset(): RawPreset {
  const vcc = busPart('vcc', 50, 40, 'VCC (1)', 'vcc_mat');
  const gnd = busPart('gnd', 50, 330, 'GND (0)', 'gnd_mat');
  const colSw = busPart('switch', 50, 120, FROM_DICT, 'sw_eye', { state: { on: true } });
  const rowSw = busPart('switch', 50, 220, FROM_DICT, 'sw_smile', { state: { on: true } });
  const mat = busPart('dotMatrix', 360, 60, FROM_DICT, 'disp_mat', {
    configure: (c) => configureIo(c, { cols: 8, rows: 8, matrixInput: 'select' }),
  });
  const { wires, link } = busWires();
  const V: [CircuitComponentInstance, CircuitPin] = [vcc, vcc.outputs[0]];
  const G: [CircuitComponentInstance, CircuitPin] = [gnd, gnd.outputs[0]];
  const C: [CircuitComponentInstance, CircuitPin] = [colSw, colSw.outputs[0]];
  const R: [CircuitComponentInstance, CircuitPin] = [rowSw, rowSw.outputs[0]];
  const cols = joinBits(link, 'mat_cols', FROM_DICT, 220, 80, [G, G, C, V, V, C, G, G]);
  const rows = joinBits(link, 'mat_rows', FROM_DICT, 220, 240, [G, V, V, G, G, R, R, G]);
  link(cols, cols.inputs[0], mat, pk(mat, 'col'));
  link(rows, rows.inputs[0], mat, pk(mat, 'row'));
  return {
    id: 'dot_matrix_demo',
    category: 'music_graphics',
    components: [vcc, gnd, colSw, rowSw, cols, rows, mat],
    wires,
  };
}

function asciiKeyboardPreset(): RawPreset {
  // Keyboard -> TTY: on each clock edge with a character waiting (AV = 1) the keyboard gives up its
  // first character (RE) and the terminal writes the one on OUT (WE); the button clears both
  // the starting text in the buffer comes from presetLocales (keyboard), in the language the preset is loaded in
  const kbd = busPart('keyboard', 60, 60, FROM_DICT, 'kbd_unit', { state: { kbdBuf: FROM_DICT, kbdCursor: 0 } });
  const clk = busPart('clock', 60, 180, FROM_DICT, 'kbd_clk');
  const clr = busPart('pushbutton', 60, 270, FROM_DICT, 'kbd_clr');
  const av = busPart('led', 200, 180, FROM_DICT, 'kbd_av');
  const tty = busPart('tty', 440, 40, FROM_DICT, 'kbd_tty');
  const { wires, link } = busWires();
  link(clk, clk.outputs[0], kbd, pk(kbd, 'clk'));
  link(clk, clk.outputs[0], tty, pk(tty, 'clk'));
  link(kbd, pk(kbd, 'avl'), kbd, pk(kbd, 'en'));
  link(kbd, pk(kbd, 'avl'), tty, pk(tty, 'we'));
  link(kbd, pk(kbd, 'avl'), av, av.inputs[0]);
  link(kbd, pk(kbd, 'out'), tty, pk(tty, 'in'));
  link(clr, clr.outputs[0], kbd, pk(kbd, 'clr'));
  link(clr, clr.outputs[0], tty, pk(tty, 'clr'));
  return {
    id: 'ascii_keyboard_terminal',
    category: 'serial',
    components: [kbd, clk, clr, av, tty],
    wires,
  };
}

function rgbMatrixPreset(): RawPreset {
  // RGB Video, 16 x 16 pixels at scale 8 in the 8-colour model (DATA bit 2 = R, 1 = G, 0 = B):
  // the X / Y counters drive the 4-bit X / Y inputs directly and every clock edge paints (X, Y) in the switch colour
  const clk = busPart('clock', 40, 60, FROM_DICT, 'clk_gpu', { state: { frequencyHz: 8 } });
  const cx = busPart('counter', 180, 60, FROM_DICT, 'cnt_x', { configure: (c) => configureMem(c, { width: 4 }) });
  const cy = busPart('counter', 180, 240, FROM_DICT, 'cnt_y', { configure: (c) => configureMem(c, { width: 4 }) });
  const we = busPart('vcc', 40, 320, FROM_DICT, 'vcc_we');
  const rst = busPart('pushbutton', 40, 720, FROM_DICT, 'btn_rst');
  const r = busPart('switch', 40, 400, FROM_DICT, 'sw_r', { state: { on: true } });
  const g = busPart('switch', 40, 500, FROM_DICT, 'sw_g');
  const b = busPart('switch', 40, 600, FROM_DICT, 'sw_b', { state: { on: true } });
  const scr = busPart('rgbVideo', 500, 40, FROM_DICT, 'gpu_screen', {
    configure: (c) => configureVideo(c, { width: 16, height: 16, scale: 8, color: 'rgb111' }),
    // the pins and their wires leave along the bottom edge
    state: { labelPos: 'top' },
  });
  const { wires, link } = busWires();
  link(clk, clk.outputs[0], cx, pk(cx, 'clk'));
  link(clk, clk.outputs[0], cy, pk(cy, 'clk'));
  link(clk, clk.outputs[0], scr, pk(scr, 'clk'));
  // Y counts once per line: only on the clock edge where X wraps from 15 to 0 (X's carry = 1 at 15)
  link(cx, pk(cx, 'carry'), cy, pk(cy, 'ct'));
  link(cx, pk(cx, 'q'), scr, pk(scr, 'x'));
  link(cy, pk(cy, 'q'), scr, pk(scr, 'y'));
  const rgb = joinBits(link, 'join_rgb', FROM_DICT, 300, 500, [
    [b, b.outputs[0]],
    [g, g.outputs[0]],
    [r, r.outputs[0]],
  ]);
  link(rgb, rgb.inputs[0], scr, pk(scr, 'data'));
  link(we, we.outputs[0], scr, pk(scr, 'we'));
  link(rst, rst.outputs[0], scr, pk(scr, 'rst'));
  return {
    id: 'rgb_matrix_gpu_painter',
    category: 'music_graphics',
    components: [clk, cx, cy, we, rst, r, g, b, rgb, scr],
    wires,
  };
}

function graphics3dPreset(): RawPreset {
  // 3D graphics chip: an 11-bit counter steps a 2048 x 20 ROM holding 64 frames of 32 commands (graphics3d/demo.ts);
  // a splitter gives the chip DATA (bits 15:0) and CMD (bits 19:16), and every rising clock edge runs one command.
  // Each frame clears the screen, draws the triangle, square, pyramid and cube turned a little further and shows the
  // finished frame with PRESENT; the button starts over from a black screen
  const clk = busPart('clock', 40, 60, FROM_DICT, 'g3d_clk', { state: { frequencyHz: 1000 } });
  const rst = busPart('pushbutton', 40, 180, FROM_DICT, 'g3d_rst');
  const we = busPart('vcc', 40, 300, FROM_DICT, 'g3d_we');
  const cnt = busPart('counter', 160, 60, FROM_DICT, 'g3d_cnt', { configure: (c) => configureMem(c, { width: 11 }) });
  const program = g3dDemoProgram();
  const pages: Record<string, number[]> = {};
  for (let i = 0; i < program.length; i += MEM_PAGE_SIZE) pages[String(i / MEM_PAGE_SIZE)] = program.slice(i, i + MEM_PAGE_SIZE);
  const rom = busPart('rom', 340, 60, FROM_DICT, 'g3d_rom', {
    configure: (c) => configureRam(c, { addrWidth: 11, dataWidth: 20 }),
    state: { memPages: pages },
  });
  const split = busPart('splitter', 560, 80, FROM_DICT, 'g3d_split', {
    splitter: { incoming: 20, fanout: 2, appear: 'right', bitEnd: [...Array<number>(16).fill(1), ...Array<number>(4).fill(2)] },
  });
  const cmd = hexDigitPart(560, 180, FROM_DICT, 'g3d_cmd');
  const chip = busPart('graphics3d', 700, 40, FROM_DICT, 'g3d_chip', {
    configure: (c) => configureG3d(c, { width: 128, height: 128, scale: 1 }),
    state: { labelPos: 'top' },
  });
  const { wires, link } = busWires();
  link(clk, clk.outputs[0], cnt, pk(cnt, 'clk'));
  link(rst, rst.outputs[0], cnt, pk(cnt, 'clr'));
  link(cnt, pk(cnt, 'q'), rom, pk(rom, 'a'));
  link(rom, pk(rom, 'd'), split, split.inputs[0]);
  link(split, split.outputs[0], chip, pk(chip, 'data'));
  link(split, split.outputs[1], chip, pk(chip, 'cmd'));
  link(split, split.outputs[1], cmd, pk(cmd, 'in'));
  link(clk, clk.outputs[0], chip, pk(chip, 'clk'));
  link(we, we.outputs[0], chip, pk(chip, 'we'));
  link(rst, rst.outputs[0], chip, pk(chip, 'rst'));
  return {
    id: 'graphics3d_shapes_demo',
    category: 'music_graphics',
    components: [clk, rst, we, cnt, rom, split, cmd, chip],
    wires,
  };
}

function tileSpritePreset(): RawPreset {
  // Tile and sprite graphics processor: its video memory comes loaded with the seaside scene (tileSprite/demo.ts); a
  // ROM sequencer moves it. A 4-bit step counter on the clock and an 8-bit frame counter on the chip's VBLANK output
  // join into the 12-bit address of a 4096 x 29 ROM: frame f's 16 bus writes (ADDR in bits 28:16, DATA in bits
  // 15:0), repeated until the next vertical blank moves on to frame f + 1. The beam runs 8 lines a clock (33 clocks a
  // frame), so at 1000 Hz the scene moves about 30 frames a second; the button resets the chip and both counters
  const clk = busPart('clock', 40, 60, FROM_DICT, 'ts_clk', { state: { frequencyHz: 1000 } });
  const rst = busPart('pushbutton', 40, 200, FROM_DICT, 'ts_rst');
  const we = busPart('vcc', 40, 340, FROM_DICT, 'ts_we');
  const step = busPart('counter', 180, 40, FROM_DICT, 'ts_step', { configure: (c) => configureMem(c, { width: 4 }) });
  const frame = busPart('counter', 180, 260, FROM_DICT, 'ts_frame', { configure: (c) => configureMem(c, { width: 8 }) });
  const join = busPart('splitter', 360, 140, FROM_DICT, 'ts_join', {
    splitter: { incoming: 12, fanout: 2, bitEnd: [...Array<number>(4).fill(1), ...Array<number>(8).fill(2)] },
    rotation: 180,
  });
  const program = tsDemoProgram();
  const pages: Record<string, number[]> = {};
  for (let i = 0; i < program.length; i += MEM_PAGE_SIZE) pages[String(i / MEM_PAGE_SIZE)] = program.slice(i, i + MEM_PAGE_SIZE);
  const rom = busPart('rom', 480, 60, FROM_DICT, 'ts_rom', {
    configure: (c) => configureRam(c, { addrWidth: 12, dataWidth: 29 }),
    state: { memPages: pages },
  });
  const split = busPart('splitter', 700, 80, FROM_DICT, 'ts_split', {
    splitter: { incoming: 29, fanout: 2, appear: 'right', bitEnd: [...Array<number>(16).fill(1), ...Array<number>(13).fill(2)] },
  });
  const chip = busPart('tileSprite', 820, 40, FROM_DICT, 'ts_chip', {
    configure: (c) => {
      const cfg = configureTs(c, { height: 240, scale: 2, limit: 8, timing: -3 });
      const part = cfg.state.part as { run?: unknown };
      return { ...cfg, state: { ...cfg.state, part: { ...part, run: { ctrl: 7, sx: 0, sy: 0, vaddr: 0, line: 0, phase: 0, frame: 0, flags: 0, mem: tsDemoMemory() } } } };
    },
    state: { labelPos: 'top' },
  });
  const { wires, link } = busWires();
  link(clk, clk.outputs[0], step, pk(step, 'clk'));
  link(rst, rst.outputs[0], step, pk(step, 'clr'));
  link(chip, pk(chip, 'vbl'), frame, pk(frame, 'clk'));
  link(rst, rst.outputs[0], frame, pk(frame, 'clr'));
  link(step, pk(step, 'q'), join, join.outputs[0]);
  link(frame, pk(frame, 'q'), join, join.outputs[1]);
  link(join, join.inputs[0], rom, pk(rom, 'a'));
  link(rom, pk(rom, 'd'), split, split.inputs[0]);
  link(split, split.outputs[0], chip, pk(chip, 'din'));
  link(split, split.outputs[1], chip, pk(chip, 'addr'));
  link(clk, clk.outputs[0], chip, pk(chip, 'clk'));
  link(we, we.outputs[0], chip, pk(chip, 'we'));
  link(rst, rst.outputs[0], chip, pk(chip, 'rst'));
  return {
    id: 'tilesprite_seaside_demo',
    category: 'music_graphics',
    components: [clk, rst, we, step, frame, join, rom, split, chip],
    wires,
  };
}

function busAluPreset(): RawPreset {
  const a = busPart('switch', 60, 120, FROM_DICT, 'bal_a', { width: 4, state: { inputValue: 7 } });
  const b = busPart('switch', 60, 220, FROM_DICT, 'bal_b', { width: 4, state: { inputValue: 5 } });
  const op = busPart('switch', 200, 40, FROM_DICT, 'bal_op', { width: 3, state: { inputValue: 0 } });
  const cin = busPart('switch', 60, 320, FROM_DICT, 'bal_cin');
  const alu = busPart('alu', 240, 140, '4-Bit ALU', 'bal_alu', { configure: (c) => configureArith(c, { width: 4 }) });
  const ledF = busPart('led', 460, 120, FROM_DICT, 'bal_ledf', { width: 4 });
  const pF = busPart('probe', 460, 40, FROM_DICT, 'bal_pf', { state: { radix: '10u' } });
  const ledZ = busPart('led', 300, 300, FROM_DICT, 'bal_ledz');
  const ledN = busPart('led', 400, 300, FROM_DICT, 'bal_ledn');
  const ledC = busPart('led', 500, 300, FROM_DICT, 'bal_ledc');
  const ledV = busPart('led', 600, 300, FROM_DICT, 'bal_ledv');
  const { wires, link } = busWires();
  link(a, a.outputs[0], alu, pk(alu, 'a'));
  link(b, b.outputs[0], alu, pk(alu, 'b'));
  link(op, op.outputs[0], alu, pk(alu, 'op'));
  link(cin, cin.outputs[0], alu, pk(alu, 'cin'));
  link(alu, pk(alu, 'out'), ledF, ledF.inputs[0]);
  link(alu, pk(alu, 'out'), pF, pF.inputs[0]);
  link(alu, pk(alu, 'z'), ledZ, ledZ.inputs[0]);
  link(alu, pk(alu, 'n'), ledN, ledN.inputs[0]);
  link(alu, pk(alu, 'c'), ledC, ledC.inputs[0]);
  link(alu, pk(alu, 'v'), ledV, ledV.inputs[0]);
  return {
    id: 'bus_alu4',
    category: 'bus',
    components: [a, b, op, cin, alu, ledF, pF, ledZ, ledN, ledC, ledV],
    wires,
  };
}

/**
 * Standard Circuit Presets from "Sıfırdan İşlemciye" (exported for the router benchmark, tests/router-bench, which
 * routes the presets' wires as written)
 */
export const rawCircuitPresets = (): RawPreset[] => [
  {
    id: 'half_adder',
    category: 'arithmetic',
    components: [
      {
        ...createComponentInstance('switch', 60, 100, FROM_DICT),
        id: 'sw_A',
      },
      {
        ...createComponentInstance('switch', 60, 220, FROM_DICT),
        id: 'sw_B',
      },
      {
        ...createComponentInstance('xor', 260, 90, FROM_DICT),
        id: 'gate_xor',
      },
      {
        ...createComponentInstance('and', 260, 210, FROM_DICT),
        id: 'gate_and',
      },
      {
        ...createComponentInstance('led', 460, 90, FROM_DICT),
        id: 'led_S',
      },
      {
        ...createComponentInstance('led', 460, 210, FROM_DICT),
        id: 'led_C',
      },
    ].map(updatePinPositions),
    wires: [
      { id: 'w1', fromCompId: 'sw_A', fromPinId: 'sw_A_out', toCompId: 'gate_xor', toPinId: 'gate_xor_in0', value: 0 },
      { id: 'w2', fromCompId: 'sw_B', fromPinId: 'sw_B_out', toCompId: 'gate_xor', toPinId: 'gate_xor_in1', value: 0 },
      { id: 'w3', fromCompId: 'sw_A', fromPinId: 'sw_A_out', toCompId: 'gate_and', toPinId: 'gate_and_in0', value: 0 },
      { id: 'w4', fromCompId: 'sw_B', fromPinId: 'sw_B_out', toCompId: 'gate_and', toPinId: 'gate_and_in1', value: 0 },
      { id: 'w5', fromCompId: 'gate_xor', fromPinId: 'gate_xor_out', toCompId: 'led_S', toPinId: 'led_S_in', value: 0 },
      { id: 'w6', fromCompId: 'gate_and', fromPinId: 'gate_and_out', toCompId: 'led_C', toPinId: 'led_C_in', value: 0 },
    ],
  },
  {
    id: 'full_adder',
    category: 'arithmetic',
    components: [
      { ...createComponentInstance('switch', 50, 80, FROM_DICT), id: 'sw_fa_a', state: { on: true } },
      { ...createComponentInstance('switch', 50, 180, FROM_DICT), id: 'sw_fa_b', state: { on: true } },
      { ...createComponentInstance('switch', 50, 280, FROM_DICT), id: 'sw_fa_cin', state: { on: false } },
      { ...createComponentInstance('fullAdder', 260, 150, FROM_DICT), id: 'fa_1' },
      { ...createComponentInstance('led', 480, 110, FROM_DICT), id: 'led_fa_s' },
      { ...createComponentInstance('led', 480, 230, FROM_DICT), id: 'led_fa_cout' },
    ].map(updatePinPositions),
    wires: [
      { id: 'w1', fromCompId: 'sw_fa_a', fromPinId: 'sw_fa_a_out', toCompId: 'fa_1', toPinId: 'fa_1_inA', value: 1 },
      { id: 'w2', fromCompId: 'sw_fa_b', fromPinId: 'sw_fa_b_out', toCompId: 'fa_1', toPinId: 'fa_1_inB', value: 1 },
      { id: 'w3', fromCompId: 'sw_fa_cin', fromPinId: 'sw_fa_cin_out', toCompId: 'fa_1', toPinId: 'fa_1_inCin', value: 0 },
      { id: 'w4', fromCompId: 'fa_1', fromPinId: 'fa_1_outS', toCompId: 'led_fa_s', toPinId: 'led_fa_s_in', value: 0 },
      { id: 'w5', fromCompId: 'fa_1', fromPinId: 'fa_1_outCout', toCompId: 'led_fa_cout', toPinId: 'led_fa_cout_in', value: 1 },
    ],
  },
  {
    id: 'xor_gate_internal',
    category: 'basic',
    components: [
      { ...createComponentInstance('switch', 50, 100, FROM_DICT), id: 'in_a' },
      { ...createComponentInstance('switch', 50, 260, FROM_DICT), id: 'in_b' },
      { ...createComponentInstance('not', 200, 70, "NOT A (A')"), id: 'not_a' },
      { ...createComponentInstance('not', 200, 290, "NOT B (B')"), id: 'not_b' },
      { ...createComponentInstance('and', 340, 100, "AND (A'B)"), id: 'and_1' },
      { ...createComponentInstance('and', 340, 250, "AND (AB')"), id: 'and_2' },
      { ...createComponentInstance('or', 490, 180, FROM_DICT), id: 'or_1' },
      { ...createComponentInstance('led', 630, 180, 'XOR LED'), id: 'led_out' },
    ].map(updatePinPositions),
    wires: [
      { id: 'w1', fromCompId: 'in_a', fromPinId: 'in_a_out', toCompId: 'not_a', toPinId: 'not_a_in', value: 0 },
      { id: 'w2', fromCompId: 'in_a', fromPinId: 'in_a_out', toCompId: 'and_2', toPinId: 'and_2_in0', value: 0 },
      { id: 'w3', fromCompId: 'in_b', fromPinId: 'in_b_out', toCompId: 'not_b', toPinId: 'not_b_in', value: 0 },
      { id: 'w4', fromCompId: 'in_b', fromPinId: 'in_b_out', toCompId: 'and_1', toPinId: 'and_1_in1', value: 0 },
      { id: 'w5', fromCompId: 'not_a', fromPinId: 'not_a_out', toCompId: 'and_1', toPinId: 'and_1_in0', value: 0 },
      { id: 'w6', fromCompId: 'not_b', fromPinId: 'not_b_out', toCompId: 'and_2', toPinId: 'and_2_in1', value: 0 },
      { id: 'w7', fromCompId: 'and_1', fromPinId: 'and_1_out', toCompId: 'or_1', toPinId: 'or_1_in0', value: 0 },
      { id: 'w8', fromCompId: 'and_2', fromPinId: 'and_2_out', toCompId: 'or_1', toPinId: 'or_1_in1', value: 0 },
      { id: 'w9', fromCompId: 'or_1', fromPinId: 'or_1_out', toCompId: 'led_out', toPinId: 'led_out_in', value: 0 },
    ],
  },
  {
    id: 'mux_2to1',
    category: 'basic',
    components: [
      { ...createComponentInstance('switch', 50, 80, FROM_DICT), id: 'in_d0' },
      { ...createComponentInstance('switch', 50, 220, FROM_DICT), id: 'in_d1' },
      { ...createComponentInstance('switch', 50, 340, FROM_DICT), id: 'in_s' },
      { ...createComponentInstance('not', 200, 340, "NOT S (S')"), id: 'not_s' },
      { ...createComponentInstance('and', 340, 100, "AND (D0·S')"), id: 'and_0' },
      { ...createComponentInstance('and', 340, 240, 'AND (D1·S)'), id: 'and_1' },
      { ...createComponentInstance('or', 480, 170, FROM_DICT), id: 'or_out' },
      { ...createComponentInstance('led', 620, 170, FROM_DICT), id: 'led_y' },
    ].map(updatePinPositions),
    wires: [
      { id: 'w1', fromCompId: 'in_d0', fromPinId: 'in_d0_out', toCompId: 'and_0', toPinId: 'and_0_in0', value: 0 },
      { id: 'w2', fromCompId: 'in_d1', fromPinId: 'in_d1_out', toCompId: 'and_1', toPinId: 'and_1_in0', value: 0 },
      { id: 'w3', fromCompId: 'in_s', fromPinId: 'in_s_out', toCompId: 'not_s', toPinId: 'not_s_in', value: 0 },
      { id: 'w4', fromCompId: 'in_s', fromPinId: 'in_s_out', toCompId: 'and_1', toPinId: 'and_1_in1', value: 0 },
      { id: 'w5', fromCompId: 'not_s', fromPinId: 'not_s_out', toCompId: 'and_0', toPinId: 'and_0_in1', value: 0 },
      { id: 'w6', fromCompId: 'and_0', fromPinId: 'and_0_out', toCompId: 'or_out', toPinId: 'or_out_in0', value: 0 },
      { id: 'w7', fromCompId: 'and_1', fromPinId: 'and_1_out', toCompId: 'or_out', toPinId: 'or_out_in1', value: 0 },
      { id: 'w8', fromCompId: 'or_out', fromPinId: 'or_out_out', toCompId: 'led_y', toPinId: 'led_y_in', value: 0 },
    ],
  },
  dFlipFlopPreset(),
  tFlipFlopCounterPreset(),
  {
    id: 'sr_latch_memory',
    category: 'sequential',
    components: [
      { ...createComponentInstance('pushbutton', 50, 80, FROM_DICT), id: 'btn_s' },
      { ...createComponentInstance('pushbutton', 50, 220, FROM_DICT), id: 'btn_r' },
      { ...createComponentInstance('srLatch', 220, 130, FROM_DICT), id: 'sr_latch_1' },
      { ...createComponentInstance('led', 430, 90, FROM_DICT), id: 'led_sr_q' },
      { ...createComponentInstance('led', 430, 210, FROM_DICT), id: 'led_sr_qbar' },
    ].map(updatePinPositions),
    wires: [
      { id: 'w1', fromCompId: 'btn_s', fromPinId: 'btn_s_out', toCompId: 'sr_latch_1', toPinId: 'sr_latch_1_inS', value: 0 },
      { id: 'w2', fromCompId: 'btn_r', fromPinId: 'btn_r_out', toCompId: 'sr_latch_1', toPinId: 'sr_latch_1_inR', value: 0 },
      { id: 'w3', fromCompId: 'sr_latch_1', fromPinId: 'sr_latch_1_outQ', toCompId: 'led_sr_q', toPinId: 'led_sr_q_in', value: 0 },
      { id: 'w4', fromCompId: 'sr_latch_1', fromPinId: 'sr_latch_1_outQBar', toCompId: 'led_sr_qbar', toPinId: 'led_sr_qbar_in', value: 1 },
    ],
  },
  decoder2to4Preset(),
  hexDisplayPreset(),
  {
    id: 'tristate_bus',
    category: 'bus',
    components: [
      { ...createComponentInstance('switch', 50, 70, FROM_DICT), id: 'sw_data_a', state: { on: true } },
      { ...createComponentInstance('switch', 50, 190, FROM_DICT), id: 'sw_sel', state: { on: false } },
      { ...createComponentInstance('not', 190, 130, 'NOT SEL'), id: 'not_sel' },
      { ...createComponentInstance('switch', 50, 310, FROM_DICT), id: 'sw_data_b', state: { on: false } },
      { ...createComponentInstance('triState', 310, 70, FROM_DICT), id: 'buf_a' },
      { ...createComponentInstance('triState', 310, 250, FROM_DICT), id: 'buf_b' },
      { ...createComponentInstance('led', 530, 160, FROM_DICT), id: 'bus_led' },
    ].map(updatePinPositions),
    wires: [
      { id: 'w1', fromCompId: 'sw_data_a', fromPinId: 'sw_data_a_out', toCompId: 'buf_a', toPinId: 'buf_a_inA', value: 1 },
      { id: 'w2', fromCompId: 'sw_sel', fromPinId: 'sw_sel_out', toCompId: 'not_sel', toPinId: 'not_sel_in', value: 0 },
      { id: 'w3', fromCompId: 'not_sel', fromPinId: 'not_sel_out', toCompId: 'buf_a', toPinId: 'buf_a_inEN', value: 1 },
      { id: 'w4', fromCompId: 'sw_sel', fromPinId: 'sw_sel_out', toCompId: 'buf_b', toPinId: 'buf_b_inEN', value: 0 },
      { id: 'w5', fromCompId: 'sw_data_b', fromPinId: 'sw_data_b_out', toCompId: 'buf_b', toPinId: 'buf_b_inA', value: 0 },
      { id: 'w6', fromCompId: 'buf_a', fromPinId: 'buf_a_outY', toCompId: 'bus_led', toPinId: 'bus_led_in', value: 1 },
      { id: 'w7', fromCompId: 'buf_b', fromPinId: 'buf_b_outY', toCompId: 'bus_led', toPinId: 'bus_led_in', value: 1 },
    ],
  },
  aluConstantsPreset(),
  counterHexPreset(),
  comparatorPreset(),
  priorityEncoderPreset(),
  universalShiftRegisterPreset(),
  ramMemoryPreset(),
  {
    id: 'full_subtractor_demo',
    category: 'arithmetic',
    components: [
      { ...createComponentInstance('switch', 80, 40, FROM_DICT), id: 'fs_sw_a' },
      { ...createComponentInstance('switch', 80, 140, FROM_DICT), id: 'fs_sw_b' },
      { ...createComponentInstance('switch', 80, 240, FROM_DICT), id: 'fs_sw_bin' },
      { ...createComponentInstance('fullSubtractor', 230, 140, FROM_DICT), id: 'fs_core' },
      { ...createComponentInstance('led', 450, 110, FROM_DICT), id: 'fs_led_diff' },
      { ...createComponentInstance('led', 450, 210, FROM_DICT), id: 'fs_led_bout' },
    ].map(updatePinPositions),
    wires: [
      { id: 'w1', fromCompId: 'fs_sw_a', fromPinId: 'fs_sw_a_out', toCompId: 'fs_core', toPinId: 'fs_core_inA', value: 0 },
      { id: 'w2', fromCompId: 'fs_sw_b', fromPinId: 'fs_sw_b_out', toCompId: 'fs_core', toPinId: 'fs_core_inB', value: 0 },
      { id: 'w3', fromCompId: 'fs_sw_bin', fromPinId: 'fs_sw_bin_out', toCompId: 'fs_core', toPinId: 'fs_core_inBin', value: 0 },
      { id: 'w4', fromCompId: 'fs_core', fromPinId: 'fs_core_outD', toCompId: 'fs_led_diff', toPinId: 'fs_led_diff_in', value: 0 },
      { id: 'w5', fromCompId: 'fs_core', fromPinId: 'fs_core_outBout', toCompId: 'fs_led_bout', toPinId: 'fs_led_bout_in', value: 0 },
    ],
  },
  {
    id: 'bcd_to_7seg_display_demo',
    category: 'basic',
    components: [
      { ...createComponentInstance('switch', 60, 30, 'A (Bit 0 LSB)'), id: 'bcd_sw_a' },
      { ...createComponentInstance('switch', 60, 130, 'B (Bit 1)'), id: 'bcd_sw_b' },
      { ...createComponentInstance('switch', 60, 230, 'C (Bit 2)'), id: 'bcd_sw_c' },
      { ...createComponentInstance('switch', 60, 330, 'D (Bit 3 MSB)'), id: 'bcd_sw_d' },
      { ...createComponentInstance('bcdTo7Seg', 210, 160, 'BCD/Hex → 7-Seg'), id: 'bcd_chip' },
      { ...createComponentInstance('sevenSegment', 380, 170, FROM_DICT), id: 'bcd_disp' },
    ].map(updatePinPositions),
    wires: [
      { id: 'w1', fromCompId: 'bcd_sw_a', fromPinId: 'bcd_sw_a_out', toCompId: 'bcd_chip', toPinId: 'bcd_chip_inA', value: 0 },
      { id: 'w2', fromCompId: 'bcd_sw_b', fromPinId: 'bcd_sw_b_out', toCompId: 'bcd_chip', toPinId: 'bcd_chip_inB', value: 0 },
      { id: 'w3', fromCompId: 'bcd_sw_c', fromPinId: 'bcd_sw_c_out', toCompId: 'bcd_chip', toPinId: 'bcd_chip_inC', value: 0 },
      { id: 'w4', fromCompId: 'bcd_sw_d', fromPinId: 'bcd_sw_d_out', toCompId: 'bcd_chip', toPinId: 'bcd_chip_inD', value: 0 },
      { id: 'w5', fromCompId: 'bcd_chip', fromPinId: 'bcd_chip_outA', toCompId: 'bcd_disp', toPinId: 'bcd_disp_inA', value: 0 },
      { id: 'w6', fromCompId: 'bcd_chip', fromPinId: 'bcd_chip_outB', toCompId: 'bcd_disp', toPinId: 'bcd_disp_inB', value: 0 },
      { id: 'w7', fromCompId: 'bcd_chip', fromPinId: 'bcd_chip_outC', toCompId: 'bcd_disp', toPinId: 'bcd_disp_inC', value: 0 },
      { id: 'w8', fromCompId: 'bcd_chip', fromPinId: 'bcd_chip_outD', toCompId: 'bcd_disp', toPinId: 'bcd_disp_inD', value: 0 },
      { id: 'w9', fromCompId: 'bcd_chip', fromPinId: 'bcd_chip_outE', toCompId: 'bcd_disp', toPinId: 'bcd_disp_inE', value: 0 },
      { id: 'w10', fromCompId: 'bcd_chip', fromPinId: 'bcd_chip_outF', toCompId: 'bcd_disp', toPinId: 'bcd_disp_inF', value: 0 },
      { id: 'w11', fromCompId: 'bcd_chip', fromPinId: 'bcd_chip_outG', toCompId: 'bcd_disp', toPinId: 'bcd_disp_inG', value: 0 },
    ],
  },
  decoder3to8Preset(),
  sap1Preset(),
  // The RV32I processor template (v2.0 C-2): eight unit ICs, ROM, RAM, MMIO, running the demo program
  { id: 'rv32i_template', category: 'processor', ...rv32iTemplate() },
  // Its game variant (v2.0 D: screen, joystick, buttons, buzzer) and the "build it yourself" circuit (C-6)
  { id: 'rv32i_game', category: 'games', ...rv32iGame() },
  { id: 'rv32i_skeleton', category: 'processor', ...rv32iSkeleton() },
  // The expansion bus with an example peripheral of the user's kind (an IC of standard parts) on slot 0
  { id: 'rv32i_expansion', category: 'processor', ...rv32iExpansionDemo() },
  // The built-in chips attached through the expansion bus with tunnels and glue logic, each running its C sample
  { id: 'rv32i_uart', category: 'processor', timing: 'fast', ...withProgramImage(rv32iUartConsole(), PERIPH_IMAGES.serial) },
  { id: 'rv32i_vga_text', category: 'processor', timing: 'fast', ...withProgramImage(rv32iVgaTextConsole(), PERIPH_IMAGES.vgaText) },
  { id: 'rv32i_tilesprite', category: 'processor', timing: 'fast', ...withProgramImage(rv32iTileSpriteConsole(), PERIPH_IMAGES.tileSprite) },
  // All three on the game console at once (their slots are apart)
  { id: 'rv32i_all_chips', category: 'processor', timing: 'fast', ...withProgramImage(rv32iAllChipsConsole(), PERIPH_IMAGES.allChips) },
  // v4: the template's privileged variant (LDS-M profile, layer T-circuit): CSRs, traps, interrupts, the machine timer
  // and an IRQ input; alone with its demo, and with the UART Terminal running the serial sample
  { id: 'rv32i_priv', category: 'processor', ...rv32iPrivTemplate() },
  { id: 'rv32i_priv_uart', category: 'processor', timing: 'fast', ...withProgramImage(rv32iPrivUartConsole(), PERIPH_IMAGES.serial) },
  // the ROM data port option (loads read the ROM too): the plain template with it, and the privileged one with the
  // UART Terminal (Zephyr's lds_t board)
  { id: 'rv32i_rom', category: 'processor', ...rv32iRomTemplate() },
  { id: 'rv32i_priv_uart_rom', category: 'processor', timing: 'fast', ...withProgramImage(rv32iPrivUartRomConsole(), PERIPH_IMAGES.serial) },
  // v4 track O: the OS machine wired to LEDs, switches, a button and two hex digits through its pins, running its
  // built-in sample (it runs on its own; the circuit has no clock)
  { id: OS_MACHINE_GPIO_PRESET_ID, category: 'os_machine', ...osMachineGpioPreset() },
  // Doom step 2: Doom on the OS machine (profile V), its ELF and WAD fetched from the desktop app when the machine is made
  { id: OS_MACHINE_DOOM_PRESET_ID, category: 'os_machine', ...osMachineDoomPreset() },
  // The Brick Game device, built in six steps (a classic monochrome handheld: 10 x 20 dot field, digits, buttons)
  ...Array.from({ length: BRICK_STEPS }, (_, i) => ({ id: brickPresetId(i + 1), category: 'games' as const, timing: 'fast' as const, ...rv32iBrick(i + 1, undefined, undefined, BRICK_IMAGES[i]) })),
  // A colour falling-blocks game on the tile and sprite chip of the game console, at its own 5 kHz clock
  { id: COLOR_BLOCKS_PRESET_ID, category: 'games', timing: 'fast', ...rv32iColorBlocks(COLOR_BLOCKS_IMAGE) },
  // A snake game in colour on the same console: the head and the tail are sprites that glide from cell to cell
  { id: COLOR_SNAKE_PRESET_ID, category: 'games', timing: 'fast', ...rv32iColorSnake(COLOR_SNAKE_IMAGE) },
  // A brick-breaking game in colour on the same console: the ball and the paddle are sprites
  { id: COLOR_BRICKS_PRESET_ID, category: 'games', timing: 'fast', ...rv32iColorBricks(COLOR_BRICKS_IMAGE) },
  // v3 preview: the template and the game console with every unit IC at gate level, the gate-level ALU alone, the gate
  // library
  { id: RV32I_GATE_TEMPLATE_PRESET_ID, category: 'gate_level', timing: 'fast', ...rv32iGateTemplate() },
  { id: RV32I_GATE_GAME_PRESET_ID, category: 'gate_level', timing: 'fast', ...rv32iGateGamePreset() },
  // v5 GPU stage 1: the gate-level game console with the gate-level 2D GPU on its expansion bus, running its sample
  { id: RV32I_GATE_GPU2D_PRESET_ID, category: 'gate_level', timing: 'fast', ...rv32iGateGpu2dPreset() },
  // v4 preview: the privileged variant (CSRs, traps, interrupts, the timer) with every unit IC at gate level, alone with
  // its demo and with the UART Terminal running the serial sample
  { id: RV32I_GATE_PRIV_PRESET_ID, category: 'gate_level', timing: 'fast', ...rv32iGatePrivTemplate() },
  { id: RV32I_GATE_PRIV_UART_PRESET_ID, category: 'gate_level', timing: 'fast', ...withProgramImage(rv32iGatePrivUartConsole(), PERIPH_IMAGES.serial) },
  // v6: a CPU written in Verilog turned into gate-library ICs (SERV, PicoRV32) in the RV32I console, its Verilog beside
  // it; the ICs load when the preset opens
  { id: RV32I_HDL_SAMPLE_PRESET_IDS.serv, category: 'gate_level', timing: 'fast', ...rv32iHdlSample('serv') },
  { id: RV32I_HDL_SAMPLE_PRESET_IDS.pico, category: 'gate_level', timing: 'fast', ...rv32iHdlSample('pico') },
  { id: 'gate_alu_bench', category: 'gate_level', timing: 'fast', ...gateAluBench() },
  { id: 'gate_library', category: 'gate_level', ...gateLibraryCatalog() },
  // The own-ISA sample processor (v2.0 step B): LDS-16, a 16-bit CPU that is not RISC-V
  { id: 'own_isa_cpu', category: 'processor', ...lds16Preset() },
  chiptuneMusicBoxPreset(),
  chiptuneSynthPreset(),
  dotMatrixPreset(),
  asciiKeyboardPreset(),
  rgbMatrixPreset(),
  graphics3dPreset(),
  // VGA: generator + frame buffer + monitor, the text controller, and both built from standard parts (presets/vga)
  { id: 'vga_test_pattern', category: 'music_graphics', timing: 'fast', ...vgaTestPatternPreset() },
  { id: 'vga_text_demo', category: 'music_graphics', timing: 'fast', ...vgaTextDemoPreset() },
  { id: 'vga_timing_gates', category: 'music_graphics', timing: 'fast', ...vgaTimingGatesPreset() },
  { id: 'vga_text_gates', category: 'music_graphics', timing: 'fast', ...vgaTextGatesPreset() },
  // Tearing on the RGB Video and its fix with the frame latch (FR from an end-of-frame signal), presets/frameLatch
  { id: 'frame_latch_tearing', category: 'music_graphics', timing: 'fast', ...frameLatchPreset(false) },
  { id: 'frame_latch_vsync', category: 'music_graphics', timing: 'fast', ...frameLatchPreset(true) },
  // UART and Terminal (serial monitor), and a UART built from standard parts in three steps
  { id: 'terminal_uart_hello', category: 'serial', ...terminalHelloPreset() },
  { id: 'terminal_uart_echo', category: 'serial', ...terminalEchoPreset() },
  { id: 'uart_gates_tx', category: 'serial', ...uartGatesTxPreset() },
  { id: 'uart_gates_rx', category: 'serial', ...uartGatesRxPreset() },
  { id: 'uart_gates_echo', category: 'serial', ...uartGatesEchoPreset() },
  tileSpritePreset(),
  { id: 'tilesprite_ref_step1', category: 'music_graphics', timing: 'fast', ...tsRefPreset(1) },
  { id: 'tilesprite_ref_step2', category: 'music_graphics', timing: 'fast', ...tsRefPreset(2) },
  busSplitJoinPreset(),
  busAluPreset(),
  busSignExtendPreset(),
  busBitSelectorPreset(),
  busTriStatePreset(),
];

/**
 * The presets with their name, description and part labels in the current UI language (utils/presetLocales). The
 * parts are made once per language; a preset already on the canvas keeps the language it was loaded in.
 */
// In the gallery's category order (sort keeps the list's own order within a category)
const buildCircuitPresets = (): CircuitPreset[] => rawCircuitPresets()
  .sort((a, b) => presetCategoryRank(a.category) - presetCategoryRank(b.category))
  .map((raw) => {
  const parts = new Map<Language, CircuitComponentInstance[]>();
  // routed when first read: all presets' routing took about 3 s of every start (2026-12-25), and a preset that opens
  // is routed again with its parts snapped anyway
  let routed: CircuitWire[] | undefined;
  return {
    id: raw.id,
    get name() {
      return presetText(raw.id).name;
    },
    category: raw.category,
    get description() {
      return presetText(raw.id).description;
    },
    get components() {
      const language = currentLanguage();
      let localized = parts.get(language);
      if (!localized) {
        localized = localizeParts(raw.components, presetText(raw.id, language));
        parts.set(language, localized);
      }
      return localized;
    },
    get wires() {
      return (routed ??= repairWires(raw.wires, raw.components));
    },
    wireCount: raw.wires.length,
    ...(raw.subcircuits ? { subcircuits: raw.subcircuits } : {}),
    ...(raw.loadSubcircuits ? { loadSubcircuits: raw.loadSubcircuits } : {}),
    ...(raw.timing ? { timing: raw.timing } : {}),
    ...(raw.openDialog ? { openDialog: raw.openDialog } : {}),
  };
});

// Building the presets takes seconds (the RV32I ones assemble programs and images). The page builds them as the module
// loads; the simulation worker (simWorker/worker.ts), which never shows one, builds them only if something reads the
// list, so its start does not wait for them
const presetList: CircuitPreset[] = [];
let presetsBuilt = false;
const ensurePresets = (): void => {
  if (presetsBuilt) return;
  presetsBuilt = true;
  presetList.push(...buildCircuitPresets());
};
if (typeof (globalThis as { WorkerGlobalScope?: unknown }).WorkerGlobalScope === 'undefined') ensurePresets();
export const CIRCUIT_PRESETS: CircuitPreset[] = new Proxy(presetList, {
  get: (t, k, r) => (ensurePresets(), Reflect.get(t, k, r)),
  has: (t, k) => (ensurePresets(), Reflect.has(t, k)),
  ownKeys: (t) => (ensurePresets(), Reflect.ownKeys(t)),
  getOwnPropertyDescriptor: (t, k) => (ensurePresets(), Reflect.getOwnPropertyDescriptor(t, k)),
});
