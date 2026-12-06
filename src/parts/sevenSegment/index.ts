// 7-segment display (Logisim-evolution SevenSegment): inputs a..g and the decimal point light their segments, on 1
// (common cathode) or on 0 (common anode); the decimal point can be left out (Aşama 3g part, moved into the registry
// in Aşama 7e-9b; shared with the other displays: shared/ioDisplay.ts, shared/ioDisplayPart.tsx).
import { registerPart } from '../registry';
import { SEVEN_SEGMENT_PINS } from '../shared/ioDisplay';
import { SEGMENT_ON_COLOR, activeRow, colorRow, displayPorts, dpRow, drawSegments, registerDisplayTexts } from '../shared/ioDisplayPart';
import { PART_ID } from './id';
import en from './locales/en.json';
import tr from './locales/tr.json';

registerDisplayTexts(PART_ID, { en, tr });

registerPart({
  id: PART_ID,
  category: 'outputs',
  group: 'displays',
  // 80 x 100 (drawing 72 x 96): rotated about its centre the pins stay on the 10px grid and on the body edge
  width: 80,
  height: 100,
  inputs: SEVEN_SEGMENT_PINS,
  outputs: [],
  draw: drawSegments,
  attributes: [activeRow, dpRow, colorRow(SEGMENT_ON_COLOR)],
  hdlIo: {
    role: 'output',
    // One vector of the segment inputs, bit i = input i (a..g, DP)
    ports: (comp, ctx) => displayPorts(comp, ctx, 'out_seg', [{ suffix: '', pins: comp.inputs }]),
  },
  analysis: { role: 'output', noDelay: true },
});
