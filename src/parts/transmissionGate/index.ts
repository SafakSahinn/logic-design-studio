// Transmission gate (Logisim-evolution wiring/TransmissionGate): a P and an N transistor side by side, passing every
// level while the P gate is 0 and the N gate is 1 (Aşama 5g-c part, moved into the registry in Aşama 7e-4b). Source on
// the left, drain on the right, the P gate above / below the middle (transistorGateOnTop), the N gate opposite it.
import { registerNamespace } from '../../i18n';
import { partNamespace, registerPart } from '../registry';
import { createTransistor, gateLocAttribute, simulateTransistor, transistorPinPoints, transmissionGateHdl } from '../shared/transistor';
import { drawTransmissionGate } from './draw';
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
    { id: 'inP', name: 'P', type: 'input', relX: 20, relY: 0 },
    { id: 'inN', name: 'N', type: 'input', relX: 20, relY: 40 },
  ],
  outputs: [{ id: 'outD', name: 'D', type: 'output', relX: 40, relY: 20 }],
  // A new transmission gate is evolution's default: the P gate on the top / right side
  create: (comp) => createTransistor(comp),
  pinPoints: transistorPinPoints,
  draw: drawTransmissionGate,
  // (the bit width row comes first, from the gate width shared with the logic gates)
  attributes: [gateLocAttribute],
  pure: true,
  simulate: simulateTransistor,
  hdl: (comp, ctx) => transmissionGateHdl(comp, ctx, t('hdl.gatesUndefined')),
  hdlIo: { canFloat: () => true },
  // No formula in the analyzer either (its output can float); a gate in the report, the P + N pair
  boolean: { kind: 'bus' },
  analysis: { role: 'gate', transistors: () => 2 },
});
