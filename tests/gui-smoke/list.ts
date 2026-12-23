// The built-in presets as the GUI smoke run needs them: id, category, English name, whether a clock part sits on the
// top level, the part types on the top level and the ICs (subcircuit parts) there. Printed as JSON on stdout.
// Bundled and run by run.mjs (npm run test:gui-smoke). Not part of the app build.
import '../fast-diff/det';
import { setLanguage } from '../../src/i18n';
import { CIRCUIT_PRESETS } from '../../src/utils/circuitEngine';

setLanguage('en');
const list = CIRCUIT_PRESETS.map((p) => {
  const types = [...new Set(p.components.map((c) => c.type))].sort();
  return {
    id: p.id,
    category: p.category ?? 'basic',
    name: p.name,
    timing: p.timing ?? null,
    clock: p.components.some((c) => c.type === 'clock'),
    types,
    ics: p.components.filter((c) => c.type === 'subcircuit').map((c) => c.id),
  };
});
process.stdout.write(JSON.stringify(list));
