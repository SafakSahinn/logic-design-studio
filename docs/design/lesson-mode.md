# Lesson mode: design

[Türkçe özet](lesson-mode.tr.md)

Status: implemented in 6.2.0 (phases 1-6 of section 11), code in `src/lessons`, tests `npm run test:lessons` and
the click test `npm run test:lessons-gui` (section 6, step 5). This
document fixed the data format, the checking model, the UI and the implementation plan before the work; where the
code differs (for example the extra `program` and `serial` checks), the code and its comments are the reference.

## 1. Goals and audience

Logic Design Studio is an education platform. Its central idea, repeated in the user guide
(`docs/guide/ROADMAP.md`): **the built-in chips are examples, not black boxes.** A student builds their own chips
gate by gate, block by block or in HDL, packages them as ICs and attaches them to a CPU.

Today the path from "one gate" to "my own block on the RV32I bus" is written down in several places, all of them
passive:

- step presets that a student opens one after another (`rv32i_brick_1` … `rv32i_brick_6`, `uart_gates_tx` /
  `_rx` / `_echo`, `vga_timing_gates` / `vga_text_gates`, `tilesprite_ref_step1` / `_step2`);
- the "from gates" guides (`docs/uart-from-gates.md`, `docs/vga-from-gates.md`, `docs/brick-game.md`,
  `docs/expansion-bus.md` section 6 "Build your own, step by step");
- the LaTeX user guide (`docs/guide/`), whose chapter 3 builds the half adder and chapter 12 the student's own CPU.

A preset shows the finished result of a step; it does not tell the student whether **their own** circuit is right.
Lesson mode closes that gap.

**Goals**

1. A lesson walks the student through building a circuit themselves, one small step at a time, inside the normal
   editor.
2. Each step is checked automatically on the student's own circuit, by what it does (behaviour) and, where the
   lesson is about how it is built, by what it is made of (structure). The check does not depend on where parts sit,
   which way they are rotated, or what the student called them.
3. When a check fails, the student gets a concrete reason (a counterexample row, a missing connection) and graded
   hints, never the solution pasted into the canvas.
4. The editor is never blocked. Lesson mode only observes and annotates; every tool stays available.
5. Progress survives restarts and travels with the project file.
6. New lessons are cheap to write and are tested in CI like the presets are, in English and Turkish.

**Audience**

- Students of digital logic and computer organisation (first and second year), working alone or in a lab.
- Teachers, who pick a series, unlock steps for a lab session, and collect progress files.
- Lesson authors (the project, later teachers), who write lessons as TypeScript modules plus locale files.

**Non-goals (first version)**

- No server, accounts or grading back end. Progress is local; export is a file.
- No free-text answers or quizzes. Every check is on a circuit (or a program run on a circuit).
- No guided "click here" tutorial that drives the mouse. Highlights point; the student acts.

## 2. Concepts

| Term | Meaning |
| --- | --- |
| **Series** | An ordered list of lessons with one theme, e.g. "From gates to RV32I". |
| **Lesson** | One circuit to build, e.g. "Half adder from gates". Has a starter, steps and a reference solution. |
| **Step** | One instruction plus the checks that say it is done. A lesson has 3 to 10 steps. |
| **Check** | A function from the student's workspace to pass / fail plus findings. Structural or behavioural. |
| **Role** | A name the lesson uses for a signal (`A`, `B`, `S`, `COUT`). Roles are bound to the student's parts by the binder, not by exact label. |
| **Binding** | The map from roles to the student's input / output parts or IC ports, found by the binder and shown to the student. |
| **Starter** | The workspace a lesson opens with: empty, a preset, a builder function, or the student's result of an earlier lesson. |
| **Reference solution** | A circuit the lesson ships for CI only (never shown by default) that must pass every step. |

## 3. How a lesson is defined

### 3.1 Where lessons live

One module per series, following the per-feature module rule:

```
src/lessons/
  index.ts              registry: allSeries(), getLesson(id)
  types.ts              the types below
  ns.ts                 the i18n namespace name ('lessons') on its own, like preferences/ns.ts
  text.ts               registerNamespace('lessons', { en, tr }) for the shared UI strings
  locales/en.json       shared UI strings (panel, check results, binder messages)
  locales/tr.json
  check/                the check engine (structural.ts, behaviour.ts, binder.ts, harness.ts, program.ts)
  progress/store.ts     progress store (localStorage, like preferences/store.ts)
  ui/LessonPanel.tsx    the panel, plus small components
  series/
    gatesToCpu/
      index.ts          the series: lesson order
      halfAdder.ts      one module per lesson
      fullAdder.ts
      adder4.ts
      ...
      locales/en.json   every text of the series, namespace 'lesson.gatesToCpu'
      locales/tr.json
      solutions.ts      reference solutions (imported by tests only)
```

Lessons are **TypeScript data**, not JSON files: a lesson can reuse the preset `Sheet` builder
(`src/presets/rv32i/sheet.ts`) for its starter, compute its expected behaviour with a function, and reference
part ids with type checking (`PartId`). Everything a lesson holds is still plain serialisable data apart from
`expect` functions and starter builders, so a future JSON import (teacher-written lessons) needs only those two to
have JSON alternatives (a truth-table text, a preset id); section 9 covers that.

**No text lives in the lesson module.** Every instruction, hint and title is a locale key. The lesson only names
keys; the panel looks them up in the series namespace in the current UI language. This keeps the rule that every UI
text goes through the i18n locales, in both en and tr, and lets the CI check that both files have every key.

### 3.2 Types

```ts
// src/lessons/types.ts (sketch)
import type { PartId } from '../parts';

export interface LessonSeries {
  id: string;                    // 'gatesToCpu'
  namespace: string;             // 'lesson.gatesToCpu'
  titleKey: string;              // 'series.title'
  lessons: Lesson[];             // in order
}

export interface Lesson {
  id: string;                    // 'gatesToCpu.halfAdder' (unique across series)
  version: number;               // bump when steps change meaning; progress keeps steps whose ids still exist
  titleKey: string;
  summaryKey: string;            // one paragraph for the lesson list
  minutes: number;               // estimated time, shown in the list
  requires?: string[];           // lesson ids that must be passed first (soft lock, see 6)
  docs?: DocLink[];              // e.g. { doc: 'guide', chapter: 3 } or { doc: 'expansion-bus', anchor: '6' }
  starter: Starter;
  roles: RoleSpec[];             // signals the steps talk about
  palette?: Palette;             // parts the lesson suggests and parts it forbids
  steps: Step[];
}

export type Starter =
  | { kind: 'empty' }
  | { kind: 'preset'; presetId: string }               // CIRCUIT_PRESETS id
  | { kind: 'build'; build: () => StarterCircuit }      // Sheet builder; parts keep fixed ids for highlights
  | { kind: 'continue'; fromLesson: string; fallback?: Starter }; // the student's own result of an earlier lesson

export interface RoleSpec {
  role: string;                  // 'A'
  dir: 'in' | 'out' | 'clock';
  width: number;                 // 1 for a bit, 4 for a nibble
  aliases?: string[];            // extra accepted labels: ['X', 'IN_A', 'A0']
  group?: string;                // roles in one group are interchangeable (A and B of an adder)
}

export interface Palette {
  suggest?: PartId[];            // highlighted in the toolbox while the lesson is open
  forbid?: PartForbid[];         // parts that make a step fail (and the reason)
}
export interface PartForbid {
  part: PartId | 'anyIc' | 'hdl';
  reasonKey: string;             // 'forbid.builtInAdder'
  deep?: boolean;                // default true: also inside the student's ICs
}

export interface Step {
  id: string;                    // stable: progress is stored by step id
  textKey: string;               // the instruction
  hints: HintSpec[];             // graded, shown one at a time
  highlight?: Target[];          // what the panel outlines while the step is current
  checks: Check[];               // all must pass
  auto?: boolean;                // run the checks on every edit (default: structural yes, behavioural no)
}

export interface HintSpec {
  key: string;
  level: 1 | 2 | 3;              // 1 nudge, 2 concept, 3 almost the answer
  when?: FailureKind;            // shown first when this kind of failure is the current one
}

export type Target =
  | { kind: 'toolbox'; part: PartId }
  | { kind: 'starterPart'; id: string; pin?: string }   // a part the starter placed (ids are fixed)
  | { kind: 'role'; role: string }                      // whatever part the binder bound to the role
  | { kind: 'failing' };                                // the parts the last failed check points at
```

### 3.3 Checks

```ts
export type Check =
  // ---- structural: what the circuit is made of ----
  | { kind: 'roles'; roles: string[] }                  // the binder finds a part for each role
  | { kind: 'partCount'; part: PartId | PartId[]; min?: number; max?: number; deep?: boolean }
  | { kind: 'forbid' }                                  // the lesson's palette.forbid, recursively
  | { kind: 'connected'; from: RolePin; to: RolePin }   // same net (through wires, tunnels, splitters)
  | { kind: 'noFloatingInputs'; scope?: 'all' | 'roles' }
  | { kind: 'noConflicts' }                             // no E values, no oscillation at rest
  | { kind: 'icDefined'; ports: RoleSpec[]; pure?: boolean; id: string } // a student IC with these ports exists
  | { kind: 'icUsed'; ic: string; min?: number }        // instances of that IC on the canvas
  // ---- behavioural: what the circuit does ----
  | { kind: 'truth'; on?: Subject; expect: ExpectFn; inputs: string[]; outputs: string[];
      sample?: SampleSpec; mask?: Record<string, bigint> } // exhaustive up to 12 input bits, sampled above;
                                                        // mask: compare only these bits of an output
  | { kind: 'vectors'; on?: Subject; text: string }     // the standard test-vector format, column names = roles
  | { kind: 'sequence'; on?: Subject; steps: SeqStep[] } // clocked: drive, tick, expect
  | { kind: 'program'; program: ProgramRef; cycles: number; expect: ProgramExpect }; // runs code on a CPU circuit

export type Subject =
  | { kind: 'canvas' }                                  // the active sheet (default)
  | { kind: 'ic'; ic: string }                          // an IC found by an 'icDefined' check, in a harness
  | { kind: 'sheet'; role: string };                    // a sheet the student made for this lesson

export type ExpectFn = (inputs: Record<string, bigint>) => Record<string, bigint>;
export interface SampleSpec { seed: number; rows: number; corners?: Record<string, bigint[]> }
```

`truth` with an `expect` function is the most common check: the lesson states the function (`S = A xor B`), the
engine produces the rows. `vectors` exists for cases where a table is clearer than a function and for converting
the test vectors already written for the presets. `sequence` covers registers and counters. `program` runs a C or
assembly sample on a CPU circuit and compares the result (section 4.6).

## 4. How a step is checked

### 4.1 Pipeline

For the current step the engine runs, in order:

1. **Snapshot.** Take the active sheet's `components` / `wires` (and the other sheets and the IC library when a
   check needs them). Checks never change the workspace; behavioural checks work on clones, as
   `evaluateTestRows` already does.
2. **Bind roles** (4.2). If a role cannot be bound, the step fails with a binder finding and no behavioural check
   runs: a precise "I cannot find output COUT" is more useful than 8 failed rows.
3. **Structural checks** (4.3), cheap, run on every edit while the step is current.
4. **Behavioural checks** (4.4), run when the student presses **Check** (and automatically when the step says
   `auto: true` and the structural checks pass).
5. **Report.** Each check gives `pass | fail`, a `FailureKind` and findings with targets (parts, pins, a row). The
   panel shows the first failing check in full and the others collapsed.

```ts
export type FailureKind =
  | 'roleMissing' | 'roleAmbiguous' | 'forbiddenPart' | 'tooFewParts' | 'tooManyParts'
  | 'notConnected' | 'floatingInput' | 'conflict' | 'oscillation'
  | 'wrongOutput'        // a counterexample row
  | 'wrongSequence'      // a clocked step went wrong at step n
  | 'icMissing' | 'icPorts' | 'icNotUsed' | 'programResult';
```

### 4.2 The binder: tolerance to naming

The student's parts are matched to the lesson's roles in this order:

1. **Label match.** A role binds to an input part (`isInputVariable` in `circuitEngine.ts`: switches, buttons,
   input pins, DIP switches) or an output part (LEDs, probes, output pins: the parts with `icOutput`) whose label,
   normalised (trimmed, case folded, `_` / `-` / spaces removed, Turkish dotless i folded), equals the role or one
   of its aliases. Width must match the role, or the role is satisfied by a splitter-joined group (a 4-bit role
   bound to four 1-bit switches `A0..A3` or `A3..A0`, order found by the alias index).
2. **HDL port names.** The names `getTestSignals` already gives (the HDL top-level port names) are tried next, so a
   circuit that passes its own test-vector file binds the same way.
3. **Elimination.** If, after 1 and 2, the unbound roles and the unbound parts of one direction have the same
   count and the widths fit one way only, they bind by width.
4. **Behavioural search** (inputs of one `group`, outputs always). For interchangeable inputs (A and B of an adder)
   the order does not matter by construction. For outputs, each unbound output role is tried against each unbound
   output part: the behavioural check evaluates all outputs anyway, so the binder picks the output whose column
   matches. Inputs that are not interchangeable and still unbound after step 3 are tried in every order when there
   are at most 4 of them (24 orders, each one simulation pass); above that the step fails with `roleAmbiguous` and
   asks the student to label them.

The panel always shows the binding it used ("A = switch *x*, B = switch *y*, S = LED *sum*") with a button per role
to highlight the part, and the student can override a binding by clicking a part (stored with the progress).
Labels are encouraged in the step text, but a correct circuit with no labels still passes when it is unambiguous.

**Layout tolerance** comes for free: no check reads `x`, `y` or `rotation`. Connectivity is by net
(`getLogicalConnections` in `wiringEngine.ts`, which already follows tunnels and splitters), behaviour is by
simulation.

### 4.3 Structural checks

Structural checks answer "is it built the way the lesson teaches", which behaviour alone cannot. A half adder made
of the built-in `halfAdder` part behaves correctly; the lesson is about building it from gates, so it forbids that
part.

- `partCount` counts by `type`. Families are lists (`['and', 'gateSmall']` when the small gate variant is the same
  gate). With `deep: true` it counts inside the student's ICs as well (recursing through `subcircuit` instances via
  `getSubcircuitDefinition`).
- `forbid` walks the canvas and, by default, every IC the canvas uses, recursively. `anyIc` forbids all subcircuits
  (for lessons that must be flat); `hdl` forbids `verilogEntity` / `vhdlEntity` / `blifCircuit` parts. Built-in
  library ICs (`sub_builtin_full_adder` and the RV32I unit ICs) count as forbidden whenever their function is the
  lesson's subject: the lesson lists them in `forbid`.
- `connected` compares nets of two role pins. It is used sparingly (behaviour usually covers it), mainly for wiring
  lessons where the circuit is not observable otherwise (a clock reaching every register).
- `noFloatingInputs` reports gate inputs with no driver, which the engine reads as floating. These often still give
  the right truth table by accident in unit delay, so they are worth flagging.
- `icDefined` finds, in the student's own IC library (`getAllSubcircuits`, excluding built-ins and the lesson's own
  fallbacks), an IC whose ports bind to the given roles with the binder rules above (port names instead of labels).
  It does not require an IC name. When several fit, the one used on the canvas wins, then the newest.

### 4.4 Behavioural checks

Behavioural checks reuse the existing test machinery rather than a new simulator:

- `testVectorRunner.ts` already parses the standard vector format, drives input parts, ticks clocks, resets state
  between combinational rows and reads outputs (`evaluateTestRows`). The lesson engine builds `TvSignal` columns
  from the binding (role -> the bound part's `TvSignal` from `getTestSignals`) and `TvRow` cells from the expected
  values, then calls `evaluateTestRows` directly. No text round trip, no dependence on the student's names.
- Rows run in **unit delay** with no noise, whatever the project's timing setting, so a check gives the same answer
  on every machine. A lesson about timing (glitches, propagation delay) can ask for `timing: 'timed'` explicitly.
- `truth` is exhaustive up to 12 input bits (4096 rows; the canvas's truth table window stops at
  `MAX_TRUTH_TABLE_INPUT_BITS` = 8 for display, the check does not need to display). Above that it is sampled:
  the lesson's corner values (0, all ones, the sign bit, carries through every position) plus `rows` random rows
  from a seeded generator, so a result is reproducible. The 4-bit adder (9 input bits, 512 rows) is exhaustive.
- Large circuits (32-bit ALU, CPU) run on the compiled kernel (`KernelEngine`) in fast mode, as the RV32I lockstep
  tests do, so a sampled check of a few hundred rows stays under a second.
- On failure the report carries the **first failing row** as a counterexample: inputs, expected and actual outputs,
  per role. The panel can "Apply this row": it sets the bound input parts to the row's values on the canvas (a
  normal, undoable edit), so the student sees the wrong LED with their own eyes and can probe their circuit.
- `noConflicts` and oscillation are reported from the same runs (`oscillating`, `E` values) with the row that
  caused them.

### 4.5 Checking an IC: the harness

When the subject is an IC (`on: { kind: 'ic' }`), the engine builds a **harness**: a fresh circuit with one instance
of the IC (`createSubcircuitInstance`), one input pin per input port and one output probe per output port, labelled
with the role names. The harness is never shown; it exists only for the check. This means:

- the student's IC is tested alone, independent of what else is on their canvas;
- port widths are taken from the IC (`subcircuitPortWidth`);
- a pure IC (`subcircuitIsPure`) is checked as combinational; a stateful one with `sequence`.

### 4.6 Checking a program run

The last lessons of the series put the student's blocks into the RV32I CPU. Their check is a program run:

```ts
type ProgramRef = { asm: string }                            // inline assembly, assembled when the check runs
  | { words: () => { rom: readonly number[]; ram?: readonly number[] } };   // or ready words
type ProgramExpect =
  | { kind: 'register'; label: string; value: number; mask?: number; pin?: string; part?: PartId } // e.g. OUT ends at 0x2A
  | { kind: 'matrix'; label: string; rows: readonly number[] }   // a dot matrix's row words, top first
  | { kind: 'tty'; text: string }
  | { kind: 'lockstep' }                                        // every retired instruction matches Rv32imCore
  // the OS machine only (machine: 'os')
  | { kind: 'exit'; code: number }
  | { kind: 'display'; presents?: { min?: number; max?: number }; pixels?: readonly { x: number; y: number; rgb: number }[] }
  | { kind: 'time'; minMs: number; maxMs: number }
  | { kind: 'ttyValue'; name: string; min: number; max: number };
```

The engine loads the program as the program window does (`rv32iProgram/load.ts`), runs the circuit for at most
`cycles` clock cycles on the kernel and compares. `lockstep` reuses the approach of `tests/rv32i/lockstep.ts`
(PC, x1..x31 and RAM writes compared to `Rv32imCore` after every rising edge) and reports the first instruction that
diverged, with its disassembly: "after `sub x5, x6, x7` at 0x0000_0040, x5 = 0x0000_000A, expected 0xFFFF_FFF6".
That message points straight at the student's ALU.

**On the OS machine** (`machine: 'os'`, `src/lessons/check/osProgram.ts`; the series "What is a port?",
`src/lessons/series/portLesson`): here the program is the student's and the machine is fixed. The check takes the
program loaded into the sheet's OS machine (its run-time machine, else the part's built-in ELF), runs it on a fresh
profile V machine in bare M-mode for at most `cycles` instructions until it ends through the test finisher, and
compares the exit code, the console (`tty`: the 16550's output), `ttyValue` (a `name=<number>` line in a range), the
display (`display`: PRESENT count, pixel colours of the shown picture) and the check's clock at the end (`time`). The
clock is the check's own: the goldfish RTC reads instructions / 20,000 ms, so a run is deterministic; `keys` are USB
HID key events pressed when that clock reaches their time. The starter programs are samples of the program window
(`port1` … `port6`, build target `v`); `tests/lessons/portLessons.ts` compiles each starter and solution with the
desktop build rules and checks that the solution passes and the starter fails on its result.

### 4.7 Hints

- Hints are graded (level 1 nudge, 2 concept, 3 almost the answer) and shown one at a time on request.
- A hint with `when` is promoted when the current failure has that kind, e.g. for `wrongOutput` on the carry of a
  half adder: "The carry is 1 only when both inputs are 1. Which gate does that?"
- Hints used are counted per step in the progress (a teacher may want to see it) but never lower a score; there is
  no score.
- No hint inserts parts. The furthest a hint goes is highlighting a toolbox part and a starter pin.

### 4.8 Unlocking

- Inside a lesson, step *n + 1* opens when step *n* passes. Passed steps stay passed unless the student goes back
  and re-checks; a later edit that breaks an earlier step shows a warning badge on that step, not a relock.
- Across lessons, `requires` is a **soft** lock: the lesson list shows the missing prerequisite and an "Open
  anyway" link. Students who already know the half adder should not be held back.
- A preference "Unlock all lesson steps" (teacher mode) opens every step, for demonstrations.
- Lessons with a `continue` starter need the student's earlier result. When it is missing, the lesson offers the
  `fallback` (usually the reference IC of the earlier lesson, marked "reference" in the IC's name), and the
  progress records that the student used it.

## 5. UI

### 5.1 Entry points

- A **Lessons…** item in the Help menu and a **Lessons** button in the template gallery open the lesson list: series, lessons with
  title, time, status (not started / in progress n of m / done) and soft-lock notes.
- The web edition takes `?tab=circuit-simulator&lesson=<lessonId>` like it takes `preset=<id>`.
- A project file with a lesson reference reopens the panel at its step (5.4).

Starting a lesson opens its starter **on a new sheet** (as a template does) so the student's other work is never
replaced. Restarting a lesson asks before it clears that sheet.

### 5.2 The panel

A docked panel on the right edge of the canvas, the width of the attributes panel, collapsible to a narrow strip
with the step number. It never covers the canvas while expanded on a wide window, and while collapsed it takes 32
px. It is not modal: no part of the editor waits for it.

```
+--------------------------------------+
| From gates to RV32I        [_] [x]   |
| 1. Half adder from gates             |
| (o)(o)(*)( )( )   step 3 of 5        |
+--------------------------------------+
| Step 3: the carry                    |
| The carry C is 1 only when A and B   |
| are both 1. Place an [AND] gate,     |
| wire A and B to it and its output    |
| to a new LED labelled C.             |
|                                      |
| Signals: A = switch "A"  [show]      |
|          B = switch "B"  [show]      |
|          C = (not found)             |
|                                      |
| [ Check ]   [ Hint 1/3 ]             |
+--------------------------------------+
| x Output C not found: label an LED   |
|   C, or connect one more LED.        |
+--------------------------------------+
| Docs: User guide, chapter 3          |
+--------------------------------------+
```

- **Header:** series, lesson title, progress dots (click a passed or the current step to view it).
- **Step card:** the instruction text. The text format is a small, safe markup rendered by the panel (no HTML):
  `**bold**`, `` `code` ``, `[part:and]` (a chip with the part's icon and its localised name; clicking it selects
  that part for placing, like the quick-add palette does), `[role:C]` (hovering outlines the bound part),
  `[doc:guide#3]` (opens the guide section).
- **Signals:** the binding, live, with show buttons and "pick" to override.
- **Actions:** Check, Hint, and Next when passed. A passed step shows a short "what you learned" line (a locale key
  of the step, optional).
- **Results:** first failing check expanded with its counterexample table and "Apply this row"; other checks as one
  line each.

### 5.3 Highlights

Highlights are drawn in an overlay layer above the canvas, `pointer-events: none`, so they never intercept a click
or a drag:

- a dashed outline around a part (bound role, starter part, failing part), a ring around a pin;
- a pulsing outline on a toolbox entry (`Target.toolbox`), in the desktop left toolbox and the web library;
- for a counterexample, the bound input parts and the wrong output part get coloured outlines (expected vs actual
  values in a small tag).

The canvas already culls parts and draws selection outlines; the overlay takes the same component boxes
(`getComponentSize`) and the current view transform. Highlights fade after a few seconds unless they belong to the
current step's `highlight` list, and the panel has a toggle to hide them.

### 5.4 Saving progress

Two places, for two purposes:

1. **Progress store** (`src/lessons/progress/store.ts`): localStorage key `lds.lessons.progress`, the same pattern
   as `lds.preferences` (a small store with `useSyncExternalStore`):

   ```json
   {
     "v": 1,
     "lessons": {
       "gatesToCpu.halfAdder": {
         "version": 1,
         "status": "done",
         "steps": { "inputs": { "passedAt": 1766400000000, "hints": 0 },
                    "sum":    { "passedAt": 1766400100000, "hints": 1 } },
         "current": "carry",
         "bindings": { "C": "led_17" },
         "usedFallback": false
       }
     }
   }
   ```

   Progress is keyed by step id, so a lesson update that keeps ids keeps progress; `version` lets a migration drop
   or rename steps.
2. **Project file and autosave:** the project gets an optional `lesson` field `{ id, version, step, sheetId }` next
   to `rv32iProgram` and `ownIsaProject` (the autosave snapshot in `CircuitSimulator.tsx` already carries such
   fields). Opening the file reopens the panel at that step on that sheet; the circuit itself is just the sheet.

**Export progress** (lesson list menu) writes the progress JSON to a file; a teacher can import several and see a
table. That is a later phase.

## 6. Authoring workflow

1. **Write the solution first.** Build the reference circuit (in the app, or with the `Sheet` builder in
   `solutions.ts`). In the app, an *Export lesson solution* command (author tool in the Tools menu, behind a
   developer preference) writes a `Sheet`-free JSON of the active sheet plus, for its inputs and outputs, a vector text
   from `generateExhaustiveTestVector`.
2. **Write the lesson module**: roles, starter, steps, checks, hints, targets. Prefer `truth` with an `expect`
   function; it documents the intent.
3. **Write the texts** in `locales/en.json` and `locales/tr.json` of the series. Keys:
   `<lesson>.title`, `<lesson>.summary`, `<lesson>.<step>.text`, `<lesson>.<step>.hint1..3`,
   `<lesson>.<step>.learned`.
4. **Run `npm run test:lessons`**, a new suite (rolldown bundle + Node, like `tests/preset-layout`). For every
   lesson it checks:
   - every locale key the lesson names exists in en and tr, and no key is unused;
   - the starter **fails** step 1 (a check that passes on the starter is vacuous);
   - the reference solution passes every step, from the first to the last;
   - **mutants fail**: for each behavioural step the suite applies simple mutations to the solution (delete a
     wire, swap two gate types, invert an output) and expects at least one check of that step to fail;
   - the solution with its parts moved, rotated and relabelled to defaults still passes (layout and naming
     tolerance);
   - for `program` checks, the run finishes within its `cycles`.
5. **Review in the app** in both languages (the panel has a language-independent layout, but long Turkish words
   wrap differently). `npm run test:lessons-gui` (`tests/lessons/gui.mjs`, needs `npm run build` and clang) takes the
   series "What is a port?" end to end in the desktop app as a student does: Help > Lessons…, each lesson's sample
   and reference solution compiled in Tools > C / C++ program…, loaded and run in the OS machine's window, Check,
   Next lesson; a wrong program and an empty machine are rejected with a visible message, and the list ends with all
   six lessons done.

## 7. Converting existing step presets and docs

The existing material maps onto lessons with little new circuit work, because each step preset is already the
reference solution of a step.

| Existing | Becomes | Checks |
| --- | --- | --- |
| `half_adder`, `full_adder` presets; guide chapter 3 | lessons 1 and 2 of "From gates to RV32I" | `truth`, `forbid` |
| `bus_alu4`, `alu_bus_splitter` | lesson 5 reference | `truth` sampled |
| `d_flip_flop_memory`, `counter_hex_demo` | lesson 7 references | `sequence` |
| `uart_gates_tx` / `_rx` / `_echo` + `docs/uart-from-gates.md` | series "UART from gates", 3 lessons | `sequence` on TX against the UART part's waveform (already checked by `test:terminal`) |
| `vga_timing_gates` / `vga_text_gates` + `docs/vga-from-gates.md` | series "VGA from gates", 2 lessons | `sequence` on HSYNC / VSYNC / counters, sampled frames |
| `rv32i_brick_1` … `_6` + `docs/brick-game.md` | series "Brick game", 6 lessons; starter of lesson *n* is preset *n − 1* (`continue` with preset fallback) | `partCount` / `connected` for the decoders and registers, `program` with the step's sample ("Brick 2: Falling Piece") and a `register` or dot-matrix expectation |
| `docs/expansion-bus.md` section 6 + `rv32i_expansion` | lesson 12 of "From gates to RV32I" | `icDefined`, `connected` to `EXP_*` tunnels, `program` with a sample writing slot 0 |
| `tilesprite_ref_step1` / `_step2` | later series "Graphics" | `program` |

Rules for conversion:

- The docs stay. A lesson is the guided, checked path; the doc is the reference the lesson links to
  (`docs: [...]`). Step texts are short and say *what* to build; the doc says *why*.
- The presets stay in the gallery; the lesson's `solutions.ts` imports the preset builder (`rv32iBrick(step)`) for
  CI instead of duplicating it.
- The step's instruction text is rewritten from the doc's numbered list (the UART guide's 7 transmitter items are
  already step-sized).

## 8. First lesson series: "From gates to RV32I"

Twelve lessons. Each ends with an IC the next one uses, so the student's own blocks grow into the parts of a CPU,
and the last lessons plug them into the RV32I processor.

| # | Lesson | Builds | Uses from earlier | Key checks |
| --- | --- | --- | --- | --- |
| 1 | Half adder from gates | S, C from XOR and AND | — | `truth`, `forbid` adders |
| 2 | Full adder | full adder from two half adder ICs and an OR | HA IC (L1) | `icDefined`, `truth` on IC |
| 3 | 4-bit ripple-carry adder | 4 full adders, splitters, buses | FA IC (L2) | `truth` 512 rows, `icUsed` ≥ 4 |
| 4 | Adder-subtractor | XOR on B, carry in = SUB, overflow flag | adder4 IC | `truth` exhaustive (9 bits) |
| 5 | ALU slice | 1-bit slice: AND, OR, ADD, SUB by a 2-bit op, chained to 4 bits | FA IC | `truth` on slice and on 4-bit ALU |
| 6 | Flags and compare | Zero, Negative, SLT / SLTU from the ALU | ALU4 | `truth` sampled |
| 7 | One-bit memory to a register | SR latch → D flip-flop (gates) → 4-bit register with enable and reset | — | `sequence` |
| 8 | Register file | 4 × 4 registers, 2 read ports, 1 write port, x0 = 0 | register IC (L7) | `sequence` |
| 9 | Shifter | logical / arithmetic barrel shifter, 4 then 32 bits | — | `truth` sampled |
| 10 | The 32-bit ALU | the RV32I ALU's interface: A[32], B[32], ALUOP[4] → Y[32], from the student's blocks (hierarchy: 4 → 8 → 32, or HDL) | L4–L6, L9 | `icDefined` with that interface, `truth` sampled with RV32I corner values |
| 11 | Attach your ALU to the CPU | open the RV32I CPU IC, replace `sub_rv32i_alu_v1` by the student's ALU, run the test program | L10 | `program` with `lockstep` |
| 12 | Your own peripheral on the bus | an LED + counter register on expansion slot 0, driven from C | L7 register | `connected` to `EXP_*`, `program` (`register` OUT / slot readback) |

Lessons 7 and 8 can be taken before 4 to 6; `requires` lists only real dependencies. Lesson 11 depends on the CPU
IC's unit ICs being swappable, which they are by design (`src/presets/rv32i/units.ts`: "The user can open any of
them and swap it for a gate-level version of their own"). The ALU interface the student matches is the one in
`units.ts`: `aluOp` = funct3, plus 8 for SUB / SRA (0 ADD, 1 SLL, 2 SLT, 3 SLTU, 4 XOR, 5 SRL, 6 OR, 7 AND, 8 SUB,
13 SRA).

The three first lessons are specified in full below. Texts are given in English and Turkish as they go into the
series locale files (keys in parentheses).

### 8.1 Lesson 1: Half adder from gates

- **id** `gatesToCpu.halfAdder`, version 1, 15 minutes, no prerequisites.
- **docs** user guide chapter 3 ("Your first circuit").
- **starter** `empty`.
- **roles** `A` in 1 (aliases `X`, `IN_A`), `B` in 1 (aliases `Y`, `IN_B`), group `AB`; `S` out 1 (aliases `SUM`,
  `TOPLAM`), `C` out 1 (aliases `CARRY`, `COUT`, `ELDE`).
- **palette** suggest `switch`, `led`, `xor`, `and`; forbid `halfAdder`, `fullAdder`, `adder`, `bitAdder`, `alu`
  (reason `forbid.builtInAdder`), `anyIc` (reason `forbid.flatLesson`).
- **reference solution** the `half_adder` preset.

**Step `inputs`: two inputs**

- Text (`halfAdder.inputs.text`)
  - en: "A half adder adds two bits. Place two [part:switch] switches and label them **A** and **B**."
  - tr: "Yarım toplayıcı iki biti toplar. İki [part:switch] anahtar yerleştir, etiketlerini **A** ve **B** yap."
- Checks: `roles ['A','B']`.
- Hints: 1 "Switches are in the Inputs group of the toolbox." / "Anahtarlar araç kutusunun Girişler grubunda." —
  2 "Select a switch and type its label in the attributes panel." / "Anahtarı seç, etiketini özellikler panelinden
  yaz."
- Highlight: `toolbox switch`.

**Step `outputs`: two outputs**

- Text
  - en: "The result has two bits: the sum **S** and the carry **C**. Place two [part:led] LEDs and label them S and C."
  - tr: "Sonuç iki bitlik: toplam **S** ve elde **C**. İki [part:led] LED yerleştir, etiketlerini S ve C yap."
- Checks: `roles ['A','B','S','C']`.
- Hints: 1 "LEDs are in the Outputs group." / "LED'ler Çıkışlar grubunda."

**Step `sum`: the sum bit**

- Text
  - en: "Fill in the table in your head: S is 1 when exactly one of A and B is 1. That is the [part:xor] gate. Wire A
    and B to an XOR gate and its output to S."
  - tr: "Tabloyu kafanda doldur: A ile B'den yalnız biri 1 iken S 1 olur. Bu [part:xor] kapısıdır. A ve B'yi bir
    XOR kapısına, çıkışını S'ye bağla."
- Checks: `forbid`; `noFloatingInputs scope roles`; `truth inputs [A,B] outputs [S] expect ({A,B}) => ({ S: A ^ B })`.
- Hints: 1 (`when wrongOutput`) "Compare the row the check shows with your LED: which input combination is wrong?" /
  "Kontrolün gösterdiği satırı LED'inle karşılaştır: hangi giriş birleşimi yanlış?" — 2 "OR is 1 for A = B = 1 as
  well; the sum must be 0 there." / "OR, A = B = 1 iken de 1 verir; toplam orada 0 olmalı." — 3 "Use XOR: its output
  is 1 when its inputs differ." / "XOR kullan: girişleri farklıyken çıkışı 1'dir."
- Highlight: `toolbox xor`, `role A`, `role B`, `role S`.

**Step `carry`: the carry bit**

- Text
  - en: "The carry C is 1 only when A and B are both 1: 1 + 1 = 10 in binary. Use an [part:and] gate for C."
  - tr: "Elde C yalnız A ve B ikisi de 1 iken 1 olur: ikilikte 1 + 1 = 10. C için bir [part:and] kapısı kullan."
- Checks: `forbid`; `truth inputs [A,B] outputs [S,C] expect ({A,B}) => ({ S: A ^ B, C: A & B })`;
  `partCount ['xor','gateSmall'] max 2`.
- Hints: 1 "A and B can each feed several gates: draw a second wire from the same switch." / "A ve B birden çok
  kapıyı besleyebilir: aynı anahtardan ikinci bir tel çek." — 2 (`when wrongOutput`) "C must be 0 in three of the
  four rows." / "C dört satırın üçünde 0 olmalı."

**Step `verify`: see it work**

- Text
  - en: "Run the simulation and try all four combinations. Then open **Truth Table & Analysis** in the Analysis
    Suite row: it should show the same four rows as the lesson's table. Press Check when you are done."
  - tr: "Benzetimi çalıştır ve dört birleşimin hepsini dene. Sonra Analiz Takımı satırından **Doğruluk Tablosu &
    Analiz**'i aç: dersin tablosuyla aynı dört satırı göstermeli. Bitince Kontrol'e bas."
- Checks: `noConflicts`; the same `truth` as `carry` (a later edit must not have broken it).
- Learned (`halfAdder.verify.learned`) en: "A half adder is XOR for the sum and AND for the carry." / tr: "Yarım
  toplayıcı: toplam için XOR, elde için AND."

**Step `package`: make it a chip**

- Text
  - en: "Open the **Custom IC Packager** and package the circuit as an IC. Its switches become the input pins A, B
    and its LEDs the output pins S, C. The next lesson builds on this chip."
  - tr: "**Özel Entegre (IC) Paketleyici**'yi aç ve devreyi entegre olarak paketle. Anahtarlar A, B giriş uçları,
    LED'ler S, C çıkış uçları olur. Sonraki ders bu entegreyi kullanacak."
- Checks: `icDefined id 'ha' ports [A in 1, B in 1, S out 1, C out 1] pure true`;
  `truth on {ic:'ha'} expect ({A,B}) => ({ S: A ^ B, C: A & B })`.
- Hints: 1 (`when icMissing`) "The packager is in the Analysis Suite row; it packages the circuit on the canvas." /
  "Paketleyici Analiz Takımı satırında; tuvaldeki devreyi paketler." — 2 (`when icPorts`)
  "The switches become the IC's input pins and the LEDs its output pins; their labels become the pin names." /
  "Anahtarlar entegrenin giriş uçları, LED'ler çıkış uçları olur; etiketleri uç adları olur."

Failure behaviour worth noting: a student who wires S to an OR gate fails `sum` with the counterexample
`A=1 B=1: S expected 0, got 1`, and "Apply this row" sets both switches to 1. A student who used the built-in
`halfAdder` part fails with `forbid.builtInAdder`: "This lesson builds the half adder from gates. Replace the Half
Adder part by gates."

### 8.2 Lesson 2: Full adder from two half adders

- **id** `gatesToCpu.fullAdder`, version 1, 20 minutes, requires `gatesToCpu.halfAdder`.
- **docs** user guide chapter 8 (sheets, subcircuits and your own ICs).
- **starter** `continue fromLesson gatesToCpu.halfAdder` — a new sheet with three labelled switches A, B, CIN and two
  LEDs S, COUT placed; the student's half adder IC is in the library. **fallback** the same sheet, with a reference
  half adder IC named "Half adder (reference)" added to the library.
- **roles** `A`, `B`, `CIN` in 1 (aliases for CIN: `CI`, `C_IN`, `C0`), group `ABC` (all three interchangeable for
  a full adder); `S` out 1, `COUT` out 1 (aliases `CO`, `C_OUT`, `C`).
- **palette** suggest the student's HA IC, `or`; forbid `fullAdder`, `adder`, `bitAdder`, `alu`, the library IC
  `sub_builtin_full_adder` (reason `forbid.builtInAdder`).
- **reference solution** two reference HA ICs + OR; also the `full_adder` preset (flat gates) must pass every step
  except `useHalfAdders`, which the suite checks it fails (it is the structural point of the lesson).

**Step `firstHalf`: add A and B**

- Text
  - en: "Adding three bits is two additions. Place your half adder chip (**My Custom ICs** in the library) and connect A and B to
    it."
  - tr: "Üç biti toplamak iki toplamadır. Yarım toplayıcı entegreni yerleştir (kitaplıkta **Özel Entegrelerim**) ve A ile B'yi ona
    bağla."
- Checks: `icDefined id 'ha'` (as in lesson 1); `icUsed ha min 1`; `connected A -> ha#*.A or ha#*.B` (one of the HA
  instances has A and B on its inputs; port names through the binder).
- Highlight: `toolbox` entry of the HA IC, `starterPart sw_a`, `starterPart sw_b`.

**Step `secondHalf`: add the carry in**

- Text
  - en: "A second half adder adds CIN to the first one's sum. Its sum is the full adder's **S**: wire it to the S
    LED."
  - tr: "İkinci bir yarım toplayıcı, birincinin toplamına CIN'i ekler. Onun toplamı tam toplayıcının **S**'sidir:
    S LED'ine bağla."
- Checks: `icUsed ha min 2`; `truth inputs [A,B,CIN] outputs [S] expect (v) => ({ S: v.A ^ v.B ^ v.CIN })`.
- Hints: 1 (`when wrongOutput`) "S is 1 when an odd number of the inputs are 1." / "Girişlerden tek sayıda 1 varken
  S 1 olur." — 2 "The second half adder's inputs are the first one's S and CIN." / "İkinci yarım toplayıcının
  girişleri, birincinin S'si ve CIN'dir."

**Step `carryOut`: combine the carries**

- Text
  - en: "Either half adder may produce a carry, never both. Combine their C outputs with an [part:or] gate into
    **COUT**."
  - tr: "Elde iki yarım toplayıcıdan birinden gelebilir, ikisinden birden asla. C çıkışlarını bir [part:or] kapısıyla
    **COUT**'ta birleştir."
- Checks: `forbid`; `truth inputs [A,B,CIN] outputs [S,COUT] expect (v) => { const t = v.A + v.B + v.CIN; return
  { S: t & 1n, COUT: t >> 1n }; }`.
- Hints: 1 "Why never both? If the first one carries, its S is 0." / "Neden ikisi birden değil? Birinci elde
  üretirse S'si 0'dır." — 3 (`when wrongOutput`) "COUT = C of the first OR C of the second." / "COUT = birincinin C'si
  VEYA ikincinin C'si."

**Step `useHalfAdders`: built from your chips**

- Text
  - en: "Check that the full adder is made of two of your half adders and one OR gate, with no other logic."
  - tr: "Tam toplayıcının iki yarım toplayıcı entegrenden ve bir OR kapısından yapıldığını, başka mantık olmadığını kontrol et."
- Checks: `icUsed ha min 2`; `partCount ['and','or','xor','nand','nor','xnor','not','gateSmall'] max 1` (top level
  only, `deep: false`).

**Step `package`: the full adder chip**

- Text
  - en: "Package the full adder (Custom IC Packager) with ports A, B, CIN, S and COUT. The 4-bit adder uses four of them."
  - tr: "Tam toplayıcıyı A, B, CIN, S ve COUT uçlarıyla entegre olarak paketle. 4 bitlik toplayıcı bunlardan dördünü
    kullanacak."
- Checks: `icDefined id 'fa' ports [A,B,CIN in 1; S,COUT out 1] pure true`;
  `truth on {ic:'fa'} expect (full adder)`; `forbid` (deep: the FA IC must not contain a built-in adder).

### 8.3 Lesson 3: 4-bit ripple-carry adder

- **id** `gatesToCpu.adder4`, version 1, 30 minutes, requires `gatesToCpu.fullAdder`.
- **docs** user guide chapter 7 (multi-bit signals: buses and splitters).
- **starter** `continue fromLesson gatesToCpu.fullAdder`: a new sheet with two 4-bit input pins **A** and **B**, a
  1-bit switch **CIN**, a 4-bit hex display or output pin **S** and an LED **COUT**. **fallback** the reference FA
  IC.
- **roles** `A` in 4, `B` in 4, group `AB`; `CIN` in 1; `S` out 4; `COUT` out 1. Binder note: a student who
  replaces the 4-bit pins by four 1-bit switches `A0..A3` still binds (rule 1, grouped bits).
- **palette** suggest the FA IC, `splitter`, `hexDigit`; forbid `adder`, `bitAdder`, `alu` and `sub_builtin_full_adder`.
- **reference solution** four reference FA ICs, two splitters 4 → 1×4 on A and B, one 1×4 → 4 splitter on S.

**Step `split`: open the buses**

- Text
  - en: "A and B are 4-bit buses. A full adder takes single bits, so put a [part:splitter] on A and one on B to
    get bits 0 to 3."
  - tr: "A ve B 4 bitlik yollardır. Tam toplayıcı tek bit alır; bu yüzden A'ya ve B'ye birer [part:splitter]
    koyarak 0-3 bitlerini ayır."
- Checks: `partCount splitter min 2`; `connected A -> some splitter's combined end`; same for B.
- Hints: 1 "Set the splitter's width to 4 and its fan-out to 4 in the attributes panel." / "Ayırıcının genişliğini 4,
  dal sayısını 4 yap (özellikler paneli)." — 2 "Bit 0 is the least significant bit: it goes to the first full
  adder." / "0. bit en anlamsız bittir: birinci tam toplayıcıya gider."
- Highlight: `toolbox splitter`, `starterPart a`, `starterPart b`.

**Step `bit0`: the lowest bit**

- Text
  - en: "Place a full adder for bit 0: A0, B0 and CIN in, its S to bit 0 of the result. Leave its COUT for the
    next step."
  - tr: "0. bit için bir tam toplayıcı yerleştir: A0, B0 ve CIN girsin, S'si sonucun 0. bitine gitsin. COUT'unu
    sonraki adıma bırak."
- Checks: `icUsed fa min 1`; behavioural on bit 0 only:
  `truth inputs [A,B,CIN] outputs [S] sample exhaustive expect (v) => ({ S: (v.A + v.B + v.CIN) & 1n })`, compared
  on **bit 0 of S only** (`mask: { S: 1n }`, a `truth` option so partial results can be checked).
- Hints: 1 (`when roleMissing S`) "The result S is 4 bits wide: join bits with a splitter in the other direction
  (four ends into one bus)." / "S 4 bit genişliğinde: bitleri ters yönde bir ayırıcıyla birleştir (dört uç tek
  yola)."

**Step `ripple`: the carry chain**

- Text
  - en: "Add full adders for bits 1, 2 and 3. Each one's CIN is the COUT of the bit below: the carry **ripples**
    up. The last COUT is the adder's COUT."
  - tr: "1, 2 ve 3. bitler için tam toplayıcı ekle. Her birinin CIN'i, bir alttaki bitin COUT'udur: elde yukarı
    doğru **dalgalanır**. Sonuncunun COUT'u toplayıcının COUT'udur."
- Checks: `icUsed fa min 4`; `forbid`; `truth inputs [A,B,CIN] outputs [S,COUT] expect (v) => { const t = v.A + v.B
  + v.CIN; return { S: t & 15n, COUT: t >> 4n }; }` (9 input bits: all 512 rows).
- Hints: 1 (`when wrongOutput`) "Try the row the check shows: which bit of S is the first wrong one? Its full adder
  or the carry into it is the problem." / "Kontrolün gösterdiği satırı dene: S'nin ilk yanlış biti hangisi? Sorun ya
  o bitin tam toplayıcısında ya da ona giren eldededir." — 2 "A common mistake: bits 1 and 2 swapped on the
  splitter." / "Sık hata: ayırıcıda 1. ve 2. bitlerin yer değiştirmesi." — 3 "FA0.COUT → FA1.CIN, FA1.COUT →
  FA2.CIN, FA2.COUT → FA3.CIN, FA3.COUT → COUT."
- The counterexample is extra useful here: the panel prints the row in hex and binary (`A=0111 B=0001 CIN=0: S
  expected 1000, got 0110`), so a swapped bit is visible.

**Step `delay`: why ripple is slow**

- Text
  - en: "Open **Statistics & CMOS** in the Analysis Suite row: the critical path grows with every bit, because bit 3 waits for the carry
    from bit 0. Switch the timing to **part delays**, set A = 1111, B = 0000, then flip CIN and watch S settle bit by
    bit."
  - tr: "Analiz Takımı satırından **İstatistik & CMOS**'u aç: kritik yol her bitle uzar, çünkü 3. bit 0. bitten gelen eldeyi bekler.
    Zamanlamayı **parça gecikmeleri** yap, A = 1111, B = 0000 ayarla, sonra CIN'i değiştir ve S'nin bit bit
    oturmasını izle."
- Checks: `noConflicts`; the `ripple` `truth` again. (This step is an observation step; its check only guards the
  circuit. A later version can add a `timing` check that measures settle time with `timing: 'timed'`.)
- Learned en: "A ripple-carry adder is n full adders in a chain; its delay grows with n." / tr: "Dalgalı elde
  toplayıcısı zincir hâlinde n tam toplayıcıdır; gecikmesi n ile büyür."

**Step `package`: the 4-bit adder chip**

- Text
  - en: "Package it as an IC with ports A[4], B[4], CIN, S[4], COUT. Lesson 4 turns it into an adder-subtractor."
  - tr: "A[4], B[4], CIN, S[4], COUT uçlarıyla entegre olarak paketle. 4. ders onu toplayıcı-çıkarıcıya çevirecek."
- Checks: `icDefined id 'add4' ports [A in 4, B in 4, CIN in 1, S out 4, COUT out 1] pure true`;
  `truth on {ic:'add4'}` (512 rows); `forbid deep`.

## 9. Teacher-written lessons (later)

Teachers will want lessons without a TypeScript build. The format allows that with two JSON alternatives:

- `expect` as a truth-table or test-vector text (`vectors` check) instead of a function;
- `starter` as a project file embedded in the lesson file instead of a builder.

A `.ldslesson` file is then JSON: the lesson object plus `texts: { en: {...}, tr: {...} }` (the one place texts
travel inside the lesson, because a teacher's lesson has no locale files of its own). The panel shows such lessons
under "Imported", and the progress store treats them like built-ins. This is phase 6; nothing in phases 1 to 5
depends on it, but the types are chosen so it needs no redesign.

## 10. Risks

| Risk | Effect | Mitigation |
| --- | --- | --- |
| Binder guesses wrong or gives up | correct circuits fail, students lose trust | show the binding always; manual override; `roleAmbiguous` asks for labels instead of guessing; CI runs every solution relabelled to defaults |
| Vacuous or weak checks | wrong circuits pass | starter-fails and mutant-fails tests in `test:lessons` |
| Behaviour right, construction wrong (built-in parts, HDL) | lesson goal missed | `forbid` with `deep` recursion through ICs, `partCount` |
| Floating inputs give a right table by accident | a broken circuit passes | `noFloatingInputs` before every behavioural check; rows also run with the input pre-set to both values when floating is detected |
| Slow checks on large circuits | the UI stalls | structural checks only on edit (debounced 300 ms); behavioural on demand; sampling above 12 bits; kernel fast mode; later run checks in the simulation worker (`src/simWorker`) |
| Integration into `CircuitSimulator.tsx` (12.6k lines) | merge conflicts, regressions | the lesson module owns its state; the simulator only exposes a narrow `LessonHost` interface (snapshot, apply inputs, select part for placing, overlay targets, open sheet) |
| Student's earlier IC missing or edited after passing | later lessons break | `continue` with fallback; IC found by ports and behaviour, not name; an edited IC re-checks |
| Lesson updates invalidate progress | lost progress | progress keyed by step id; lesson `version` and migrations |
| Locale drift between en and tr | missing text in one language | `test:lessons` key check; panel falls back to en and logs |
| Determinism (noise, timing mode, clock rate) | flaky results | checks force unit delay without noise unless the lesson asks otherwise; fixed seeds |
| Over-guiding | students copy hints | graded hints on request, no part insertion, the last hint level still leaves wiring to the student |
| Program checks too long | minutes of CPU simulation | small dedicated test programs per lesson, `cycles` budget, kernel fast mode as in the lockstep tests |

## 11. Implementation phases and estimates

Estimates are focused working days for one developer familiar with the code base. The first two phases give a
usable product with three lessons.

| Phase | Content | Estimate |
| --- | --- | --- |
| **1. Core engine** | `src/lessons` types, registry, i18n namespace; binder; structural checks (`roles`, `partCount`, `forbid` deep, `connected`, `noFloatingInputs`, `noConflicts`); behavioural `truth` / `vectors` through `evaluateTestRows`; IC harness and `icDefined` / `icUsed`; `test:lessons` suite with solution, starter-fails, mutant and relabel tests | 4–5 days |
| **2. Panel and first lessons** | `LessonHost` interface in the simulator; lesson list (Help menu, gallery button, `?lesson=` URL); panel with step card, markup renderer, check, results with counterexample, hints, progress dots; progress store; lessons 1–3 in en and tr | 4–5 days |
| **3. Highlights and resume** | canvas overlay (parts, pins, counterexample tags), toolbox pulse, "Apply this row", auto-check on edit, `lesson` field in project file and autosave, restart / unlock-all preference | 2–3 days |
| **4. Sequential lessons** | `sequence` check; lessons 4–9 (adder-subtractor, ALU slice, flags, latch → register, register file, shifter) with references | 4–5 days |
| **5. CPU lessons and conversions** | `program` check with `register` / `tty` / `lockstep`; lessons 10–12; series "Brick game" (6) and "UART from gates" (3) converted from the presets and docs | 5–6 days |
| **6. Authoring and teachers** | author export tool, `.ldslesson` import, progress export / import table; user guide chapter on lesson mode with screenshots (both editions) | 3–4 days |

Total: about 22 to 28 days. Phases 1–3 (10 to 13 days) are the minimum worth shipping. Phases 4 and 5 are mostly
content and can run in parallel tracks once phase 1's check engine is fixed, one track per series.

**Integration notes for the implementer**

- Keep the lesson state out of `CircuitSimulator.tsx`: it passes a `LessonHost` (read the active sheet, list sheets,
  open a sheet with a starter, set input part values as one undoable edit, arm a part for placing, draw overlay
  targets) and renders `<LessonPanel host={...} />`.
- The check engine must run in Node without a DOM (it is tested there), so it may import from `utils/`, `kernel/`
  and `parts/` but never from `components/`.
- Reuse, do not fork: `getTestSignals`, `evaluateTestRows`, `resetCircuitState`, `generateExhaustiveTestVector`,
  `getLogicalConnections`, `createSubcircuitInstance`, `subcircuitIsPure`, `getAllSubcircuits`, the `Sheet` builder.
- Every text in the panel and in lessons goes through the `lessons` / `lesson.<series>` namespaces, en and tr.
