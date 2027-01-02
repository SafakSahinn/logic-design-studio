// Unit tests of the 3D graphics chip (src/parts/graphics3d): the rasterizer's exact pixel sets, back-face culling at
// known angles, flat shading, the command processor and PRESENT's double buffering.
//
// Bundled and run by run.mjs (npm run test:graphics3d). Not part of the app build.
import '../fast-diff/det';
import {
  G3D_CMD,
  G3D_ENTRY_CLEAR,
  G3D_ENTRY_TRIANGLE,
  G3D_LIST_MAX,
  G3D_MODE_SHADED,
  G3D_MODE_SOLID,
  G3D_MODE_WIRE,
  G3D_POWER_ON,
  g3dCommand,
  g3dDrawData,
  g3dTriangleData,
  type G3dEntry,
  type G3dRun,
} from '../../src/parts/graphics3d/model';
import { G3D_SHAPE_GEOMETRY, g3dFacesEye, g3dRender, g3dTransform } from '../../src/parts/graphics3d/render';
import { G3D_DEMO_FRAMES, G3D_DEMO_FRAME_WORDS, g3dDemoProgram } from '../../src/parts/graphics3d/demo';
import { setKernelRuns, simulateCircuit, tickClocks } from '../../src/utils/circuitEngine';
import { CIRCUIT_PRESETS } from '../../src/presets';
import { kernelSimulate } from '../../src/kernel/engine';
import type { CircuitComponentInstance } from '../../src/types/circuit';

let passed = 0;
let failed = 0;
function check(name: string, ok: boolean, detail = ''): void {
  if (ok) passed++;
  else {
    failed++;
    console.log(`FAIL ${name}${detail ? `: ${detail}` : ''}`);
  }
}

const RED = 0xf800; // rgb565
const GREEN = 0x07e0;
const ID = { rx: 0, ry: 0, rz: 0, scale: 256, px: 0, py: 0, pz: 0 };

/**
 * A TRIANGLE entry whose corners land on the given screen points (in pixels) of a 16 x 16 screen with no transform:
 * the eye sits 4.0 (1024) away and the focal length is 16 px, so screen X (1/16 px) = 128 + x / 4, Y = 128 - y / 4
 */
function screenTriangle(points: [number, number][], mode = G3D_MODE_SOLID, colour = RED): G3dEntry {
  const verts = points.flatMap(([x, y]) => [4 * (x * 16 - 128), 4 * (128 - y * 16), 0]);
  return [G3D_ENTRY_TRIANGLE, mode, colour, 0, 0, 0, 256, 0, 0, 0, ...verts];
}

const lit = (pixels: Int32Array, w: number) => {
  const set = new Set<string>();
  pixels.forEach((p, i) => {
    if (p !== 0) set.add(`${i % w},${Math.floor(i / w)}`);
  });
  return set;
};
const expected = (w: number, h: number, inside: (x: number, y: number) => boolean) => {
  const set = new Set<string>();
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) if (inside(x, y)) set.add(`${x},${y}`);
  return set;
};
const sameSet = (a: Set<string>, b: Set<string>) => a.size === b.size && [...a].every((k) => b.has(k));
const describe = (a: Set<string>, b: Set<string>) =>
  `got ${a.size} pixels, expected ${b.size}; extra [${[...a].filter((k) => !b.has(k)).slice(0, 8).join(' ')}] missing [${[...b].filter((k) => !a.has(k)).slice(0, 8).join(' ')}]`;

// ---- Rasterizer: exact pixel sets

{
  // Corners (2,2), (12,2), (2,12): pixel centres (x + 0.5, y + 0.5) inside, those on the hypotenuse x + y = 13
  // (a bottom-right edge) left to the neighbouring triangle
  const px = g3dRender([screenTriangle([[2, 2], [12, 2], [2, 12]])], 16, 16, 'rgb565');
  const want = expected(16, 16, (x, y) => x >= 2 && y >= 2 && x + y <= 12);
  const got = lit(px, 16);
  check('triangle pixel set', sameSet(got, want), describe(got, want));
  check('triangle pixel count 45', got.size === 45, String(got.size));
  check('triangle colour', [...px].every((p) => p === 0 || p === 0xff0000));
  // The same triangle wound the other way (two-sided) gives the same pixels
  const back = lit(g3dRender([screenTriangle([[2, 2], [2, 12], [12, 2]])], 16, 16, 'rgb565'), 16);
  check('triangle pixel set, other winding', sameSet(back, want), describe(back, want));
  // A one-sided triangle is drawn when its corners go clockwise on the screen, culled otherwise
  const cw = screenTriangle([[2, 2], [12, 2], [2, 12]], G3D_MODE_SOLID | 4);
  const ccw = screenTriangle([[2, 2], [2, 12], [12, 2]], G3D_MODE_SOLID | 4);
  check('one-sided clockwise drawn', lit(g3dRender([cw], 16, 16, 'rgb565'), 16).size === 45);
  check('one-sided counter-clockwise culled', lit(g3dRender([ccw], 16, 16, 'rgb565'), 16).size === 0);
}

{
  // The two halves of a square share the diagonal: every pixel of the square painted exactly once
  const a = lit(g3dRender([screenTriangle([[2, 2], [12, 2], [2, 12]])], 16, 16, 'rgb565'), 16);
  const b = lit(g3dRender([screenTriangle([[12, 2], [12, 12], [2, 12]])], 16, 16, 'rgb565'), 16);
  const both = lit(g3dRender([screenTriangle([[2, 2], [12, 2], [2, 12]]), screenTriangle([[12, 2], [12, 12], [2, 12]])], 16, 16, 'rgb565'), 16);
  const square = expected(16, 16, (x, y) => x >= 2 && x <= 11 && y >= 2 && y <= 11);
  check('square halves disjoint', [...a].every((k) => !b.has(k)));
  check('square halves cover the square', sameSet(both, square), describe(both, square));
  check('square halves sizes', a.size + b.size === 100, `${a.size} + ${b.size}`);
}

{
  // Depth buffer: a nearer triangle stays in front of a farther one that covers the whole screen, whichever is drawn
  // first (the farther one is moved 1.0 away: pz = 256)
  const near = screenTriangle([[2, 2], [12, 2], [2, 12]], G3D_MODE_SOLID, RED);
  const far: number[] = [...screenTriangle([[-20, -20], [60, -20], [-20, 60]], G3D_MODE_SOLID, GREEN)];
  far[9] = 256;
  const nearSet = expected(16, 16, (x, y) => x >= 2 && y >= 2 && x + y <= 12);
  const depthOk = (px: Int32Array) => [...px].every((p, i) => p === (nearSet.has(`${i % 16},${Math.floor(i / 16)}`) ? 0xff0000 : 0x00ff00));
  check('depth buffer: nearer drawn first stays', depthOk(g3dRender([near, far], 16, 16, 'rgb565')));
  check('depth buffer: nearer drawn last wins', depthOk(g3dRender([far, near], 16, 16, 'rgb565')));
  // CLEAR fills the screen and resets the depth buffer
  const px3 = g3dRender([near, [G3D_ENTRY_CLEAR, GREEN], far], 16, 16, 'rgb565');
  check('clear fills and resets depth', [...px3].every((p) => p === 0x00ff00));
}

{
  // Wireframe: the outline only (Bresenham lines through the corners' pixels)
  const px = g3dRender([screenTriangle([[2, 2], [12, 2], [2, 12]], G3D_MODE_WIRE)], 16, 16, 'rgb565');
  const got = lit(px, 16);
  const want = expected(16, 16, (x, y) => (y === 2 && x >= 2 && x <= 12) || (x === 2 && y >= 2 && y <= 12) || (x + y === 14 && x >= 2 && y >= 2));
  check('wireframe pixel set', sameSet(got, want), describe(got, want));
}

// ---- Back-face culling at known angles

{
  const visible = (shape: number, rx: number, ry: number, rz = 0) => {
    const geo = G3D_SHAPE_GEOMETRY[shape];
    const eye = geo.verts.map((v) => g3dTransform(v, { ...ID, rx, ry, rz }));
    return geo.faces.filter((f) => g3dFacesEye(f.map((i) => eye[i]))).length;
  };
  check('cube faces at rest', visible(3, 0, 0) === 1, String(visible(3, 0, 0)));
  check('cube faces at 45 deg about Y', visible(3, 0, 32) === 2, String(visible(3, 0, 32)));
  check('cube faces at 90 deg about Y', visible(3, 0, 64) === 1, String(visible(3, 0, 64)));
  check('cube faces at 45 deg about X and Y', visible(3, 32, 32) === 3, String(visible(3, 32, 32)));
  check('cube faces at 180 deg about Z', visible(3, 0, 0, 128) === 1, String(visible(3, 0, 0, 128)));
  // Pyramid: from the side its base is hidden; its bottom tipped towards the viewer (X by +60 deg) the base shows
  const geo = G3D_SHAPE_GEOMETRY[2];
  const baseVisible = (rx: number) => {
    const eye = geo.verts.map((v) => g3dTransform(v, { ...ID, rx }));
    return g3dFacesEye(geo.faces[0].map((i) => eye[i]));
  };
  check('pyramid base hidden at rest', !baseVisible(0));
  check('pyramid base hidden tipped away', !baseVisible(256 - 43));
  check('pyramid base shown tipped towards the viewer', baseVisible(43));
  // A rendered cube at 45 / 45 deg shows three faces in three different shades of its colour
  const cube = g3dRender([[1, 3, G3D_MODE_SHADED, 0xffff, 32, 32, 0, 256, 0, 0, 0]], 64, 64, 'rgb565');
  const shades = new Set([...cube].filter((p) => p !== 0));
  check('shaded cube: three shades', shades.size === 3, [...shades].map((s) => s.toString(16)).join(' '));
  check('shaded cube: grey shades', [...shades].every((s) => (s & 255) === ((s >> 8) & 255) && (s & 255) === (s >> 16)));
  // At rest the front face alone is visible: one shade, a square
  const front = g3dRender([[1, 3, G3D_MODE_SHADED, 0xffff, 0, 0, 0, 256, 0, 0, 0]], 64, 64, 'rgb565');
  check('cube at rest: one shade', new Set([...front].filter((p) => p !== 0)).size === 1);
  // Every shape draws something at rest, and nothing beyond the near plane
  for (let s = 0; s < 4; s++) check(`shape ${s} drawn`, lit(g3dRender([[1, s, G3D_MODE_SOLID, 0xffff, 0, 0, 0, 256, 0, 0, 0]], 64, 64, 'rgb565'), 64).size > 50);
  check('behind the eye: nothing', lit(g3dRender([[1, 3, G3D_MODE_SOLID, 0xffff, 0, 0, 0, 256, 0, 0, -1024]], 64, 64, 'rgb565'), 64).size === 0);
}

// ---- Command processor and PRESENT

{
  const run = (cmds: [number, number][], from?: G3dRun) => cmds.reduce<G3dRun | undefined>((r, [c, d]) => g3dCommand(r, c, d), from);
  check('power-on: NOP stays undefined', g3dCommand(undefined, G3D_CMD.NOP, 0) === undefined);
  check('power-on: same colour stays undefined', g3dCommand(undefined, G3D_CMD.COLOUR, 0xffff) === undefined);
  check('power-on: unknown shape stays undefined', g3dCommand(undefined, G3D_CMD.DRAW, 5) === undefined);
  check('power-on: triangle without vertices stays undefined', g3dCommand(undefined, G3D_CMD.TRIANGLE, 0) === undefined);
  const r1 = run([[G3D_CMD.ROT_Y, 0x1234], [G3D_CMD.POS_X, 0xff00], [G3D_CMD.SCALE, 128]])!;
  check('registers', r1.ry === 0x34 && r1.px === -256 && r1.scale === 128);
  check('same register value keeps the object', g3dCommand(r1, G3D_CMD.ROT_Y, 0x34) === r1);

  // Draw a frame: the screen shows nothing until PRESENT
  const drawn = run([[G3D_CMD.CLEAR, 0], [G3D_CMD.COLOUR, RED], [G3D_CMD.DRAW, g3dDrawData(3)]], r1)!;
  check('before PRESENT the screen is empty', drawn.front.length === 0 && drawn.back.length === 2);
  check('draw entry keeps the transform', JSON.stringify(drawn.back[1]) === JSON.stringify([1, 3, 0, RED, 0, 0x34, 0, 128, -256, 0, 0]));
  const shown = g3dCommand(drawn, G3D_CMD.PRESENT, 0)!;
  check('PRESENT shows the back buffer', shown.front === drawn.back && shown.frames === 1);
  // Drawing the next frame leaves the screen as it was
  const next = run([[G3D_CMD.CLEAR, GREEN], [G3D_CMD.DRAW, g3dDrawData(0)]], shown)!;
  check('next frame leaves the screen', next.front === shown.front && next.back.length === 2 && next.back[0][1] === GREEN);
  const pixelsBefore = g3dRender(next.front, 32, 32, 'rgb565');
  check('screen picture unchanged while drawing', pixelsBefore.join() === g3dRender(shown.front, 32, 32, 'rgb565').join());
  const shown2 = g3dCommand(next, G3D_CMD.PRESENT, 0)!;
  check('second PRESENT', shown2.front === next.back && shown2.frames === 2);
  // Without CLEAR the next draws go on top of the picture kept in the back buffer
  const onTop = g3dCommand(shown2, G3D_CMD.DRAW, g3dDrawData(1))!;
  check('back buffer kept after PRESENT', onTop.back.length === 3 && onTop.front.length === 2);

  // Custom vertices: the last three pushed
  const tri = run([
    [G3D_CMD.VERTEX_X, 1], [G3D_CMD.VERTEX_Y, 2], [G3D_CMD.VERTEX_Z, 3],
    [G3D_CMD.VERTEX_X, 4], [G3D_CMD.VERTEX_Y, 5], [G3D_CMD.VERTEX_Z, 6],
    [G3D_CMD.VERTEX_X, 7], [G3D_CMD.VERTEX_Y, 8], [G3D_CMD.VERTEX_Z, 9],
    [G3D_CMD.VERTEX_X, 0xffff], [G3D_CMD.VERTEX_Y, 11], [G3D_CMD.VERTEX_Z, 12],
    [G3D_CMD.TRIANGLE, g3dTriangleData(G3D_MODE_WIRE, true)],
  ])!;
  check('vertices: the last three', tri.verts.join() === '4,5,6,7,8,9,-1,11,12');
  check('triangle entry', JSON.stringify(tri.back[0]) === JSON.stringify([2, 6, 0xffff, 0, 0, 0, 256, 0, 0, 0, 4, 5, 6, 7, 8, 9, -1, 11, 12]));

  // The back buffer holds at most G3D_LIST_MAX draws; CLEAR empties it
  let full: G3dRun | undefined = G3D_POWER_ON;
  for (let i = 0; i < G3D_LIST_MAX + 5; i++) full = g3dCommand(full, G3D_CMD.DRAW, g3dDrawData(i & 3));
  check('list limit', full!.back.length === G3D_LIST_MAX);
  check('draw past the limit keeps the object', g3dCommand(full, G3D_CMD.DRAW, 0) === full);
  check('clear empties the list', g3dCommand(full, G3D_CMD.CLEAR, 0)!.back.length === 1);
}

// ---- Determinism: the same list gives the same picture

{
  const list: G3dEntry[] = [[0, 0x0841]];
  for (let s = 0; s < 4; s++) list.push([1, s, s & 3, 0x1234 * (s + 1), 17 * s, 40 + 9 * s, 3 * s, 140, (s & 1 ? 1 : -1) * 260, (s & 2 ? 1 : -1) * 260, 64]);
  const a = g3dRender(list, 128, 128, 'rgb565').join();
  const b = g3dRender(list.map((e) => [...e]), 128, 128, 'rgb565').join();
  check('render is deterministic', a === b);
}

// ---- The example circuit: frames shown, on the engine and the kernel alike

{
  const words = g3dDemoProgram();
  check('demo program size', words.length === G3D_DEMO_FRAMES * G3D_DEMO_FRAME_WORDS && words.every((w) => w >= 0 && w < 2 ** 20));
  check('demo frames end with PRESENT', words.every((w, i) => (i % G3D_DEMO_FRAME_WORDS === G3D_DEMO_FRAME_WORDS - 1) === (w >>> 16 === G3D_CMD.PRESENT)));
  const demo = CIRCUIT_PRESETS.find((p) => p.id === 'graphics3d_shapes_demo');
  check('demo preset registered', !!demo && demo.category === 'music_graphics');
  if (demo) {
    const runTicks = (kernel: boolean, ticks: number) => {
      setKernelRuns(false);
      const sim = (c: CircuitComponentInstance[], w: typeof demo.wires) => (kernel ? kernelSimulate(c, w)! : simulateCircuit(c, w, undefined, { timing: 'fast' }));
      let s = sim(demo.components, demo.wires);
      for (let t = 0; t < ticks; t++) s = sim(tickClocks(s.components), s.wires);
      return s.components.find((c) => c.type === 'graphics3d')!;
    };
    // Two ticks a clock period, the first run counts as an edge: three frames take 3 * 32 edges
    const ticks = 2 * 3 * G3D_DEMO_FRAME_WORDS + 4;
    const e = runTicks(false, ticks);
    const k = runTicks(true, ticks);
    const run = (e.state.part as { run?: G3dRun }).run;
    check('demo: three frames shown', run?.frames === 3, String(run?.frames));
    check('demo: a frame is CLEAR and four shapes', run?.front.length === 5 && run.front.slice(1).every((x, i) => x[0] === 1 && x[1] === i));
    check('demo: engine and kernel alike', JSON.stringify(e.state) === JSON.stringify(k.state));
    if (run) {
      const px = g3dRender(run.front, 128, 128, 'rgb565');
      const quarter = (qx: number, qy: number) => {
        const set = new Set<number>();
        for (let y = qy * 64; y < qy * 64 + 64; y++) for (let x = qx * 64; x < qx * 64 + 64; x++) set.add(px[y * 128 + x]);
        return set.size;
      };
      check('demo: every quarter shows its shape', [quarter(0, 0), quarter(1, 0), quarter(0, 1), quarter(1, 1)].every((n) => n >= 2));
    }
  }
}

// ---- The example circuit's loop: every shape turns smoothly through whole turns, the triangle shown all the way
// (the triangle once turned about Z by a >> 2: a quarter turn over the 64 frames, then a jump back when the ROM
// started over)

{
  const words = g3dDemoProgram();
  const frames: G3dEntry[][] = [];
  let run: G3dRun | undefined;
  for (const w of words) {
    run = g3dCommand(run, w >>> 16, w & 0xffff);
    if (w >>> 16 === G3D_CMD.PRESENT) frames.push(run!.front as G3dEntry[]);
  }
  check('demo loop: 64 frames', frames.length === G3D_DEMO_FRAMES);
  // the angles of shape s in frame f: rx, ry, rz (entries 4..6)
  const angles = (f: number, s: number) => (frames[f][1 + s] as number[]).slice(4, 7);
  for (let s = 0; s < 4; s++) {
    for (let axis = 0; axis < 3; axis++) {
      const step = (angles(1, s)[axis] - angles(0, s)[axis]) & 255;
      // the same step every frame, also from the last frame back to the first: no jump when the ROM starts over
      const even = frames.every((_, f) => ((angles((f + 1) % G3D_DEMO_FRAMES, s)[axis] - angles(f, s)[axis]) & 255) === step);
      check(`demo loop: shape ${s} axis ${'XYZ'[axis]} turns evenly over the loop`, even, `step ${step}`);
    }
  }
  // the triangle: Y and Z both make a full turn, one step on (4 of 256) every frame
  const triY = frames.map((_, f) => angles(f, 0)[1]);
  const triZ = frames.map((_, f) => angles(f, 0)[2]);
  check('demo loop: triangle Y a full turn', triY.every((y, f) => y === ((4 * f) & 255)));
  check('demo loop: triangle Z a full turn', triZ.every((z, f) => z === ((4 * f) & 255)), triZ.join(','));
  // and drawn: lit pixels in its quarter in every frame but the few where it is edge-on
  const triPixels = frames.map((front) => {
    const px = g3dRender(front, 128, 128, 'rgb565');
    let n = 0;
    for (let y = 0; y < 64; y++) for (let x = 0; x < 64; x++) if (px[y * 128 + x] !== px[0]) n++;
    return n;
  });
  const shown = triPixels.filter((n) => n > 20).length;
  check('demo loop: triangle shown through the turn', shown >= G3D_DEMO_FRAMES - 4, `${shown} frames: ${triPixels.join(',')}`);
  // shown in every frame but those within 3 steps (12 of 256) of edge-on (Y 64 and 192), the back half of the Y turn
  // included: a single triangle is two-sided, its back is drawn too
  const away = (y: number) => Math.min(Math.abs(y - 64), Math.abs(y - 192)) > 12;
  const hidden = triPixels.map((n, f) => (away(triY[f]) && n <= 20 ? f : -1)).filter((f) => f >= 0);
  check('demo loop: triangle shown front and back', hidden.length === 0, `hidden in frames ${hidden.join(',')}`);
}

console.log(`graphics3d: ${passed} passed, ${failed} failed`);
process.exitCode = failed ? 1 : 0;
