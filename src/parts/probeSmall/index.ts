// Small probe: the logic probe (src/parts/probe) in a compact 40 x 20 body. Same pin (it takes the width of its net),
// base, IC port, HDL port, formula, chronogram and FPGA behaviour; only the body differs.
import '../probe';
import { registerCompactVariant } from '../shared/compactVariant';
import { drawProbeSmall } from './draw';
import { PART_ID } from './id';
import en from './locales/en.json';
import tr from './locales/tr.json';
import { SMALL_PROBE_HEIGHT, SMALL_PROBE_PIN_Y, SMALL_PROBE_WIDTH } from './model';

registerCompactVariant(
  'probe',
  {
    id: PART_ID,
    width: SMALL_PROBE_WIDTH,
    height: SMALL_PROBE_HEIGHT,
    inputs: [{ id: 'in', name: 'IN', type: 'input', relX: 0, relY: SMALL_PROBE_PIN_Y }],
    draw: drawProbeSmall,
  },
  { en, tr }
);
