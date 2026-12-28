// The desktop wasm builder of v5 compiled gate islands, in plain Node without Electron:
//   1. electron/islandWasm.cjs on generated C of the prototype's shape (tests/v5-compiled/proto.ts): the wasm's
//      exports and its gates and flip-flops evaluated; a second build from the cache; same-key requests at once;
//      a key that does not match the source; bad keys and sources; a C error; the cache trimmed to its limit
//   2. the worker <-> page plumbing (src/simWorker/islandWasm.ts) with the two sides wired back to back: no builder
//      before the page offers one, then the kernel's islandWasmBuilder() gives the bytes the main builder built
import { mkdtempSync, readdirSync, rmSync } from 'node:fs';
import { createRequire } from 'node:module';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { islandWasmBuilder, sourceKey } from '../../src/kernel/island/builder';
import { islandWasmInWorker, islandWasmOnPage } from '../../src/simWorker/islandWasm';
import type { IslandWasmFromWorker, IslandWasmToWorker } from '../../src/simWorker/protocol';

const root = resolve(process.argv[2] ?? '.');
const load = createRequire(join(root, 'package.json'));

interface BuildResult {
  ok: boolean;
  wasm?: Uint8Array;
  cached?: boolean;
  error?: { kind: string; message: string };
  log?: string;
}
interface Builder {
  build(req: unknown): Promise<BuildResult>;
}
const { createIslandWasmBuilder } = load('./electron/islandWasm.cjs') as {
  createIslandWasmBuilder(o: { cacheDir: string; readSettings?: () => object; searchDirs?: string[]; limits?: object }): Builder;
};
const { findClang } = load('./electron/rv32iCompiler.cjs') as { findClang(o: object): { exe: string | null } | null };

let failures = 0;
let passes = 0;
function check(name: string, ok: boolean, detail = ''): void {
  if (ok) passes++;
  else failures++;
  console.log(`${ok ? 'PASS' : 'FAIL'} ${name}${detail ? `: ${detail}` : ''}`);
}

const clang = process.env.LDS_CLANG && resolve(process.env.LDS_CLANG);
const readSettings = () => (clang ? { toolPaths: { clang } } : {});
const searchDirs = [join(root, 'build', 'llvm', 'bin')];
const found = findClang({ settings: { ...readSettings(), toolSearchDirs: searchDirs } });
if (!found || !found.exe) {
  console.log('SKIP: no clang with ld.lld found (build/llvm/bin, LDS_CLANG, PATH)');
  process.exit(0);
}

/**
 * C of the prototype's shape: n variables in b[], a flip-flop (D = b[0], CLK = b[1], Q = b[2], no clear/preset/enable:
 * those name the constant slots), and gates: b[3] = b[0] & b[1], b[4] = (b[0] | b[1]) ^ 1, b[5] = b[0] ^ b[1] ^ b[2],
 * b[6] = one-hot of the three. tag makes sources that differ only in a comment.
 */
function islandC(tag = ''): string {
  const N = 10; // b[8] = 0, b[9] = 1 (constants)
  return [
    `// island ${tag}`,
    `typedef unsigned char u8;`,
    `u8 b[${N}];`,
    `static u8 st[1], last[1], nx[1];`,
    `static const int fD[1]={0}; static const int fClk[1]={1}; static const int fClr[1]={8}; static const int fPre[1]={8};`,
    `static const int fEn[1]={9}; static const int fQ[1]={2}; static const int fQb[1]={-1};`,
    `__attribute__((export_name("buf"))) u8* buf(void){return b;}`,
    `__attribute__((export_name("stp"))) u8* stp(void){return st;}`,
    `__attribute__((export_name("lastp"))) u8* lastp(void){return last;}`,
    `__attribute__((export_name("edges"))) void edges(void){`,
    `for(int i=0;i<1;i++){u8 clk=b[fClk[i]],n=st[i];`,
    `if(b[fClr[i]]==1)n=0;else if(b[fPre[i]]==1)n=1;else if(last[i]==0&&clk==1&&b[fEn[i]]!=0){u8 d=b[fD[i]];if(d<2)n=d;}`,
    `last[i]=clk;nx[i]=n;}`,
    `for(int i=0;i<1;i++){st[i]=nx[i];if(fQ[i]>=0)b[fQ[i]]=nx[i];if(fQb[i]>=0)b[fQb[i]]=1-nx[i];}}`,
    `__attribute__((export_name("gates"))) void gates(void){`,
    `b[3]=b[0]&b[1];`,
    `b[4]=(b[0]|b[1])^1;`,
    `b[5]=b[0]^b[1]^b[2];`,
    `b[6]=((b[0]+b[1]+b[2])==1);`,
    `}`,
  ].join('\n');
}

/** Runs the island's wasm: every input pair through the gates, and a rising clock edge into the flip-flop */
function exercise(bytes: Uint8Array): string {
  const inst = new WebAssembly.Instance(new WebAssembly.Module(bytes as BufferSource));
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const x = inst.exports as any;
  for (const name of ['memory', 'buf', 'stp', 'lastp', 'edges', 'gates']) if (!(name in x)) return `no export ${name}`;
  const b = () => new Uint8Array(x.memory.buffer, x.buf(), 10);
  b()[8] = 0;
  b()[9] = 1;
  for (let a = 0; a < 2; a++)
    for (let c = 0; c < 2; c++) {
      b()[0] = a;
      b()[1] = c;
      b()[2] = 0;
      x.gates();
      const v = b();
      const want = [a & c, (a | c) ^ 1, a ^ c, a + c === 1 ? 1 : 0];
      const got = [v[3], v[4], v[5], v[6]];
      if (got.join() !== want.join()) return `gates ${a}${c}: ${got} != ${want}`;
    }
  // D = 1, CLK 0 -> 1: Q becomes 1; CLK stays 1 with D = 0: Q stays 1
  b()[0] = 1;
  b()[1] = 0;
  x.edges();
  b()[1] = 1;
  x.edges();
  if (b()[2] !== 1) return `flip-flop did not take D on the rising edge (Q=${b()[2]})`;
  b()[0] = 0;
  x.edges();
  if (b()[2] !== 1) return `flip-flop changed without an edge (Q=${b()[2]})`;
  return '';
}

const tmp = mkdtempSync(join(tmpdir(), 'lds-v5-island-wasm-'));
try {
  // ---- 1. the main builder
  const cacheDir = join(tmp, 'cache');
  const builder = createIslandWasmBuilder({ cacheDir, readSettings, searchDirs });
  const src = islandC('a');
  const key = sourceKey(src);
  const t0 = performance.now();
  const r1 = await builder.build({ key, source: src });
  const buildMs = Math.round(performance.now() - t0);
  check('build', r1.ok && !!r1.wasm && r1.cached === false, r1.ok ? `${r1.wasm?.length} bytes, ${buildMs} ms` : `${r1.error?.kind} ${r1.error?.message} ${r1.log ?? ''}`);
  if (r1.wasm) {
    const why = exercise(r1.wasm);
    check('exports and evaluation', why === '', why);
  }
  const t1 = performance.now();
  const r2 = await builder.build({ key, source: src });
  const hitMs = Math.round(performance.now() - t1);
  check('cache hit', r2.ok && r2.cached === true && !!r2.wasm && !!r1.wasm && Buffer.from(r2.wasm).equals(Buffer.from(r1.wasm)), `${hitMs} ms`);
  const fresh = createIslandWasmBuilder({ cacheDir, readSettings, searchDirs });
  const r3 = await fresh.build({ key, source: src });
  check('cache hit from a new builder (next run)', r3.ok && r3.cached === true);

  // same key at once: one build shared
  const srcB = islandC('b');
  const keyB = sourceKey(srcB);
  const [c1, c2, c3] = await Promise.all([0, 1, 2].map(() => builder.build({ key: keyB, source: srcB })));
  check('same-key requests at once share one build', c1 === c2 && c2 === c3 && c1.ok && c1.cached === false);

  // the key the page sends does not match the source: still that source's wasm, never another's
  const srcC = islandC('c').replace('b[3]=b[0]&b[1];', 'b[3]=b[0]|b[1];');
  const rc = await builder.build({ key, source: srcC });
  let orGate = -1;
  if (rc.wasm) {
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const x = new WebAssembly.Instance(new WebAssembly.Module(rc.wasm as BufferSource)).exports as any;
    const v = new Uint8Array(x.memory.buffer, x.buf(), 10);
    v[0] = 1;
    v[1] = 0;
    x.gates();
    orGate = v[3];
  }
  check('a reused key with another source builds that source', rc.ok && rc.cached === false && orGate === 1, `b[3]=${orGate}`);

  // bad requests
  for (const [name, req] of [
    ['short key', { key: 'abc', source: src }],
    ['upper-case key', { key: key.toUpperCase(), source: src }],
    ['key with a path', { key: '../../x0000000', source: src }],
    ['key not a string', { key: 12345678, source: src }],
    ['empty source', { key, source: '' }],
    ['no request', null],
  ] as const) {
    const r = await builder.build(req);
    check(`refused: ${name}`, !r.ok && r.error?.kind === 'bad-request', r.error?.message);
  }
  const small = createIslandWasmBuilder({ cacheDir, readSettings, searchDirs, limits: { sourceBytes: 100 } });
  const rBig = await small.build({ key, source: src });
  check('refused: source over the size limit', !rBig.ok && rBig.error?.kind === 'bad-request', rBig.error?.message);

  // a C error
  const bad = 'int f(void){ return undeclared; }';
  const rBad = await builder.build({ key: sourceKey(bad), source: bad });
  check('C error', !rBad.ok && rBad.error?.kind === 'compile' && /undeclared/.test(rBad.log ?? ''), rBad.error?.message);

  // the cache keeps its newest files only
  const capDir = join(tmp, 'cap');
  const capped = createIslandWasmBuilder({ cacheDir: capDir, readSettings, searchDirs, limits: { cacheFiles: 3 } });
  for (let i = 0; i < 5; i++) {
    const s = islandC(`cap${i}`);
    const r = await capped.build({ key: sourceKey(s), source: s });
    if (!r.ok) check(`cap build ${i}`, false, r.error?.message);
  }
  const left = readdirSync(capDir);
  check('cache trimmed to its limit', left.length === 3 && left.every((n) => n.endsWith('.wasm')), left.join(' '));

  // ---- 2. the worker <-> page plumbing, back to back
  check('no kernel builder before the page offers one', islandWasmBuilder() === undefined);
  const g = globalThis as { window?: unknown };
  g.window = { ldsIsland: { buildWasm: (req: unknown) => builder.build(req) } };
  let transferred = 0;
  // The page's Worker: what the page posts reaches the worker's handler
  const workerSide = {
    postMessage(m: IslandWasmToWorker, transfer?: Transferable[]) {
      transferred += transfer?.length ?? 0;
      islandWasmInWorker(m, toPage);
    },
  } as unknown as Worker;
  // What the worker posts reaches the page's handler
  function toPage(m: IslandWasmFromWorker): void {
    islandWasmOnPage(workerSide, m);
  }
  workerSide.postMessage({ type: 'islandWasmHost' });
  const kb = islandWasmBuilder();
  check('the kernel builder is registered after the offer', typeof kb === 'function');
  if (kb) {
    const srcD = islandC('d');
    const bytes = await kb({ key: sourceKey(srcD), source: srcD });
    const why = bytes ? exercise(bytes) : 'no bytes';
    check('wasm through the worker plumbing', !!bytes && why === '' && transferred === 1, why || `${bytes?.length} bytes, transferred ${transferred}`);
    const none = await kb({ key: 'zz', source: srcD });
    check('a failed build resolves to undefined', none === undefined);
    g.window = {};
    const noBridge = await kb({ key: sourceKey(srcD), source: srcD });
    check('no desktop bridge resolves to undefined', noBridge === undefined);
  }
} finally {
  rmSync(tmp, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 });
}

console.log(`${passes} passed, ${failures} failed`);
process.exitCode = failures ? 1 : 0;
