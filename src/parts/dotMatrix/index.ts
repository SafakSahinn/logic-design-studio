// Dot matrix: 1-32 rows and columns driven by column inputs, row inputs or a column / row select
// pair (scanning) (Aşama 3g part, moved into the registry in Aşama 7e-9b; shared with the other displays:
// shared/ioDisplay.ts, shared/ioDisplayPart.tsx).
import { registerPart } from '../registry';
import { configureDisplayPins, defaultDisplayPins, displayPinKey, displayPinPoints, displaySize, placeDisplayPins } from '../shared/ioDisplay';
import {
  DOT_ON_COLOR,
  colorRow,
  displayPorts,
  dotShapeRow,
  drawDots,
  matrixColsRow,
  matrixInputRow,
  matrixRowsRow,
  panelRow,
  registerDisplayTexts,
  selectLocRow,
} from '../shared/ioDisplayPart';
import { PART_ID } from './id';
import en from './locales/en.json';
import tr from './locales/tr.json';

registerDisplayTexts(PART_ID, { en, tr });

registerPart({
  id: PART_ID,
  category: 'outputs',
  group: 'displays',
  width: 100,
  height: 140,
  inputs: defaultDisplayPins(PART_ID),
  outputs: [],
  create: (comp) => placeDisplayPins(configureDisplayPins(comp, {})),
  size: displaySize,
  pinPoints: displayPinPoints,
  draw: drawDots,
  attributes: [matrixColsRow, matrixRowsRow, matrixInputRow, selectLocRow, dotShapeRow, panelRow, colorRow(DOT_ON_COLOR)],
  hdlIo: {
    role: 'output',
    // One port per column / row input or per select vector
    ports: (comp, ctx) => displayPorts(comp, ctx, 'out', comp.inputs.map((p) => ({ suffix: displayPinKey(comp, p), pins: [p] }))),
  },
  analysis: { role: 'output', noDelay: true },
  // Nothing on the board shows a matrix: the note tells what to connect it to
  fpga: { noResource: true },
});
