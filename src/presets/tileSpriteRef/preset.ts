// A tile and sprite video circuit built from standard parts only: the reduced reference design of the tile and sprite
// graphics processor (docs/tile-sprite-reference.md walks through it). Two example circuits:
//   step 1  the beam and the background: X / Y counters, the tile map ROM, the pattern ROM, a bit selector (the pixel) and
//           the palette ROM paint a 64 x 64 RGB video one pixel a clock
//   step 2  plus two sprites: per sprite a subtractor pair compares the beam with the sprite's place, a NOR gate says
//           "inside the 8 x 8 box", the sprite's ROM row and a bit selector give its pixel; two multiplexers choose
//           sprite 0, then sprite 1, then the background. A frame counter (counting on the frame's last pixel) moves
//           sprite 0 across; switches move sprite 1.
// The circuit draws what the built-in chip draws for the same contents (content.ts, tests/tilesprite).
import type { CircuitComponentInstance, CircuitWire } from '../../types/circuit';
import { configureMem, configureRam, configureArith, MEM_PAGE_SIZE } from '../../utils/componentModel';
import { configureVideoPins } from '../../parts/rgbVideo/model';
import { configureBitSelector } from '../../parts/bitSelector/model';
import { Sheet, type Pin } from '../rv32i/sheet';
import { TSR_PALETTE, TSR_SIZE, TSR_SPRITE0_Y, TSR_SPRITE1_START, tsrMapRom, tsrPatternRom, tsrSpriteRom } from './content';

/** A ROM of 2^addrBits words of dataBits holding `words` */
function rom(s: Sheet, id: string, addrBits: number, dataBits: number, words: number[]) {
  const pages: Record<string, number[]> = {};
  for (let i = 0; i < words.length; i += MEM_PAGE_SIZE) pages[String(i / MEM_PAGE_SIZE)] = words.slice(i, i + MEM_PAGE_SIZE);
  // memCurrent set from the start: a ROM whose address is still undefined in unit delay's first wave would otherwise
  // get its state keys in another order than in fast mode (memOut first), which the mode comparisons see as a difference
  return s.add('rom', { id, configure: (c) => configureRam(c, { addrWidth: addrBits, dataWidth: dataBits }), state: { memPages: pages, memCurrent: 0 } });
}

/** Pixel `col` of a 16-bit pattern row (2 bits a pixel, pixel i in bits 2i+1:2i): a bit selector of 2-bit groups */
function pixelOf(s: Sheet, row: Pin, col: Pin, label: string): Pin {
  const sel = s.add('bitSelector', { label, configure: (c) => configureBitSelector(c, { dataWidth: 16, groupWidth: 2 }) });
  s.link(row, [sel, 'in0']);
  s.link(col, [sel, 'in1']);
  return [sel, 'out0'];
}

export interface TsRefPreset {
  components: CircuitComponentInstance[];
  wires: CircuitWire[];
}

/** The reference circuit: step 1 (background) or step 2 (background and two sprites) */
export function tsRefPreset(step: 1 | 2): TsRefPreset {
  const s = new Sheet(step === 1 ? 'tsr1' : 'tsr2');

  // ---- clock and beam: X counts every clock, Y when X wraps (X's carry), the frame counter on the last pixel
  s.col(0);
  const clk: Pin = [s.add('clock', { id: 'clk', state: { frequencyHz: 100000 } }), 'out'];
  const we = s.constant(1, 1, '1');
  s.col(1);
  const cx = s.add('counter', { id: 'x', configure: (c) => configureMem(c, { width: 6 }) });
  const cy = s.add('counter', { id: 'y', configure: (c) => configureMem(c, { width: 6 }) });
  s.link(clk, [cx, 'clk']);
  s.link(clk, [cy, 'clk']);
  s.link([cx, 'carry'], [cy, 'ct']);
  const X: Pin = [cx, 'q'];
  const Y: Pin = [cy, 'q'];

  // ---- background: tile map -> pattern row -> pixel -> colour
  s.col(2);
  const [xPix, xTile] = s.slice(X, 6, [[0, 2], [3, 5]], 'X');
  const [yPix, yTile] = s.slice(Y, 6, [[0, 2], [3, 5]], 'Y');
  s.col(3);
  const mapAddr = s.concat([[xTile, 3], [yTile, 3]], '{Y[5:3], X[5:3]}');
  s.col(4);
  const map = rom(s, 'map', 6, 4, tsrMapRom());
  s.link(mapAddr, [map, 'a']);
  s.col(5);
  const patAddr = s.concat([[yPix, 3], [[map, 'd'], 4]], '{tile, Y[2:0]}');
  s.col(6);
  const pat = rom(s, 'pattern', 7, 16, tsrPatternRom());
  s.link(patAddr, [pat, 'a']);
  s.col(7);
  const bg = pixelOf(s, [pat, 'd'], xPix, 'PIXEL');

  let colourAddr: Pin;
  if (step === 1) {
    s.col(8);
    colourAddr = s.concat([[bg, 2], [s.constant(0, 1, '0'), 1]], 'PAL');
  } else {
    // ---- sprites: sprite 0 at (frame, TSR_SPRITE0_Y), sprite 1 where its switches say
    s.col(0);
    const frame = s.add('counter', { id: 'frame', col: 1, configure: (c) => configureMem(c, { width: 6 }) });
    // synchronous: the pixel clock, counting only on the frame's last pixel (both carries 1), not a clock made of the Y carry
    s.link(clk, [frame, 'clk']);
    s.link(s.gate('and', [[cx, 'carry'], [cy, 'carry']], 1, [], 'X=63, Y=63'), [frame, 'ct']);
    const places: [Pin, Pin][] = [
      [[frame, 'q'], s.constant(TSR_SPRITE0_Y, 6, String(TSR_SPRITE0_Y))],
      [
        [s.add('switch', { id: 's1x', width: 6, state: { inputValue: TSR_SPRITE1_START.x } }), 'out'],
        [s.add('switch', { id: 's1y', width: 6, state: { inputValue: TSR_SPRITE1_START.y } }), 'out'],
      ],
    ];
    const sprite = (n: number, [sx, sy]: [Pin, Pin]): { colour: Pin; visible: Pin } => {
      // dx = X - SX, dy = Y - SY: inside the box when there is no borrow and the difference is below 8
      s.col(2);
      const sub = (a: Pin, b: Pin, id: string) => {
        const d = s.add('subtractor', { id, configure: (c) => configureArith(c, { width: 6 }) });
        s.link(a, [d, 'a']);
        s.link(b, [d, 'b']);
        return d;
      };
      const dxp = sub(X, sx, `s${n}dx`);
      const dyp = sub(Y, sy, `s${n}dy`);
      s.col(3);
      const [dx, dx3, dx4, dx5] = s.slice([dxp, 'out'], 6, [[0, 2], [3, 3], [4, 4], [5, 5]], 'dx');
      const [dy, dy3, dy4, dy5] = s.slice([dyp, 'out'], 6, [[0, 2], [3, 3], [4, 4], [5, 5]], 'dy');
      s.col(4);
      const inX = s.gate('nor', [[dxp, 'bout'], dx3, dx4, dx5]);
      const inY = s.gate('nor', [[dyp, 'bout'], dy3, dy4, dy5]);
      s.col(6);
      const pic = rom(s, `s${n}rom`, 3, 16, tsrSpriteRom(n));
      s.link(dy, [pic, 'a']);
      s.col(7);
      const colour = pixelOf(s, [pic, 'd'], dx, `S${n} PIXEL`);
      s.col(8);
      const [c0, c1] = s.slice(colour, 2, [[0, 0], [1, 1]], '');
      const opaque = s.gate('or', [c0, c1]);
      s.col(9);
      return { colour, visible: s.gate('and', [inX, inY, opaque]) };
    };
    const s0 = sprite(0, places[0]);
    const s1 = sprite(1, places[1]);
    // ---- priority: sprite 0, then sprite 1, then the background
    s.col(10);
    const under = s.mux(s1.visible, 1, [bg, s1.colour], 2, 'S1 / BG');
    const top = s.mux(s0.visible, 1, [under, s0.colour], 2, 'S0 / ...');
    const isSprite = s.gate('or', [s0.visible, s1.visible]);
    s.col(11);
    colourAddr = s.concat([[top, 2], [isSprite, 1]], 'PAL');
  }

  // ---- palette and screen
  s.col(step === 1 ? 9 : 12);
  const pal = rom(s, 'palette', 3, 12, TSR_PALETTE);
  s.link(colourAddr, [pal, 'a']);
  s.col(step === 1 ? 10 : 13);
  const video = s.add('rgbVideo', {
    id: 'video',
    state: { labelPos: 'top' },
    configure: (c) => configureVideoPins(c, { width: TSR_SIZE, height: TSR_SIZE, color: 'rgb444', scale: 2, cursor: false }),
  });
  s.link(clk, [video, 'clk']);
  s.link(we, [video, 'we']);
  s.link(X, [video, 'x']);
  s.link(Y, [video, 'y']);
  s.link([pal, 'd'], [video, 'data']);
  s.finish();
  return { components: s.comps, wires: s.wires };
}
