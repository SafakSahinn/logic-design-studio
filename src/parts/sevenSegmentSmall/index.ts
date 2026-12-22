// Small 7-segment display: the 7-segment display (src/parts/sevenSegment) in a compact 50 x 90 body. Same inputs A..G
// and DP, active high / low, decimal point setting, colour, HDL port and analysis; only the body differs.
import '../sevenSegment';
import { registerCompactVariant } from '../shared/compactVariant';
import { drawSevenSegmentSmall } from './draw';
import { PART_ID } from './id';
import en from './locales/en.json';
import tr from './locales/tr.json';
import { SMALL_SEG_HEIGHT, SMALL_SEG_PINS, SMALL_SEG_WIDTH } from './model';

registerCompactVariant(
  'sevenSegment',
  {
    id: PART_ID,
    width: SMALL_SEG_WIDTH,
    height: SMALL_SEG_HEIGHT,
    inputs: SMALL_SEG_PINS,
    draw: drawSevenSegmentSmall,
  },
  { en, tr }
);
