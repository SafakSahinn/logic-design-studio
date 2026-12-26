// The OS machine part as a saved session holds it, for gui.mjs: printed as JSON on stdout. Not part of the app build.
import '../fast-diff/det';
import { createComponentInstance } from '../../src/utils/circuitEngine';
import { createPart } from '../../src/parts';

const comp = createPart(createComponentInstance('osMachine' as never, 200, 120, undefined, 'osm_gui'));
process.stdout.write(JSON.stringify({ components: [comp], wires: [] }));
