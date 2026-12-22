// Small clock: the clock (src/parts/clock) in a compact 40 x 20 body. Same pin, rate and durations, shared tick count,
// kernel source hook, click, IC port, HDL port, chronogram and test behaviour; only the body differs.
import '../clock';
import { registerCompactVariant } from '../shared/compactVariant';
import { drawClockSmall } from './draw';
import { PART_ID } from './id';
import en from './locales/en.json';
import tr from './locales/tr.json';
import { SMALL_CLOCK_HEIGHT, SMALL_CLOCK_PIN_Y, SMALL_CLOCK_WIDTH } from './model';

registerCompactVariant(
  'clock',
  {
    id: PART_ID,
    width: SMALL_CLOCK_WIDTH,
    height: SMALL_CLOCK_HEIGHT,
    outputs: [{ id: 'out', name: 'CLK', type: 'output', relX: SMALL_CLOCK_WIDTH, relY: SMALL_CLOCK_PIN_Y }],
    draw: drawClockSmall,
  },
  { en, tr }
);
