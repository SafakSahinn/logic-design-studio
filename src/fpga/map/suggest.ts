// Suggested mapping of a design on a board (replaced the old sequential pin hand-out).
//
// Each part type has the resource kinds it goes on, best first (a switch on a DIP switch, then on a button ...).
// A part takes, in this order: a whole free resource it fits (complete map), a run of free consecutive pins
// of one resource (a 4-bit switch on half of an 8-switch DIP switch, a 7-segment display on one digit of a
// multiplexed one), or else free pins one by one. Pins already used, and the board's clock pin, are never handed
// out twice. Parts that have nothing to go on stay unmapped with a note saying what they need.
import type { BoardDefinition, BoardIo, BoardIoKind } from '../board/model';
import type { PortDecl } from '../../utils/hdlGenerator';
import type { BoardMapping, MappablePart, PinDir, PinTarget } from './model';
import { boardIoKey, canMapWhole, dirCompatible, ioLogicalPinCount, ioLogicalPinDir, isInternalResource, isRgbArray, mapRgbOnArray, mapRun, mapWhole } from './model';
import { occupiedFpgaPins } from './resolve';
import { getPart, isSevenSegment } from '../../parts';

/** A remark about a part (or a clock port) the suggestion could not settle by itself; text from fpga:note.<code> */
export interface MapNote {
  code: string;
  compId?: string;
  values: Record<string, string | number>;
}

const INPUT_KINDS: BoardIoKind[] = ['dipSwitch', 'button', 'pin', 'portIo'];
const LED_KINDS: BoardIoKind[] = ['led', 'ledArray', 'pin', 'portIo'];
const INOUT_KINDS: BoardIoKind[] = ['portIo', 'pin'];

/** Part types that have no board resource to go on: the note tells what to connect them to (fpga.noResource) */
const noResource = (type: string) => !!getPart(type)?.fpga?.noResource;

function kindsFor(type: string, dir: PinDir): readonly BoardIoKind[] {
  // a part of the component registry names its own kinds
  return getPart(type)?.fpga?.kinds ?? (dir === 'in' ? INPUT_KINDS : dir === 'out' ? LED_KINDS : INOUT_KINDS);
}

interface Allocator {
  board: BoardDefinition;
  usedLogical: Set<string>;
  usedFpga: Set<string>;
}

const logicalKey = (io: BoardIo, pin: number) => `${boardIoKey(io)}:${pin}`;

function isFree(a: Allocator, io: BoardIo, pin: number): boolean {
  if (a.usedLogical.has(logicalKey(io, pin))) return false;
  // An LED array / display is driven as a whole by the top level: its FPGA pins are taken once, by it
  if (isInternalResource(io)) {
    const own = [...a.usedLogical].some((k) => k.startsWith(`${boardIoKey(io)}:`));
    return own || occupiedFpgaPins(io, pin).every((p) => !a.usedFpga.has(p) && p !== a.board.fpga.clock.pin);
  }
  return occupiedFpgaPins(io, pin).every((p) => !a.usedFpga.has(p) && p !== a.board.fpga.clock.pin);
}

function take(a: Allocator, targets: (PinTarget | null)[]) {
  for (const t of targets) {
    if (t?.kind !== 'pin') continue;
    const io = a.board.components.find((c) => boardIoKey(c) === t.io);
    if (!io) continue;
    a.usedLogical.add(logicalKey(io, t.pin));
    for (const p of occupiedFpgaPins(io, t.pin)) a.usedFpga.add(p);
  }
}

const fitsFree = (a: Allocator, io: BoardIo, targets: (PinTarget | null)[] | null): targets is (PinTarget | null)[] =>
  !!targets && targets.every((t) => t?.kind === 'pin' && isFree(a, io, t.pin));

function resourcesOf(board: BoardDefinition, kinds: readonly BoardIoKind[]): BoardIo[] {
  return kinds.flatMap((k) => board.components.filter((io) => io.kind === k && ioLogicalPinCount(io) > 0));
}

/** A whole free resource, then a free run, of the given kinds */
function placeBlock(a: Allocator, part: MappablePart, kinds: readonly BoardIoKind[]): (PinTarget | null)[] | null {
  const resources = resourcesOf(a.board, kinds);
  for (const io of resources) {
    if (!canMapWhole(part, io)) continue;
    const t = mapWhole(part, io);
    if (fitsFree(a, io, t)) return t;
  }
  for (const io of resources) {
    for (let start = 0; start + part.pins.length <= ioLogicalPinCount(io); start++) {
      const t = mapRun(part, io, start);
      if (fitsFree(a, io, t)) return t;
    }
  }
  return null;
}

/** Free pins one by one; pins left without one stay null */
function placeScattered(a: Allocator, part: MappablePart): (PinTarget | null)[] {
  const result: (PinTarget | null)[] = [];
  for (const pin of part.pins) {
    let found: PinTarget | null = null;
    for (const io of resourcesOf(a.board, kindsFor(part.type, pin.dir))) {
      // A display's segments only make sense as a whole digit
      if (io.kind === 'sevenSegmentScanning') continue;
      for (let i = 0; i < ioLogicalPinCount(io) && !found; i++) {
        const dir = ioLogicalPinDir(io, i);
        if (dir && dirCompatible(pin.dir, dir) && isFree(a, io, i)) found = { kind: 'pin', io: boardIoKey(io), pin: i };
      }
      if (found) break;
    }
    if (found) take(a, [found]);
    result.push(found);
  }
  return result;
}

function placeSevenSegment(a: Allocator, part: MappablePart): (PinTarget | null)[] | null {
  const whole = placeBlock(a, part, ['sevenSegment', 'sevenSegmentNoDp']);
  if (whole) return whole;
  // One digit of a multiplexed display: the part's segments on that digit's a..g, dp
  for (const io of resourcesOf(a.board, ['sevenSegmentScanning'])) {
    for (let digit = 0; digit * 8 < ioLogicalPinCount(io); digit++) {
      const t = mapRun(part, io, digit * 8);
      if (fitsFree(a, io, t)) return t;
    }
  }
  return null;
}

function placeRgbLed(a: Allocator, part: MappablePart): (PinTarget | null)[] | null {
  const whole = placeBlock(a, part, ['rgbLed']);
  if (whole) return whole;
  for (const io of a.board.components.filter(isRgbArray)) {
    for (let led = 0; led < ioLogicalPinCount(io); led++) {
      const t = mapRgbOnArray(part, io, led);
      if (t && isFree(a, io, led)) return t;
    }
  }
  return null;
}

// A VGA monitor on the board's VGA connector: its HS / VS / R / G / B ports on the resources labelled for them (the
// DE10-Lite's VGA_HS, VGA_VS, VGA_RED, ...). A colour wider than the connector's DAC drops its low bits (they stay
// open); a narrower one drives the DAC's high bits (the low ones are not driven).
const VGA_SIGNALS: [string, RegExp][] = [
  ['hs', /(^|_)(HS|HSYNC|H_SYNC)$/i],
  ['vs', /(^|_)(VS|VSYNC|V_SYNC)$/i],
  ['r', /(^|_)(R|RED)$/i],
  ['g', /(^|_)(G|GREEN)$/i],
  ['b', /(^|_)(B|BLUE)$/i],
];

function placeVga(a: Allocator, part: MappablePart): (PinTarget | null)[] | null {
  const ios = new Map<string, BoardIo>();
  for (const [key, re] of VGA_SIGNALS) {
    const io = a.board.components.find((c) => !!c.label && /VGA/i.test(c.label) && re.test(c.label) && ioLogicalPinCount(c) > 0);
    if (!io) return null;
    ios.set(key, io);
  }
  const targets: (PinTarget | null)[] = [];
  for (const pin of part.pins) {
    const key = pin.port.slice(pin.port.lastIndexOf('_') + 1);
    const io = ios.get(key);
    if (!io) return null;
    const n = ioLogicalPinCount(io);
    const at = pin.bit - (pin.width - n);
    if (at < 0) {
      targets.push({ kind: 'open' });
      continue;
    }
    const dir = ioLogicalPinDir(io, at);
    if (!dir || !dirCompatible(pin.dir, dir) || !isFree(a, io, at)) return null;
    targets.push({ kind: 'pin', io: boardIoKey(io), pin: at });
  }
  return targets;
}

const partName = (part: MappablePart) => part.label || part.pins[0]?.port || part.type;

/**
 * A suggested mapping of the parts on the board, keeping what `keep` already maps (the user's own choices).
 * The clock ports only get a note: they take the board's oscillator.
 */
export function suggestMapping(
  board: BoardDefinition,
  parts: MappablePart[],
  options: { keep?: BoardMapping; clockPorts?: PortDecl[]; activeLowParts?: ReadonlySet<string> } = {}
): { mapping: BoardMapping; notes: MapNote[] } {
  const a: Allocator = { board, usedLogical: new Set(), usedFpga: new Set() };
  const mapping: BoardMapping = { board: board.name, parts: {} };
  const notes: MapNote[] = [];
  const keep = options.keep?.board === board.name ? options.keep : undefined;

  // The user's own targets first, so the suggestion works around them
  const keptIds = new Set<string>();
  for (const part of parts) {
    const kept = keep?.parts[part.compId];
    if (kept && kept.length === part.pins.length && kept.some((t) => t)) {
      mapping.parts[part.compId] = [...kept];
      keptIds.add(part.compId);
      take(a, kept);
    }
  }

  for (const port of options.clockPorts ?? []) {
    notes.push({ code: 'clockOnOscillator', values: { port: port.name, mhz: +(board.fpga.clock.frequency / 1e6).toFixed(3), pin: board.fpga.clock.pin } });
  }

  for (const part of parts) {
    if (mapping.parts[part.compId]) continue;
    const name = partName(part);
    if (noResource(part.type)) {
      mapping.parts[part.compId] = part.pins.map(() => null);
      notes.push({ code: `noResource.${part.type}`, compId: part.compId, values: { name } });
      continue;
    }
    let targets: (PinTarget | null)[] | null = null;
    if (part.type === 'reptarLocalBus') {
      // Only the board's local bus fits it (13 inputs, 2 outputs, 16 bidirectional pins in the same order); its
      // pins are not handed out one by one on other resources
      targets = placeBlock(a, part, ['localBus']);
      if (targets) take(a, targets);
      else notes.push({ code: 'localBusNoResource', compId: part.compId, values: { name } });
      mapping.parts[part.compId] = targets ?? part.pins.map(() => null);
      continue;
    }
    if (part.type === 'vgaMonitor') targets = placeVga(a, part);
    else if (isSevenSegment(part.type)) targets = placeSevenSegment(a, part);
    else if (part.type === 'rgbLed') targets = placeRgbLed(a, part);
    else if (part.pins.every((p) => p.dir === part.pins[0].dir)) targets = placeBlock(a, part, kindsFor(part.type, part.pins[0].dir));
    if (targets) take(a, targets);
    else {
      targets = placeScattered(a, part);
      if (part.type === 'rgbLed' && targets.some((t) => t)) notes.push({ code: 'rgbOnLeds', compId: part.compId, values: { name } });
    }
    mapping.parts[part.compId] = targets;

    const missing = targets.filter((t) => !t).length;
    if (missing > 0) notes.push({ code: 'outOfResources', compId: part.compId, values: { name, count: missing } });
    if (part.type === 'powerOnReset' && missing === 0) notes.push({ code: 'powerOnResetOnButton', compId: part.compId, values: { name } });
    if (part.type === 'hexDigit' && missing === 0) notes.push({ code: 'hexDigitOnLeds', compId: part.compId, values: { name } });
    if (part.type === 'portIo' && part.pins.some((p) => p.dir === 'inout')) notes.push({ code: 'portIoConnector', compId: part.compId, values: { name } });
    if (options.activeLowParts?.has(part.compId)) notes.push({ code: 'partActiveLow', compId: part.compId, values: { name } });
  }

  // A part the user mapped only partly: its own targets stay, its open pins get free pins one by one (after the
  // other parts, which still get whole resources first)
  for (const part of parts) {
    if (!keptIds.has(part.compId) || noResource(part.type) || part.type === 'reptarLocalBus') continue;
    const current = mapping.parts[part.compId];
    if (current.every((t) => t)) continue;
    const openIdx = current.flatMap((t, i) => (t ? [] : [i]));
    const filled = placeScattered(a, { ...part, pins: openIdx.map((i) => part.pins[i]) });
    openIdx.forEach((pi, j) => (current[pi] = filled[j]));
    const missing = current.filter((t) => !t).length;
    if (missing > 0) notes.push({ code: 'outOfResources', compId: part.compId, values: { name: partName(part), count: missing } });
  }
  return { mapping, notes };
}
