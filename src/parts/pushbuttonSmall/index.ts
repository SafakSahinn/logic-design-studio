// Small push button: the push button (src/parts/pushbutton) in a compact 40 x 20 body. Same pin, kernel steady-source
// hook, press / release, IC port, HDL port, formula, chronogram, test and FPGA behaviour; only the body differs.
import '../pushbutton';
import { registerCompactVariant } from '../shared/compactVariant';
import { drawPushbuttonSmall } from './draw';
import { PART_ID } from './id';
import en from './locales/en.json';
import tr from './locales/tr.json';
import { SMALL_BUTTON_HEIGHT, SMALL_BUTTON_PIN_Y, SMALL_BUTTON_WIDTH } from './model';

registerCompactVariant(
  'pushbutton',
  {
    id: PART_ID,
    width: SMALL_BUTTON_WIDTH,
    height: SMALL_BUTTON_HEIGHT,
    outputs: [{ id: 'out', name: 'OUT', type: 'output', relX: SMALL_BUTTON_WIDTH, relY: SMALL_BUTTON_PIN_Y }],
    draw: drawPushbuttonSmall,
  },
  { en, tr }
);
