// Buffer (Logisim Gates "Buffer"): passes its input unchanged (moved into the registry in Aşama 7e-5b). Shared with
// the NOT gate: src/parts/shared/singleGate.tsx.
import i18n, { registerNamespace } from '../../i18n';
import { partNamespace, registerPart } from '../registry';
import { singleGatePart } from '../shared/singleGate';
import { PART_ID } from './id';
import en from './locales/en.json';
import tr from './locales/tr.json';

registerNamespace(partNamespace(PART_ID), { en, tr });

registerPart({
  id: PART_ID,
  ...singleGatePart(false, () => i18n.t(`${partNamespace(PART_ID)}:chrono.gate`)),
  outputs: [{ id: 'out', name: 'Y', type: 'output', relX: 70, relY: 30 }],
});
