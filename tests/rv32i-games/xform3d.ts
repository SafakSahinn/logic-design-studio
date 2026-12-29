// The gate-level 3D vertex transform on the gate-level 2D GPU console (src/presets/rv32i/gpu2dConsole.ts, v5 GPU
// stage 3b):
//   xform3dPoints  a program made here from a list of steps runs on the circuit: rotations (xform_rotate, the matrix
//                  made in C from xform3d.h's sine table), matrices of its own (xform_matrix, off-screen and too-near
//                  points among them), translations and vertices (xform_vertex). Every result word (the depth in it, read with xform_depth too) is
//                  checked in C against the reference's (xform3d/model.ts, the walk the tests check against the exact
//                  arithmetic); the exit code is the number of differences. The points on the screen are drawn with
//                  draw_pixel, then a cube's edges are sent to the 2D GPU as lines (gpu_line) from the transform's
//                  points: the screen against the reference's picture.
import { gpu2dPixels } from '../../src/presets/rv32i/gpu2d/model';
import { rv32iGateGpu2dConsole } from '../../src/presets/rv32i/gpu2dConsole';
import { RV32I_XFORM3D } from '../../src/presets/rv32i/memoryMap';
import { xform3dExact, xform3dRotation, xform3dRun } from '../../src/presets/rv32i/xform3d/model';
import type { BrickContext } from './brick';
import { Machine, compile, screenText } from './harness';

const B = RV32I_XFORM3D.bits;

let seed = 11;
const rnd = (n: number) => {
  seed ^= seed << 13;
  seed ^= seed >>> 17;
  seed ^= seed << 5;
  return (seed >>> 0) % n;
};
const between = (lo: number, hi: number) => lo + rnd(hi - lo + 1);

type Step =
  | { rotate: [number, number, number] }
  | { matrix: number[] }
  | { translate: [number, number, number] }
  | { vertex: [number, number, number]; colour: number; draw: boolean };

/** A cube's corners (+-0.75) and edges */
const CUBE = [-48, 48].flatMap((x) => [-48, 48].flatMap((y) => [-48, 48].map((z): [number, number, number] => [x, y, z])));
const EDGES = CUBE.flatMap((a, i) => CUBE.map((b, j) => [i, j]).filter(([, j]) => j > i && a.filter((c, k) => c !== CUBE[j][k]).length === 1));

function steps(): Step[] {
  const out: Step[] = [];
  // rotating cubes 4.0 in front of the eye, a little off the centre
  for (let k = 0; k < 5; k++) {
    out.push({ rotate: [rnd(256), rnd(256), rnd(256)] }, { translate: [between(-40, 40), between(-40, 40), between(200, 320)] });
    for (const v of CUBE) out.push({ vertex: v, colour: 1 + (k % 15), draw: true });
  }
  // matrices of the whole range, translations near and behind the eye: points off the screen and too near
  for (let k = 0; k < 6; k++) {
    const f = () => between(-512, 511);
    out.push({ matrix: Array.from({ length: 9 }, f) }, { translate: [f(), f(), between(-100, 300)] });
    for (let j = 0; j < 4; j++) out.push({ vertex: [f(), f(), f()], colour: 7 + (j % 8), draw: true });
  }
  return out;
}

/** The reference's result word and depth of every vertex step, in order */
function expected(list: Step[]): { result: number; depth: number; near: boolean }[] {
  let m = xform3dRotation(0, 0, 0);
  let t: number[] = [0, 0, 0];
  const out: { result: number; depth: number; near: boolean }[] = [];
  for (const st of list) {
    if ('rotate' in st) m = xform3dRotation(...st.rotate);
    else if ('matrix' in st) m = [st.matrix.slice(0, 3), st.matrix.slice(3, 6), st.matrix.slice(6, 9)];
    else if ('translate' in st) t = st.translate;
    else {
      const r = xform3dRun(m, t, st.vertex);
      const e = xform3dExact(m, t, st.vertex);
      out.push({ result: r.result, depth: e.eye[2] & 0xfffff, near: e.near });
    }
  }
  return out;
}

const hex = (n: number) => `0x${(n >>> 0).toString(16)}u`;

function programOf(list: Step[], want: { result: number; depth: number; near: boolean }[], cube: [number, number, number][], colour: number): string {
  let k = 0;
  const body = list.map((st) => {
    if ('rotate' in st) return `  xform_rotate(${st.rotate.join(', ')});`;
    if ('matrix' in st) return `  { static const int m[9] = {${st.matrix.join(', ')}}; xform_matrix(m); }`;
    if ('translate' in st) return `  xform_translate(${st.translate.join(', ')});`;
    const w = want[k++];
    return `  check(${st.vertex.join(', ')}, ${hex(w.result)}, ${w.depth}, ${st.colour});`;
  });
  return [
    '#include "xform3d.h"',
    '#include "gpu2d.h"',
    'static unsigned int bad;',
    '/* transforms a vertex, checks the result word and the depth, draws the point when it is on the screen */',
    'static void check(int x, int y, int z, unsigned int want, int depth, unsigned int colour) {',
    '  unsigned int sx, sy;',
    '  int on = xform_vertex(x, y, z, &sx, &sy);',
    '  unsigned int r = xform_result();',
    '  if (r != want || xform_depth(r) != depth) bad++;',
    '  if (on) draw_pixel(sx, sy, colour);',
    '}',
    `static const int CUBE[8][3] = {${cube.map((v) => `{${v.join(', ')}}`).join(', ')}};`,
    `static const unsigned char EDGES[${EDGES.length}][2] = {${EDGES.map((e) => `{${e.join(', ')}}`).join(', ')}};`,
    'int main(void) {',
    ...body,
    '  /* a cube: the transform\'s points sent on to the 2D GPU as its edges */',
    '  xform_rotate(20, 40, 10);',
    '  xform_translate(0, 0, 256);',
    '  unsigned int p[8], sx, sy;',
    '  for (int i = 0; i < 8; i++) p[i] = xform_vertex(CUBE[i][0], CUBE[i][1], CUBE[i][2], &sx, &sy) ? xform_result() : 0xffffffffu;',
    `  for (int e = 0; e < ${EDGES.length}; e++) {`,
    '    unsigned int a = p[EDGES[e][0]], b = p[EDGES[e][1]];',
    `    if (a != 0xffffffffu && b != 0xffffffffu) gpu_line(a & 31u, (a >> 5) & 31u, b & 31u, (b >> 5) & 31u, ${colour});`,
    '  }',
    '  gpu_wait();',
    '  out(bad);',
    '  return (int)bad;',
    '}',
    '',
  ].join('\n');
}

/** The picture: the on-screen points in order, then the cube's edges as the 2D GPU draws them */
function pictureOf(list: Step[], want: { result: number; depth: number; near: boolean }[], cubeWords: number[], colour: number): number[][] {
  const s = Array.from({ length: 32 }, () => new Array<number>(32).fill(0));
  let k = 0;
  for (const st of list) {
    if (!('vertex' in st)) continue;
    const r = want[k++].result;
    if (!((r >>> B.off) & 1)) s[(r >>> B.y) & 31][(r >>> B.x) & 31] = st.colour;
  }
  for (const [i, j] of EDGES) {
    const [a, b] = [cubeWords[i], cubeWords[j]];
    if ((a >>> B.off) & 1 || (b >>> B.off) & 1) continue;
    for (const [x, y] of gpu2dPixels({ x0: a & 31, y0: (a >>> 5) & 31, x1: b & 31, y1: (b >>> 5) & 31, colour, line: true })) s[y][x] = colour;
  }
  return s;
}

export async function xform3dPoints({ root, check, notes, timed }: BrickContext): Promise<void> {
  const list = steps();
  const want = expected(list);
  const colour = 15;
  const cubeWords = CUBE.map((v) => xform3dRun(xform3dRotation(20, 40, 10), [0, 0, 256], v).result);
  const elf = await compile(root, [{ name: 'main.c', text: programOf(list, want, CUBE, colour) }]);
  const m = new Machine(rv32iGateGpu2dConsole(), elf);
  const t0 = process.hrtime.bigint();
  const ended = timed(m, () => m.until(() => m.halt() !== null, 400000, 500));
  const ms = Number(process.hrtime.bigint() - t0) / 1e6;
  check(ended && JSON.stringify(m.halt()) === '{"cause":"exit","code":0}', `xform3dPoints: ended ${JSON.stringify(m.halt())} after ${m.cycles} cycles (the exit code is the number of results unlike the reference's)`);
  const picture = pictureOf(list, want, cubeWords, colour);
  check(JSON.stringify(m.screen()) === JSON.stringify(picture), `xform3dPoints: the screen is not the reference's picture:\n${screenText(m.screen())}\n--- want\n${screenText(picture)}`);
  check(m.engineRuns === 0, `xform3dPoints: ${m.engineRuns} runs on the engine`);
  const on = want.filter((w) => !((w.result >>> B.off) & 1)).length;
  const near = want.filter((w) => w.near).length;
  const cubeOn = cubeWords.filter((w) => !((w >>> B.off) & 1)).length;
  check(cubeOn === 8, `xform3dPoints: the cube has ${cubeOn} of 8 corners on the screen`);
  notes.push(
    `xform3dPoints: ${want.length} vertices (${on} on the screen, ${want.length - on - near} off it, ${near} too near) and a cube of ${EDGES.length} GPU lines in ${m.cycles} cycles, every result and depth the reference's, the screen equal to its picture; ${Math.round((m.cycles / ms) * 1000)} cycles/s`,
  );
}
