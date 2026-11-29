// GND: a steady logic 0 (Aşama 0 part, moved into the registry in Aşama 7e-2).
import { registerNamespace } from '../../i18n';
import { partNamespace, registerPart } from '../registry';
import { levelSourceHooks } from '../shared/levelSource';
import { drawGnd } from './draw';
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
  outputs: [{ id: 'out', name: '0', type: 'output', relX: 50, relY: 20 }],
  draw: drawGnd,
  ...levelSourceHooks(0),
});
