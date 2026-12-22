// Small 7-segment display geometry: a 50 x 90 body (width - height a multiple of 20, so turned about its centre the
// pins stay on the 10 px grid and on the body edge) with the inputs A..G and DP 10 px apart down the left side, as on
// the 7-segment display (src/parts/sevenSegment).
import { SEVEN_SEGMENT_PINS } from '../shared/ioDisplay';

export const SMALL_SEG_WIDTH = 50;
export const SMALL_SEG_HEIGHT = 90;
/** The 7-segment display's inputs at the same heights (10..80) */
export const SMALL_SEG_PINS = SEVEN_SEGMENT_PINS;
