// Two OS machine parts (profile T, profile V) as a saved session holds them, for gui.mjs: printed as JSON on stdout.
// Not part of the app build.
import '../fast-diff/det';
import { createComponentInstance } from '../../src/utils/componentModel';
import { createPart } from '../../src/parts';

const comp = createPart(createComponentInstance('osMachine' as never, 200, 120, undefined, 'osm_gui'));
const v = createPart(createComponentInstance('osMachine' as never, 700, 120, undefined, 'osm_gui_v'));
v.state = { ...v.state, part: { profile: 'V', romBytes: 65536, ramBytes: 16 * 1024 * 1024, timebaseHz: 0 } };
process.stdout.write(JSON.stringify({ components: [comp, v], wires: [] }));
