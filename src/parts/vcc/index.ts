// VCC: a steady logic 1 (Aşama 0 part, moved into the registry in Aşama 7e-2).
import { registerNamespace } from '../../i18n';
import { partNamespace, registerPart } from '../registry';
import { levelSourceHooks } from '../shared/levelSource';
import { drawVcc } from './draw';
import { PART_ID } from './id';
import en from './locales/en.json';
import tr from './locales/tr.json';

registerNamespace(partNamespace(PART_ID), { en, tr });

registerPart({
  id: PART_ID,
  category: 'inputs',
  group: 'wiring',
  width: 50,
  height: 38,
  inputs: [],
  outputs: [{ id: 'out', name: '1', type: 'output', relX: 50, relY: 20 }],
  // A new VCC already shows its level
  create(comp) {
    if (comp.outputs[0]) comp.outputs[0].value = 1;
    comp.state.on = true;
    return comp;
  },
  draw: drawVcc,
  ...levelSourceHooks(1),
});
