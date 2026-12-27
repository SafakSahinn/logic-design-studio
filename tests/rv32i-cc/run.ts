// The desktop app's RV32I compiler (electron/rv32iCompiler.cjs and ccDiagnostics.cjs, v2.0 step C-3b), in plain
// Node without Electron:
//   1. the diagnostics parser on fixed clang / ld.lld output, with Windows and POSIX run folders
//   2. request checks: names, kinds, case-blind duplicates, the optimization allowlist
//   3. with clang installed: hello.c compiled through the module and run on Rv32imCore to its EXIT code,
//      broken programs giving the right diagnostics, a cancelled and a timed-out compile
import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { join, resolve } from 'node:path';
import { EM_RISCV, readElf } from '../../src/soc/elf/reader';
import { programFromElf } from '../../src/soc/program';
import { Rv32imCore } from '../../src/soc/rv32im/cpu';
import { RV32I_RAM_BASE } from '../../src/presets/rv32i/memoryMap';
import { RefBus, RV32I_RAM_BYTES, RV32I_ROM_BYTES } from '../rv32i/refBus';

const root = resolve(process.argv[2] ?? '.');
const load = createRequire(join(root, 'package.json'));

interface Diagnostic {
  file: string | null;
  line: number | null;
  col: number | null;
  severity: 'error' | 'warning' | 'note';
  message: string;
  tool: 'clang' | 'ld.lld';
  system?: boolean;
  includedFrom?: { file: string; line: number }[];
  related?: { file: string; line: number | null }[];
}
interface Paths {
  srcDir?: string;
  tmpDir?: string;
  toolchainDir?: string;
  isWin?: boolean;
}
interface CompileResult {
  ok: boolean;
  elf?: Uint8Array;
  log: string;
  diagnostics: Diagnostic[];
  error?: { kind: string; message: string };
}
interface Compiler {
  probe(): Promise<{ available: boolean; clang?: string; version?: string; reason?: string; default?: string; targets?: string[]; defaultTarget?: string }>;
  compile(req: unknown): Promise<CompileResult>;
  cancel(runId: string): boolean;
}

const diag = load(join(root, 'electron', 'ccDiagnostics.cjs')) as {
  parseDiagnostics(log: string, paths?: Paths): Diagnostic[];
  cleanText(text: string, paths?: Paths): string;
};
const { createRv32iCompiler } = load(join(root, 'electron', 'rv32iCompiler.cjs')) as {
  createRv32iCompiler(o?: { limits?: Record<string, number> }): Compiler;
};

let failed = 0;
let passed = 0;
function check(name: string, cond: boolean, detail?: unknown) {
  if (cond) passed++;
  else {
    failed++;
    console.log(`FAIL ${name}${detail === undefined ? '' : `\n     ${JSON.stringify(detail)}`}`);
  }
}
/** Compares only the keys want names */
function like(got: unknown, want: unknown): boolean {
  if (want === null || typeof want !== 'object') return got === want;
  if (got === null || typeof got !== 'object') return false;
  if (Array.isArray(want)) return Array.isArray(got) && got.length === want.length && want.every((w, i) => like(got[i], w));
  return Object.entries(want).every(([k, w]) => like((got as Record<string, unknown>)[k], w));
}

// ---- 1. the parser ----

const WIN: Paths = { srcDir: 'C:\\Users\\u\\AppData\\Local\\Temp\\lds-cc-Ab12\\src', tmpDir: 'C:\\Users\\u\\AppData\\Local\\Temp\\lds-cc-Ab12\\tmp', toolchainDir: 'C:\\Program Files\\Logic Design Studio\\resources\\toolchain\\rv32i', isWin: true };
const POSIX: Paths = { srcDir: '/tmp/lds-cc-Ab12/src', tmpDir: '/tmp/lds-cc-Ab12/tmp', toolchainDir: '/opt/lds/resources/toolchain/rv32i', isWin: false };

const PARSER_CASES: { name: string; paths: Paths; log: string; want: unknown[] }[] = [
  {
    name: 'error with the source line and caret, then the count',
    paths: WIN,
    log: "main.c:1:24: error: use of undeclared identifier 'x'\r\n    1 | int main(void){ return x; }\r\n      |                        ^\r\n1 error generated.\r\n",
    want: [{ file: 'main.c', line: 1, col: 24, severity: 'error', message: "use of undeclared identifier 'x'", tool: 'clang' }],
  },
  {
    name: 'include chain with Windows separators',
    paths: WIN,
    log: 'In file included from main.c:1:\nIn file included from .\\sub/a.h:1:\n.\\sub\\b.h:1:9: error: expected expression\n    1 | int b = ;\n',
    want: [{ file: 'sub/b.h', line: 1, col: 9, severity: 'error', includedFrom: [{ file: 'main.c', line: 1 }, { file: 'sub/a.h', line: 1 }] }],
  },
  {
    name: 'gcc-style "from" continuation lines',
    paths: POSIX,
    log: 'In file included from main.c:2:\n                 from a.h:3:\nb.h:4:1: warning: x [-Wfoo]\n',
    want: [{ file: 'b.h', line: 4, col: 1, severity: 'warning', includedFrom: [{ file: 'main.c', line: 2 }, { file: 'a.h', line: 3 }] }],
  },
  {
    name: 'note in a toolchain header (Windows, absolute, other case)',
    paths: WIN,
    log: "main.c:2:27: error: too many arguments\nc:\\program files\\logic design studio\\resources\\toolchain\\rv32i\\lds.h:42:19: note: 'putchar' declared here\n",
    want: [
      { file: 'main.c', line: 2, col: 27, severity: 'error' },
      { file: 'toolchain/rv32i/lds.h', line: 42, col: 19, severity: 'note', system: true, message: "'putchar' declared here" },
    ],
  },
  {
    name: 'absolute source path (POSIX) and a fatal error',
    paths: POSIX,
    log: "/tmp/lds-cc-Ab12/src/lib/x.c:7:10: fatal error: 'nope.h' file not found\n",
    want: [{ file: 'lib/x.c', line: 7, col: 10, severity: 'error', message: "'nope.h' file not found" }],
  },
  {
    name: 'no column, and a remark',
    paths: POSIX,
    log: 'a.c:3: error: odd\na.c:4:2: remark: r\n',
    want: [{ file: 'a.c', line: 3, col: null, severity: 'error' }, { file: 'a.c', line: 4, col: 2, severity: 'note' }],
  },
  {
    name: 'undefined symbol with a line (-g), the linker-failed line dropped',
    paths: WIN,
    log: 'ld.lld: error: undefined symbol: foo\n>>> referenced by main.c:12\n>>>               C:\\Users\\u\\AppData\\Local\\Temp\\lds-cc-Ab12\\tmp\\main-a6ae32.o:(main)\nclang: error: linker command failed with exit code 1 (use -v to see invocation)\n',
    want: [{ file: 'main.c', line: 12, col: null, severity: 'error', message: 'undefined symbol: foo', tool: 'ld.lld' }],
  },
  {
    name: 'undefined symbol without a line, referenced twice',
    paths: POSIX,
    log: 'ld.lld: error: undefined symbol: foo\n>>> referenced by main.c\n>>>               main-1.o:(main)\n>>> referenced by util.c\n>>>               util-2.o:(go)\n',
    want: [{ file: 'main.c', line: null, severity: 'error', tool: 'ld.lld', related: [{ file: 'util.c', line: null }] }],
  },
  {
    name: 'duplicate symbol',
    paths: POSIX,
    log: 'ld.lld: error: duplicate symbol: foo\n>>> defined at a.c\n>>>            a-7494c3.o:(foo)\n>>> defined at b.c\n>>>            b-846a11.o:(.text.foo+0x0)\n',
    want: [{ file: 'a.c', line: null, severity: 'error', message: 'duplicate symbol: foo', related: [{ file: 'b.c', line: null }] }],
  },
  {
    name: 'memory overflow: no file, linker-failed dropped, a linker warning kept',
    paths: WIN,
    log: "ld.lld: error: section '.text' will not fit in region 'ROM': overflowed by 12 bytes\nld.lld.exe: warning: w\nclang: error: linker command failed with exit code 1\n",
    want: [
      { file: null, line: null, col: null, severity: 'error', message: "section '.text' will not fit in region 'ROM': overflowed by 12 bytes", tool: 'ld.lld' },
      { file: null, severity: 'warning', message: 'w', tool: 'ld.lld' },
    ],
  },
  {
    name: 'driver messages, the run folder cleaned out of them',
    paths: WIN,
    log: "clang.exe: error: no such file or directory: 'C:\\Users\\u\\AppData\\Local\\Temp\\lds-cc-Ab12\\src\\x.c'\nclang: warning: argument unused during compilation: '-s' [-Wunused-command-line-argument]\n",
    want: [
      { file: null, severity: 'error', message: "no such file or directory: 'x.c'", tool: 'clang' },
      { file: null, severity: 'warning', tool: 'clang' },
    ],
  },
  {
    name: 'a lone "linker command failed" is kept',
    paths: POSIX,
    log: 'clang: error: linker command failed with exit code 1\n',
    want: [{ file: null, severity: 'error', message: 'linker command failed with exit code 1' }],
  },
  {
    name: 'counts and empty lines give nothing',
    paths: POSIX,
    log: '\n2 errors generated.\n1 warning and 2 errors generated.\n\n',
    want: [],
  },
];

for (const c of PARSER_CASES) {
  const got = diag.parseDiagnostics(c.log, c.paths);
  check(`parser: ${c.name}`, like(got, c.want), got);
}
{
  const t = diag.cleanText('C:\\Users\\u\\AppData\\Local\\Temp\\lds-cc-Ab12\\tmp\\m.o and C:/Program Files/Logic Design Studio/resources/toolchain/rv32i/lds.h', WIN);
  check('cleanText: both separators', t === 'm.o and toolchain/rv32i/lds.h', t);
}

// ---- 2. request checks (no clang needed: they are refused before the lookup) ----

const cc = createRv32iCompiler();
const BAD: [string, unknown, string][] = [
  ['no request', null, 'bad-request'],
  ['no run id', { files: { 'a.c': '' } }, 'bad-request'],
  ['no files', { runId: 'r', files: {} }, 'bad-request'],
  ['files as an array', { runId: 'r', files: ['a.c'] }, 'bad-request'],
  ['parent folder', { runId: 'r', files: { '../a.c': '' } }, 'bad-request'],
  ['absolute path', { runId: 'r', files: { 'C:\\a.c': '' } }, 'bad-request'],
  ['leading slash', { runId: 'r', files: { '/a.c': '' } }, 'bad-request'],
  ['not a source', { runId: 'r', files: { 'a.exe': '' } }, 'bad-request'],
  ['a linker script', { runId: 'r', files: { 'a.c': '', 'my.ld': '' } }, 'bad-request'],
  ['headers only', { runId: 'r', files: { 'a.h': '' } }, 'bad-request'],
  ['case-blind duplicate', { runId: 'r', files: { 'a.c': '', 'A.c': '' } }, 'bad-request'],
  ['separator duplicate', { runId: 'r', files: { 'x/a.c': '', 'x\\a.c': '' } }, 'bad-request'],
  ['bad data', { runId: 'r', files: { 'a.c': 12 } }, 'bad-request'],
  ['unknown optimization', { runId: 'r', files: { 'a.c': '' }, optimization: '-O3' }, 'bad-request'],
  ['a flag as optimization', { runId: 'r', files: { 'a.c': '' }, optimization: '-fplugin=x.dll' }, 'bad-request'],
  ['unknown target', { runId: 'r', files: { 'a.c': '' }, target: 'no-such-target' }, 'bad-request'],
  ['a flag as target', { runId: 'r', files: { 'a.c': '' }, target: '-march=rv64gc' }, 'bad-request'],
  ['an inherited name as target', { runId: 'r', files: { 'a.c': '' }, target: 'constructor' }, 'bad-request'],
];
for (const [name, req, kind] of BAD) {
  const r = await cc.compile(req);
  check(`request: ${name}`, !r.ok && r.error?.kind === kind, r.error);
}
{
  const small = createRv32iCompiler({ limits: { files: 2, fileBytes: 10, inputBytes: 15 } });
  check('limit: files', (await small.compile({ runId: 'r', files: { 'a.c': '', 'b.c': '', 'c.c': '' } })).error?.kind === 'bad-request');
  check('limit: one file', (await small.compile({ runId: 'r', files: { 'a.c': 'x'.repeat(11) } })).error?.kind === 'bad-request');
  check('limit: all files', (await small.compile({ runId: 'r', files: { 'a.c': 'x'.repeat(8), 'b.c': 'x'.repeat(8) } })).error?.kind === 'bad-request');
}

// ---- 3. compiling, with clang ----

function run(elf: Uint8Array): { exit: number; tty: string; exited: boolean } {
  const p = programFromElf(readElf(elf, { machine: EM_RISCV, littleEndian: true }));
  const rom = new Uint8Array(RV32I_ROM_BYTES);
  const ram = new Uint8Array(RV32I_RAM_BYTES);
  for (const ch of p.chunks) {
    if (ch.address >>> 28 === RV32I_RAM_BASE >>> 28) ram.set(ch.data, ch.address - RV32I_RAM_BASE);
    else rom.set(ch.data, ch.address);
  }
  const bus = new RefBus(rom, ram);
  const core = new Rv32imCore(bus);
  bus.fetchPc = () => core.pc;
  core.reset(p.entry);
  core.toggleRun();
  while (!bus.exited && core.runState === 'running' && core.csr.instret < 5_000_000) core.tick();
  return { exit: bus.exit | 0, tty: String.fromCharCode(...bus.tty), exited: bus.exited };
}

const probe = await cc.probe();
if (!probe.available) {
  console.log(`SKIP compiling: ${probe.reason} (install LLVM with clang and ld.lld, or put it on PATH)`);
} else {
  console.log(`clang: ${probe.clang} (${probe.version})`);
  const hello = readFileSync(join(root, 'tests', 'rv32i-c', 'programs', 'hello.c'), 'utf8');

  for (const optimization of [undefined, '-O0', '-O1', '-O2', '-Os']) {
    const r = await cc.compile({ runId: `hello${optimization}`, files: { 'main.c': hello }, optimization });
    const label = `compile hello.c ${optimization ?? `(default ${probe.default})`}`;
    check(`${label}: ok`, r.ok && r.elf instanceof Uint8Array && r.log === '' && r.diagnostics.length === 0, { error: r.error, log: r.log });
    if (r.elf) {
      const out = run(r.elf);
      check(`${label}: runs to EXIT 42`, out.exited && out.exit === 42 && out.tty === 'Hello, RV32I!\n-2147483648 0 1234567 deadbeef\n', out);
    }
  }

  // The build targets of build.json: the default first, and the profile-T ones build a program with a trap handler
  check('probe: targets', JSON.stringify(probe.targets) === JSON.stringify(['rv32i', 't', 't-m', 't-freertos', 't-m-freertos', 't-rom', 'v']) && probe.defaultTarget === 'rv32i', probe);
  // A target with its own runtime and include folders: FreeRTOS-Kernel built with the program, no warning from it
  {
    const main = '#include "lds.h"\n#include "FreeRTOS.h"\n#include "task.h"\nstatic void t(void *p) { (void)p; exit(42); }\nint main(void) { xTaskCreate(t, "t", 256, 0, 1, 0); vTaskStartScheduler(); return 1; }\n';
    for (const target of ['t-freertos', 't-m-freertos']) {
      const r = await cc.compile({ runId: `freertos-${target}`, files: { 'main.c': main }, target });
      check(`compile FreeRTOS for ${target}: ok`, r.ok && r.log === '', { error: r.error, log: r.log });
      if (r.elf) check(`compile FreeRTOS for ${target}: runs to EXIT 42`, run(r.elf).exit === 42 && run(r.elf).exited, run(r.elf));
    }
    const r = await cc.compile({ runId: 'freertos-t', files: { 'main.c': main }, target: 't' });
    check('compile FreeRTOS for t: FreeRTOS.h is not on its include path', !r.ok && r.diagnostics.some((d) => d.severity === 'error' && d.message.includes('FreeRTOS.h')), r.diagnostics);
  }
  {
    const trap = readFileSync(join(root, 'tests', 'rv32i-c', 'programs', 'trap.c'), 'utf8');
    for (const target of ['t', 't-m']) {
      const r = await cc.compile({ runId: `trap-${target}`, files: { 'main.c': trap }, target });
      check(`compile trap.c for ${target}: ok`, r.ok && r.log === '', { error: r.error, log: r.log });
      if (r.elf) check(`compile trap.c for ${target}: runs to EXIT 0`, run(r.elf).exit === 0 && run(r.elf).exited);
    }
    const r = await cc.compile({ runId: 'trap-rv32i', files: { 'main.c': trap } });
    check('compile trap.c for the default target: the Zicsr message', !r.ok && !r.error && r.diagnostics.some((d) => d.severity === 'error' && d.message.includes('needs a target with Zicsr')), r.diagnostics);
  }

  // Several files in folders, a header next to them, C++ picked by the extension, bytes as well as text
  {
    const r = await cc.compile({
      runId: 'multi',
      files: {
        'main.cpp': '#include <lds.h>\n#include "lib/sum.h"\nstruct A { int v; A() : v(sum(20, 22)) {} };\nA a;\nint main() { return a.v; }\n',
        'lib/sum.h': '#ifdef __cplusplus\nextern "C"\n#endif\nint sum(int a, int b);\n',
        'lib/sum.c': new TextEncoder().encode('#include "sum.h"\nint sum(int a, int b) { return a + b; }\n'),
      },
    });
    check('compile: C++ and C in folders', r.ok, { error: r.error, log: r.log });
    if (r.elf) check('compile: C++ and C in folders: EXIT 42', run(r.elf).exit === 42);
  }

  const DIAG_CASES: { name: string; files: Record<string, string>; ok: boolean; want: unknown[] }[] = [
    {
      name: 'syntax error',
      files: { 'main.c': 'int main(void){ return x; }\n' },
      ok: false,
      want: [{ file: 'main.c', line: 1, col: 24, severity: 'error', tool: 'clang' }],
    },
    {
      name: 'warning only: still builds',
      files: { 'main.c': 'int main(void){ int x; return 0; }\n' },
      ok: true,
      want: [{ file: 'main.c', line: 1, col: 21, severity: 'warning' }],
    },
    {
      name: 'error in an included header',
      files: { 'main.c': '#include "sub/a.h"\nint main(void){ return A; }\n', 'sub/a.h': '#include "b.h"\n#define A 1\n', 'sub/b.h': 'int b = ;\n' },
      ok: false,
      want: [{ file: 'sub/b.h', line: 1, col: 9, severity: 'error', includedFrom: [{ file: 'main.c', line: 1 }, { file: 'sub/a.h', line: 1 }] }],
    },
    {
      name: 'misuse of lds.h',
      files: { 'main.c': '#include <lds.h>\nint main(void){ putchar(1, 2); return 0; }\n' },
      ok: false,
      want: [{ file: 'main.c', line: 2, severity: 'error' }, { file: 'toolchain/rv32i/lds.h', severity: 'note', system: true }],
    },
    {
      name: 'undefined symbol',
      files: { 'main.c': 'int foo(void);\nint main(void){ return foo(); }\n' },
      ok: false,
      want: [{ file: 'main.c', severity: 'error', message: 'undefined symbol: foo', tool: 'ld.lld' }],
    },
    {
      name: 'duplicate symbol',
      files: { 'a.c': 'int foo(void){ return 1; }\n', 'b.c': 'int foo(void){ return 2; }\nint main(void){ return foo(); }\n' },
      ok: false,
      want: [{ file: 'a.c', severity: 'error', message: 'duplicate symbol: foo', related: [{ file: 'b.c' }] }],
    },
    {
      name: 'code past the ROM',
      files: { 'main.c': `${Array.from({ length: 3000 }, (_, i) => `int f${i}(int a){ volatile int v = a; return v * ${i} + ${i}; }`).join('\n')}\nint main(void){ return ${Array.from({ length: 3000 }, (_, i) => `f${i}(${i})`).join('+')}; }\n` },
      ok: false,
      want: [{ file: null, severity: 'error', tool: 'ld.lld' }],
    },
  ];
  for (const c of DIAG_CASES) {
    const r = await cc.compile({ runId: c.name, files: c.files, optimization: '-O0' });
    // Only as many messages as the case names: the ROM overflow comes with one line per section
    const ds = r.diagnostics.slice(0, c.want.length);
    check(`diagnostics: ${c.name}`, r.ok === c.ok && !r.error && like(ds, c.want), { ok: r.ok, error: r.error, diagnostics: r.diagnostics });
    check(`diagnostics: ${c.name}: no run folder in the log`, !/lds-cc-/.test(r.log) && !/lds-cc-/.test(JSON.stringify(r.diagnostics)), r.log);
  }

  // Cancel and timeout: a source big enough to take clang a few seconds (past the 1 MB file limit, so a compiler
  // with a higher limit)
  const roomy = createRv32iCompiler({ limits: { fileBytes: 4 * 1024 * 1024 } });
  const big = `int main(void){ return 0; }\n${Array.from({ length: 20000 }, (_, i) => `int g${i}(int a){ return a * ${i} + ${i ? `g${i - 1}(a - 1)` : '0'}; }`).join('\n')}\n`;
  {
    const started = Date.now();
    const pending = roomy.compile({ runId: 'slow', files: { 'big.c': big }, optimization: '-O2' });
    check('cancel: unknown run id', roomy.cancel('nope') === false);
    setTimeout(() => roomy.cancel('slow'), 300);
    const r = await pending;
    check('cancel', r.error?.kind === 'cancelled', { error: r.error, ms: Date.now() - started });
    const again = await roomy.compile({ runId: 'slow', files: { 'main.c': hello } });
    check('cancel: the run id is free again', again.ok, again.error);
  }
  {
    const r = await roomy.compile({ runId: 'late', files: { 'big.c': big }, optimization: '-O2', timeoutMs: 200 });
    check('timeout', r.error?.kind === 'timeout', r.error);
  }
}

console.log(failed ? `${failed} failed, ${passed} passed` : `all ${passed} passed`);
process.exitCode = failed ? 1 : 0;
