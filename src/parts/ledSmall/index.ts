// Small LED: the LED (src/parts/led) in a compact 20 x 20 body. Same pin, colours, bit width, IC port, HDL port,
// formula, chronogram and FPGA behaviour; only the body differs.
import '../led';
import { ledWithWidth } from '../led/model';
import { registerCompactVariant } from '../shared/compactVariant';
import { drawLedSmall } from './draw';
import { PART_ID } from './id';
import en from './locales/en.json';
import tr from './locales/tr.json';
import { SMALL_LED_PIN_Y, SMALL_LED_SIZE, smallLedSize } from './model';

registerCompactVariant(
  'led',
  {
    id: PART_ID,
    width: SMALL_LED_SIZE,
    height: SMALL_LED_SIZE,
    inputs: [{ id: 'in', name: 'D', type: 'input', relX: 0, relY: SMALL_LED_PIN_Y }],
    size: smallLedSize,
    withWidth: ledWithWidth,
    draw: drawLedSmall,
  },
  { en, tr }
);
