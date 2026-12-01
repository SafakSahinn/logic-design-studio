// Controlled buffer (Logisim Gates "Controlled Buffer"): passes its data while the enable is 1 and floats otherwise
// (moved into the registry in Aşama 7e-5a). Shared with the controlled inverter: src/parts/shared/controlledBuffer.ts.
import { registerNamespace } from '../../i18n';
import { partNamespace, registerPart } from '../registry';
import { controlledPart } from '../shared/controlledBuffer';
import { drawControlled } from '../shared/controlledBufferDraw';
import { PART_ID } from './id';
import en from './locales/en.json';
import tr from './locales/tr.json';

registerNamespace(partNamespace(PART_ID), { en, tr });

registerPart({
  id: PART_ID,
  ...controlledPart(false, 6),
  outputs: [{ id: 'outY', name: 'Y', type: 'output', relX: 70, relY: 30 }],
  draw: (comp, ctx) => drawControlled(comp, ctx, false),
});
