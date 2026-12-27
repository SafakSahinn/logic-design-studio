// The web edition's RV32I compiler (src/tools/rv32iClang/core.ts, v2.0 step C-7) against the desktop one
// (electron/rv32iCompiler.cjs), in plain Node:
//   1. the browser copy of the diagnostics parser gives the same list as ccDiagnostics.cjs on fixed output
//   2. the same request checks (bad-request for the same requests)
//   3. the C samples, the games, a C++ program in folders and the broken programs of tests/rv32i-cc compiled by
//      both: the same success, the same loadable program (entry and every load segment byte for byte) and the
//      same diagnostics (and, so far, byte-identical ELF files)
// The desktop compiler runs with the bundled LLVM (build/llvm, npm run bundle:llvm) or LDS_CLANG.
import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { join, resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { readElf } from '../../src/soc/elf/reader';
import { programFromElf } from '../../src/soc/program';
import { bindModule, compileRv32iWithClang, rv32iToolchainFileNames, rv32iToolchainIncludeDirs, rv32iToolchainWants, type ClangTools, type EmscriptenFactory, type Rv32iToolchain } from '../../src/tools/rv32iClang/core';
import { parseDiagnostics as parseWeb } from '../../src/tools/rv32iClang/diagnostics';
import type { Rv32iCompileResult, Rv32iDiagnostic } from '../../src/tools/rv32iCompile';

const root = resolve(process.argv[2] ?? '.');
const load = createRequire(join(root, 'package.json'));
const packDir = join(root, 'build', 'rv32i-clang');

let failed = 0;
let passed = 0;
function check(name: string, cond: boolean, detail?: unknown) {
  if (cond) passed++;
  else {
    failed++;
    console.log(`FAIL ${name}${detail === undefined ? '' : `\n     ${JSON.stringify(detail).slice(0, 2000)}`}`);
  }
}
const same = (a: unknown, b: unknown) => JSON.stringify(a) === JSON.stringify(b);

// --- 1. parser parity on fixed output ---
const desktopDiag = load(join(root, 'electron', 'ccDiagnostics.cjs')) as { parseDiagnostics(log: string, paths?: object): Rv32iDiagnostic[] };
const FIXED: [string, string, object][] = [
  ['clang error with include chain', 'In file included from /r/src/main.c:1:\nIn file included from /r/src/sub/a.h:1:\n/r/src/sub/b.h:1:9: error: expected expression\n    1 | int b = ;\n      |         ^\n1 error generated.', { srcDir: '/r/src', tmpDir: '/r/tmp', toolchainDir: '/t/rv32i', isWin: false }],
  ['toolchain note', 'main.c:2:17: error: too many arguments to function call\n/t/rv32i/lds.h:40:5: note: declared here', { srcDir: '/r/src', toolchainDir: '/t/rv32i', isWin: false }],
  ['lld undefined', 'ld.lld: error: undefined symbol: foo\n>>> referenced by main.c\n>>>               /r/tmp/main-1a2b.o:(main)\nclang: error: linker command failed with exit code 1 (use -v to see invocation)', { srcDir: '/r/src', tmpDir: '/r/tmp', isWin: false }],
  ['lld duplicate', 'ld.lld: error: duplicate symbol: foo\n>>> defined at a.c\n>>>            /r/tmp/a.o:(foo)\n>>> defined at b.c\n>>>            /r/tmp/b.o:(.text.foo+0x0)', { srcDir: '/r/src', tmpDir: '/r/tmp', isWin: false }],
  ['driver message', "clang: error: no such file or directory: 'x.c'\nclang: warning: argument unused during compilation: '-O2'", {}],
  ['windows paths', 'C:\\R\\src\\main.c:3:1: warning: w\nc:\\t\\RV32I\\lds.h:1:1: note: n', { srcDir: 'C:\\R\\src', toolchainDir: 'C:\\T\\rv32i', isWin: true }],
];
for (const [name, log, paths] of FIXED) {
  const a = parseWeb(log, paths);
  const b = desktopDiag.parseDiagnostics(log, paths);
  check(`parser: ${name}`, same(a, b) && a.length > 0, { web: a, desktop: b });
}

const { createRv32iCompiler } = load(join(root, 'electron', 'rv32iCompiler.cjs')) as {
  createRv32iCompiler(o?: { readSettings?: () => object; resourcesPath?: string }): {
    probe(): Promise<{ available: boolean; clang?: string; version?: string; reason?: string }>;
    compile(req: unknown): Promise<Rv32iCompileResult>;
  };
};

// --- the web compiler in Node ---
if (!existsSync(join(packDir, 'index.json'))) {
  console.log(`SKIP compiling: no ${packDir} (run npm run fetch:web-clang)`);
} else {
  const importTool = async (name: string) => {
    const factory = (await import(pathToFileURL(join(packDir, `${name}.mjs`)).href)).default as EmscriptenFactory;
    return bindModule(factory, await WebAssembly.compile(readFileSync(join(packDir, `${name}.wasm`))));
  };
  const tools: ClangTools = {
    clang: await importTool('clang'),
    lld: await importTool('lld'),
    resource: JSON.parse(readFileSync(join(packDir, 'resource.json'), 'utf8')) as Record<string, string>,
  };
  const tcDir = join(root, 'toolchain', 'rv32i');
  const build = JSON.parse(readFileSync(join(tcDir, 'build.json'), 'utf8')) as Rv32iToolchain['build'];
  // What the web worker bundles (worker.ts): the files the build names and the headers of the targets' include folders
  const included = rv32iToolchainIncludeDirs(build).flatMap((d) => readdirSync(join(tcDir, d)).map((f) => `${d}/${f}`));
  const toolchain: Rv32iToolchain = {
    build,
    files: Object.fromEntries([...new Set([...rv32iToolchainFileNames(build), ...included.filter((f) => rv32iToolchainWants(build, f))])].map((f) => [f, readFileSync(join(tcDir, f), 'utf8')])),
  };
  const web = (req: { files: Record<string, string | Uint8Array>; optimization?: string; target?: string }) => compileRv32iWithClang(tools, toolchain, req);

  // --- 2. request checks ---
  const BAD: [string, Record<string, unknown>][] = [
    ['no files', {}],
    ['parent folder', { '../a.c': '' }],
    ['absolute path', { 'C:\\a.c': '' }],
    ['leading slash', { '/a.c': '' }],
    ['not a source', { 'a.exe': '' }],
    ['a linker script', { 'a.c': '', 'my.ld': '' }],
    ['headers only', { 'a.h': '' }],
    ['case-blind duplicate', { 'a.c': '', 'A.c': '' }],
    ['bad data', { 'a.c': 12 }],
  ];
  for (const [name, files] of BAD) check(`request: ${name}`, (await web({ files: files as Record<string, string> })).error?.kind === 'bad-request');
  check('request: unknown optimization', (await web({ files: { 'a.c': '' }, optimization: '-O3' })).error?.kind === 'bad-request');
  check('request: unknown target', (await web({ files: { 'a.c': '' }, target: 'no-such-target' })).error?.kind === 'bad-request');
  check('request: an inherited name as target', (await web({ files: { 'a.c': '' }, target: 'constructor' })).error?.kind === 'bad-request');

  // --- 3. web vs desktop ---
  const clang = process.env.LDS_CLANG && resolve(process.env.LDS_CLANG);
  const bundled = join(root, 'build', 'llvm', 'bin');
  const desktop = createRv32iCompiler({
    readSettings: () => ({ toolPaths: { clang: clang || join(bundled, process.platform === 'win32' ? 'clang.exe' : 'clang') } }),
  });
  const probe = await desktop.probe();
  if (!probe.available) {
    console.log(`SKIP comparing: no desktop clang (${probe.reason}); run npm run bundle:llvm or set LDS_CLANG`);
  } else {
    console.log(`desktop clang: ${probe.clang} (${probe.version})`);
    const program = (elf: Uint8Array) => {
      const p = programFromElf(readElf(elf));
      return { entry: p.entry, chunks: p.chunks.map((c) => ({ address: c.address, zeroFill: c.zeroFill, data: Buffer.from(c.data).toString('hex') })) };
    };
    const programs = join(root, 'tests', 'rv32i-c', 'programs');
    const sample = (file: string) => (readFileSync(join(root, 'src', 'rv32iProgram', 'samples', file), 'utf8').match(/String\.raw`([\s\S]*?)`;/) as RegExpMatchArray)[1];
    const CASES: { name: string; files: Record<string, string | Uint8Array>; optimization?: string; target?: string }[] = [
      ...['hello.c', 'fib.c', 'muldiv.c', 'sort.c', 'ctor.cpp'].map((f) => ({ name: f, files: { [`main.${f.split('.')[1]}`]: readFileSync(join(programs, f), 'utf8') } })),
      { name: 'hello.c -O0', files: { 'main.c': readFileSync(join(programs, 'hello.c'), 'utf8') }, optimization: '-O0' },
      { name: 'hello.c -Os', files: { 'main.c': readFileSync(join(programs, 'hello.c'), 'utf8') }, optimization: '-Os' },
      { name: 'trap.c target t', files: { 'main.c': readFileSync(join(programs, 'trap.c'), 'utf8') }, target: 't' },
      { name: 'muldiv.c target t-m', files: { 'main.c': readFileSync(join(programs, 'muldiv.c'), 'utf8') }, target: 't-m' },
      { name: 'ROM tables target t-rom', files: { 'main.c': sample('romTables.ts') }, target: 't-rom' },
      { name: 'profile V uart.c target v', files: { 'main.c': readFileSync(join(root, 'tests', 'profile-v', 'uart.c'), 'utf8') }, target: 'v' },
      { name: 'trap.c on the default target', files: { 'main.c': readFileSync(join(programs, 'trap.c'), 'utf8') } },
      { name: 'snake', files: { 'main.c': sample('snake.ts') } },
      { name: 'falling blocks', files: { 'main.c': sample('blocks.ts') } },
      { name: 'mini rtos (lds_task.h)', files: { 'main.c': sample('miniRtos.ts') } },
      { name: 'preemptive rtos (lds_preempt.h) target t', files: { 'main.c': sample('preemptiveRtos.ts') }, target: 't' },
      { name: 'FreeRTOS demo target t-freertos', files: { 'main.c': sample('freertosDemo.ts') }, target: 't-freertos' },
      { name: 'FreeRTOS demo target t-m-freertos -Os', files: { 'main.c': sample('freertosDemo.ts') }, target: 't-m-freertos', optimization: '-Os' },
      {
        name: 'C++ and C in folders',
        files: {
          'main.cpp': '#include <lds.h>\n#include "lib/sum.h"\nstruct A { int v; A() : v(sum(20, 22)) {} };\nA a;\nint main() { return a.v; }\n',
          'lib/sum.h': '#ifdef __cplusplus\nextern "C"\n#endif\nint sum(int a, int b);\n',
          'lib/sum.c': new TextEncoder().encode('#include "sum.h"\nint sum(int a, int b) { return a + b; }\n'),
        },
      },
      { name: 'own assembly', files: { 'main.c': 'int twice(int);\nint main(void){ return twice(21); }\n', 'twice.s': '.globl twice\ntwice:\n  add a0, a0, a0\n  ret\n' } },
      { name: 'syntax error', files: { 'main.c': 'int main(void){ return x; }\n' } },
      { name: 'warning only', files: { 'main.c': 'int main(void){ int x; return 0; }\n' } },
      { name: 'error in an included header', files: { 'main.c': '#include "sub/a.h"\nint main(void){ return A; }\n', 'sub/a.h': '#include "b.h"\n#define A 1\n', 'sub/b.h': 'int b = ;\n' } },
      { name: 'misuse of lds.h', files: { 'main.c': '#include <lds.h>\nint main(void){ putchar(1, 2); return 0; }\n' } },
      { name: 'errors in two files', files: { 'a.c': 'int a(void){ return y; }\n', 'main.c': 'int main(void){ return z; }\n' } },
      { name: 'undefined symbol', files: { 'main.c': 'int foo(void);\nint main(void){ return foo(); }\n' } },
      { name: 'duplicate symbol', files: { 'a.c': 'int foo(void){ return 1; }\n', 'b.c': 'int foo(void){ return 2; }\nint main(void){ return foo(); }\n' } },
      { name: 'data past the ROM', files: { 'main.c': 'const char big[300000] = { 1 };\nint main(void){ return big[1234]; }\n' } },
    ];
    let identical = 0;
    let built = 0;
    for (const c of CASES) {
      const t0 = Date.now();
      const w = await web(c);
      const ms = Date.now() - t0;
      const d = await desktop.compile({ runId: `cmp-${c.name}`, files: c.files, optimization: c.optimization, target: c.target });
      check(`${c.name}: same result`, w.ok === d.ok && !w.error && !d.error, { web: { ok: w.ok, error: w.error, log: w.log }, desktop: { ok: d.ok, error: d.error, log: d.log } });
      check(`${c.name}: same diagnostics`, same(w.diagnostics, d.diagnostics), { web: w.diagnostics, desktop: d.diagnostics });
      if (w.elf && d.elf) {
        check(`${c.name}: same program`, same(program(w.elf), program(d.elf)));
        built++;
        if (Buffer.compare(Buffer.from(w.elf), Buffer.from(d.elf)) === 0) identical++;
        else console.log(`  note: ${c.name}: the same program, but the ELF files differ elsewhere`);
      }
      console.log(`  ${c.name}: ${w.ok ? `${w.elf?.length} B` : `${w.diagnostics.length} messages`} in ${ms} ms`);
    }
    // A 3000-term expression: clang's parser recursion is deeper than a JavaScript engine's stack allows (the desktop
    // clang has a native stack). The web compiler must stop with a clang message, not hang or throw.
    {
      const deep = `${Array.from({ length: 3000 }, (_, i) => `int f${i}(int a){ return a + ${i}; }`).join('\n')}\nint main(void){ return ${Array.from({ length: 3000 }, (_, i) => `f${i}(${i})`).join('+')}; }\n`;
      const w = await web({ files: { 'main.c': deep } });
      check('deep expression: a clang error, no crash', !w.ok && !w.error && w.diagnostics.some((d) => d.severity === 'error' && d.tool === 'clang'), { error: w.error, log: w.log.slice(0, 300) });
      const again = await web({ files: { 'main.c': readFileSync(join(programs, 'hello.c'), 'utf8') } });
      check('deep expression: the next compile works', again.ok);
    }
    console.log(`  ${identical} of ${built} ELF files byte-identical to the desktop ones`);
  }
}

console.log(`${failed === 0 ? 'PASS' : 'FAIL'}: ${passed} passed, ${failed} failed`);
process.exitCode = failed === 0 ? 0 : 1;
