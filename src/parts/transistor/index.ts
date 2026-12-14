// Transistor (Logisim-evolution wiring/Transistor): a single P or N transistor. Conducting it passes only the level it
// passes well (P a 1, N a 0) and leaves the drain floating otherwise (Aşama 5g-c part, moved into the registry in
// Aşama 7e-4b). Source on the left, drain on the right, the gate above / below the middle (transistorGateOnTop).
import { registerNamespace } from '../../i18n';
import { partNamespace, registerPart } from '../registry';
import { createTransistor, gateLocAttribute, simulateTransistor, transistorHdl, transistorPinPoints } from '../shared/transistor';
import { drawTransistor } from './draw';
import { PART_ID } from './id';
import en from './locales/en.json';
import tr from './locales/tr.json';
import { t } from './text';

registerNamespace(partNamespace(PART_ID), { en, tr });

registerPart({
  id: PART_ID,
  category: 'inputs',
  group: 'wiring',
  width: 40,
  height: 40,
  inputs: [
    { id: 'inS', name: 'S', type: 'input', relX: 0, relY: 20 },
    { id: 'inG', name: 'G', type: 'input', relX: 20, relY: 0 },
  ],
  outputs: [{ id: 'outD', name: 'D', type: 'output', relX: 40, relY: 20 }],
  // A new transistor is evolution's default: P type, the gate on the top / right side
  create: (comp) => createTransistor(comp, { transistorType: 'p' }),
  pinPoints: transistorPinPoints,
  draw: drawTransistor,
  // (the bit width row comes first, from the gate width shared with the logic gates)
  attributes: [
    {
      key: 'transistorType',
      kind: 'buttons',
      options: [
        { value: 'p', labelKey: 'attributes.transistorType.options.p' },
        { value: 'n', labelKey: 'attributes.transistorType.options.n' },
      ],
      get: (c) => c.state.transistorType ?? 'p',
      set: (c, v) => ((c.state.transistorType ?? 'p') === v ? null : { comp: { ...c, state: { ...c.state, transistorType: v as 'p' | 'n' } }, stateOnly: true }),
    },
    gateLocAttribute,
  ],
  pure: true,
  simulate: simulateTransistor,
  hdl: (comp, ctx) => transistorHdl(comp, ctx, t('hdl.gateUndefined', { kind: comp.state.transistorType === 'n' ? 'N' : 'P' })),
  hdlIo: { canFloat: () => true },
  // No formula in the analyzer either (its output can float); a gate in the report, one transistor
  boolean: { kind: 'bus' },
  analysis: { role: 'gate', transistors: () => 1 },
});
