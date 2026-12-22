// v2.0 step B check of the C subset compiler: every program is compiled for four targets (LDS-16 with its own
// mapping and with a minimal one, RV32I with a full and a minimal own mapping), run on an instruction-level model
// (Lds16Cpu, Rv32imCore) and compared with the reference interpreter (interp.ts) of the same target: TTY output,
// exit code and, for the random programs, every result in memory. Then the compile errors: key, line and column.
// usage (by run.mjs): node compiler.js [random program count, default 40]
import { tokenize } from '../../src/ownIsa/c/lexer';
import { parseProgram } from '../../src/ownIsa/c/parser';
import { compileC } from '../../src/ownIsa/c/compile';
import { parseMapping } from '../../src/ownIsa/c/mapping';
import { LDS16_C_TEXT } from '../../src/ownIsa/sample/texts';
import { interpret } from './interp';
import { buildFor, RV32I_MAPPING_TEXT, TARGETS, type TestTarget } from './targets';
import { PROGRAMS } from './programs';

const RANDOM = Number(process.argv[2] ?? 40);
const MAX_STEPS = 20_000_000;
let failures = 0;
const fail = (what: string) => {
  failures++;
  if (failures <= 25) console.log('  FAIL ' + what);
};
const started = Date.now();

const parse = (t: TestTarget, source: string) =>
  parseProgram(tokenize(source, { ...t.mapping.defines, __INT_BITS__: String(t.target.intBits) }), t.target);
const text = (codes: number[]) => JSON.stringify(String.fromCharCode(...codes));

// ---------- 1. the fixed programs (and the LDS-16 sample)
const stats = new Map<string, { programs: number; steps: number; words: number }>();
const programs: [string, string][] = [...Object.entries(PROGRAMS), ['sample.c', LDS16_C_TEXT]];
for (const [name, source] of programs) {
  for (const t of TARGETS) {
    try {
      const want = interpret(parse(t, source), t.target, t.mmio);
      const { asm } = buildFor(t, source);
      const got = t.run(asm, MAX_STEPS);
      if (text(got.tty) !== text(want.tty)) fail(`${t.name} ${name}: TTY ${text(got.tty)} want ${text(want.tty)}`);
      if (got.exit !== want.exit) fail(`${t.name} ${name}: exit ${got.exit} want ${want.exit}`);
      const s = stats.get(t.name) ?? { programs: 0, steps: 0, words: 0 };
      s.programs++;
      s.steps += got.steps;
      s.words += asm.textUnits;
      stats.set(t.name, s);
    } catch (e) {
      fail(`${t.name} ${name}: ${e instanceof Error ? e.message : e}`);
    }
  }
}
for (const [n, s] of stats) console.log(`fixed ${n.padEnd(10)} ${s.programs} programs, ${s.steps} instructions run, ${s.words} code units`);

// ---------- 2. random expressions
let seed = 0x1234567;
const rnd = (n: number) => {
  seed ^= seed << 13;
  seed ^= seed >>> 17;
  seed ^= seed << 5;
  return (seed >>> 0) % n;
};
const pick = <T>(xs: readonly T[]): T => xs[rnd(xs.length)];
const CONSTS = ['0', '1', '2', '3', '7', '10', '100', '255', '1000', '0x7fff', '0x8000', '0xffff', '12345', "'A'", '-1', '-5', '-300'];

function expr(depth: number): string {
  if (depth === 0 || rnd(5) === 0) return pick(['a', 'u', 'c', 'g', 'arr[1]', 'arr[3]', '*p', ...CONSTS]);
  const x = () => expr(depth - 1);
  switch (rnd(9)) {
    case 0:
      return `${pick(['-', '~', '!'])}(${x()})`;
    case 1:
      return `(${pick(['unsigned', 'int', 'char'])})(${x()})`;
    case 2:
      return `(${x()}) ${pick(['/', '%'])} ((${x()}) | 1)`;
    case 3:
      return `(${x()}) ${pick(['<<', '>>'])} ((${x()}) & 7)`;
    case 4:
      return `((${x()}) ? (int)(${x()}) : (int)(${x()}))`;
    case 5:
      return `(${x()}) ${pick(['==', '!=', '<', '<=', '>', '>=', '&&', '||'])} (${x()})`;
    case 6:
      return `f${rnd(3)}(${x()}, ${x()})`;
    default:
      return `(${x()}) ${pick(['+', '-', '*', '&', '|', '^', '+', '-'])} (${x()})`;
  }
}

function randomProgram(): { source: string; count: number } {
  const n = 6;
  const fns = Array.from({ length: n }, (_, i) => `int e${i}(int a, unsigned u, char c) {\n    int *p = &arr[2];\n    return ${expr(3)};\n}`);
  const calls: string[] = [];
  let k = 0;
  for (let i = 0; i < n; i++)
    for (let j = 0; j < 3; j++) calls.push(`    res[${k++}] = e${i}(${pick(CONSTS)}, ${pick(CONSTS)}, ${pick(CONSTS)});`);
  const source = `int g = ${pick(CONSTS)};
int arr[5] = { ${pick(CONSTS)}, ${pick(CONSTS)}, ${pick(CONSTS)}, ${pick(CONSTS)}, ${pick(CONSTS)} };
int res[${k}];
int f0(int x, int y) { return x - y; }
int f1(int x, int y) { return x * 3 + y; }
int f2(int x, int y) { g = g + 1; return x ^ y; }
${fns.join('\n')}
int main(void) {
${calls.join('\n')}
    g = g * 7 + 1;
    arr[0] += g;
    return arr[0] & 0x7f;
}
`;
  return { source, count: k };
}

let randomChecked = 0;
let randomValues = 0;
for (let i = 0; i < RANDOM; i++) {
  const { source, count } = randomProgram();
  for (const t of TARGETS) {
    try {
      const want = interpret(parse(t, source), t.target, t.mmio);
      const { asm } = buildFor(t, source);
      const got = t.run(asm, MAX_STEPS);
      const res = asm.symbols.get('_res')!;
      const wres = want.globals.get('res')!;
      const S = t.target.intBits / t.target.unitBits;
      for (let j = 0; j < count; j++) {
        const g = got.readInt(res, j);
        const w = want.read(wres + j * S, { k: 'int', unsigned: false });
        randomValues++;
        if (g !== w) {
          fail(`${t.name} random ${i} res[${j}] = ${g} want ${w}\n${source.split('\n').find((l) => l.startsWith(`int e${Math.floor(j / 3)}(`))} ...`);
          break;
        }
      }
      if (got.exit !== want.exit) fail(`${t.name} random ${i}: exit ${got.exit} want ${want.exit}`);
      randomChecked++;
    } catch (e) {
      fail(`${t.name} random ${i}: ${e instanceof Error ? e.message : e}`);
    }
  }
}
console.log(`random: ${randomChecked} program runs, ${randomValues} values compared`);

// ---------- 3. errors: key, line and column (0-based)
const lds = TARGETS[0];
const ERRORS: [string, string, number, number][] = [
  ['int main(void) {\n    return x;\n}', 'unknownName', 1, 11],
  ['int main(void) {\n    int a;\n    a = 1\n}', 'expected', 3, 0],
  ['struct s { int a; };', 'unsupported', 0, 0],
  ['int f(int a);\nint main(void) { return f(1); }', 'undefinedFunction', 1, 24],
  ['int main(void) { return g(1, 2); }', 'unknownFunction', 0, 24],
  ['int f(int a) { return a; }\nint main(void) {\n  return f(1, 2);\n}', 'argCount', 2, 9],
  ['int main(void) {\n  int a[3];\n  a = 0;\n  return 0;\n}', 'notAssignable', 2, 4],
  ['int main(void) { break; }', 'breakOutside', 0, 17],
  ['int main(void) { int a; return *a; }', 'derefNonPointer', 0, 31],
  ['int main(void) { return 1 + ; }', 'expectedExpression', 0, 28],
  ['int x[0];\nint main(void) { return 0; }', 'arraySize', 0, 5],
  ['int main(void) { return 0x1ffff; }', 'numberTooLarge', 0, 24],
  ['#define F(x) x\nint main(void) { return 0; }', 'functionMacro', 0, 0],
  ['int f(void) { }\nint f(void) { }\nint main(void) { return 0; }', 'redefined', 1, 4],
  ['int __mul;\nint main(void) { return 0; }', 'reservedName', 0, 4],
  ['void f(void) {}\nint main(void) { return f(); }', 'voidValue', 1, 24],
  ['int main(void) {\n  char *s = "abc;\n}', 'unterminatedString', 1, 12],
  ['int f(void) { return 1; }', 'noMain', 0, 0],
];
let errorsChecked = 0;
for (const [source, key, line, col] of ERRORS) {
  const r = compileC(source, lds.mapping, lds.model);
  const d = r.diagnostics[0];
  errorsChecked++;
  if (r.ok || !d) fail(`error "${key}": compiled`);
  else if (d.key !== `c.error.${key}` || d.line !== line || d.col !== col) fail(`error "${key}": got ${d.key} at ${d.line}:${d.col}, want ${line}:${col} ${JSON.stringify(d.args)}`);
}
// a missing operation that cannot be synthesized names itself
{
  const rv = TARGETS[2];
  const raw = JSON.parse(RV32I_MAPPING_TEXT) as { ops: Record<string, unknown> };
  delete raw.ops.loadb;
  const m = parseMapping(JSON.stringify(raw), rv.model).mapping!;
  const r = compileC('char s[4] = "ab";\nint main(void) {\n  return s[1];\n}', m, rv.model);
  errorsChecked++;
  const d = r.diagnostics[0];
  if (r.ok || d?.key !== 'c.error.missingOp' || d.args?.name !== 'loadb' || d.line !== 2) fail(`missing loadb: ${JSON.stringify(r.diagnostics)}`);
  delete raw.ops.call;
  const bad = parseMapping(JSON.stringify(raw), rv.model);
  errorsChecked++;
  if (bad.mapping || !bad.problems.some((p) => p.key === 'missingOp' && p.args?.name === 'call')) fail(`mapping without call: ${JSON.stringify(bad.problems)}`);
}
console.log(`errors: ${errorsChecked} checked`);

console.log(`compiler: ${failures ? `${failures} FAILURE(S)` : 'ok'} in ${((Date.now() - started) / 1000).toFixed(1)} s`);
process.exitCode = failures ? 1 : 0;
