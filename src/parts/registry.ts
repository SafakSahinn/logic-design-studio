// Component registry (Aşama 6.0b).
//
// Every part is one module under src/parts/<id>/ that describes itself with a PartDefinition and calls
// registerPart() (the 85 TTL chips share one factory in src/parts/ttl). The engine, the canvas, the HDL
// generator and the analyzer have no per-type code: they ask the part through its hooks (since 7e-11d).
//
// Dependency rule: part modules must not import circuitEngine, CircuitSimulator or the other app modules.
// Everything a hook needs from them is handed in through its context object. Only `import type` of the
// shared types is allowed. This keeps the app depending on the registry and never the other way.
import type { ComponentType, MouseEvent, ReactNode } from 'react';
import i18n, { registerNamespace, SUPPORTED_LANGUAGES, textGeneration } from '../i18n';
import type { CircuitComponentInstance, CircuitPin, CircuitWire, ComponentCategory, ComponentMetadata, PinDefinition } from '../types/circuit';
import type { SignalValue } from '../types/logic';
import type { BoardIoKind } from '../fpga/board/model';
import type { KernelHook } from '../kernel/types';
import type { PartId } from './ids';
import type { TtlGroup } from './ttl/chips';
import { CATALOG_ORDER } from './catalogOrder';
import en from './locales/en.json';
import tr from './locales/tr.json';

/** i18n namespace of the registry's own texts (toolbox group titles) */
const REGISTRY_NAMESPACE = 'parts';
registerNamespace(REGISTRY_NAMESPACE, { en, tr });

/** Groups of the desktop toolbox a built-in part list already has */
export type BuiltInToolboxGroup = 'wiring' | 'gates' | 'plexers' | 'arithmetic' | 'memory' | 'displays' | 'audio' | `ttl_${TtlGroup}`;
/** Groups only registry parts fill; listed after the built-in groups, in this order, when they have parts */
export const PART_TOOLBOX_GROUPS = ['hdl', 'soc'] as const;
export type ToolboxGroup = BuiltInToolboxGroup | (typeof PART_TOOLBOX_GROUPS)[number];

/** What a part's simulate() gets from one step of simulateCircuitStep */
export interface SimContext {
  /** Values of the input pins, in pin order (a wide pin gives its summary; its bits are in comp.inputs[i].bits) */
  raw: SignalValue[];
  /** Sets a 1-bit output */
  setOut(index: number, value: SignalValue): void;
  /** Sets an output from its bits, LSB first (a 1-bit output takes one bit) */
  setBitsOut(index: number, bits: SignalValue[]): void;
  /** The pin is wired to something (a wire or another pin) */
  isConnected(pinId: string): boolean;
  /**
   * The simulation's tick count (the clocks' tick; 0 without clocks or after a reset). Parts that act
   * "on a new tick" compare it with the tick they last acted on.
   */
  tick: number;
  /**
   * Number of the current simulation run: the same for every step of one run (or for the manual single steps of
   * one tick), new for the next run. A part can tell "inputs still settling after a tick" from a later change.
   */
  run: number;
  /** The `width` bits input pin `index` reads, LSB first: undriven, floating or missing bits read X */
  readBits(index: number, width: number): SignalValue[];
  /** Wall clock of this run (see DriveContext.now) */
  now: number;
  /**
   * Every part of this step, in step order (a part sharing a resource with others of its kind finds them here, e.g.
   * the Telnet parts on one port); a part may write their state as it writes its own
   */
  components: readonly CircuitComponentInstance[];
}

/**
 * What a source part's drive() gets: it runs in the first phase of every simulation step, before the nets carry
 * values, as switches and constants do (a value set in simulate() reaches the readers one step later)
 */
export interface DriveContext {
  setOut(index: number, value: SignalValue): void;
  setBitsOut(index: number, bits: SignalValue[]): void;
  /** The simulation's tick count (see SimContext.tick) */
  tick: number;
  /** Wall clock of this run (ms since 1970, the real-time clock's source: read once per run, test rigs replace it) */
  now: number;
}

/** Where an output port of an inner circuit is read: a pin of one of its parts */
export interface InnerPortReader {
  /** Index of the part in InnerCircuit.components; -1 when the port has no pin (it reads 0, or x when wide) */
  comp: number;
  /** Index of the pin among the part's inputs (input true) or outputs */
  pin: number;
  input: boolean;
  /** The port's width */
  width: number;
}

/** The circuit inside a part for one timed run (PartDefinition.inner) */
export interface InnerCircuit {
  /** The inner parts and wires, the run's starting state (the run copies them) */
  components: CircuitComponentInstance[];
  wires: CircuitWire[];
  /**
   * For each input port, the inner part (index in components) whose icInput takes the port's bits, -1 for none. Its
   * outputs reach the inner nets 1 time unit later, whatever its own delay (like an inner pin).
   */
  inputs: number[];
  /** The bits of each input port the inner circuit was opened with */
  inputBits: SignalValue[][];
  /** For each output port, the inner pin whose net it reads; the part's output follows 1 time unit later */
  outputs: InnerPortReader[];
  /** The bits of each input port now, from the part's own pins (the run's copy of the part) */
  readInputs(comp: CircuitComponentInstance): SignalValue[][];
}

export interface PartInner {
  /**
   * Which circuit the part holds (an IC's definition id): a part inside a circuit of the same key (an IC that holds
   * itself) is not opened, and the run does not evaluate it
   */
  key(comp: CircuitComponentInstance): string | undefined;
  /** The inner circuit for a timed run of the part (its stored state, else its definition); undefined for none */
  open(comp: CircuitComponentInstance): InnerCircuit | undefined;
  /**
   * Stores the inner circuit where the run left it into the part (the run's copy, change it in place); oscillating:
   * the run hit its limit while something inside still changed
   */
  close(comp: CircuitComponentInstance, inner: { components: CircuitComponentInstance[]; wires: CircuitWire[] }, oscillating: boolean): void;
}

/** One row of the chronogram (the wave panel): a 1-bit trace or a bus */
export interface PartChronoRow {
  /** Unique in the circuit: start it with the part's id */
  key: string;
  name: string;
  kind: 'clock' | 'input' | 'output' | 'state' | 'gate';
  width: number;
  /** The value now: a level, or the bits LSB first for a bus */
  value: SignalValue | SignalValue[];
  /** Trace colour; default the panel's next colour */
  color?: string;
}

/** The part in the chronogram */
export interface PartChrono {
  /** The part's rows, named after `name` (its label or variable name) */
  rows(comp: CircuitComponentInstance, name: string): PartChronoRow[];
  /** The part counts as an input of the circuit (listed with them) even when its first row is no input */
  input?: boolean;
}

/** How the part's pins take part in the nets, beyond driving its outputs */
export interface PartNet {
  /** The part's outputs never drive their net (a tunnel or a splitter only joins nets) */
  passive?: boolean;
  /** The part does not drive its outputs now (a tri-state buffer while disabled) */
  released?(comp: CircuitComponentInstance): boolean;
  /** The part's pins take the width of their net instead of setting it (a probe, a tunnel) */
  widthFollower?: boolean;
  /** The level the part pulls its net to while nothing drives it: 0, 1, or E for an unknown pull */
  pull?(comp: CircuitComponentInstance): 0 | 1 | 'E' | undefined;
  /**
   * The level one pin of the part pulls its net to while nothing drives it (a TTL pin with a built-in pull-up, the
   * 7447's BI'/RBO'); on top of pull(), which holds the net of the part's first input
   */
  pinPull?(comp: CircuitComponentInstance, pin: CircuitPin): 0 | 1 | 'E' | undefined;
  /** The part's output pins also take their net's value (a tunnel shows the net it sits on) */
  readsNet?: boolean;
  /**
   * A wireless conduit (a tunnel): all of the part's pins are one net, joined with every part that gives the same
   * key. The simulator, the netlist (HDL, report) and the Boolean tracer never take its outputs as the net's driver.
   */
  joinKey?(comp: CircuitComponentInstance): string;
  /**
   * The bits the part joins between its pins' nets (a splitter unites the threads of its ends), as [pinA, bitA, pinB,
   * bitB]: bit bitA of pinA's net is one with bit bitB of pinB's net. Nets on a link are resolved bit by bit, in the
   * simulator and in the HDL netlist; clock checks pass straight through such a part. Set passive too.
   */
  bitLinks?(comp: CircuitComponentInstance): [pinA: string, bitA: number, pinB: string, bitB: number][];
}

/** The part in the Boolean expressions and the truth table */
export interface PartBoolean {
  /**
   * source: an input variable or constant (formula from source()); sink: a display that shows its input's formula
   * as an observable output; bus: its bits only make sense as a bus (no formula); logic: a formula from expr().
   * Default 'logic'.
   */
  kind?: 'source' | 'sink' | 'bus' | 'logic';
  /**
   * Logic parts: the outputs are not observable outputs of the circuit (they come from the outside world, as a
   * keypad's columns): the truth table has no column for them
   */
  hidden?: boolean;
  /**
   * Source parts: the formula of the output, null when it has none (a wide value); `name` is the circuit's variable
   * name for the part, when it has one
   */
  source?(comp: CircuitComponentInstance, name: string | undefined): string | null;
  /** Sink parts: the output's name when the part has no label */
  sinkName?: string;
  /**
   * Logic parts, open inputs: 'skip' leaves inputs without a driver out (a gate; none left = no formula), 'single'
   * has no formula when its only input is open (NOT, buffer), 'fixed' reads them as 0. Default 'fixed'.
   */
  openInputs?: 'skip' | 'fixed' | 'single';
  /**
   * Logic parts: the formula of output `pinIndex` from the inputs' formulas (`inputs` after the open-input rule,
   * `traced` one per pin, null = no driver). null = the output has no formula. Without it the part's name is used.
   */
  expr?(comp: CircuitComponentInstance, pinIndex: number | undefined, inputs: string[], traced: (string | null)[]): string | null;
  /**
   * Source parts that are input variables of the circuit (a switch, a push button): they get the variable names
   * (A, B, ... unless their label is their own), the truth table sweeps their bits and the older test-vector format
   * reads them as its inputs
   */
  variable?: PartVariable;
}

/** An input variable of the truth table: its value as a number of `width` bits */
export interface PartVariable {
  /** Bits the truth table sweeps; default 1 */
  width?(comp: CircuitComponentInstance): number;
  /** The value the part gives now (bit i = variable bit i) */
  value(comp: CircuitComponentInstance): number;
  /** The part set to give `value` (a copy) */
  set(comp: CircuitComponentInstance, value: number): CircuitComponentInstance;
}

/** What a part's draw() gets from the canvas renderer (the canvas colours every part uses) */
export interface DrawContext {
  /** The canvas colour scheme */
  cadTheme: 'light' | 'dark';
  isSelected: boolean;
  /** Body outline colour and width; both change while the part is selected */
  strokeColor: string;
  strokeWidth: number;
  /** Body fill (an SVG paint: a colour or the canvas's gate gradient) */
  fillColor: string;
  /** Tailwind fill class for text on the body */
  gateTextClass: string;
  /** Every part of the circuit on the canvas (e.g. to find other parts sharing a setting) */
  components: readonly CircuitComponentInstance[];
  /** The global clock rate (Hz) the run loop uses for clocks without a rate of their own */
  clockHz: number;
  /** The canvas's pointer actions a body can bind to its elements */
  actions: CanvasActions;
}

/**
 * Pointer actions of the canvas for part bodies. A click on a part not yet selected only selects it; the next one
 * acts. They update the circuit and run the simulation.
 */
export interface CanvasActions {
  /** Toggles a switch (0, 1, then Z on a three-state pin), ticks a clock or a programmable generator, pokes a registry part (PartDefinition.poke) */
  toggle(e: MouseEvent, compId: string): void;
  /** Flips switch `index` of a DIP switch */
  dipSwitch(e: MouseEvent, compId: string, index: number): void;
  /** Moves the lever of a pass / two-way switch */
  extraSwitch(e: MouseEvent, compId: string): void;
  /** Flips pin `pin` of a Port I/O */
  portPin(e: MouseEvent, compId: string, pin: number): void;
  /** Presses a key of a matrix keypad (released when the pointer comes up) */
  keypadDown(e: MouseEvent, compId: string, row: number, col: number): void;
  /** Starts dragging a joystick's stick / a slider's knob */
  joystickDown(e: MouseEvent, comp: CircuitComponentInstance): void;
  sliderDown(e: MouseEvent, comp: CircuitComponentInstance): void;
  /** A push button goes down / up */
  button(e: MouseEvent, compId: string, down: boolean): void;
  /** Clicks bit `bit` of a part's wide pin (PartDefinition.pokeBit: a wide switch flips that bit) */
  toggleBit(e: MouseEvent, compId: string, bit: number): void;
  /** Types a character on an ASCII keyboard */
  keyboardChar(e: MouseEvent, compId: string, char: string): void;
}

export type PartAttrValue = string | number;

/** Editor of an attribute row in the attribute panel (a subset of the built-in kinds) */
export type PartAttrKind =
  | 'select' // drop-down list
  | 'buttons' // row of toggle buttons
  | 'hex' // hexadecimal text field
  | 'int' // decimal integer text field (32-bit signed)
  | 'eng' // resistance / capacitance text field with presets, see PartAttribute.unit
  | 'text' // free text field, see maxLength
  | 'multiline' // free text box, line breaks kept
  | 'info' // read-only value (a number is shown as a bit width)
  | 'flags' // row of on/off buttons; value = selected option values joined by ',', set takes '+v' / '-v'
  | 'image' // picture chooser: the canvas's file picker gives a data URL ('' = none)
  | 'editor'; // the part's own React editor (PartAttribute.editor), for what the kinds above cannot show

export interface PartAttrOption {
  value: PartAttrValue;
  /** Shown as is (numbers, signal names); use labelKey for words */
  label?: string;
  /** i18n key in the part's namespace, e.g. "attributes.mode.options.fast" */
  labelKey?: string;
  /** i18n key of the option's tooltip in the part's namespace */
  titleKey?: string;
  /** The option's tooltip shown as is (already translated, e.g. with a number in it); titleKey wins */
  title?: string;
  /** Colour swatch drawn instead of the label */
  swatch?: string;
}

/** Result of an attribute edit (see AttrEdit in componentAttributes.ts) */
export interface PartAttrEdit {
  /** The edited part. When its pins changed, the canvas places them again with pinPoints()/the default pins */
  comp: CircuitComponentInstance;
  /** Old pin grid points ("x,y") -> pin id the wires there now follow (null = pin gone, wires stay as open ends) */
  remap?: Map<string, string | null>;
  /** Only the state changed (no pin moved), so the wires stay as they are */
  stateOnly?: boolean;
  /**
   * Id of a pin that stays where it was: after its pins are placed again the part moves by what the pin moved
   * (a part keeps its location when it grows, e.g. a gate's output when its input count changes)
   */
  keepPin?: string;
}

/** What a part's own attribute editor gets (kind 'editor'; only offered for a single selected part) */
export interface PartEditorProps {
  /** The selected part as it is now */
  comp: CircuitComponentInstance;
  /** Applies a value through the attribute's set(), to the newest state of the part (safe after an await) */
  apply(value: PartAttrValue): void;
  /** The canvas colour scheme */
  dark: boolean;
  /** Shows a short message on the canvas (already translated), e.g. after an edit */
  notify(text: string): void;
  /** Opens the part's own window (PartDefinition.dialog); set only in the row that window applies through */
  openDialog?(): void;
  /** Opens the v6 "Expand to gates" window for the part's HDL (set by the canvas, src/hdlGates; unset = not offered) */
  expandToGates?(request: HdlGatesRequest): void;
}

/** An HDL part's design as the "Expand to gates" window takes it (PartEditorProps.expandToGates) */
export interface HdlGatesRequest {
  language: 'verilog' | 'vhdl';
  source: string;
  /** The parameters (Verilog) or generics (VHDL) as written, e.g. "W=8, N=2" */
  settings: string;
}

/** What a part's own window gets (PartDefinition.dialog): apply() goes through the window's attribute row */
export interface PartDialogProps extends PartEditorProps {
  /** Closes the window (after a save, or without one) */
  close(): void;
}

/** What a part's attribute options get from the canvas */
export interface PartAttrContext {
  /** The global clock rate (Hz) of the run loop */
  clockHz: number;
}

/**
 * One row of the part's attribute panel. The row's label comes from the i18n key
 * "attributes.<key>.label" of the part's namespace, its tooltip from "attributes.<key>.title" when present.
 */
export interface PartAttribute {
  key: string;
  kind: PartAttrKind;
  options?: PartAttrOption[] | ((comp: CircuitComponentInstance, ctx: PartAttrContext) => PartAttrOption[]);
  get(comp: CircuitComponentInstance): PartAttrValue;
  /** New part for a value, or null when nothing changes. `wires` are canonical when canonicalWires is set */
  set?(comp: CircuitComponentInstance, value: PartAttrValue, wires: CircuitWire[]): PartAttrEdit | null;
  /** The edit needs canonical (repaired) wires, e.g. to find which input pins are wired */
  canonicalWires?: boolean;
  /** Only offered when exactly one part is selected */
  singleOnly?: boolean;
  /** Shown only for parts where this holds; every selected part must pass */
  visible?(comp: CircuitComponentInstance): boolean;
  /** 'eng' fields: the stored unit (kΩ / pF) */
  unit?: 'kohm' | 'pf';
  /** 'text' fields: the longest text */
  maxLength?: number;
  /** 'editor' rows: the component drawn as the row's value; set to singleOnly as well */
  editor?: ComponentType<PartEditorProps>;
  /** The label sits above the value, which takes the panel's full width (a tall editor), instead of beside it */
  stacked?: boolean;
  /** 'select' rows: a last "Custom…" entry that turns the list into a text field for a value the list does not hold */
  custom?: PartAttrCustom;
}

/**
 * The "Custom…" entry of a 'select' row. Its texts come from "attributes.<key>.custom.label" (the entry),
 * ".placeholder", ".title" (the field's tooltip) and ".invalid" (the tooltip after a text that does not read) of the
 * part's namespace, filled with `params()`. List the current value among the options so it shows selected.
 */
export interface PartAttrCustom {
  /** The value a typed text stands for, or null when it does not read */
  parse(text: string): PartAttrValue | null;
  /** The text the field opens with for the current value ('' for none) */
  format(value: PartAttrValue): string;
  /** Values filled into the texts, e.g. a range */
  params?(): Record<string, unknown>;
}

export type HdlLang = 'verilog' | 'vhdl';

/** One bit of a value in the HDL generator (opaque: made by HdlContext.inputBits / bit, read by concat) */
export interface HdlBit {
  readonly __hdlBit: never;
}

/**
 * What a part's hdl() gets from the Verilog / VHDL generator: the module's net names for its pins and ways to
 * add lines to the module body. Expressions are in the target language (`lang`).
 */
export interface HdlContext {
  lang: HdlLang;
  /** The module is a custom IC's: it has no ports of its own (topPort() gives none there) */
  inIc: boolean;
  /** 1-bit constants of the language (Verilog 1'b0 / 1'b1, VHDL '0' / '1') */
  zero: string;
  one: string;
  /**
   * Value read by input pin `index`: a 1-bit expression, or a vector as wide as the pin. An open pin reads 0
   * and is noted in the output; `quiet` leaves the note out (a gate reads only its
   * attached inputs and leaves the rest out, as the simulator does). `open`: the 1-bit expression an open 1-bit pin
   * reads instead of 0, without a note (an open enable counts as enabled).
   */
  input(index: number, quiet?: boolean, open?: string): string;
  /** Input pin `index` is wired to something or bound to an IC port (an unattached one drives nothing in the simulator) */
  attached(index: number): boolean;
  /**
   * Every bit of input pin `index` has a driver and its net is as wide as the pin (nothing is noted): a part that
   * reads an undefined input otherwise than as 0 (a PLA reads it as all ones) writes that case itself
   */
  defined(index: number): boolean;
  /**
   * Every bit of input pin `index` (as wide as the pin), LSB first: open or mismatched bits are 0 and noted like
   * input(). Rearrange them and join them with concat() to work on single bits (an extender, a bit swap).
   * `quiet`: open bits read 0 without a note (a net of mismatched widths is still noted).
   */
  inputBits(index: number, quiet?: boolean): HdlBit[];
  /** Some bit of input pin `index` has no driver, or the pin is missing (a net of mismatched widths does not float) */
  floats(index: number): boolean;
  /**
   * Input pin `index` reads no defined value in the simulator: nothing drives it (and no pull resistor holds it), or
   * its net joins pins of mismatched widths
   */
  isOpen(index: number): boolean;
  /** A 1-bit expression as a bit for concat(); `zero` / `one` become constant bits */
  bit(expr: string): HdlBit;
  /** LSB-first bits as one expression: neighbouring bits of a signal become a slice, constant bits a literal */
  concat(bits: HdlBit[]): string;
  /** High impedance as wide as `width` bits (a 1-bit Z or an all-Z vector) */
  highZ(width: number): string;
  /** `whenOne` while the 1-bit `sel` is 1, else `whenZero` (Verilog ?:, VHDL when / else); `sel` may be compound */
  mux(sel: string, whenOne: string, whenZero: string): string;
  /** Bitwise AND / OR / XOR / NOT of expressions of the same width (operands parenthesised as needed) */
  and(terms: string[]): string;
  or(terms: string[]): string;
  xor(terms: string[]): string;
  not(term: string): string;
  /**
   * `expr` as something that can be indexed: a plain name or slice as it is, anything else gets its own `width`-bit
   * signal named after `hint`
   */
  named(expr: string, width: number, hint: string): string;
  /** Bit `i` of the vector `name` (Verilog name[i], VHDL name(i)) */
  index(name: string, i: number): string;
  /** Drives bit `bit` of output pin `index` with the 1-bit `expr` (an output written bit by bit) */
  assignBit(index: number, bit: number, expr: string): void;
  /** Signal that output pin `index` drives (already declared, as wide as the pin) */
  output(index: number): string;
  /** Drives output pin `index` with an expression */
  assign(index: number, expr: string): void;
  /** Declares an internal signal of the module and returns its unique name */
  signal(hint: string, width?: number): string;
  /**
   * A unique net name made from the part's name and `hint` (`fallback` when that gives no identifier), not declared
   * yet: a name taken early keeps its place in the numbering of the module's names; declare it with declareSignal()
   */
  reserve(hint: string, fallback: string): string;
  /**
   * Declares an internal signal named with reserve(), after the signals declared so far; `init` is its power-up
   * value as bits, MSB first ("0", "0101")
   */
  declareSignal(name: string, width: number, init?: string): void;
  /** Drives an internal signal (from signal()) with an expression */
  assignTo(name: string, expr: string): void;
  /**
   * Declarations of the module's declarative part (a Verilog / VHDL function of the part): `render` gets their unique
   * name, made from the part's name and `hint` (`fallback` when that gives no identifier), and returns their lines
   */
  declare(hint: string, fallback: string, render: (name: string) => string[]): string;
  /**
   * Declarations every part of the module that asks with the same `hint` shares (a lookup function): written once,
   * by the first part that asks, and named after `hint` alone (`fallback` when that gives no identifier)
   */
  declareShared(hint: string, fallback: string, render: (name: string) => string[]): string;
  /** Bit `i` of a vector signal the part declared, as a bit for concat(): neighbouring bits of it become a slice */
  signalBit(name: string, i: number): HdlBit;
  /**
   * Adds lines to the module's declarative part as written, after the declarations so far (a memory array whose
   * names came from reserve())
   */
  declarations(...text: string[]): void;
  /** Adds lines to the module body as written (indent them by two spaces) */
  lines(...text: string[]): void;
  /** Adds a comment line to the module body */
  comment(text: string): void;
  /**
   * Name of a helper module (Verilog module / VHDL entity) the part instances. It is written once per file,
   * before the circuit's modules: `render` runs once with the final name. `key` is unique within the part.
   * `order`: the module is written before the modules without one, sorted by this key in numeric order (the TTL
   * chips' modules come first, in chip number order)
   */
  module(key: string, hint: string, render: (lang: HdlLang, name: string) => string, order?: string): string;
  /**
   * An instance of a module, its ports bound by name to expressions ('' leaves an output unconnected); named
   * u_<part>_<hint>, or u_<part> for an empty hint
   */
  instance(module: string, hint: string, ports: [port: string, expr: string][]): void;
  /**
   * A note for the export report (already translated, e.g. with partText), after the part's name; `asWritten`: the
   * text names the part itself and goes in as it is
   */
  warn(text: string, asWritten?: boolean): void;
  /**
   * The part's HDL differs from the simulator because of open inputs (e.g. a gate with none attached gives E there
   * and 0 here): it is listed in the export report's note on open inputs
   */
  floating(): void;
  /**
   * Declares a port of the top-level module that belongs to this part (FPGA pins, top-level buses), named after
   * `hint` (made unique; `opts.fallback` when the hint gives no valid name, default "port"), and returns its name; the
   * FPGA dialog maps its bits on board pins. `opts.pins` are the canvas pins behind its bits (none by default: test
   * vectors leave the port out), `opts.group` names the port among the part's ports. An IC's module has no such
   * ports: there it returns null.
   */
  topPort(hint: string, dir: 'in' | 'out' | 'inout', width: number, opts?: { fallback?: string } & Partial<HdlPortSource>): string | null;
}

/** How the circuit report counts a part: board inputs / outputs, gates, state-holding parts, other logic, or not at all */
export type PartAnalysisRole = 'input' | 'output' | 'gate' | 'sequential' | 'combinational' | 'none';

/** What a part's analysis hooks get from the circuit report */
export interface AnalysisContext {
  /** Ids of the pins wired to something in the circuit */
  wired: ReadonlySet<string>;
  /**
   * Transistor count of an inner circuit (a custom IC's contents), counted like the circuit itself; 0 when the
   * circuit `key` is already being counted further out (an IC that holds itself)
   */
  circuit?(key: string, components: CircuitComponentInstance[], wires: CircuitWire[]): number;
}

/** The part in the circuit report (component counts, CMOS transistor estimate, critical path) */
export interface PartAnalysis {
  /** Which count the part adds to; default 'combinational' */
  role?: PartAnalysisRole;
  /** Wiring / display / outside-world part: adds no logic level to the critical path */
  noDelay?: boolean;
  /** Timing paths end at the part's inputs and restart at its outputs (a register) */
  breaksPath?(comp: CircuitComponentInstance): boolean;
  /** Estimated CMOS transistor count of the part; default 0 (not listed in the breakdown) */
  transistors?(comp: CircuitComponentInstance, ctx: AnalysisContext): number;
  /** Row name in the transistor breakdown: parts with the same name are counted together; default the type id in capitals */
  groupName?(comp: CircuitComponentInstance, ctx: AnalysisContext): string;
}

/** A bit driven by a test vector: 0 / 1, floating (Z) or unknown (X) */
export type PartTestBit = 0 | 1 | 'Z' | 'X';

/** The part in test vectors (and the HDL testbench built from them) */
export interface PartTest {
  /**
   * The part keeps state between test steps (memory, latches), so a test runs its rows in order from a reset;
   * default false
   */
  hasState?: boolean | ((comp: CircuitComponentInstance) => boolean);
  /**
   * The part's input port cannot be driven by a test: the reason, already translated (shown in the test report).
   * Default: it can be driven.
   */
  unsupportedInput?(comp: CircuitComponentInstance): string | undefined;
  /**
   * Drives the part's input port with a test row's bits (LSB first): `comp` is the test's own copy, set its state.
   * Returns an error text when it cannot take these bits, null when done. Default: the port is not driven.
   */
  drive?(comp: CircuitComponentInstance, bits: PartTestBit[], signal: string): string | null;
  /**
   * HDL testbench: the bits (LSB first) the part's input port of `width` bits holds from power-up; default the
   * settled canvas values of the pins behind it (also when it returns undefined). `comp` is the part after the
   * canvas settled.
   */
  held?(comp: CircuitComponentInstance, width: number): PartTestBit[] | undefined;
  /** HDL testbench: a note (already translated) added once when the circuit has the part */
  benchNote?(): string;
}

/**
 * A part the simulation's ticks move (every tick of the run loop, every manual step, a test vector's row): a clock,
 * which shares one tick count with every other clock (one for the whole simulation), or a part that
 * counts its own ticks (a programmable generator)
 */
export interface PartTick {
  /**
   * Clocks: the shared tick count the part has reached. A part with it is a clock: test vectors and the HDL
   * testbench drive its port as a clock, the FPGA checks trace clock nets back to it.
   */
  count?(comp: CircuitComponentInstance): number;
  /** The part after one tick (a copy); `tick` is the shared count the clocks move to */
  advance(comp: CircuitComponentInstance, tick: number): CircuitComponentInstance;
  /** The rate (Hz) the canvas run loop ticks the part at; default the global clock rate */
  rateHz?(comp: CircuitComponentInstance, globalHz: number): number;
  /** A click on the part is one tick for every ticked part, as a poke of a clock */
  pokeTicksAll?: boolean;
  /** HDL testbench: a note (already translated) about the part's ports `ports`, which it drives tick by tick */
  benchNote?(ports: string[]): string;
}

/**
 * How an input of a part with state acts:
 *   clock    the part takes its sampled inputs when it changes (an edge, or a level for a latch trigger);
 *   async    it changes the part's state or outputs at any time, whatever the clock does (a clear, a preset, an
 *            asynchronous load or reset);
 *   sampled  it is read only when a clock acts (a D input, a synchronous enable or load);
 *   level    it reaches the outputs or the state at any time otherwise (an address on an asynchronous read, an output
 *            enable, a pin read while the part runs on its own). Also the safe role of a pin not known to be sampled.
 */
export type EdgePinRole = 'clock' | 'async' | 'sampled' | 'level';

/**
 * The inputs of a part with state by their role (EdgePinRole), declared per part type: IC flattening
 * (src/kernel/flatten.ts edgePlan) reads them instead of guessing a pin's role from its name. Every part type that
 * keeps a state and has inputs declares it (tests/kernel-diff checks that none is missing).
 */
export interface PartEdge {
  /** The role of each input, in comp.inputs order (undefined: a pin the declaration does not know) */
  roles(comp: CircuitComponentInstance): (EdgePinRole | undefined)[];
  /**
   * IC flattening may run this instance as an edge part: its outputs and state change only when a clock pin acts on
   * an edge (not a level) or an async pin changes, from its sampled pins and its own state; no pin is level (but see
   * levelAsGate). Unset:
   * never (the IC around the part stays nested)
   */
  flattens?(comp: CircuitComponentInstance): boolean;
  /**
   * With flattens: the level pins act on the outputs at once, as a gate's inputs do, and on the state only when a
   * clock pin acts on an edge (a memory with an edge trigger: its address, data, enables). IC flattening then treats
   * them as a gate's inputs that the part also samples, kept off the port nets
   */
  levelAsGate?: boolean;
}

/** The part in the FPGA mapping suggestion */
export interface PartFpga {
  /** Board resource kinds the part's pins go on, best first; default by pin direction (inputs on switches, outputs on LEDs) */
  kinds?: readonly BoardIoKind[];
  /** No board resource fits the part: the suggestion leaves it out with the note "noResource.<id>" of the FPGA texts */
  noResource?: boolean;
}

/**
 * Where a part meets the HDL module: an input gives top-level input ports (or constants inside an IC) before the
 * blocks are written, an output reads its nets into output ports after them, a passive part is wiring only (it
 * drives nothing), a block is written with hdl(). Default 'block'.
 */
export type PartHdlRole = 'input' | 'output' | 'passive' | 'block';

/** The canvas pins behind a port's bits, LSB first ([] = none: test vectors and the FPGA dialog leave such bits out) */
export interface HdlPortSource {
  /** Which of the part's ports it is, when it has several (FPGA dialog rows) */
  group?: string;
  pins: string[];
}

/** What an input / output part's hdlPorts() gets from the Verilog / VHDL generator */
export interface HdlPortContext {
  lang: HdlLang;
  zero: string;
  one: string;
  /** The module is a custom IC's: it has no ports of its own (an input part usually becomes a constant) */
  inIc: boolean;
  /** Wall clock now (ms since 1970, the real-time clock's source; test rigs replace it) */
  now: number;
  /** A net name unique in the module, made from `hint` (or `fallback` when the hint gives no valid name) */
  name(hint: string, fallback: string): string;
  /** Adds a port to the module */
  port(name: string, dir: 'in' | 'out' | 'inout', width: number, source?: HdlPortSource): void;
  /** Input parts: what output pin `pinId` of the part drives */
  drive(pinId: string, expr: string): void;
  /** The pin already drives something (inside an IC, an IC port bound to it) */
  driven(pinId: string): boolean;
  /** Input parts: output pin `pinId` drives the number `value`, `width` bits */
  constant(pinId: string, value: number, width: number): void;
  /** Output parts: the value read on input pin `pinId` (`floating` when nothing drives it; default 0) */
  read(pinId: string | undefined, floating?: string): string;
  /** Output parts: the `width` bits read on input pin `pinId`, as one vector expression */
  readBits(pinId: string, width: number): string;
  /** Width of the net on pin `pinId` (0 = pins of different widths meet) */
  netWidth(pinId: string): number;
  /** Bit `i` of vector `name` */
  bit(name: string, i: number): string;
  /** Logic of the target language */
  and(terms: string[]): string;
  not(term: string): string;
  /** Declares an internal signal of the module */
  declare(name: string, width: number): void;
  /** Drives a port or signal with an expression */
  assign(target: string, expr: string): void;
  /** Adds lines to the module body as written */
  lines(...text: string[]): void;
  /** A note for the export report, as written (already translated) */
  warn(text: string): void;
}

/** The part in the Verilog / VHDL export beyond its hdl() body */
export interface PartHdl {
  role?: PartHdlRole;
  /** Input / output parts: writes the part's ports (or IC constants) through `ctx` */
  ports?(comp: CircuitComponentInstance, ctx: HdlPortContext): void;
  /** The part can leave its output net floating (tri-state, open collector): such drivers may share a net */
  canFloat?(comp: CircuitComponentInstance): boolean;
  /**
   * Input parts that are IC ports (PartDefinition.icInput): in the IC's module the port bound to the part drives its
   * output pin directly (a switch, a push button), instead of the part writing its own ports
   */
  boundInIc?: boolean;
}

export interface PartDefinition {
  id: PartId;
  /** Palette tab; 'custom' only for the custom IC, whose tab lists the user's ICs instead of the catalog */
  category: ComponentCategory;
  /** Group of the desktop toolbox the part is listed in */
  group: ToolboxGroup;
  /** An old part kept for older files: not listed in the desktop toolbox (still in the catalog and the palette) */
  toolboxHidden?: boolean;
  /**
   * A compact variant of another part (src/parts/shared/compactVariant.ts): same behaviour in a smaller body. Listed
   * right after that part in the catalog and the toolbox (variantsAfterBase).
   */
  variantOf?: PartId;
  /** Default body size, unrotated */
  width: number;
  height: number;
  /** Default pins; pin names are signal names and are not translated */
  inputs: PinDefinition[];
  outputs: PinDefinition[];
  /** The part's label is always this text and cannot be edited (a read-only label, e.g. a fixed HDL name) */
  fixedLabel?: string;
  /**
   * The part has no label of its own: it has none (an image) or its label is what it shows and edits itself (a text).
   * The attribute panel has no label field and no label-position row, the canvas draws no label beside the body.
   */
  noLabel?: boolean;
  /**
   * Computes the outputs from the inputs. The component is the run's own copy (its pins and state object are copied
   * when the run starts): replace comp.state.part with a new value instead of mutating the old one (the caller's
   * circuit may share it, and a change made in place is not seen as a change of the part's state).
   */
  simulate?(comp: CircuitComponentInstance, ctx: SimContext): void;
  /**
   * simulate() runs in every time slice of a run, not only after the part's inputs or its state changed: its
   * outputs depend on more than its pins and its own state (a live clock, a run-time object shared with other
   * parts, another part's state, an inner circuit). Without it, a part whose inputs and state stay as they were
   * is not evaluated again, since it would give the same outputs (also from one run of the clock loop to the next:
   * a warm start evaluates only what changed). The tick, run number, wall clock and other parts read through the
   * SimContext are seen by the engine; anything read around it (a module-level clock, a page another part writes)
   * needs volatile.
   */
  volatile?: boolean;
  /**
   * Fast simulation: simulate() is a function of the part's input pins and attributes alone. Evaluated again with
   * the same inputs it gives the same outputs and leaves the same state, whatever it did before; it does not read
   * its own output pins, tick / run / now, or other parts, and writes no state but what follows from its inputs (a
   * tri-state buffer's hiZ). Not for a part whose outputs follow state the user changes (a slider, a joystick): such
   * a change is no input change, and a pure part is evaluated only when its inputs change. Fast mode evaluates a pure
   * part once per settle, in level order; any other part is sampled at once with the other stateful parts. Not
   * with drive, volatile or inner (an IC is pure per instance, through pureOf). Leave it unset when in doubt: a part marked pure that is not would give wrong
   * results, an unmarked one takes a wave (its outputs reach the nets after the wave, so a clock through it arrives
   * late, after the flip-flops clocked directly have changed).
   */
  pure?: boolean;
  /**
   * Fast simulation, per instance: the part counts as pure (see pure) when this returns true, as for an IC whose
   * inner circuit is pure (its volatile and inner then count for the other modes only). Used in place of pure when
   * set. Its answer may change while the part's pins and type stay
   * the same (an IC's definition replaced): the engine keeps it in the compiled netlist's key.
   */
  pureOf?: (comp: CircuitComponentInstance) => boolean;
  /**
   * Fast simulation, for a pure part made of independent units (the gates of a TTL chip, the lines of a splitter4):
   * per output, by index, the indices of the inputs its value depends on. Fast mode then orders each set of outputs
   * on its own, so a unit wired into another unit of the same part is no loop. It must follow from the part's type
   * and pins alone, and list every input an output reads (an input left out would let the output be computed before
   * that input settled). Unset, or undefined from it: every output depends on every input. With pureOf set (an IC)
   * it may follow from more than the type and pins: the engine then keeps its answer in the compiled netlist's key,
   * compared by identity, so it must give the same array while the answer holds.
   */
  pureDeps?: (comp: CircuitComponentInstance) => number[][] | undefined;
  /**
   * Fast simulation on the compiled kernel (src/kernel): how the part runs there. Without it the part runs in the
   * kernel only when it has no simulate and no drive; otherwise its circuit stays on the engine.
   */
  kernel?: KernelHook;
  /**
   * Timed simulation: time units from an evaluation (or a source's drive) to the new value of output `output` on its
   * net (the port delay); default 1. A value set in the part's state (comp.state.delay) is used
   * in its place. Unit-delay simulation ignores it.
   */
  delay?(comp: CircuitComponentInstance, output: number): number;
  /**
   * Timed simulation: the part holds a circuit of its own (a custom IC) whose parts join the run's one event queue,
   * each with its own delay, instead of simulate() settling that circuit within one evaluation (the
   * subcircuit states share one Propagator). Unit-delay simulation calls simulate() as before.
   */
  inner?: PartInner;
  /**
   * Draws the unrotated body as SVG in the part's own box (origin top-left, width x height from size());
   * the canvas applies rotation and draws pins and labels. Lives in the part's draw.tsx.
   * Without it the part is drawn as a plain box with its name.
   */
  draw?(comp: CircuitComponentInstance, ctx: DrawContext): ReactNode;
  /** Body size when it depends on the part's attributes; defaults to width x height */
  size?(comp: CircuitComponentInstance): { width: number; height: number };
  /**
   * Pin places in the unrotated body, in comp.inputs / comp.outputs order, when they depend on the part's
   * attributes; defaults to the relX / relY of the default pins. The canvas rotates and snaps them.
   */
  pinPoints?(comp: CircuitComponentInstance): { inputs: { x: number; y: number }[]; outputs: { x: number; y: number }[] };
  /**
   * The part's single pin may be wider than 1 bit and its width is the part's bit width: the first input's or the
   * first output's (see shared/widePin.ts)
   */
  widePin?: 'input' | 'output';
  /**
   * Wide-pin parts drawn one cell per bit when wider than 1 bit (widePinBodySize): the pin then sits on the middle of
   * its side (placed by the canvas, so the part needs no pinPoints)
   */
  widePinBody?: boolean;
  /**
   * pinPoints parts: every placement renames the pins after the part's id (`<id>_<default pin id>`, `<id>_in<i>` /
   * `<id>_out<i>` past the default pins), so a copy whose id was replaced afterwards (a preset) gets matching pin ids
   */
  canonicalPinIds?: boolean;
  /** The canvas draws the pin dots small and grey: the pins sit close together and carry no value of their own (a splitter) */
  smallPinDots?: boolean;
  /**
   * Wide-pin parts: the part with its pin set to `width` bits (already within 1..32) when its stored state must
   * follow the width (a switch's value); default withWidePinWidth. The pins are placed again afterwards.
   */
  withWidth?(comp: CircuitComponentInstance, width: number): CircuitComponentInstance;
  /** Rows of the attribute panel, in order; the label-position row is added after them */
  attributes?: PartAttribute[];
  /**
   * A window of the part's own for what a panel row cannot show (a PLA's program): a double-click on the part opens
   * it, and so does the 'editor' row `attribute` through PartEditorProps.openDialog. The window's apply() runs that
   * row's set(), so a save is one undoable edit like any other attribute change.
   */
  dialog?: { attribute: string; component: ComponentType<PartDialogProps> };
  /**
   * Writes the part's behaviour into the Verilog / VHDL module through `ctx`; every output pin should be
   * driven. Without it the part is reported as not convertible and its outputs are tied to 0.
   */
  hdl?(comp: CircuitComponentInstance, ctx: HdlContext): void;
  /** Drives a source part's outputs in the first phase of every simulation step (see DriveContext) */
  drive?(comp: CircuitComponentInstance, ctx: DriveContext): void;
  /** How the part's pins take part in the nets; without it its outputs always drive and its pins set their width */
  net?: PartNet;
  /** The part's rows in the chronogram; without it the part has none */
  chrono?: PartChrono;
  /** The part in the Boolean expressions; without it the part is a logic part with its name as formula */
  boolean?: PartBoolean;
  /** Role and ports of the part in the HDL export; without it the part is a block written by hdl() */
  hdlIo?: PartHdl;
  /** The part in the circuit report; without it the part counts as other logic with no transistors */
  analysis?: PartAnalysis;
  /** The part in test vectors; without it the part keeps no state and its ports are not driven */
  test?: PartTest;
  /** The part in the FPGA mapping suggestion */
  fpga?: PartFpga;
  /** The roles of the inputs of a part with state (a clock, a clear, a sampled data pin): see PartEdge */
  edge?: PartEdge;
  /** The simulation's ticks move the part (a clock, a programmable generator) */
  tick?: PartTick;
  /**
   * Clicking the body works the part (a switch, a clock): the click sounds like a switch, and a double-click does
   * not open the rename box (the label stays editable in the attribute panel)
   */
  clickControl?: boolean;
  /**
   * State keys the part's own run changes back that an input sets each time it acts (an ASCII keyboard's strobe,
   * cleared by CLR): with the simulation worker running the clock, an input sets them on the running kernel as the
   * input left them, also when the page's copy still held that value (simWorker/client.ts noteInputRun)
   */
  inputKeys?: readonly string[];
  /**
   * An input's change of the part's state (`was` -> `to`, on the page's copy) made again on the state the running
   * kernel holds `now`, which the part's own run changed since (a keyboard buffer the circuit read from): the state keys
   * to set, or null when the change cannot go on that state (the caller then starts afresh from its lists). Without it,
   * such an input makes the simulation worker recompile the circuit (ClockRunner.setStates)
   */
  rebaseInput?(was: Record<string, unknown>, to: Record<string, unknown>, now: Record<string, unknown>): Record<string, unknown> | null;
  /**
   * Puts the part's run state back to power-on when the circuit is reset (test vectors). `comp` is already a
   * copy of the part with its own state object: assign to comp.state fields.
   */
  resetState?(comp: CircuitComponentInstance): void;
  /**
   * A click on the part's body through CanvasActions.toggle (a poke): returns the part after it, a copy
   * with its own state object. The canvas simulates the circuit afterwards.
   */
  poke?(comp: CircuitComponentInstance): CircuitComponentInstance;
  /** A click on bit `bit` of the part's wide pin (CanvasActions.toggleBit): the part after it, a copy */
  pokeBit?(comp: CircuitComponentInstance, bit: number): CircuitComponentInstance;
  /**
   * The pointer came up anywhere (or the window lost focus): a part held down while pressed (a push button) returns
   * itself let go, a copy; null when it is not held
   */
  release?(comp: CircuitComponentInstance): CircuitComponentInstance | null;
  /**
   * The part is an input port of an IC made from its circuit (switches, push buttons, clocks): puts the outside bits
   * (LSB first, as wide as the port) on its output before the inner circuit runs. `comp` is the IC's own copy of the
   * part (its state and pins copied): change it in place.
   */
  icInput?(comp: CircuitComponentInstance, bits: SignalValue[]): void;
  /**
   * The part is an output port of an IC made from its circuit (a probe): the port stands for its first input, whose
   * value goes out of the IC
   */
  icOutput?: boolean;
  /**
   * The wall-clock time (ms, see DriveContext.now) at which the part's outputs change by themselves, undefined for
   * never: the canvas simulates again then, whether the simulation runs or not. `top` is false for a part inside an
   * IC; `now` is the wall clock the canvas measures the wait against. 0 = at once.
   */
  wakeAt?(comp: CircuitComponentInstance, top: boolean, now: number): number | undefined;
  /**
   * A new part was made from the catalog (or a file importer made a default one): give it what must be unique per
   * part, e.g. an id other parts refer to. Returns the part to use; `comp` is the fresh default and may be changed.
   */
  create?(comp: CircuitComponentInstance): CircuitComponentInstance;
  /**
   * The part was copied (copy/paste, duplicate, a duplicated sheet): `comp` is the copy with its new component id
   * and its own state object. Give it new unique ids where the original's must not be shared, and
   * record each change in `ctx.renamed` so that copies referring to the old id follow it (relink).
   */
  copied?(comp: CircuitComponentInstance, ctx: CopyContext): CircuitComponentInstance;
  /**
   * After all copies of one copy action went through copied(): `renamed` maps the ids that changed (old -> new).
   * A copy that refers to another part by such an id (a SoC slave naming its bus) switches to the new one.
   */
  relink?(comp: CircuitComponentInstance, renamed: ReadonlyMap<string, string>): CircuitComponentInstance;
  /**
   * Called once at the start of every top-level simulation run with all parts of this type in the circuit (also
   * with none), before the first step. Parts that keep shared run-time objects outside the circuit (SoC buses and
   * their slaves) bring them in line with the circuit here: register new parts, drop deleted ones.
   */
  syncRun?(comps: CircuitComponentInstance[]): void;
  /**
   * The simulation worker runs the circuit (simWorker/): the part as a snapshot shows it, its pins as the worker's run
   * left them. For a part whose run-time object lives on the page and reads its input pins (the OS machine, whose
   * machine takes GPIO in and the IRQ inputs): the page does not simulate while the worker runs. Called for the parts
   * a snapshot changed, at the top level.
   */
  fromWorker?(comp: CircuitComponentInstance): void;
}

const parts = new Map<string, PartDefinition>();

// Parts whose outputs change outside an edit (e.g. a runtime finished loading) ask the canvas to simulate again.
const simulationListeners = new Set<() => void>();

/** The canvas listens here and runs the simulation again on each request; returns the unsubscribe function */
export function onSimulationRequest(listener: () => void): () => void {
  simulationListeners.add(listener);
  return () => {
    simulationListeners.delete(listener);
  };
}

/** Asks the canvas to simulate the circuit again */
export function requestSimulation(): void {
  for (const listener of simulationListeners) listener();
}

/** A new part of a registered type after its create() hook (the part itself for other types) */
export function createPart(comp: CircuitComponentInstance): CircuitComponentInstance {
  const def = parts.get(comp.type);
  if (!def) return comp;
  const labelled = def.fixedLabel !== undefined && comp.label !== def.fixedLabel ? { ...comp, label: def.fixedLabel } : comp;
  return def.create?.(labelled) ?? labelled;
}

/** The fixed label of a registered part type (PartDefinition.fixedLabel), undefined when its label is editable */
export function partFixedLabel(type: string): string | undefined {
  return parts.get(type)?.fixedLabel;
}

/** What a copied() hook knows about the copy action it is part of */
export interface CopyContext {
  /**
   * The parts that stay in the circuit the copies go to (not the copies themselves). An id held by none of them is
   * free, so a copy may keep it: a cut-and-pasted bus keeps its id and its slaves left behind stay connected.
   */
  others: readonly CircuitComponentInstance[];
  /** Ids changed by copied() hooks, old -> new; read by the relink() hooks */
  renamed: Map<string, string>;
}

/**
 * The copies of one copy action (paste, duplicate, a duplicated sheet) after the copied() hooks, then the relink()
 * hooks of all of them, so that copies referring to each other by part-owned ids stay together. `others` are the
 * parts that stay in the target circuit.
 */
export function copyParts(copies: readonly CircuitComponentInstance[], others: readonly CircuitComponentInstance[]): CircuitComponentInstance[] {
  const ctx: CopyContext = { others, renamed: new Map() };
  const out = copies.map((c) => parts.get(c.type)?.copied?.(c, ctx) ?? c);
  if (ctx.renamed.size === 0) return out;
  return out.map((c) => parts.get(c.type)?.relink?.(c, ctx.renamed) ?? c);
}

let syncers: PartDefinition[] | null = null;

/** Runs the syncRun() hook of every registered part that has one, with that type's parts of the circuit */
export function syncPartsForRun(components: readonly CircuitComponentInstance[]): void {
  // the parts with a hook, in registration order (made again after a registration)
  syncers ??= [...parts.values()].filter((def) => def.syncRun);
  let byType: Map<string, CircuitComponentInstance[]> | null = null;
  for (const def of syncers) {
    if (!byType) {
      byType = new Map();
      for (const c of components) {
        const list = byType.get(c.type);
        if (list) list.push(c);
        else byType.set(c.type, [c]);
      }
    }
    def.syncRun!(byType.get(def.id) ?? []);
  }
}

/** The fromWorker() hooks of the parts at `indices` of a snapshot's list (simWorker/client.ts) */
export function partsFromWorker(components: readonly CircuitComponentInstance[], indices: Iterable<number>): void {
  for (const i of indices) {
    const c = components[i];
    const hook = c && parts.get(c.type)?.fromWorker;
    if (hook) hook(c);
  }
}

/** i18n namespace of a part: its dictionaries are registered under "part.<id>" */
export function partNamespace(id: PartId): string {
  return `part.${id}`;
}

export function registerPart(def: PartDefinition): void {
  if (parts.has(def.id)) throw new Error(`Part "${def.id}" is registered twice`);
  parts.set(def.id, def);
  syncers = null;
}

export function getPart(type: string): PartDefinition | undefined {
  return parts.get(type);
}

/**
 * The type a part's HDL names are built from when it has no label: a compact variant's base part (an unlabelled small
 * push button is in_pushbutton, as the push button is), else its own type
 */
export function hdlTypeName(comp: { type: string }): string {
  return parts.get(comp.type)?.variantOf ?? comp.type;
}

/** A clock: a part whose ticks share the simulation's one tick count (see PartTick.count) */
export function isClockPart(type: string): boolean {
  return !!parts.get(type)?.tick?.count;
}

export function allParts(): PartDefinition[] {
  return [...parts.values()];
}

/** Body size of a registered part, unrotated */
export function partSize(def: PartDefinition, comp: CircuitComponentInstance): { width: number; height: number } {
  return def.size?.(comp) ?? { width: def.width, height: def.height };
}

/** The registered parts listed in a toolbox group, in registration order (toolboxHidden parts are left out) */
export function partsInGroup(group: ToolboxGroup): PartId[] {
  return [...parts.values()].filter((d) => d.group === group && !d.toolboxHidden).map((d) => d.id);
}

/** Title of a group only registry parts fill, in the current UI language */
export function toolboxGroupTitle(group: (typeof PART_TOOLBOX_GROUPS)[number]): string {
  return i18n.t(`${REGISTRY_NAMESPACE}:groups.${group}`);
}

/**
 * Toolbox entry of a registered part: its short name ("meta.toolbox", else its name) and the badge from "meta.badge" (when the part has them),
 * or undefined for a type that is not a registered part.
 */
export function partToolboxName(type: string): { label: string; badge?: string } | undefined {
  const def = parts.get(type);
  return def && { label: partTextOptional(def.id, 'meta.toolbox') ?? partName(def.id), badge: partTextOptional(def.id, 'meta.badge') };
}

// Part names by id for one UI language and set of texts: the SoC parts name themselves on every run (their bus
// traces and memory maps show the names), so a clock edge would otherwise go through i18next several times
const names = new Map<string, string>();
let namesLanguage: string | undefined;
let namesGeneration = -1;

/** Display name of a part in the current UI language */
export function partName(id: PartId): string {
  if (i18n.language !== namesLanguage || textGeneration() !== namesGeneration) {
    names.clear();
    namesLanguage = i18n.language;
    namesGeneration = textGeneration();
  }
  let name = names.get(id);
  if (name === undefined) {
    name = partText(id, 'meta.name');
    names.set(id, name);
  }
  return name;
}

/** Display names of a part in every UI language (e.g. to tell a default label from one the user gave) */
export function partNamesAll(id: PartId): string[] {
  return SUPPORTED_LANGUAGES.map((lng) => i18n.getFixedT(lng, partNamespace(id))('meta.name'));
}

/** Text of a part's i18n key in the current UI language */
export function partText(id: PartId, key: string, params: Record<string, unknown> = {}): string {
  return i18n.t(`${partNamespace(id)}:${key}`, params);
}

/** Like partText, but undefined when the key has no text (optional texts such as tooltips) */
export function partTextOptional(id: PartId, key: string, params: Record<string, unknown> = {}): string | undefined {
  const full = `${partNamespace(id)}:${key}`;
  return i18n.exists(full) ? i18n.t(full, params) : undefined;
}

/** Catalog entry of a registered part; name and description follow the current UI language */
function partMetadata(def: PartDefinition): ComponentMetadata {
  const ns = partNamespace(def.id);
  return {
    type: def.id,
    category: def.category,
    width: def.width,
    height: def.height,
    inputs: def.inputs,
    outputs: def.outputs,
    get name() {
      return partName(def.id);
    },
    get description() {
      return i18n.t(`${ns}:meta.description`);
    },
  };
}

/** The catalog of every registered part */
export function partCatalog(): Record<PartId, ComponentMetadata> {
  const all: Record<string, ComponentMetadata> = {};
  for (const def of parts.values()) all[def.id] = partMetadata(def);
  // In the fixed catalog order, so a part keeps its place when it moves into the registry; new parts after it
  const order = CATALOG_ORDER.filter((id) => id in all);
  const listed = new Set(order);
  const rest = variantsAfterBase([...order, ...Object.keys(all).filter((id) => !listed.has(id))]);
  const merged: Record<string, ComponentMetadata> = {};
  for (const id of rest) merged[id] = all[id];
  return merged as Record<PartId, ComponentMetadata>;
}

/**
 * A list of part types with each compact variant (PartDefinition.variantOf) moved right after its base part, after
 * the base's earlier variants; a variant whose base is not in the list keeps its place. The order is otherwise kept.
 */
export function variantsAfterBase<T extends string>(types: readonly T[]): T[] {
  const baseOf = (t: string) => parts.get(t)?.variantOf;
  const present = new Set<string>(types);
  const out: T[] = types.filter((t) => {
    const b = baseOf(t);
    return !b || !present.has(b);
  });
  for (const t of types) {
    const b = baseOf(t);
    if (!b || !present.has(b)) continue;
    let at = out.indexOf(b as T) + 1;
    while (at < out.length && baseOf(out[at]) === b) at++;
    out.splice(at, 0, t);
  }
  return out;
}
