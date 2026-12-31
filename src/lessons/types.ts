// Lesson mode (docs/design/lesson-mode.md): the data a lesson is made of. A lesson names locale keys only (no text
// lives here): the panel reads them in the series namespace ('lesson.<series>') in the current UI language.
//
// Everything is plain data except the `expect` functions and the starter builders, so a later JSON lesson format
// (section 9 of the design) needs only those two to have text alternatives.
import type { CircuitComponentInstance, CircuitWire, CustomSubcircuit } from '../types/circuit';
import type { PartId } from '../parts';

export interface LessonSeries {
  /** 'gatesToCpu' */
  id: string;
  /** The i18n namespace of every text of the series: 'lesson.gatesToCpu' */
  namespace: string;
  titleKey: string;
  summaryKey?: string;
  /** In order */
  lessons: Lesson[];
}

export interface DocLink {
  doc: 'guide' | string;
  chapter?: number;
  anchor?: string;
}

/**
 * A section of the book "Sıfırdan İşlemciye" (src/lessons/book.ts). `section` is the book's own number ('1.3.1'),
 * `titleKey` a series locale key with the section's title, `url` where it opens (default: the book's PDF).
 */
export interface BookRef {
  section: string;
  titleKey: string;
  url?: string;
}

export interface Lesson {
  /** Unique across series: 'gatesToCpu.halfAdder' */
  id: string;
  /** Bumped when steps change meaning; progress keeps the steps whose ids still exist */
  version: number;
  titleKey: string;
  /** One paragraph for the lesson list */
  summaryKey: string;
  /** Estimated time, shown in the list */
  minutes: number;
  /** Lesson ids that should be passed first (a soft lock: the list offers "Open anyway") */
  requires?: string[];
  docs?: DocLink[];
  /** Sections of the book "Sıfırdan İşlemciye" the lesson goes with (shown in the panel footer, opened in the browser) */
  book?: BookRef[];
  starter: Starter;
  /** Signals the steps talk about, on the canvas */
  roles: RoleSpec[];
  palette?: Palette;
  /**
   * ICs the lesson's checks name (icUsed, `on: ic`, connected to an IC port) without defining them in a step: the
   * earlier lessons' ICs. An `icDefined` check of a step defines its IC as well.
   */
  ics?: IcSpec[];
  steps: Step[];
}

/** A lesson IC: the student's IC whose ports bind to `ports` (see the `icDefined` check) */
export interface IcSpec {
  id: string;
  ports: RoleSpec[];
  pure?: boolean;
  /** The lesson's reference ICs (a `continue` fallback) count too */
  reference?: boolean;
}

/** A circuit a starter builder makes: parts keep fixed ids, so highlights can point at them */
export interface StarterCircuit {
  components: CircuitComponentInstance[];
  wires: CircuitWire[];
}

export type Starter =
  | { kind: 'empty' }
  /** A CIRCUIT_PRESETS id */
  | { kind: 'preset'; presetId: string }
  | { kind: 'build'; build: () => StarterCircuit }
  /** A circuit stored with the lesson (an imported .ldslesson file), with the ICs it needs */
  | { kind: 'project'; components: CircuitComponentInstance[]; wires: CircuitWire[]; subcircuits?: CustomSubcircuit[] }
  /**
   * The student's own result of an earlier lesson: the earlier lesson's packaged IC (found by its ports, the
   * lesson's last `icDefined` check), on a sheet `build` makes. When the library has no such IC, `fallback` gives
   * reference ICs to add (named "... (reference)"), and the progress notes that the student used them.
   */
  | { kind: 'continue'; fromLesson: string; ic: string; build: () => StarterCircuit; fallback: () => CustomSubcircuit[] };

export interface RoleSpec {
  /** 'A' */
  role: string;
  dir: 'in' | 'out' | 'clock';
  /** 1 for a bit, 4 for a nibble */
  width: number;
  /** Extra accepted labels: ['X', 'IN_A'] */
  aliases?: string[];
  /** Roles of one group are interchangeable (A and B of an adder): bound in any order */
  group?: string;
}

export interface Palette {
  /** Pulsed in the toolbox while the lesson is open */
  suggest?: PartId[];
  /** Parts that make a `forbid` check fail, with the reason */
  forbid?: PartForbid[];
}

export interface PartForbid {
  /** A part type, every IC ('anyIc'), the HDL parts ('hdl'); or, with `ic`, one library IC by id */
  part?: PartId | 'anyIc' | 'hdl';
  /** A library IC by id ('sub_builtin_full_adder') */
  ic?: string;
  /** Series locale key of the reason shown */
  reasonKey: string;
  /** Default true: also inside the student's ICs */
  deep?: boolean;
}

export interface Step {
  /** Stable: progress is stored by step id */
  id: string;
  textKey: string;
  /** Shown after the step passed (optional) */
  learnedKey?: string;
  /** Graded, shown one at a time */
  hints: HintSpec[];
  /** Outlined while the step is current */
  highlight?: Target[];
  /** All must pass */
  checks: Check[];
  /** Run every check on each edit (default: the structural ones only; behavioural on Check) */
  auto?: boolean;
  /**
   * The signals of this step when they are not the lesson's `roles`: a lesson that builds two circuits one after
   * the other on its sheet (a 1-bit slice, then the 4-bit ALU made of it) names each one's signals
   */
  roles?: RoleSpec[];
}

export interface HintSpec {
  key: string;
  /** 1 nudge, 2 concept, 3 almost the answer */
  level: 1 | 2 | 3;
  /** Shown first when this kind of failure is the current one */
  when?: FailureKind;
}

export type Target =
  | { kind: 'toolbox'; part: PartId }
  /** The library entry of a lesson IC (My Custom ICs) */
  | { kind: 'toolboxIc'; ic: string }
  /** A part the starter placed (its id is fixed) */
  | { kind: 'starterPart'; id: string; pin?: string }
  /** Whatever part the binder bound to the role */
  | { kind: 'role'; role: string }
  /** The parts the last failed check points at */
  | { kind: 'failing' };

/** A pin a `connected` check names */
export type RolePin =
  /** The bound part's signal pin */
  | { role: string }
  /** An input or output port of any instance of a lesson IC (an `icDefined` id), by the IC's port role */
  | { ic: string; port: string | string[] }
  /** A pin (by its key: 'in0', 'out') of any part of these types */
  | { part: PartId | PartId[]; pin: string }
  | { starterPart: string; pin: string };

export type Check =
  // ---- structural: what the circuit is made of ----
  /** The binder finds a part for each role */
  | { kind: 'roles'; roles: string[] }
  /** Parts of these types on the canvas; deep: inside the canvas's ICs as well */
  | { kind: 'partCount'; part: PartId | PartId[]; min?: number; max?: number; deep?: boolean }
  /** The lesson's palette.forbid */
  | { kind: 'forbid' }
  /** Both pins on one net (wires, tunnels) */
  | { kind: 'connected'; from: RolePin; to: RolePin }
  /** Inputs with no driver: of every part, or (default) of the parts that feed the bound outputs */
  | { kind: 'noFloatingInputs'; scope?: 'all' | 'roles' }
  /** No E values and no oscillation at rest */
  | { kind: 'noConflicts' }
  /**
   * A student IC whose ports bind to `ports` (binder rules, port names instead of labels) is in the library. `id`
   * names it for the other checks. `reference`: the lesson's reference ICs (a `continue` fallback) count too.
   */
  | ({ kind: 'icDefined' } & IcSpec)
  /** Instances of that IC on the canvas */
  | { kind: 'icUsed'; ic: string; min?: number }
  // ---- behavioural: what the circuit does ----
  /**
   * Exhaustive up to 12 input bits, sampled above. `mask`: compare only these bits of an output
   */
  | { kind: 'truth'; on?: Subject; expect: ExpectFn; inputs: string[]; outputs: string[]; sample?: SampleSpec; mask?: Record<string, bigint> }
  /** The standard test-vector format, column names = roles */
  | { kind: 'vectors'; on?: Subject; text: string }
  /**
   * Clocked behaviour: the steps run in order from the circuit's reset state, in unit delay without noise. The
   * first step's inputs are already set at power-up (a latch starts from a known state when it resets there).
   * `clock` is the clock role (a clock part, or a switch / button standing for it) that `tick` pulses.
   */
  | { kind: 'sequence'; on?: Subject; inputs: string[]; outputs: string[]; clock?: string; steps: SeqStep[] };

/** One step of a `sequence` check */
export interface SeqStep {
  /** Inputs (and the clock as a level) set at this step; the others keep their values (all start at 0) */
  set?: Record<string, bigint>;
  /** Then one clock cycle: the clock goes high (the outputs are read there) and back low */
  tick?: boolean;
  /** The outputs after the step (an output not listed is not compared) */
  expect?: Record<string, bigint>;
}

export type Subject =
  /** The active sheet (default) */
  | { kind: 'canvas' }
  /** An IC an `icDefined` check found, alone in a harness */
  | { kind: 'ic'; ic: string };

export type ExpectFn = (inputs: Record<string, bigint>) => Record<string, bigint>;

export interface SampleSpec {
  seed: number;
  rows: number;
  corners?: Record<string, bigint[]>;
  /** Sample even when the table would be exhaustive (a deep IC hierarchy whose 1024 rows take seconds) */
  force?: boolean;
}

export type FailureKind =
  | 'roleMissing'
  | 'roleAmbiguous'
  | 'forbiddenPart'
  | 'tooFewParts'
  | 'tooManyParts'
  | 'notConnected'
  | 'floatingInput'
  | 'conflict'
  | 'oscillation'
  /** A counterexample row */
  | 'wrongOutput'
  /** A clocked step went wrong at step n (a sequence check) */
  | 'wrongSequence'
  | 'icMissing'
  | 'icPorts'
  | 'icNotPure'
  | 'icNotUsed';

export const STRUCTURAL_CHECKS: readonly Check['kind'][] = ['roles', 'partCount', 'forbid', 'connected', 'noFloatingInputs', 'noConflicts', 'icDefined', 'icUsed'];
export const isBehavioural = (c: Check): c is Extract<Check, { kind: 'truth' | 'vectors' | 'sequence' }> => c.kind === 'truth' || c.kind === 'vectors' || c.kind === 'sequence';

/** The signals a step talks about: its own `roles`, else the lesson's */
export const stepRoles = (lesson: Lesson, step: Step): RoleSpec[] => step.roles ?? lesson.roles;
