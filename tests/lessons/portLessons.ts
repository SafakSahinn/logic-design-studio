// The series "What is a port?" (src/lessons/series/portLesson): its `program` checks run on the OS machine
// (src/lessons/check/osProgram.ts). Per lesson: the starter C program and the reference solution are compiled with
// the desktop app's build rules (electron/rv32iCompiler.cjs, target v, -O2, no warnings allowed) and put into the
// lesson sheet's OS machine as its built-in ELF; the starter must fail the step on its result (not on the setup),
// the solution must pass it. Then the setup failures: no program, no machine, a profile T machine, a trap. Imported
// by suite.ts. Without a clang the compiled cases print SKIP.
import { spawnSync } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { getLesson, prepareStarter, runStep, type Lesson, type StepReport } from '../../src/lessons';
import { PORT_LESSON_IDS, SERIES_ID } from '../../src/lessons/series/portLesson/lessons';
import { PORT_PROGRAMS } from '../../src/lessons/series/portLesson/programs';
import { RV32I_SAMPLES } from '../../src/rv32iProgram/samples';
import type { CircuitComponentInstance as C } from '../../src/types/circuit';

type Ok = (cond: boolean, msg: string) => void;
type Describe = (r: StepReport) => string;

interface CompilerModule {
  readBuild(dir: string): unknown;
  findClang(o: { settings?: { toolPaths?: { clang?: string } } }): { exe: string | null } | null;
  buildArgs(build: unknown, o: { toolchainDir: string; sources: string[]; optimization: string; output: string; target: string }): string[];
}

const msNow = () => Number(process.hrtime.bigint() / 1000000n);

/** Compiles one main.c; the ELF as base64, or the compiler's messages */
function compiler(): ((name: string, text: string) => { elf: string } | { error: string }) | null {
  const root = resolve('.');
  const cc = createRequire(join(root, 'package.json'))(join(root, 'electron', 'rv32iCompiler.cjs')) as CompilerModule;
  const env = process.env.LDS_CLANG;
  const clang = cc.findClang({ settings: env ? { toolPaths: { clang: resolve(env) } } : {} })?.exe ?? null;
  if (!clang) return null;
  const toolchainDir = join(root, 'toolchain', 'rv32i');
  const build = cc.readBuild(toolchainDir);
  const dir = mkdtempSync(join(tmpdir(), 'lds-port-lessons-'));
  process.on('exit', () => rmSync(dir, { recursive: true, force: true }));
  return (name, text) => {
    const src = join(dir, `${name}.c`);
    const out = join(dir, `${name}.elf`);
    writeFileSync(src, text);
    const r = spawnSync(clang, cc.buildArgs(build, { toolchainDir, sources: [src], optimization: '-O2', output: out, target: 'v' }), { encoding: 'utf8' });
    const log = `${r.stdout ?? ''}${r.stderr ?? ''}`.trim();
    if (r.status !== 0 || log) return { error: log || `clang exited with ${r.status}` };
    return { elf: Buffer.from(readFileSync(out)).toString('base64') };
  };
}

/** The lesson's sheet with its OS machine's part state patched (a built-in ELF, another profile) */
function sheet(lesson: Lesson, patch: Record<string, unknown>): { components: C[]; wires: ReturnType<typeof prepareStarter>['wires'] } {
  const st = prepareStarter(lesson);
  const components = st.components.map((c) => (c.type === 'osMachine' ? { ...c, state: { ...c.state, part: { ...(c.state.part as object), ...patch } } } : c));
  return { components, wires: st.wires };
}

const firstKey = (r: StepReport) => r.firstFailure?.findings[0]?.key ?? '';

export function testPortLessons(ok: Ok, describe: Describe): void {
  const t0 = msNow();
  const lessons = PORT_LESSON_IDS.map((id) => getLesson(`${SERIES_ID}.${id}`));
  ok(lessons.every((l) => !!l && l.steps.length === 1), 'port lessons: six lessons of one step');
  ok(
    PORT_PROGRAMS.every((p, i) => RV32I_SAMPLES.find((s) => s.id === `port${i + 1}`)?.files[0].text === p.starter && RV32I_SAMPLES.find((s) => s.id === `port${i + 1}`)?.target === 'v'),
    'port lessons: every starter is a sample with target v',
  );
  const lesson1 = lessons[0]!;
  const step1 = lesson1.steps[0];
  // the setup failures
  ok(firstKey(runStep(lesson1, step1, sheet(lesson1, {}), { behaviour: true })) === 'program.osNotLoaded', 'port lessons: no program loaded');
  ok(firstKey(runStep(lesson1, step1, { components: [], wires: [] }, { behaviour: true })) === 'program.noOsMachine', 'port lessons: no OS machine');
  ok(firstKey(runStep(lesson1, step1, sheet(lesson1, { profile: 'T', elf: 'AAAA' }), { behaviour: true })) === 'program.osProfile', 'port lessons: a profile T machine');
  ok(firstKey(runStep(lesson1, step1, sheet(lesson1, { elf: 'AAAAAAAAAAAAAAAAAAAAAAAA' }), { behaviour: true })) === 'program.osBadElf', 'port lessons: a broken ELF');

  const cc = compiler();
  if (!cc) {
    console.log('SKIP port lessons: no clang found (set LDS_CLANG to clang.exe, or npm run bundle:llvm)');
    return;
  }
  // a trap ends the program with 100 + mcause: a load from an address where nothing answers (mcause 5)
  const trap = cc('trap', PORT_PROGRAMS[0].solution.replace('plat_init();', 'plat_init();\n  (void)*(volatile uint32_t *)0x50000000u;'));
  if ('error' in trap) ok(false, `port lessons: the trap program does not compile: ${trap.error}`);
  else {
    const r = runStep(lesson1, step1, sheet(lesson1, { elf: trap.elf }), { behaviour: true });
    ok(firstKey(r) === 'program.osTrap' && r.firstFailure?.findings[0]?.params?.cause === 5, `port lessons: a trap is reported as one: ${describe(r)}`);
  }
  PORT_PROGRAMS.forEach((p, i) => {
    const lesson = lessons[i]!;
    const step = lesson.steps[0];
    const t = msNow();
    for (const [which, text] of [
      ['starter', p.starter],
      ['solution', p.solution],
    ] as const) {
      const built = cc(`port${i + 1}-${which}`, text);
      if ('error' in built) {
        ok(false, `${lesson.id}: the ${which} does not compile cleanly:\n${built.error}`);
        continue;
      }
      const r = runStep(lesson, step, sheet(lesson, { elf: built.elf }), { behaviour: true });
      if (which === 'solution') ok(r.passed, `${lesson.id}: the solution fails: ${describe(r)}`);
      else ok(!r.passed && (r.firstFailure?.kind === 'programResult' || r.firstFailure?.kind === 'programTimeout'), `${lesson.id}: the starter ${r.passed ? 'passes' : `fails on its setup: ${describe(r)}`}`);
      if (which === 'starter' && !r.passed) console.log(`  ${lesson.id} starter: ${describe(r)}`);
    }
    console.log(`${lesson.id}: ${msNow() - t} ms`);
  });
  console.log(`port lessons: ${msNow() - t0} ms`);
}
